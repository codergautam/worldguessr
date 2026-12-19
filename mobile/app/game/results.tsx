import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Animated,
  Easing,
  Linking,
  Platform,
  useWindowDimensions,
  ActivityIndicator,
  Modal,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  BackHandler,
  PanResponder,
} from 'react-native';
import { Pressable } from '../../src/components/ui/SfxPressable';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useNavigationContainerRef, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import EmbeddedMap from '../../src/components/game/EmbeddedMap';
import { colors, formatDistance, t } from '../../src/shared';
import { useSettingsStore } from '../../src/store/settingsStore';
import { findDistance } from '../../src/shared/game/calcPoints';
import { api } from '../../src/services/api';
import { haptics, hapticForScore } from '../../src/services/haptics';
import { useAuthStore } from '../../src/store/authStore';
import { useMultiplayerStore } from '../../src/store/multiplayerStore';
import { dismissAllSafe, resetRootStackTo } from '../../src/utils/navigation';
import streetViewUrl from '../../src/utils/streetViewUrl';
import { markGameFinished, maybeShowGameInterstitial, runGameInterstitial } from '../../src/services/ads';
import { trackGameFinish } from '../../src/services/gameAnalytics';
import PlayerName from '../../src/components/PlayerName';
import EloChangeDisplay from '../../src/components/multiplayer/EloChangeDisplay';
import StampsEarnedDisplay from '../../src/components/multiplayer/StampsEarnedDisplay';
import EmoteReactions from '../../src/components/multiplayer/EmoteReactions';
import GameChat from '../../src/components/multiplayer/GameChat';
import TeamScoreline from '../../src/components/multiplayer/TeamScoreline';
import { savedPartyQuiz, type SavedQuizParty } from '@shared/modes/history';
import BackButton from '../../src/components/ui/BackButton';
import ReviewPromptModal from '../../src/components/ReviewPromptModal';
import QuizRoundTag, { type QuizRoundInfo } from '../../src/components/quiz/QuizRoundTag';
import { quizOf } from '@shared/modes/client';
import { usesPanorama } from '@shared/modes/catalog';
import { useReviewPrompt } from '../../src/hooks/useReviewPrompt';

import { spacing, fontSizes, borderRadius } from '../../src/styles/theme';
import useCountUp from '../../src/hooks/useCountUp';

// The sheet head compacts as the panel opens (smaller type, tighter padding).
// The gradient's bottom padding also rides panelAnim, so it needs an
// Animated-aware host.
const AnimatedLinearGradient = Animated.createAnimatedComponent(LinearGradient);

// Bottom padding of the sheet at its collapsed rest. Expanded uses the safe
// area inset instead; the two are interpolated, never switched.
const COLLAPSED_SHEET_BOTTOM_PAD = 26;

interface OpponentGuess {
  playerId: string;
  username: string;
  countryCode?: string;
  guessLat: number;
  guessLong: number;
  points: number;
  timeTaken: number;
}

interface PlayerMapGuess {
  playerId: string;
  username: string;
  countryCode?: string;
  guessLat: number;
  guessLong: number;
  points: number;
  timeTaken?: number;
}

interface PlayerRoundData {
  roundNumber: number;
  points: number;
  distance?: number;
  timeTaken?: number;
}

interface PlayerInfo {
  playerId: string;
  username: string;
  countryCode?: string;
  totalPoints: number;
  finalRank?: number;
  elo?: { before?: number; after?: number; change?: number; placement?: boolean };
  /** Team assignment in team games — from the FROZEN end roster, never live. */
  team?: 'a' | 'b';
  /** null for guests/bots — gates profile links + report eligibility. */
  accountId?: string | null;
  /** Equipped name-glow sku off the roster. Rendered by <PlayerName glow>. */
  nameGlow?: string | null;
  /** Equipped marker sku frozen with the result roster. */
  markerSkin?: string | null;
}

interface MultiplayerInfo {
  gameType: string;
  players: PlayerInfo[];
  myId: string;
  /**
   * 1v1 duel RENDERING (HP framing, single opponent). Deliberately FALSE for
   * team2v2 even though gameData.duel is true on the wire (the duel:true
   * trap) — team games branch on team2v2/teamGame instead.
   */
  isDuel: boolean;
  isWinner: boolean;
  isDraw: boolean;
  roundData: Record<string, PlayerRoundData[]>;
  timeElapsedMs?: number;
  // ── Team games (fields absent for 1v1/FFA) ────────────────────────────
  team2v2?: boolean;
  teamGame?: boolean;
  teamScoring?: 'closest' | 'average';
  winningTeam?: 'a' | 'b' | null;
  teamScores?: { a: number; b: number } | null;
  /** My team from the frozen roster; null → render neutrally, never guess. */
  myTeam?: 'a' | 'b' | null;
  /** team2v2 end-card Back visibility (per-recipient server stamps). */
  autoPaired?: boolean;
  teamHostId?: string | null;
}

interface DuelOpponent {
  /** Roster key — the round view resolves the equipped glow through it. */
  playerId: string;
  username: string;
  countryCode?: string;
  points: number;
  didGuess: boolean;
}

interface RoundResult {
  guessLat: number | null;
  guessLong: number | null;
  actualLat?: number;
  actualLong?: number;
  panoId?: string;
  points: number;
  distance: number;
  timeTaken?: number;
  xpEarned?: number;
  didGuess: boolean;
  opponents?: OpponentGuess[];
  allPlayerGuesses?: PlayerMapGuess[];
  duelOpponent?: DuelOpponent;
  /**
   * Server round stamps for team modes. teamRoundScores is stamped for team
   * PARTIES only (the client can't reconstruct 'average' retroactively);
   * teamDamage/Multiplier for 2v2 only (the HP actually applied — never
   * re-derive |a−b|, the multiplier would drift). Missing stamps fall back
   * to client compute (closest-scoring only) / raw gap.
   */
  teamRoundScores?: { a: number; b: number } | null;
  teamDamage?: number | null;
  teamDamageMultiplier?: number | null;
  /** Quiz rounds: what the round showed, for QuizRoundTag. Unset on Street View rounds. */
  mode?: string;
  country?: string;
  lang?: string;
  text?: string;
}

interface LiveRoundHistoryEntry {
  round: number;
  location: QuizRoundInfo & {
    lat: number;
    long: number;
    panoId?: string;
  };
  players: Record<string, {
    username: string;
    countryCode?: string;
    lat: number | null;
    long: number | null;
    points: number;
    final: boolean;
    timeTaken?: number;
  }>;
  // Team-mode round stamps (ws Game.js saveRoundToHistory) — see RoundResult.
  teamRoundScores?: { a: number; b: number } | null;
  teamDamage?: number | null;
  teamDamageMultiplier?: number | null;
}

// Star tier colors matching web exactly
const STAR_BRONZE = '#CD7F32';
const STAR_SILVER = '#b6b2b2';
const STAR_GOLD = '#FFD700';
const STAR_PLATINUM = '#b9f2ff';

type StarColor = typeof STAR_BRONZE | typeof STAR_SILVER | typeof STAR_GOLD | typeof STAR_PLATINUM;

function getStars(percentage: number): StarColor[] {
  if (percentage <= 20) return [STAR_BRONZE];
  if (percentage <= 30) return [STAR_BRONZE, STAR_BRONZE];
  if (percentage <= 45) return [STAR_BRONZE, STAR_BRONZE, STAR_BRONZE];
  if (percentage <= 50) return [STAR_SILVER, STAR_SILVER, STAR_BRONZE];
  if (percentage <= 60) return [STAR_SILVER, STAR_SILVER, STAR_SILVER];
  if (percentage <= 62) return [STAR_GOLD, STAR_SILVER, STAR_SILVER];
  if (percentage <= 65) return [STAR_GOLD, STAR_GOLD, STAR_SILVER];
  if (percentage <= 79) return [STAR_GOLD, STAR_GOLD, STAR_GOLD];
  if (percentage <= 82) return [STAR_PLATINUM, STAR_GOLD, STAR_GOLD];
  if (percentage <= 85) return [STAR_PLATINUM, STAR_PLATINUM, STAR_GOLD];
  return [STAR_PLATINUM, STAR_PLATINUM, STAR_PLATINUM];
}


const SCORE_COUNT_MS = 1200;
const STAR_STAGGER_MS = 300;
const STAR_ENTRANCE_MS = 520;

// Counter ticks stay inside these leaves so the results screen itself renders
// once instead of on every frame of the count-up.
function ScoreCountText({ target, style }: { target: number; style: any }) {
  const value = useCountUp(target, true, SCORE_COUNT_MS);
  return <Animated.Text style={style}>{value.toLocaleString()}</Animated.Text>;
}

function XpEarnedText({ target, style }: { target: number; style: any }) {
  const value = useCountUp(target, true, SCORE_COUNT_MS);
  return <Text style={style}>{t('xpEarnedBadge', { xp: value })}</Text>;
}

// Same thresholds as web's getPointsColor (3000/1500) so the points text
// colour stays consistent with the embedded results map across platforms.
function getPointsColor(points: number): string {
  if (points >= 3000) return '#4CAF50';
  if (points >= 1500) return '#FFC107';
  return '#F44336';
}

function formatTime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}

function parseLiveRoundHistory(roundsParam?: string): LiveRoundHistoryEntry[] {
  if (!roundsParam) return [];
  try {
    const parsed = JSON.parse(roundsParam) as LiveRoundHistoryEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function transformLiveRounds(history: LiveRoundHistoryEntry[], myId: string): RoundResult[] {
  return history.map((round) => {
    const effectiveMyId = myId || Object.keys(round.players)[0] || '';
    const mine = round.players[effectiveMyId];
    const didGuess = mine?.lat != null && mine.long != null;
    const opponents: OpponentGuess[] = Object.entries(round.players)
      .filter(([playerId, player]) => playerId !== effectiveMyId && player.lat != null && player.long != null)
      .map(([playerId, player]) => ({
        playerId,
        username: player.username,
        countryCode: player.countryCode,
        guessLat: player.lat!,
        guessLong: player.long!,
        points: player.points ?? 0,
        timeTaken: player.timeTaken ?? 0,
      }));
    const allPlayerGuesses: PlayerMapGuess[] = Object.entries(round.players)
      .filter(([, player]) => player.lat != null && player.long != null)
      .map(([playerId, player]) => ({
        playerId,
        username: player.username,
        countryCode: player.countryCode,
        guessLat: player.lat!,
        guessLong: player.long!,
        points: player.points ?? 0,
        timeTaken: player.timeTaken,
      }));
    const duelOpponentEntry = Object.entries(round.players).find(([playerId]) => playerId !== effectiveMyId);
    const duelOpponent = duelOpponentEntry
      ? {
          playerId: duelOpponentEntry[0],
          username: duelOpponentEntry[1].username,
          countryCode: duelOpponentEntry[1].countryCode,
          points: duelOpponentEntry[1].points ?? 0,
          didGuess: duelOpponentEntry[1].lat != null && duelOpponentEntry[1].long != null,
        }
      : undefined;
    const guessLat = didGuess ? mine?.lat ?? null : null;
    const guessLong = didGuess ? mine?.long ?? null : null;
    const distance = guessLat != null && guessLong != null
      ? findDistance(round.location.lat, round.location.long, guessLat, guessLong)
      : 0;

    return {
      guessLat,
      guessLong,
      actualLat: round.location.lat,
      actualLong: round.location.long,
      panoId: round.location.panoId,
      mode: round.location.mode,
      country: round.location.country,
      lang: round.location.lang,
      text: round.location.text,
      points: mine?.points ?? 0,
      distance,
      timeTaken: mine?.timeTaken,
      didGuess,
      opponents: opponents.length > 0 ? opponents : undefined,
      allPlayerGuesses: allPlayerGuesses.length > 0 ? allPlayerGuesses : undefined,
      duelOpponent,
      teamRoundScores: round.teamRoundScores ?? null,
      teamDamage: round.teamDamage ?? null,
      teamDamageMultiplier: round.teamDamageMultiplier ?? null,
    };
  });
}

function buildLiveRoundData(history: LiveRoundHistoryEntry[]): Record<string, PlayerRoundData[]> {
  const roundData: Record<string, PlayerRoundData[]> = {};
  history.forEach((round, index) => {
    Object.entries(round.players).forEach(([playerId, player]) => {
      if (!roundData[playerId]) roundData[playerId] = [];
      const distance = player.lat != null && player.long != null
        ? findDistance(round.location.lat, round.location.long, player.lat, player.long)
        : undefined;
      roundData[playerId].push({
        roundNumber: index + 1,
        points: player.points ?? 0,
        distance,
        timeTaken: player.timeTaken,
      });
    });
  });
  return roundData;
}

// Sidebar width in landscape (matches web's 400px sidebar proportionally)
const SIDEBAR_WIDTH = 340;

export default function GameResultsScreen() {
  const {
    totalScore,
    rounds,
    extent: extentParam,
    gameId,
    fromHistory,
    multiplayer: mpParam,
    duelEnd: duelEndParam,
    players: playersParam,
    mode,
    myId: liveMyIdParam,
    duel: duelParam,
    public: publicParam,
    map: mapParam,
    mapName: mapNameParam,
    svMode: svModeParam,
  } = useLocalSearchParams<{
    totalScore: string;
    rounds: string;
    extent?: string;
    gameId?: string;
    fromHistory?: string;
    multiplayer?: string;
    duelEnd?: string;
    players?: string;
    mode?: string;
    myId?: string;
    duel?: string;
    public?: string;
    map?: string;
    mapName?: string;
    /** Street View mode of the finished game — rides Play Again like map/mapName. */
    svMode?: string;
  }>();

  const isHistoryView = fromHistory === 'true';
  const isLiveMultiplayer = mpParam === 'true';
  // A just-finished game (not a history replay) unlocks this session's ads
  // and closes the game's analytics funnel.
  useEffect(() => {
    if (isHistoryView) return;
    markGameFinished();
    trackGameFinish(Number(totalScore) || 0);
  }, []);
  const secret = useAuthStore((s) => s.secret);
  // SUBSCRIBED, not a getState() snapshot: the ws `elo` message that stamps the
  // server's league can land AFTER this screen mounts, and a one-shot read would
  // then paint the tier from the local cutoff table forever.
  const myLeague = useAuthStore((s) => s.user?.league);
  // The viewer's own pin sku. Opponents' skins ride on their guess entries
  // inside `rounds`, but the viewer's own guess is drawn from each round's
  // guessLat/guessLong, so in singleplayer (no players map) this is the only
  // route their purchased pin has to the results map.
  const myMarkerSkin = useAuthStore((s) => s.user?.cosmetics?.equipped?.markerSkin ?? null);
  // NO GLOW COUNTERPART: the "Your guess" label on the results map wears none.
  // A glow says whose pin this is, and your own label does not name anybody —
  // it says "Your guess". Opponents' labels still glow off their own
  // rounds[].players entry, which crosses the bridge inside the payload.

  // Parse the frozen duelEnd payload ONCE — three shapes ride the same
  // message (1v1 / team2v2 / teamGame) and several derivations below branch
  // on which one this is. Never re-derive team facts from the live store:
  // the live roster shrinks as opponents leave the finished game (the
  // roster-freeze invariant).
  const liveDuelEnd = useMemo<any>(() => {
    if (!duelEndParam) return null;
    try {
      return JSON.parse(duelEndParam);
    } catch {
      return null;
    }
  }, [duelEndParam]);
  const is2v2Game = !!liveDuelEnd?.team2v2;
  const isTeamPartyGame = !!liveDuelEnd?.teamGame;

  // Rate-us eligibility: count every game EXCEPT private parties (and never
  // history replays). A team party sends a duelEnd too (the teamGame shape) —
  // it is still a private party, so it must not count either. The hook itself
  // is wired below, after multiplayerInfo exists: the happy-moment gate needs
  // the win/loss verdict.
  const isDuelGame = (!!duelEndParam && !isTeamPartyGame) || duelParam === 'true';
  const isPrivateParty = isLiveMultiplayer && !isDuelGame && publicParam !== 'true';

  // Party play-again (B14): a private-party HOST resets the shared lobby instead
  // of going home. Narrow primitive selectors avoid broad re-renders. gameData
  // persists into results for parties (server keeps state='end' ~2h), so host/
  // state stay readable here.
  const mpHost = useMultiplayerStore((s) => s.gameData?.host);
  const mpState = useMultiplayerStore((s) => s.gameData?.state);
  const mpRoomId = useMultiplayerStore((s) => s.gameData?.gameId);
  const mpRunId = useMultiplayerStore((s) => s.gameData?.runId);
  const mpMode = useMultiplayerStore((s) => s.gameData?.mode);
  const resultIdentity = useRef({ room: mpRoomId, run: mpRunId, mode: mpMode });

  // Stamps receipt — SUBSCRIBED, for the same reason the league is: it lands
  // after this screen mounts (the grants sit behind the game save), so a
  // getState() snapshot taken at mount would be empty forever. The `pending`
  // flag rides the FROZEN duelEnd, so the height is reserved from first paint
  // even though the number is not there yet.
  const stampsReceiptLive = useMultiplayerStore((s) => s.gameData?.stampsEarned);
  // HELD across the local game teardown. Play Again keeps this screen up
  // through the interstitial after leaveGame() has nulled gameData (the stack
  // swap to the queue comes afterwards, in one commit); without the hold the
  // receipt panel would vanish and the buttons jump a beat before the fade.
  // A reconnect wipe under this screen gets the same courtesy.
  const stampsReceiptHeld = useRef(stampsReceiptLive);
  if (stampsReceiptLive) stampsReceiptHeld.current = stampsReceiptLive;
  const stampsReceipt = stampsReceiptLive ?? stampsReceiptHeld.current;
  const stampsPending = !!liveDuelEnd?.stampsPending;
  const isPartyHost = isPrivateParty && !!mpHost;

  // 2v2 Play-Again consensus counter — LIVE from the store (the session stays
  // attached to the finished game; the server re-broadcasts on every ack and
  // teammate departure, and departures can DOWNGRADE the counter — render
  // whatever it says). Defaults mirror web roundOverScreen: needed ?? 2, and
  // never mark self acked when myId is unresolved.
  const playAgain2v2 = useMultiplayerStore((s) => s.gameData?.playAgain2v2);
  const mpMyId = useMultiplayerStore((s) => s.gameData?.myId);
  const mpDisableEmotes = useMultiplayerStore((s) => !!s.gameData?.disableEmotes);
  const mpDisableChat = useMultiplayerStore((s) => !!s.gameData?.disableChat);
  // Chat audience mirrors the server gate: private games or matchmade 2v2.
  const mpChatEligible = useMultiplayerStore(
    (s) => !!s.gameData && (!s.gameData.public || !!s.gameData.team2v2),
  );
  const pa2v2Needed = playAgain2v2?.needed ?? 2;
  const pa2v2Acked = playAgain2v2?.ackedIds?.length ?? 0;
  const selfAcked2v2 = !!(mpMyId && playAgain2v2?.ackedIds?.includes(mpMyId));
  // Solo survivor (teammate left): Play Again is a plain instant requeue.
  const soloRequeue2v2 = pa2v2Needed <= 1;
  // Back-to-lobby visibility (server enforces the same rule on teamDuelBack):
  // auto-paired members always; chosen-duo only its host; solo survivors.
  // Null guards matter: teamHostId is ABSENT on fallback-derived duelEnds and
  // mpMyId nulls when a reconnect wipes gameData under this screen — an
  // undefined === undefined match would show Back to chosen-duo guests.
  const show2v2Back = is2v2Game
    && (liveDuelEnd?.autoPaired === true
      || (liveDuelEnd?.teamHostId != null && mpMyId != null && liveDuelEnd.teamHostId === mpMyId)
      || soloRequeue2v2);

  // History mode: fetch game details and transform into RoundResult[]
  const [quizHistory, setQuizHistory] = useState<SavedQuizParty | null>(null);
  const closeQuizLayer = useRef<(() => boolean) | null>(null);
  const [historyLoading, setHistoryLoading] = useState(!!gameId && !rounds);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyData, setHistoryData] = useState<{ score: number; rounds: RoundResult[] } | null>(null);
  const [historyMode, setHistoryMode] = useState<string | null>(null);
  // undefined = no history response yet; null = explicitly unequipped.
  const [historyViewerMarkerSkin, setHistoryViewerMarkerSkin] = useState<string | null | undefined>(undefined);
  // What the game paid, for a game opened from HISTORY. The live path gets this
  // pushed over the socket; api/gameDetails rebuilds the same shape from the
  // stamps ledger (serverUtils/stamps/gameReceipt.js), which is why replaying an
  // old game now shows the receipt it showed on the night.
  const [historyStamps, setHistoryStamps] = useState<{
    total: number;
    lines: Array<{ reason: string; amount: number }>;
  } | null>(null);
  const [historyMultiplayerInfo, setHistoryMultiplayerInfo] = useState<MultiplayerInfo | null>(null);

  useEffect(() => {
    if (!gameId || rounds) return;
    const fetchHistory = async () => {
      try {
        const secret = useAuthStore.getState().secret;
        if (!secret) { setHistoryError(t('notAuthenticated')); setHistoryLoading(false); return; }
        const data = await api.gameDetails(secret, gameId);
        const party = isHistoryView && savedPartyQuiz(data.game);
        if (party) {
          setQuizHistory(party);
          return;
        }
        const game = data.game as any;
        const myId: string = game.currentUserId;
        const myPlayer = game.players.find((p: any) => p.accountId === myId);
        setHistoryViewerMarkerSkin(myPlayer?.markerSkin ?? null);
        // Team detection via the roster (web historicalGameView.js) — never
        // the gameType string alone, so team parties (gameType
        // 'private_multiplayer') classify correctly too.
        const historyHasTeams = game.players.some((p: any) => p.team === 'a' || p.team === 'b');
        const historyTeam2v2 = historyHasTeams && game.gameType === '2v2';
        const historyTeamGame = historyHasTeams && !historyTeam2v2;
        const isDuel = game.gameType === 'ranked_duel' && !historyHasTeams;
        const historyMyTeam: 'a' | 'b' | null =
          myPlayer?.team === 'a' || myPlayer?.team === 'b' ? myPlayer.team : null;
        if (game.settings?.countryGuesser) {
          setHistoryMode(
            game.settings.countryGuessrSubMode === 'continent'
              ? 'continentGuesser'
              : 'countryGuesser',
          );
        } else {
          setHistoryMode(null);
        }

        const transformedRounds: RoundResult[] = game.rounds
          .map((round: any) => {
            const guess = round.guess;
            const userDidGuess = guess != null && guess.guessLat != null && guess.guessLong != null;
            const dist = userDidGuess
              ? findDistance(round.location.lat, round.location.long, guess.guessLat, guess.guessLong)
              : 0;

            // Collect opponent guesses with valid coords (for map markers)
            const opponents: OpponentGuess[] = (round.allGuesses || [])
              .filter((g: any) => g.playerId !== myId && g.guessLat != null && g.guessLong != null)
              .map((g: any) => ({
                playerId: g.playerId,
                username: g.username,
                countryCode: g.countryCode,
                guessLat: g.guessLat,
                guessLong: g.guessLong,
                points: g.points,
                timeTaken: g.timeTaken,
              }));
            const allPlayerGuesses: PlayerMapGuess[] = (round.allGuesses || [])
              .filter((g: any) => g.guessLat != null && g.guessLong != null)
              .map((g: any) => ({
                playerId: g.playerId,
                username: g.username,
                countryCode: g.countryCode,
                guessLat: g.guessLat,
                guessLong: g.guessLong,
                points: g.points,
                timeTaken: g.timeTaken,
              }));

            // For duel UI: get primary opponent info even if they didn't guess
            const oppAllGuess = (round.allGuesses || []).find((g: any) => g.playerId !== myId);
            const duelOpponent: DuelOpponent | undefined = oppAllGuess
              ? {
                  playerId: oppAllGuess.playerId,
                  username: oppAllGuess.username,
                  countryCode: oppAllGuess.countryCode,
                  points: oppAllGuess.points ?? 0,
                  didGuess: oppAllGuess.guessLat != null && oppAllGuess.guessLong != null,
                }
              : undefined;

            return {
              guessLat: userDidGuess ? guess.guessLat : null,
              guessLong: userDidGuess ? guess.guessLong : null,
              actualLat: round.location.lat,
              actualLong: round.location.long,
              panoId: round.location.panoId ?? undefined,
              points: guess?.points ?? 0,
              distance: dist,
              timeTaken: guess?.timeTaken,
              xpEarned: guess?.xpEarned,
              didGuess: userDidGuess,
              opponents: opponents.length > 0 ? opponents : undefined,
              allPlayerGuesses: allPlayerGuesses.length > 0 ? allPlayerGuesses : undefined,
              duelOpponent,
              teamRoundScores: round.teamRoundScores ?? null,
              teamDamage: round.teamDamage ?? null,
              teamDamageMultiplier: round.teamDamageMultiplier ?? null,
              mode: round.location.mode,
              country: round.location.country,
              lang: round.location.lang,
              text: round.location.text,
            };
          });

        const total = transformedRounds.reduce((sum, r) => sum + r.points, 0);
        setHistoryData({ score: total, rounds: transformedRounds });
        // null on a server older than the ledger rebuild, and on any game that
        // genuinely paid nothing — both render no row, never a "+0".
        setHistoryStamps(game.stampsEarned ?? null);

        // Build per-player round data for drill-down
        const roundData: Record<string, PlayerRoundData[]> = {};
        game.rounds.forEach((round: any, idx: number) => {
          (round.allGuesses || []).forEach((g: any) => {
            if (!roundData[g.playerId]) roundData[g.playerId] = [];
            const d = (g.guessLat != null && g.guessLong != null)
              ? findDistance(round.location.lat, round.location.long, g.guessLat, g.guessLong)
              : undefined;
            roundData[g.playerId].push({
              roundNumber: idx + 1,
              points: g.points ?? 0,
              distance: d,
              timeTaken: g.timeTaken,
            });
          });
        });

        // Build multiplayer info if more than 1 player
        if (game.players.length > 1) {
          const winningTeam: 'a' | 'b' | null =
            game.result?.winningTeam === 'a' || game.result?.winningTeam === 'b'
              ? game.result.winningTeam
              : null;
          setHistoryMultiplayerInfo({
            gameType: game.gameType,
            // playerId MUST be the API's remapped id (accountId for logged-in,
            // raw connection id for bots/guests) — the SAME id-space keying
            // allGuesses/roundData/resultsTeams. Using p.accountId here made
            // account-less players collide on null and mismatch their own
            // guesses, zeroing their team column and mis-coloring their pins.
            players: game.players.map((p: any) => ({
              playerId: p.playerId,
              username: p.username,
              countryCode: p.countryCode,
              totalPoints: p.totalPoints,
              finalRank: p.finalRank,
              elo: p.elo,
              team: p.team === 'a' || p.team === 'b' ? p.team : undefined,
              accountId: p.accountId ?? null,
              // The detail API returns the saved match snapshot, with a live
              // account fallback only for legacy games that predate it.
              nameGlow: p.nameGlow ?? null,
              markerSkin: p.markerSkin ?? null,
            })),
            myId,
            isDuel,
            // Team games: verdict from winningTeam vs MY team (finalRank in
            // team modes is 1-for-winners/2-for-losers, so ===1 happens to
            // agree, but winningTeam is the documented source of truth).
            isWinner: historyHasTeams
              ? winningTeam != null && winningTeam === historyMyTeam
              : myPlayer?.finalRank === 1,
            isDraw: historyHasTeams ? winningTeam == null : (game.result?.isDraw ?? false),
            roundData,
            team2v2: historyTeam2v2,
            teamGame: historyTeamGame,
            teamScoring: game.settings?.teamScoring,
            winningTeam: historyHasTeams ? winningTeam : undefined,
            teamScores:
              historyHasTeams
                && typeof game.result?.teamScores?.a === 'number'
                && typeof game.result?.teamScores?.b === 'number'
                ? game.result.teamScores
                : undefined,
            myTeam: historyHasTeams ? historyMyTeam : undefined,
          });
        }
      } catch (err) {
        console.error('Error fetching game details:', err);
        setHistoryError(t('errorLoadingGame'));
      } finally {
        setHistoryLoading(false);
      }
    };
    fetchHistory();
  }, [gameId, isHistoryView, rounds]);

  // Built during render, not in an effect, so a duel's first frame already
  // shows its Victory/Defeat header instead of the solo stars and score.
  const liveMultiplayerInfo = useMemo<MultiplayerInfo | null>(() => {
    if (!isLiveMultiplayer || !playersParam) return null;
    try {
      const players = JSON.parse(playersParam);
      const duelEnd = liveDuelEnd;
      const liveHistory = parseLiveRoundHistory(rounds);
      const myId = liveMyIdParam ?? players.find((p: any) => p.id)?.id ?? '';
      const roundData = buildLiveRoundData(liveHistory);

      // Every current duelEnd carries a frozen roster. Prefer it over the
      // navigation-time roster, which may already have lost a disconnecting
      // player; keep the latter as a rolling-deploy fallback for old servers.
      const isTeam = !!(duelEnd?.team2v2 || duelEnd?.teamGame);
      const frozenRoster: any[] = Array.isArray(duelEnd?.players) ? duelEnd.players : [];
      const teamOf = (id: string): 'a' | 'b' | undefined => {
        const team = frozenRoster.find((p) => p.id === id)?.team;
        return team === 'a' || team === 'b' ? team : undefined;
      };
      const liveRosterById = new Map<string, any>(players.map((p: any) => [p.id, p]));
      const rosterSource: any[] = frozenRoster.length > 0
        ? [
            ...frozenRoster,
            ...players.filter((p: any) => !frozenRoster.some((f) => f.id === p.id)),
          ]
        : players;
      const myTeam = isTeam ? (teamOf(myId) ?? null) : null;

      return {
        // The duel:true trap — a team2v2 duelEnd must NEVER classify as
        // ranked_duel: that made Play Again requeue 1v1 RANKED and rendered
        // the end screen as you-vs-one-arbitrary-player.
        gameType: duelEnd?.team2v2
          ? '2v2'
          : duelEnd?.teamGame
            ? 'party'
            : duelEnd
              ? 'ranked_duel'
              : duelParam === 'true'
                ? 'ranked_duel'
                : 'party',
        players: rosterSource.map((p: any) => ({
          playerId: p.id,
          username: p.username,
          countryCode: p.countryCode,
          // teamGame duelEnd players carry score; the 2v2 shape doesn't —
          // backfill from the params roster.
          totalPoints: p.score ?? players.find((lp: any) => lp.id === p.id)?.score ?? 0,
          // 1v1 duels and ranked 2v2 carry oldElo/newElo; unrated team games
          // leave them out.
          elo: duelEnd && p.id === myId && (!isTeam || typeof duelEnd.oldElo === 'number')
            ? {
                before: duelEnd.oldElo,
                after: duelEnd.newElo,
                change: duelEnd.newElo - duelEnd.oldElo,
                // Placement: this result SEEDED the rating (entry 500 -> seed)
                // instead of transferring it. Absent on servers predating v2
                // placements, so read it as a strict boolean.
                placement: duelEnd.placement === true,
              }
            : undefined,
          team: isTeam ? teamOf(p.id) : undefined,
          accountId: p.accountId ?? liveRosterById.get(p.id)?.accountId ?? null,
          // Undefined means an older frozen payload omitted cosmetics. Null
          // is authoritative and must not fall through to the live roster.
          nameGlow: p.nameGlow !== undefined ? p.nameGlow : (liveRosterById.get(p.id)?.nameGlow ?? null),
          markerSkin: p.markerSkin !== undefined ? p.markerSkin : (liveRosterById.get(p.id)?.markerSkin ?? null),
        })),
        myId,
        isDuel: !!duelEnd && !isTeam,
        // Trust the server's per-recipient winner bool when present; a
        // fallback-derived team payload omits it for unresolved viewers —
        // derive from winningTeam vs myTeam at synthesis time instead (web
        // roundOverScreen's typeof check, ported).
        isWinner:
          typeof duelEnd?.winner === 'boolean'
            ? duelEnd.winner
            : isTeam
              ? !duelEnd?.draw && duelEnd?.winningTeam != null && duelEnd.winningTeam === myTeam
              : false,
        isDraw: duelEnd?.draw ?? false,
        roundData,
        timeElapsedMs: typeof duelEnd?.timeElapsed === 'number' ? duelEnd.timeElapsed : undefined,
        team2v2: !!duelEnd?.team2v2,
        teamGame: !!duelEnd?.teamGame,
        teamScoring: duelEnd?.teamScoring,
        winningTeam: isTeam ? (duelEnd.winningTeam ?? null) : undefined,
        teamScores: isTeam ? (duelEnd.teamScores ?? null) : undefined,
        myTeam,
        autoPaired: duelEnd?.autoPaired,
        teamHostId: duelEnd?.teamHostId ?? null,
      };
    } catch {
      return null;
    }
  }, [isLiveMultiplayer, playersParam, liveDuelEnd, rounds, liveMyIdParam, duelParam]);
  const multiplayerInfo = liveMultiplayerInfo ?? historyMultiplayerInfo;

  // Team pin coloring for the results map (embed `teams` prop): playerId →
  // 'a'|'b' from the FROZEN duelEnd roster (the server's end-of-game
  // snapshot), with the push-time params roster as backfill. Never derive
  // from the live store — the live roster shrinks as opponents hit Play
  // Again on the finished game, which on web stripped teammates of their
  // team and flipped their pins to enemy-green (the roster-freeze invariant).
  const resultsTeams = useMemo<Record<string, string> | null>(() => {
    const map: Record<string, string> = {};
    const collect = (roster: Array<{ id: string; team?: string }> | null | undefined) => {
      for (const p of roster ?? []) {
        if (map[p.id] == null && (p.team === 'a' || p.team === 'b')) map[p.id] = p.team;
      }
    };
    collect(liveDuelEnd?.players);
    try {
      collect(playersParam ? JSON.parse(playersParam) : null);
    } catch {}
    // History replays have no params roster — their teams ride the fetched
    // multiplayerInfo (pin ids there are accountIds, matching its playerId).
    collect(
      multiplayerInfo?.players.map((p) => ({ id: p.playerId, team: p.team })),
    );
    return Object.keys(map).length > 0 ? map : null;
  }, [playersParam, liveDuelEnd, multiplayerInfo]);

  // Parse extent [west, south, east, north] if provided
  const extent: [number, number, number, number] | null = useMemo(() => {
    if (!extentParam) return null;
    try {
      const parsed = JSON.parse(extentParam);
      if (Array.isArray(parsed) && parsed.length === 4) return parsed as [number, number, number, number];
    } catch {}
    return null;
  }, [extentParam]);
  const router = useRouter();
  const rootNavRef = useNavigationContainerRef();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const units = useSettingsStore((s) => s.units);
  const mapType = useSettingsStore((s) => s.mapType);
  const language = useSettingsStore((s) => s.language);
  const emotesEnabled = useSettingsStore((s) => s.multiplayerEmotesEnabled);
  const chatEnabled = useSettingsStore((s) => s.multiplayerChatEnabled);

  const isLandscape = width > height;

  // Web keeps the emote sender mounted through `state === 'end'` (home.js, flipped to
  // `rightSide`), so it stays usable on the summary. Mobile splits results into this
  // separate route, so we re-mount it here for LIVE multiplayer only — never for
  // singleplayer or history replays (no live game / WS room to send into). `sendEmote`
  // is WS-only (no in-game guard) and useWebSocket keeps the socket alive on /game/results.
  const showEmotes = isLiveMultiplayer && !isHistoryView && emotesEnabled && !mpDisableEmotes;
  const showChat = isLiveMultiplayer && !isHistoryView && chatEnabled && !mpDisableChat && mpChatEligible;

  const openInGoogleMaps = useCallback((lat: number, lng: number, panoId?: string) => {
    // Both pano AND viewpoint: pano takes precedence, Google falls back to the
    // viewpoint when the id is stale (see mobile/src/utils/streetViewUrl.ts).
    const url = streetViewUrl({ lat, lng, panoId });
    if (!url) return;
    haptics.light();
    Linking.openURL(url);
  }, []);

  const parsedRounds: RoundResult[] = useMemo(() => {
    if (historyData) return historyData.rounds;
    if (!rounds) return [];
    if (isLiveMultiplayer) {
      return transformLiveRounds(parseLiveRoundHistory(rounds), liveMyIdParam ?? '');
    }
    try {
      const parsed = JSON.parse(rounds) as RoundResult[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [rounds, historyData, isLiveMultiplayer, liveMyIdParam]);

  /**
   * Equipped glow by playerId, off the frozen end roster.
   *
   * The per-ROUND shapes (PlayerMapGuess, DuelOpponent, the team-best entries)
   * deliberately do not carry cosmetics — they are guess records, and widening
   * three interfaces to copy one string into each of them is how a roster ends
   * up with four disagreeing sources of truth. `multiplayerInfo.players` is
   * already THE roster for this screen (team, accountId, elo all come from it),
   * so the round views look the glow up there by id, same as everything else.
   */
  const glowById = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const p of multiplayerInfo?.players ?? []) m.set(p.playerId, p.nameGlow ?? null);
    return m;
  }, [multiplayerInfo?.players]);
  const glowOf = (playerId?: string | null) => (playerId ? glowById.get(playerId) ?? null : null);

  const markerSkinById = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const p of multiplayerInfo?.players ?? []) m.set(p.playerId, p.markerSkin ?? null);
    return m;
  }, [multiplayerInfo?.players]);
  const resultsViewerMarkerSkin = isHistoryView
    ? (historyViewerMarkerSkin !== undefined ? historyViewerMarkerSkin : myMarkerSkin)
    : (multiplayerInfo?.myId && markerSkinById.has(multiplayerInfo.myId)
      ? markerSkinById.get(multiplayerInfo.myId) ?? null
      : myMarkerSkin);

  // Web finalHistory shape for the results embed (components/ResultsMap.js): my
  // guess = guessLat/guessLong; players = opponents (which already exclude me).
  //
  // The embed is a WebView and cannot reach this component's canonical roster,
  // so both cosmetics consumed by ResultsMap must cross the bridge on each
  // opponent entry: nameGlow dresses the label; markerSkin selects the pin.
  const resultsRounds = useMemo(
    () =>
      parsedRounds.map((r) => ({
        lat: r.actualLat,
        long: r.actualLong,
        guessLat: r.guessLat,
        guessLong: r.guessLong,
        points: r.points,
        panoId: r.panoId,
        // Quiz rounds have no pano: the map popup drops Open in Maps.
        noPano: !usesPanorama(r.mode),
        players: (r.opponents ?? []).reduce(
          (acc, o) => {
            acc[o.playerId] = {
              lat: o.guessLat,
              long: o.guessLong,
              points: o.points,
              username: o.username,
              countryCode: o.countryCode,
              nameGlow: glowById.get(o.playerId) ?? null,
              markerSkin: markerSkinById.get(o.playerId) ?? null,
            };
            return acc;
          },
          {} as Record<
            string,
            {
              lat: number;
              long: number;
              points: number;
              username: string;
              countryCode?: string;
              nameGlow: string | null;
              markerSkin: string | null;
            }
          >,
        ),
      })),
    [parsedRounds, glowById, markerSkinById],
  );
  const score = historyData ? historyData.score : parseInt(totalScore ?? '0', 10);
  const resultMode = mode ?? historyMode;
  const isCountryGuesserResult = resultMode === 'countryGuesser' || resultMode === 'continentGuesser';
  const maxScore = parsedRounds.length * (isCountryGuesserResult ? 1000 : 5000);
  const percentage = maxScore > 0 ? (score / maxScore) * 100 : 0;
  const stars = useMemo(() => getStars(percentage), [percentage]);

  // Rate-us prompt: this screen mounts once per finished game, so mounting is
  // the completion signal. Happy-moment gating REMOVED Aug 23 (dialed-parity
  // ruling): every finished non-party game may ask, win or lose — the store
  // gates on install age (5 min) + 1 completed game, and the star split keeps
  // 1-4★ moods in-app so only 5★ intent ever reaches the store sheet.
  // NOTE: `rounds` the route param is the serialized round LIST, never a
  // count — derive counts from parsedRounds, not parseInt(rounds).
  const review = useReviewPrompt(!isHistoryView && !isPrivateParty);
  const totalXpEarned = useMemo(
    () => parsedRounds.reduce((sum, round) => sum + (round.xpEarned ?? 0), 0),
    [parsedRounds],
  );
  const showXpEarned = !!secret && totalXpEarned > 0 && !multiplayerInfo?.isDuel;

  const [activeRound, setActiveRound] = useState<number | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [collapsedContentHeight, setCollapsedContentHeight] = useState(0);
  const [selectedPlayer, setSelectedPlayer] = useState<string | null>(null);
  const [gameIdCopied, setGameIdCopied] = useState(false);
  const gameIdCopiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Report modal state (web reportModal.js parity)
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [reportReason, setReportReason] = useState<'inappropriate_username' | 'cheating' | 'other' | ''>('');
  const [reportDescription, setReportDescription] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  // Multi-select (web reportModal.js): team games can need several reports at
  // once — the co-cheating 2v2 duo is the core case — so the picker is
  // checkbox rows over everyone-except-self, teammate included.
  const [reportTargets, setReportTargets] = useState<string[]>([]);
  // Two-step flow (web): 2v2 opens on a who-are-you-reporting picker, then a
  // shared reason/description form; 1v1 (single candidate) skips the picker.
  const [reportStep, setReportStep] = useState<'pick' | 'form'>('pick');
  // Stays-open feedback (validation errors, partial failures) renders INLINE
  // in the card: RN <Modal> is its own native window, so root-level toasts
  // paint invisibly BEHIND its scrim while it's open. Toasts are only used on
  // paths that close the modal (web parity holds — same copy, same moments).
  const [reportFeedback, setReportFeedback] = useState<
    { type: 'success' | 'error'; text: string }[]
  >([]);

  // Animated panel height for smooth expand/collapse
  const panelAnim = useRef(new Animated.Value(0)).current; // 0 = collapsed, 1 = expanded

  // Score-graded celebration once the headline count-up lands. Normalize the
  // multi-round total to the per-guess 0–5000 scale (average per round) so it
  // maps onto the same intensity tiers as a single guess.
  useEffect(() => {
    if (score <= 0) return undefined;
    const timer = setTimeout(
      () => hapticForScore(score / Math.max(1, parsedRounds.length)),
      SCORE_COUNT_MS,
    );
    return () => clearTimeout(timer);
  }, [score]);

  // Star entrance. Sized for the most stars a result can show: a history
  // replay learns its score after mount, and the row only renders (and so
  // only starts its entrance) once the details have loaded. Opacity and
  // rotation are clamped below, so the back-out overshoot only scales the
  // star and never dims or swings it after it lands.
  const starAnims = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;
  const [starGlyphHeight, setStarGlyphHeight] = useState(0);

  useEffect(() => {
    if (historyLoading) return;
    starAnims.forEach((anim) => anim.setValue(0));
    Animated.parallel(
      starAnims.map((anim, i) =>
        Animated.timing(anim, {
          toValue: 1,
          duration: STAR_ENTRANCE_MS,
          delay: i * STAR_STAGGER_MS,
          easing: Easing.out(Easing.back(1.6)),
          useNativeDriver: true,
        }),
      ),
    ).start();
  }, [historyLoading]);

  // Round item slide-in animations
  const roundAnims = useRef(parsedRounds.map(() => new Animated.Value(0))).current;

  useEffect(() => {
    roundAnims.forEach((anim) => anim.setValue(0));
    Animated.stagger(
      100,
      roundAnims.map((anim) =>
        Animated.timing(anim, {
          toValue: 1,
          duration: 400,
          easing: (t: number) => 1 - Math.pow(1 - t, 3),
          useNativeDriver: true,
        }),
      ),
    ).start();
  }, []);

  const settlePanel = useCallback((expanding: boolean) => {
    setDetailsExpanded(expanding);
    Animated.spring(panelAnim, {
      toValue: expanding ? 1 : 0,
      friction: 12,
      tension: 65,
      useNativeDriver: false,
    }).start();
  }, [panelAnim]);

  const handleRoundPress = (index: number) => {
    setActiveRound((prev) => (prev === index ? null : index));
    if (!isLandscape) settlePanel(false);
  };

  const toggleDetails = useCallback(() => {
    haptics.light();
    settlePanel(!detailsExpanded);
  }, [detailsExpanded, settlePanel]);

  // Swipe on the sheet head (handle + summary) drags the panel with the
  // finger and snaps on release, so a user who swipes the handle instead of
  // tapping it still gets the toggle. Taps stay with the Pressables under it:
  // the responder only claims once the finger has moved, mostly vertically.
  // Created once, so it reads live values through refs.
  const detailsExpandedRef = useRef(detailsExpanded);
  detailsExpandedRef.current = detailsExpanded;
  const settlePanelRef = useRef(settlePanel);
  settlePanelRef.current = settlePanel;
  // Pixel distance between the two rest heights. The portrait layout writes
  // it each render so finger travel maps onto panelAnim's 0..1.
  const panelTravelRef = useRef(1);
  const dragStartRef = useRef(0);
  // Landscape has no sheet, so its header renders at the collapsed rest.
  const restAnim = useRef(new Animated.Value(0)).current;
  // Live panelAnim value. The head is measured for the collapsed height only
  // while the panel rests at 0: mid-spring or mid-drag its type and padding
  // sit between sizes, and a measurement taken then would move the very
  // target the spring is heading for.
  const panelProgressRef = useRef(0);
  useEffect(() => {
    const id = panelAnim.addListener(({ value }) => {
      panelProgressRef.current = value;
    });
    return () => panelAnim.removeListener(id);
  }, [panelAnim]);
  const panelPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dy) > 10 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderGrant: () => {
        panelAnim.stopAnimation((value: number) => {
          dragStartRef.current = value;
        });
      },
      onPanResponderMove: (_, g) => {
        const next = dragStartRef.current - g.dy / panelTravelRef.current;
        panelAnim.setValue(Math.min(1, Math.max(0, next)));
      },
      onPanResponderRelease: (_, g) => {
        // A flick wins; otherwise land on the nearer rest.
        const progress = dragStartRef.current - g.dy / panelTravelRef.current;
        const expand = g.vy < -0.3 ? true : g.vy > 0.3 ? false : progress > 0.5;
        if (expand !== detailsExpandedRef.current) haptics.light();
        settlePanelRef.current(expand);
      },
      onPanResponderTerminate: () => {
        settlePanelRef.current(detailsExpandedRef.current);
      },
    }),
  ).current;

  // One-shot latch for the SP play-again below: it dismisses then PUSHES on a
  // deferred beat, so a double-tap would queue two pushes and stack two fresh
  // game screens. The results screen unmounts right after, so the latch dies
  // with it.
  const spReplayFiredRef = useRef(false);
  // Public-multiplayer play-again latch. This screen now STAYS UP while the
  // interstitial runs (the stack swap to the queue comes after it), so the
  // button remains tappable for the ad's load beat: 'pending' swallows repeat
  // taps, 'cancelled' (Home/back meanwhile) stops the deferred re-queue.
  const mpReplayRef = useRef<'idle' | 'pending' | 'armed' | 'cancelled'>('idle');

  const handlePlayAgain = () => {
    // Click sound rides the SfxPressable this handler is wired to.
    haptics.medium();
    if (isLiveMultiplayer) {
      // Matchmade 2v2: an ACK, not a leave. The session must stay attached —
      // on consensus the server regroups the duo into a queue-bound staging
      // lobby (queueBoundDuo burst) and home.tsx's nav owner replaces this
      // screen with the queue. NO interstitial here (ruling, July 12): the ack
      // joins a consensus the TEAMMATE may already be waiting on, and the
      // regroup → queue → possible instant match would all play out behind a
      // covering ad. The 2v2 loop still monetizes via the pre-queue Find Match
      // ad in MultiplayerLobby, which is awaited BEFORE the queue join is sent.
      if (is2v2Game) {
        useMultiplayerStore.getState().sendPlayAgain2v2();
        return;
      }
      // Party host (B14): web parity (home.js backBtnPressed → resetGame for a
      // non-'waiting' host). Tell the server to reset the shared party back to
      // the lobby; do NOT navigate here — the host-gated effect dismisses this
      // route once state flips to 'waiting' (so the finished scene never flashes).
      if (isPartyHost) {
        useMultiplayerStore.getState().resetGame();
        return;
      }
      // Mirror web's backBtnPressed(true, type): leave the finished game, then
      // re-queue into the SAME public queue. Only public games (ranked duels +
      // unranked public multiplayer) have a queue to rejoin; private/party games
      // have none, so for those we just go home. (2v2 returned above — its
      // `duel:true` wire flag must never route it into the 1v1 ranked queue.)
      const isDuel = !!multiplayerInfo?.isDuel;
      const isPublic = publicParam === 'true' || isDuel; // duels are always public

      if (!isPublic) {
        useMultiplayerStore.getState().leaveGame();
        dismissAllSafe();
        return;
      }
      // Public: re-queue into the SAME queue with NO trip through home. This
      // screen stays up (the game screen beneath is unfocused, so its own
      // dismiss guards stay quiet) while the interstitial runs over it; then
      // home.tsx's re-queue effect (still the single owner of "→ /queue")
      // reads nextGameQueued/nextGameType, joins the queue, and swaps the
      // whole stack for the queue in one reset (resetRootStackTo, which
      // targets the app stack one level under expo-router's '__root' slot;
      // its first cut checked the container root and never fired). Arm it
      // only AFTER the interstitial is dismissed, so we don't re-enter the
      // queue (and get matched) behind the ad. leaveGame() goes out NOW,
      // while the socket is provably up; reset() clears nextGameQueued, so
      // the arm must follow it, never precede it.
      if (mpReplayRef.current !== 'idle') return;
      mpReplayRef.current = 'pending';
      useMultiplayerStore.getState().leaveGame();
      runGameInterstitial(isDuel ? 'rankedDuel' : 'unrankedDuel').then(() => {
        if (mpReplayRef.current !== 'pending') return; // Home/back won meanwhile
        mpReplayRef.current = 'armed';
        const { connected } = useMultiplayerStore.getState();
        useMultiplayerStore.setState({
          nextGameQueued: true,
          nextGameType: isDuel ? 'ranked' : 'unranked',
        });
        // Socket down: the owner effect waits for the reconnect, and a
        // finished results screen must not wait with it. Take the old road
        // home; the effect pushes the queue from there once connected.
        if (!connected) dismissAllSafe();
      });
      return;
    }
    // Play Again restarts the SAME singleplayer game the player just finished —
    // preserving the map they chose (world, a country, or a community map)
    // instead of resetting to the world map. Country-guesser modes always run on
    // map 'all' (the submode drives them). Singleplayer is ad-eligible in every
    // case, so the interstitial gating is unchanged.
    if (spReplayFiredRef.current) return;
    spReplayFiredRef.current = true;
    maybeShowGameInterstitial('singleplayer');
    const replayMap = isCountryGuesserResult ? 'all' : (mapParam || 'all');
    const replayParams = {
      id: 'singleplayer',
      map: replayMap,
      ...(replayMap !== 'all' && mapNameParam ? { mapName: mapNameParam } : {}),
      // Same carry-through as map/mapName: Play Again keeps the SV mode the
      // player just finished with (No Move / NMPZ), not a reset to Moving.
      ...(svModeParam ? { svMode: svModeParam } : {}),
      rounds: isCountryGuesserResult ? '10' : '5',
      time: '60',
      mode: mode || 'world',
    };
    // ONE RESET swaps [tabs, finished game, results] for [tabs, fresh game]:
    // the old game (and its 2-3 live WebViews) unmounts in the same commit the
    // new one mounts, and home never paints in between. Never a plain
    // replace: that swaps out only THIS results route, leaving the finished
    // game screen mounted underneath — each Play Again stacked another one
    // (the "hot phone after a couple of games" report). dangerouslySingular
    // cannot save the replace either: expo-router 6's Stack applies
    // filterSingular only to PUSH/NAVIGATE actions (StackClient.js), so on
    // REPLACE it is silently ignored. Safe for SP: no unmount path calls
    // leaveGame, the removal guard passes unfocused removals through, and the location pool
    // is module-level.
    if (resetRootStackTo(rootNavRef, 'game/[id]', replayParams)) return;
    // Fallback (stack not in the expected shape): DISMISS-THEN-PUSH.
    // dismissAllSafe pops to [tabs]; the push must ride a macrotask because
    // dismissAll is queue-drained, not synchronous — same two-beat shape as
    // home.tsx's fallback for the results->queue handoff.
    dismissAllSafe();
    setTimeout(() => {
      router.push({ pathname: '/game/[id]', params: replayParams });
    }, 0);
  };

  // Party play-again (B14): once the host's resetGame lands and the server flips
  // the shared game back to 'waiting', game/[id] underneath has already swapped
  // to the MultiplayerLobby (TransitionCurtain masks it). Pop THIS results route
  // (one level — never dismissAllSafe, which would go home) so the 300ms 'fade'
  // crossfades results→lobby on the shared backdrop. Ref-guarded against double
  // dismiss. Every member, not only the host: a member left on this screen
  // sees none of the lobby or the next game under it, and the only exit
  // offered is to leave the party. A member who missed 'waiting' (the game
  // already runs again) is popped too.
  //
  // The SAME mechanic serves the 2v2 "Back" (teamDuelBack): the server restages
  // us in a fresh 'waiting' staging lobby, [id].tsx beneath re-renders as the
  // lobby, and this pops results off it. NOT gated on the queueBoundDuo burst —
  // that path wipes gameData instead of flipping it to 'waiting', and home's
  // nav owner handles its navigation (dismissAll + push /queue).
  const partyLobbyDismissed = useRef(false);
  useEffect(() => {
    if (!isPrivateParty && !is2v2Game) return;
    const saved = resultIdentity.current;
    const changed = !!mpRoomId && (mpRoomId !== saved.room || mpRunId !== saved.run || mpMode !== saved.mode);
    const movedOn = isPrivateParty ? !!mpState && (mpState !== 'end' || changed) : mpState === 'waiting';
    if (movedOn && !partyLobbyDismissed.current) {
      partyLobbyDismissed.current = true;
      router.canGoBack() ? router.back() : dismissAllSafe();
    }
  }, [isPrivateParty, is2v2Game, mpState, mpRoomId, mpRunId, mpMode, router]);

  // 2v2 Back → fresh staging lobby. Send-only: the lobby snapshot drives the
  // dismissal above (dead-game senders get restaged too — never a dead click).
  const handle2v2Back = useCallback(() => {
    // Click sound rides the SfxPressable this handler is wired to.
    haptics.medium();
    useMultiplayerStore.getState().sendTeamDuelBack();
  }, []);

  const handleGoHome = useCallback(() => {
    // A Play Again already in flight (its interstitial loading, or its
    // re-queue armed but not yet swapped in): the player changed their mind.
    // Stop the deferred arm and disarm home.tsx's re-queue effect, or a
    // reconnect minutes later would drop them into a queue from home.
    if (mpReplayRef.current !== 'idle') {
      mpReplayRef.current = 'cancelled';
      useMultiplayerStore.setState({ nextGameQueued: false, nextGameType: null });
    }
    // No haptic here: the back button taps fire it via the shared BackButton, and
    // the standalone Home CTA fires it inline — keeping it out avoids a double buzz.
    //
    // Confirm only when leaving could affect another party member.
    if (isLiveMultiplayer && isPrivateParty) {
      const party = useMultiplayerStore.getState().gameData;
      if (party && !(party.state === 'end' && party.players?.length === 1)) {
        Alert.alert(
          t('areYouSure'),
          isPartyHost
            ? t('disbandPartyWarning')
            : t('leavePartyWarning'),
          [
            { text: t('cancel'), style: 'cancel' },
            {
              text: isPartyHost
                ? t('disbandParty')
                : t('leaveParty'),
              style: 'destructive',
              onPress: () => {
                // A host reset can dismiss results while this alert is open.
                const live = useMultiplayerStore.getState().gameData;
                if (!live || live.gameId !== party.gameId || live.runId !== party.runId
                  || live.state !== 'end' || live.host !== isPartyHost) return;
                useMultiplayerStore.getState().leaveGame();
                dismissAllSafe();
              },
            },
          ],
        );
        return;
      }
    }
    if (isLiveMultiplayer) {
      // Tell the SERVER we're leaving — not just reset() local state. Web parity:
      // backBtnPressed (home.js) sends `{type:'leaveGame'}` here. When a game ends
      // naturally the server keeps it in 'end' state (lingering ~2h) and KEEPS our
      // player.gameId pointing at it — it never auto-frees us. Every "start a game"
      // handler (publicDuel / unrankedDuel / createPrivateGame / joinPrivateGame) is
      // gated on `!player.gameId`, so until the server hears `leaveGame` it silently
      // drops every re-queue. The socket stays open (we still receive `t`/state), so
      // the client looks connected while none of its inputs take effect — the exact
      // "finished a game, now multiplayer is dead until I force-restart" bug. A bare
      // reset() only cleared local state and left the server-side gameId stuck.
      // leaveGame() sends `{type:'leaveGame'}` then runs reset(), so the local teardown
      // is unchanged; we just no longer skip telling the server. (No-op server-side if
      // the game is already gone — the handler guards on games.has(player.gameId).)
      useMultiplayerStore.getState().leaveGame();
    }
    dismissAllSafe();
  }, [isLiveMultiplayer, isPrivateParty, isPartyHost]);
  const handleBackPress = useCallback(() => {
    if (isHistoryView) {
      if (closeQuizLayer.current?.()) return;
      router.back();
      return;
    }
    handleGoHome();
  }, [isHistoryView, router, handleGoHome]);

  // Android hardware-back / edge-swipe MUST exit to home (or pop, in history view),
  // exactly like the visible X button. Without this, the system back pops only this
  // results route and drops the player onto the finished game/[id] screen that's
  // still mounted underneath — frozen on its final answer reveal / between-rounds
  // leaderboard / full-screen map ("the glitched game page"). Returning true swallows
  // the default one-level pop so that ghost screen is never exposed. Android-only API;
  // a no-op subscription on iOS.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBackPress();
      return true;
    });
    return () => sub.remove();
  }, [handleBackPress]);

  const handleCopyGameId = useCallback(async () => {
    if (!gameId) return;
    haptics.light();
    await Clipboard.setStringAsync(gameId);
    haptics.success();
    setGameIdCopied(true);
    if (gameIdCopiedTimer.current) clearTimeout(gameIdCopiedTimer.current);
    gameIdCopiedTimer.current = setTimeout(() => {
      setGameIdCopied(false);
      gameIdCopiedTimer.current = null;
    }, 1600);
  }, [gameId]);

  useEffect(() => {
    return () => {
      if (gameIdCopiedTimer.current) clearTimeout(gameIdCopiedTimer.current);
    };
  }, []);

  // ── Helper: find my ELO data for duel header ─────────────
  const myEloData = useMemo(() => {
    if (!multiplayerInfo?.isDuel && !multiplayerInfo?.team2v2) return null;
    const me = multiplayerInfo.players.find(p => p.playerId === multiplayerInfo.myId);
    return me?.elo ?? null;
  }, [multiplayerInfo]);
  const isPlacementResult = multiplayerInfo?.isDuel && myEloData?.placement === true;
  const showStampReceipt = !isPlacementResult && (isHistoryView
    ? (historyStamps?.total ?? 0) > 0
    : stampsPending || (stampsReceipt?.total ?? 0) > 0);

  // ── Helper: find my rank for multiplayer header ──────────
  const myRank = useMemo(() => {
    if (!multiplayerInfo || multiplayerInfo.isDuel) return null;
    const sorted = [...multiplayerInfo.players].sort((a, b) => b.totalPoints - a.totalPoints);
    const idx = sorted.findIndex(p => p.playerId === multiplayerInfo.myId);
    return idx >= 0 ? { rank: idx + 1, total: sorted.length } : null;
  }, [multiplayerInfo]);

  const playerStreaks = useMemo(() => {
    const streaks: Record<string, number> = {};
    if (!multiplayerInfo) return streaks;

    multiplayerInfo.players.forEach((player) => {
      const roundsForPlayer = multiplayerInfo.roundData[player.playerId] ?? [];
      let best = 0;
      let current = 0;
      roundsForPlayer.forEach((round) => {
        if (round.points > 0) {
          current += 1;
          best = Math.max(best, current);
        } else {
          current = 0;
        }
      });
      streaks[player.playerId] = best;
    });

    return streaks;
  }, [multiplayerInfo]);


  // Everyone-except-self, derived ONCE for the report button preselect, the
  // picker rows, and the submit loop — the `anon:${idx}` synthetic row ids
  // (account-less guests/bots have playerId null in history data) are only
  // meaningful while all three read the same array in the same order.
  const reportableOthers = useMemo(
    () => multiplayerInfo?.players.filter((p) => p.playerId !== multiplayerInfo.myId) ?? [],
    [multiplayerInfo],
  );
  const reportRowId = (p: PlayerInfo, idx: number) => p.playerId ?? `anon:${idx}`;
  // Resolve a picker rowId back to its player (anon rows carry their index).
  const reportTargetOf = (rowId: string): PlayerInfo | undefined =>
    rowId.startsWith('anon:')
      ? reportableOthers[Number(rowId.slice(5))]
      : reportableOthers.find((p) => p.playerId === rowId);
  // Web picker rows tag each candidate's allegiance (Your Team / Enemy Team) —
  // matchmade 2v2 only, where the picker exists.
  const reportRelationshipOf = (p: PlayerInfo): string | null =>
    multiplayerInfo?.team2v2 && p.team && multiplayerInfo.myTeam
      ? p.team === multiplayerInfo.myTeam
        ? t('yourTeam')
        : t('enemyTeam')
      : null;

  // Report feedback rides the toast stack (web react-toastify parity), not
  // native alerts — fallbacks carry web's exact copy.
  const reportToast = (
    toastType: 'success' | 'error',
    key: string,
    message: string,
    vars?: Record<string, string | number>,
  ) => useMultiplayerStore.getState().pushToast({ key, toastType, message, vars });

  const closeReportModal = () => {
    setReportModalVisible(false);
    setReportReason('');
    setReportDescription('');
    setReportTargets([]);
    setReportStep('pick');
    setReportFeedback([]);
  };
  const openReportModal = () => {
    const multi = reportableOthers.length > 1;
    // Single candidate (1v1) → web's reportedUser path: skip the picker,
    // preselect. Multi (2v2) → picker step, nothing preselected.
    setReportTargets(multi || reportableOthers.length === 0 ? [] : [reportRowId(reportableOthers[0], 0)]);
    setReportStep(multi ? 'pick' : 'form');
    setReportModalVisible(true);
  };
  // Web caps the description at 100 words at INPUT time (typing past the cap
  // is refused), so submit only ever validates the 5-word floor.
  const handleReportDescriptionChange = (value: string) => {
    const words = value.trim().split(/\s+/).filter(Boolean);
    if (words.length <= 100) setReportDescription(value);
  };

  // ── Report submit handler ─────────────────────────────
  // One POST per selected target (web reportModal.js), attempted independently.
  // Account-less selections (bots/guests) are never sent — the submit fakes
  // success for them so bots stay indistinguishable from real opponents.
  const handleSubmitReport = async () => {
    if (!reportReason || reportTargets.length === 0) return;
    setReportFeedback([]);
    const words = reportDescription.trim().split(/\s+/).filter(Boolean);
    if (words.length < 5) {
      // Inline, not a toast — the modal stays open and would occlude one.
      setReportFeedback([{
        type: 'error',
        text: t('reportNeedMoreDetail'),
      }]);
      return;
    }
    const secret = useAuthStore.getState().secret;
    if (!secret) return;
    const realTargets = reportTargets
      .map(reportTargetOf)
      .filter((p): p is PlayerInfo => !!p?.accountId);
    if (realTargets.length === 0) {
      reportToast('success', 'reportSubmittedToast', 'Report submitted successfully. Our moderators will review it.');
      closeReportModal();
      return;
    }
    setReportSubmitting(true);
    try {
      // Outcomes tracked per target: the success toast must never fire for a
      // report that was never filed. Server error messages ride through to
      // the feedback line (web surfaces errorData.message the same way).
      const failures: { name: string; message: string }[] = [];
      const succeeded = new Set<string>();
      for (const target of realTargets) {
        try {
          await api.submitReport(
            secret,
            reportReason as any,
            reportDescription.trim(),
            gameId!,
            multiplayerInfo!.gameType,
            target.accountId!,
          );
          succeeded.add(target.playerId);
        } catch (err) {
          console.log('Error submitting report for', target.username, err);
          failures.push({
            name: target.username || t('player'),
            message:
              err instanceof Error && err.message
                ? err.message
                : t('reportSubmitFailed'),
          });
        }
      }
      if (failures.length === 0) {
        reportToast('success', 'reportSubmittedToast', 'Report submitted successfully. Our moderators will review it.');
        closeReportModal();
        return;
      }
      // At least one report did NOT land: keep the modal open with
      // reason/description intact for a retry — feedback rendered INLINE
      // (root toasts are invisible under the open modal). Landed targets are
      // deselected so the retry only resends the failures (re-send 409s).
      const feedback: { type: 'success' | 'error'; text: string }[] = [];
      if (succeeded.size > 0) {
        const names = realTargets
          .filter((p) => succeeded.has(p.playerId))
          .map((p) => p.username || t('player'))
          .join(', ');
        feedback.push({
          type: 'success',
          text: t('reportSubmittedFor', { names }),
        });
        setReportTargets((prev) => prev.filter((id) => !succeeded.has(id)));
      }
      for (const f of failures) {
        feedback.push({
          type: 'error',
          text: realTargets.length > 1 ? `${f.name}: ${f.message}` : f.message,
        });
      }
      setReportFeedback(feedback);
    } finally {
      setReportSubmitting(false);
    }
  };

  // ── History loading / error states ────────────────────────
  if (historyLoading) {
    return (
      <View style={[styles.root, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color="#4CAF50" />
        <Text style={{ color: 'rgba(255,255,255,0.7)', marginTop: 16, fontFamily: 'Lexend' }}>
          {t('loadingGameDetails')}
        </Text>
      </View>
    );
  }
  if (historyError) {
    return (
      <View style={[styles.root, { justifyContent: 'center', alignItems: 'center' }]}>
        <Text style={{ color: '#F44336', fontSize: 16, fontFamily: 'Lexend' }}>{historyError}</Text>
        <Pressable onPress={() => router.back()} style={{ marginTop: 16 }}>
          <Text style={{ color: '#4CAF50', fontFamily: 'Lexend-SemiBold' }}>{t('back')}</Text>
        </Pressable>
      </View>
    );
  }
  if (quizHistory) {
    // Keep the embedded globe out of the Street View results startup path.
    const QuizWebView = require('../../src/components/quiz/QuizWebView').default as typeof import('../../src/components/quiz/QuizWebView').default;
    return (
      <View style={styles.root}>
        <QuizWebView party={quizHistory} closeLayerRef={closeQuizLayer} onPartyIntent={() => {}} onExit={handleBackPress} />
        <BackButton style={{ position: 'absolute', top: insets.top + 8, left: insets.left + 12 }} onPress={handleBackPress} />
      </View>
    );
  }
  // Forfeit-before-round-1 games legitimately save with zero rounds (ELO/W-L
  // must persist, the in-flight round is dropped by design). Rendering the
  // normal screen shows "0 out of 0" over an empty round list — show the same
  // message web's history view does instead.
  if (historyData && historyData.rounds.length === 0) {
    return (
      <View style={[styles.root, { justifyContent: 'center', alignItems: 'center' }]}>
        <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 16, fontFamily: 'Lexend', textAlign: 'center', paddingHorizontal: 32 }}>
          {t('noRoundsPlayed')}
        </Text>
        <Pressable onPress={() => router.back()} style={{ marginTop: 16 }}>
          <Text style={{ color: '#4CAF50', fontFamily: 'Lexend-SemiBold' }}>{t('backToHistory')}</Text>
        </Pressable>
      </View>
    );
  }

  // ── Sidebar header (stars + score + buttons) ───────────────
  // `progress` is the sheet's open amount (0 collapsed rest, 1 expanded).
  // Every compact/expanded difference in here is an interpolation on it, so
  // the type and padding shrink WITH the panel instead of snapping when the
  // expanded flag flips. Landscape passes a constant 0.
  const renderHeader = (progress: Animated.Value) => {
    const lerp = (from: number, to: number) =>
      progress.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
    return (
    <Animated.View
      style={[
        styles.header,
        { paddingTop: lerp(spacing.lg, spacing.sm), paddingBottom: lerp(spacing.md, spacing.sm) },
      ]}
    >
      {/* Placement gets a plain onboarding result. Later duels keep the usual
          Victory/Defeat/Draw title and rating change. */}
      {multiplayerInfo?.isDuel || multiplayerInfo?.team2v2 || multiplayerInfo?.teamGame ? (
        <>
          <Animated.Text style={[
            styles.duelTitle,
            { fontSize: lerp(styles.duelTitle.fontSize, 24) },
            {
              color: isPlacementResult
                ? colors.white
                : multiplayerInfo.isDraw
                  ? '#FFC107'
                  : multiplayerInfo.isWinner
                    ? '#4CAF50'
                    : '#F44336',
            },
          ]}>
            {isPlacementResult
              ? t('placementCompleteTitle')
              : t(multiplayerInfo.isDraw ? 'draw' : multiplayerInfo.isWinner ? 'victory' : 'defeat')}
          </Animated.Text>
          {/* teamGame: cumulative scoreline (Team 1 pts — pts Team 2, crown on
              the winner). 2v2 deliberately has NO scoreline (HP already hit 0). */}
          {multiplayerInfo.teamGame && multiplayerInfo.teamScores && (
            <TeamScoreline
              scores={multiplayerInfo.teamScores}
              crownTeam={multiplayerInfo.winningTeam ?? null}
              myTeam={multiplayerInfo.myTeam ?? null}
            />
          )}
          {(multiplayerInfo.isDuel || multiplayerInfo.team2v2) && myEloData && typeof myEloData.before === 'number' && typeof myEloData.after === 'number' && (
            <EloChangeDisplay
              oldElo={myEloData.before}
              newElo={myEloData.after}
              winner={multiplayerInfo.isWinner}
              draw={multiplayerInfo.isDraw}
              placement={myEloData.placement}
              // Server-computed league beats the local cutoff table. The ws
              // `elo` message stamps it into authStore right before this
              // screen mounts, so it is the freshest tier we have. It is the
              // 1v1 league, so ranked 2v2 resolves its own from the table.
              serverLeague={multiplayerInfo.team2v2 ? undefined : myLeague}
              label={multiplayerInfo.team2v2 ? t('elo2v2Rating') : undefined}
            />
          )}
          {/* Stamps receipt. Hidden during placement so the first ranked result
              stays focused; the authoritative balance still updates normally.
              LIVE from the store, NOT from the frozen route
              params: it lands on its own ws message a beat after duelEnd (the
              grants sit behind the game save), which is usually after this
              screen has already been pushed. `pending` reserves its height
              from the moment the server says one is coming, so the fill is a
              fade rather than a shove on the buttons below.

              HISTORY replays read the same shape off api/gameDetails, which
              rebuilds it from the stamps ledger. This used to render nothing at
              all there — "the game paid me and opening it later shows no sign
              of it" — on the reasoning that the saved doc carries no ledger
              rows, which was true of the GAME doc and beside the point: the
              ledger itself is permanent and keyed by game. `pending` is a live
              concept only; a history receipt is either already here or was
              never paid. */}
          {showStampReceipt && (
            <StampsEarnedDisplay
              total={isHistoryView ? historyStamps?.total : stampsReceipt?.total}
              lines={isHistoryView ? historyStamps?.lines : stampsReceipt?.lines}
              pending={!isHistoryView && stampsPending}
            />
          )}
        </>
      ) : (
        <>
          {/* Stars (singleplayer + multiplayer non-duel) */}
          <Animated.View style={[styles.starsRow, { marginBottom: lerp(spacing.sm, 4) }]}>
            {stars.map((starColor, i) => (
              <Animated.View
                key={i}
                style={{
                  transform: [
                    { scale: starAnims[i] },
                    {
                      rotate: starAnims[i].interpolate({
                        inputRange: [0, 1],
                        outputRange: ['-120deg', '0deg'],
                        extrapolate: 'clamp',
                      }),
                    },
                  ],
                  opacity: starAnims[i].interpolate({
                    inputRange: [0, 0.5],
                    outputRange: [0, 1],
                    extrapolate: 'clamp',
                  }),
                }}
              >
                {/* Expo's icon ref cannot accept JS-driven setNativeProps.
                    Resize a separate view so the native entrance above keeps
                    its own driver. Match layout size as well as painted size
                    to preserve the row gaps and the font's natural height. */}
                <Animated.View
                  style={{
                    width: lerp(34, 26),
                    height: starGlyphHeight > 0
                      ? lerp(starGlyphHeight, starGlyphHeight * 26 / 34)
                      : undefined,
                    alignItems: 'center',
                    justifyContent: 'center',
                    transform: [{ scale: lerp(1, 26 / 34) }],
                  }}
                >
                  <View
                    style={{ width: 34, height: starGlyphHeight || undefined }}
                  >
                    <Ionicons
                      name="star"
                      size={34}
                      color={starColor}
                      onLayout={i === 0 ? ({ nativeEvent }) => {
                        // Measure the loaded glyph, then keep its layout height
                        // independent of the shrinking animated wrapper.
                        if (nativeEvent.layout.height > 0) setStarGlyphHeight(nativeEvent.layout.height);
                      } : undefined}
                      style={{
                        textShadowColor: starColor,
                        textShadowOffset: { width: 0, height: 0 },
                        textShadowRadius: 8,
                      }}
                    />
                  </View>
                </Animated.View>
              </Animated.View>
            ))}
          </Animated.View>
          {showXpEarned && (
            <Animated.View
              style={[
                styles.headerXpBadge,
                { top: lerp(spacing.lg, spacing.sm), right: lerp(spacing.lg, spacing.md) },
              ]}
            >
              <XpEarnedText target={totalXpEarned} style={styles.totalXpBadgeText} />
            </Animated.View>
          )}
          {/* Multiplayer rank */}
          {myRank && (
            <Animated.Text style={[styles.rankText, { fontSize: lerp(styles.rankText.fontSize, 14) }]}>
              {t('rankOfTotalSlash', { rank: myRank.rank, total: myRank.total })}
            </Animated.Text>
          )}
        </>
      )}

      {/* Score — singleplayer + FFA multiplayer only. Web's duel header shows
          just title + ELO + time; team ends show verdict (+ teamGame
          scoreline) — no personal "out of N points" in any of them. */}
      {!multiplayerInfo?.isDuel && !multiplayerInfo?.team2v2 && !multiplayerInfo?.teamGame && (
        <>
          <ScoreCountText
            target={score}
            style={[styles.scoreValue, { fontSize: lerp(styles.scoreValue.fontSize, 30) }]}
          />
          <Animated.Text
            style={[
              styles.scoreSubtitle,
              { fontSize: lerp(fontSizes.sm, 11), marginBottom: lerp(spacing.md, 4) },
            ]}
          >
            {t('outOfPoints', { maxScore: maxScore.toLocaleString() })}
          </Animated.Text>
        </>
      )}

      {/* Action buttons */}
      <View style={[
        styles.headerButtons,
        showStampReceipt && styles.headerButtonsAfterStamps,
        isPlacementResult && !isHistoryView && styles.placementHeaderButtons,
      ]}>
        {isPlacementResult && !isHistoryView && (is2v2Game || isPartyHost || !isPrivateParty) && (
          <Pressable
            onPress={handlePlayAgain}
            style={({ pressed }) => [
              styles.placementReplayPressable,
              pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] },
            ]}
          >
            <LinearGradient
              colors={['#4CAF50', '#45a049']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[styles.actionBtnPrimary, styles.placementReplayButton]}
            >
              <Ionicons name="trending-up" size={18} color={colors.white} />
              <Text style={[styles.actionBtnPrimaryText, styles.placementReplayText]}>
                {t('startDueling')}
              </Text>
            </LinearGradient>
          </Pressable>
        )}
        {!isLandscape && (
          <Pressable
            onPress={toggleDetails}
            style={({ pressed }) => [
              styles.detailsToggleBtn,
              pressed && { opacity: 0.8 },
            ]}
          >
            <Text style={styles.detailsToggleBtnText}>
              {t(detailsExpanded ? 'hideDetails' : 'viewDetails')}
            </Text>
            <Ionicons
              name={detailsExpanded ? 'chevron-down' : 'chevron-up'}
              size={16}
              color={colors.white}
            />
          </Pressable>
        )}
        {isHistoryView ? (
          <Pressable
            onPress={() => {
              haptics.light();
              router.back();
            }}
            style={({ pressed }) => [pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] }]}
          >
            <LinearGradient
              colors={['#4CAF50', '#45a049']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.actionBtnPrimary}
            >
              <Ionicons name="close" size={16} color={colors.white} />
              <Text style={styles.actionBtnPrimaryText}>{t('back')}</Text>
            </LinearGradient>
          </Pressable>
        ) : (
          <>
            {/* Primary action hidden for private-party NON-hosts (web parity:
                only the host restarts a party — a member "Play Again" would
                leaveGame and eject them). They still exit via the back
                button, which carries the leave confirm. */}
            {!isPlacementResult && (is2v2Game || isPartyHost || !isPrivateParty) && (
            <Pressable
              onPress={handlePlayAgain}
              disabled={is2v2Game && selfAcked2v2}
              style={({ pressed }) => [pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] }]}
            >
              <LinearGradient
                colors={['#4CAF50', '#45a049']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[styles.actionBtnPrimary, is2v2Game && selfAcked2v2 && { opacity: 0.6 }]}
              >
                <Ionicons name="refresh" size={16} color={colors.white} />
                <Text style={styles.actionBtnPrimaryText}>
                  {/* 2v2 duo consensus shows "(1/2)"; a solo survivor's requeue
                      is instant, so the counter would be noise. */}
                  {is2v2Game && !soloRequeue2v2
                    ? `${t('playAgain')} (${pa2v2Acked}/${pa2v2Needed})`
                    : isPartyHost
                      ? t('backToLobby')
                      : t('playAgain')}
                </Text>
              </LinearGradient>
            </Pressable>
            )}
            {/* 2v2 Back-to-lobby — mirrors web's end card: Play Again +
                conditional Back ONLY (header back arrow = straight home; no
                third Home button — the commented-out one below stays dead). */}
            {show2v2Back && (
              <Pressable
                onPress={handle2v2Back}
                style={({ pressed }) => [
                  styles.actionBtnSecondary,
                  pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] },
                ]}
              >
                <Text style={styles.actionBtnSecondaryText}>{t('backToLobby')}</Text>
              </Pressable>
            )}
            {/* <Pressable
              onPress={handleGoHome}
              style={({ pressed }) => [
                styles.actionBtnSecondary,
                pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] },
              ]}
            >
              <Text style={styles.actionBtnSecondaryText}>Home</Text>
            </Pressable> */}
          </>
        )}

      </View>

      {/* Game ID + Report row */}
      {gameId && isHistoryView && (
        <View style={styles.gameMetaRow}>
          <Pressable
            onPress={handleCopyGameId}
            style={styles.gameIdBtn}
          >
            <Text style={styles.gameIdText}>{t('gameIdShort', { id: gameId.slice(0, 8) })}</Text>
            <Ionicons
              name={gameIdCopied ? 'checkmark' : 'copy-outline'}
              size={12}
              color={gameIdCopied ? '#4CAF50' : 'rgba(255,255,255,0.5)'}
            />
          </Pressable>
          {/* Matchmade games only (web parity): cumulative team parties stay
              report-free by ruling — the UI omission IS the enforcement. */}
          {multiplayerInfo && (multiplayerInfo.isDuel || multiplayerInfo.team2v2)
            && reportableOthers.length > 0 && (
            <Pressable onPress={openReportModal} style={styles.reportBtn}>
              <Ionicons name="flag-outline" size={14} color="#F44336" />
              <Text style={styles.reportBtnText}>{t('report')}</Text>
            </Pressable>
          )}
        </View>
      )}
    </Animated.View>
    );
  };

  // ── Final Scores leaderboard (multiplayer non-1v1) ─────────
  // Mirrors web renderLeaderboard: every player, click to expand a per-round
  // drill-down. Team modes GROUP the rows by team (Your Team / Enemy Team for
  // 2v2, Team 1 / Team 2 for cumulative parties) while keeping GLOBAL rank
  // numbers + trophies (binding ruling: never per-team ranks). Null myTeam (a
  // viewer whose side couldn't be resolved) falls back to a flat global list
  // rather than guessing sides.
  const renderLeaderboard = () => {
    // Web parity: no rounds → no leaderboard (an all-zero list helps no one).
    if (!multiplayerInfo || multiplayerInfo.isDuel || parsedRounds.length === 0) return null;
    const info = multiplayerInfo;
    const isTeam = !!(info.team2v2 || info.teamGame);
    const myTeam = info.myTeam;
    const trophyColors = ['#FFD700', '#C0C0C0', '#CD7F32'];

    // 2v2's roster "score" is shared team HP, not points — a leaderboard of HP
    // is nonsense, so (like web) sum each player's OWN round points instead.
    // teamGame/FFA rosters already carry real accumulated points.
    const totalOf = (p: PlayerInfo) =>
      info.team2v2
        ? (info.roundData[p.playerId]?.reduce((s, r) => s + (r.points ?? 0), 0) ?? 0)
        : p.totalPoints;

    // One global sort → global rank + trophies, shared by flat and grouped layouts.
    const ranked = info.players
      .map((p) => ({ player: p, total: totalOf(p) }))
      .sort((a, b) => b.total - a.total);
    const rankOf = new Map(ranked.map((r, i) => [r.player.playerId, i]));

    const renderRow = ({ player, total }: { player: PlayerInfo; total: number }) => {
      const rank = rankOf.get(player.playerId) ?? 0;
      const isMe = player.playerId === info.myId;
      const isSelected = selectedPlayer === player.playerId;
      const playerRounds = info.roundData[player.playerId];
      return (
        <React.Fragment key={player.playerId}>
          <Pressable
            onPress={() => setSelectedPlayer(isSelected ? null : player.playerId)}
            style={[styles.roundItem, isMe && { backgroundColor: 'rgba(76, 175, 80, 0.15)' }]}
          >
            <View style={styles.roundItemHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0 }}>
                {rank < 3 && <Ionicons name="trophy" size={16} color={trophyColors[rank]} />}
                {/* RANK IS A SIBLING, NOT PART OF THE NAME. This used to render
                    t('leaderboardPlayerRank') — "#3 Bob" as ONE translated
                    string — which put the whole thing inside <PlayerName>'s
                    <Text>, so an equipped glow would halo the rank number too.
                    Split out using the EXISTING `rankN` key (PlayerList already
                    uses it), so no new locale string is needed and
                    `leaderboardPlayerRank` stays intact for its other callers. */}
                <Text style={[styles.roundNumber, isMe && { color: '#4CAF50' }]}>
                  {t('rankN', { rank: rank + 1 })}
                </Text>
                <PlayerName
                  name={player.username}
                  countryCode={player.countryCode}
                  flagSize={14}
                  gap={8}
                  textStyle={[styles.roundNumber, isMe && { color: '#4CAF50' }]}
                  glow={player.nameGlow}
                >
                  {isMe && <Text style={styles.teamBestYou}>({t('you')})</Text>}
                </PlayerName>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.roundPts, { color: getPointsColor(total) }]}>
                  {t('ptsCount', { points: total.toLocaleString() })}
                </Text>
                <Ionicons
                  name={isSelected ? 'chevron-up' : 'chevron-down'}
                  size={14}
                  color="rgba(255,255,255,0.4)"
                />
              </View>
            </View>
          </Pressable>
          {/* Per-player round drill-down */}
          {isSelected && playerRounds && (
            <View style={styles.playerDrillDown}>
              {playerRounds.map((pr) => (
                <View key={pr.roundNumber} style={styles.playerDrillDownRow}>
                  <Text style={styles.playerDrillDownLabel}>{t('roundNumber', { round: pr.roundNumber })}</Text>
                  <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                    {pr.distance != null && (
                      <Text style={styles.playerDrillDownDetail}>{formatDistance(pr.distance, units)}</Text>
                    )}
                    <Text style={[styles.playerDrillDownPts, { color: getPointsColor(pr.points) }]}>
                      {t('ptsCount', { points: pr.points.toLocaleString() })}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </React.Fragment>
      );
    };

    // Grouped-by-team only when we actually know the sides: cumulative parties
    // have stable Team 1 / Team 2 identities regardless of viewer; 2v2 needs a
    // resolved myTeam for the Your / Enemy framing, else it falls back to flat.
    const grouped = isTeam && (info.teamGame || myTeam === 'a' || myTeam === 'b');

    let body: React.ReactNode;
    if (grouped) {
      const enemyTeam = myTeam === 'a' ? 'b' : 'a';
      const sections: Array<['a' | 'b', string]> = info.teamGame
        ? [
            ['a', `${t('team1')}${myTeam === 'a' ? ` · ${t('yourTeamTag')}` : ''}`],
            ['b', `${t('team2')}${myTeam === 'b' ? ` · ${t('yourTeamTag')}` : ''}`],
          ]
        : [
            [myTeam as 'a' | 'b', t('yourTeam')],
            [enemyTeam, t('enemyTeam')],
          ];
      const rowsFor = (team: 'a' | 'b') => ranked.filter((r) => r.player.team === team).map(renderRow);
      // Never drop anyone: a player with no known team still gets a row.
      const unknownRows = ranked.filter((r) => r.player.team !== 'a' && r.player.team !== 'b').map(renderRow);
      body = (
        <>
          {sections.map(([team, label]) => (
            <React.Fragment key={team}>
              <View style={styles.leaderboardTeamHeader}>
                {!info.isDraw && info.winningTeam === team && <Text style={styles.leaderboardCrown}>👑</Text>}
                <Text style={styles.leaderboardTeamLabel}>{label}</Text>
              </View>
              {rowsFor(team)}
            </React.Fragment>
          ))}
          {unknownRows}
        </>
      );
    } else {
      body = ranked.map(renderRow);
    }

    return (
      <View style={{ marginBottom: 8 }}>
        <View style={styles.roundsHeader}>
          <Text style={styles.roundsHeaderText}>{t('finalScores')}</Text>
        </View>
        {body}
      </View>
    );
  };

  // ── Report modal — two-step, web reportModal.js parity ─────
  // Step 'pick' (2v2 only): who-are-you-reporting multi-select with allegiance
  // labels, Cancel/Next. Step 'form': shared reason + description for every
  // selected target, Back(-to-picker)/Submit. 1v1 opens straight on the form.
  const renderReportModal = () => {
    const wordCount = reportDescription.trim().split(/\s+/).filter(Boolean).length;
    const usePicker = reportableOthers.length > 1;
    const inPickerStep = usePicker && reportStep === 'pick';
    const selectedNames = reportTargets
      .map((id) => reportTargetOf(id)?.username)
      .filter(Boolean)
      .join(', ');
    const submitDisabled = reportSubmitting || !reportReason || !reportDescription.trim();
    return (
      <Modal visible={reportModalVisible} transparent animationType="fade" onRequestClose={closeReportModal} supportedOrientations={['portrait', 'landscape']}>
        {/* "padding" on BOTH platforms: edgeToEdge kills adjustResize, so
            Android "height" gives zero avoidance (July 14 ruling). */}
        <KeyboardAvoidingView style={styles.modalOverlay} behavior="padding">
          <View style={styles.modalContent}>
            {/* Title row + X (web Modal header): one-tap exit from ANY step —
                without it iOS users on the form step need Back→Cancel. */}
            <View style={styles.reportTitleRow}>
              <Text style={[styles.modalTitle, { flex: 1, marginBottom: 0 }]} numberOfLines={2}>
                {inPickerStep
                  ? t('reportAPlayer')
                  : t('reportPlayersTitle', { names: selectedNames || t('player') })}
              </Text>
              <Pressable onPress={closeReportModal} hitSlop={8} accessibilityLabel={t('cancel')}>
                <Ionicons name="close" size={22} color="rgba(255,255,255,0.7)" />
              </Pressable>
            </View>

            {/* Middle scrolls (web .modal-content overflow-y:auto); the title
                and action buttons stay pinned so Submit is always reachable —
                short landscape viewports and the open keyboard both squeeze
                this card. */}
            <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
            {inPickerStep ? (
              <>
                {/* Everyone except self, teammate INCLUDED (the co-cheating
                    duo is the core 2v2 case). Row ids are SYNTHESIZED for
                    account-less players (bots/guests have playerId null in
                    old history data — raw null keys would entangle rows). */}
                <Text style={styles.modalWarning}>
                  {t('reportWhoPrompt')}
                </Text>
                <View style={{ gap: 6, marginBottom: 12 }}>
                  {reportableOthers.map((opp, idx) => {
                    const rowId = reportRowId(opp, idx);
                    const selected = reportTargets.includes(rowId);
                    const relationship = reportRelationshipOf(opp);
                    return (
                      <Pressable
                        key={rowId}
                        onPress={() =>
                          setReportTargets((prev) =>
                            prev.includes(rowId)
                              ? prev.filter((id) => id !== rowId)
                              : [...prev, rowId],
                          )
                        }
                        style={[styles.reasonOption, selected && styles.reasonOptionActive]}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <Ionicons
                            name={selected ? 'checkbox' : 'square-outline'}
                            size={18}
                            color={selected ? '#4CAF50' : 'rgba(255,255,255,0.5)'}
                          />
                          <PlayerName
                            name={opp.username}
                            countryCode={opp.countryCode}
                            flagSize={12}
                            gap={6}
                            textStyle={[styles.reasonOptionText, selected && { color: '#fff' }]}
                            glow={glowOf(opp.playerId)}
                          />
                          <View style={{ flex: 1 }} />
                          {relationship && <Text style={styles.reportRelationship}>{relationship}</Text>}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : (
              <>
                <Text style={styles.modalWarning}>
                  {t(
                    reportTargets.length > 1 ? 'reportDetailsPromptPlural' : 'reportDetailsPrompt',
                    undefined,
                    reportTargets.length > 1
                      ? 'Please provide details about why you are reporting these players. False reports may result in restrictions.'
                      : 'Please provide details about why you are reporting this player. False reports may result in restrictions.',
                  )}
                </Text>

                {/* Reason (radio rows = mobile idiom for web's dropdown) */}
                <Text style={styles.modalLabel}>{t('reportReasonLabel')}</Text>
                <View style={{ gap: 6, marginBottom: 12 }}>
                  {([
                    ['inappropriate_username', t('reportReasonInappropriateUsername')],
                    ['cheating', t('reportReasonCheating')],
                    ['other', t('reportReasonOther')],
                  ] as const).map(([value, label]) => (
                    <Pressable
                      key={value}
                      onPress={() => setReportReason(value)}
                      style={[styles.reasonOption, reportReason === value && styles.reasonOptionActive]}
                    >
                      <Text style={[styles.reasonOptionText, reportReason === value && { color: '#fff' }]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>

                {/* Description — label + live word counter (web: "Need N more
                    words" under the floor, then "N/100 words"). */}
                <View style={styles.reportLabelRow}>
                  <Text style={styles.modalLabel}>{t('reportDescriptionShort')}</Text>
                  <Text style={styles.wordCount}>
                    {wordCount > 4
                      ? t('wordCountOfMax', { count: wordCount })
                      : 5 - wordCount === 1
                        ? t('wordCountNeedOne')
                        : t('wordCountNeedMore', { count: 5 - wordCount })}
                  </Text>
                </View>
                <TextInput
                  style={styles.reportInput}
                  multiline
                  numberOfLines={4}
                  placeholder={t('reportDescriptionPlaceholder')}
                  placeholderTextColor="rgba(255,255,255,0.3)"
                  value={reportDescription}
                  onChangeText={handleReportDescriptionChange}
                  textAlignVertical="top"
                  editable={!reportSubmitting}
                />
                <Text style={styles.reportHint}>
                  {t('reportDetailHint')}
                </Text>

                {/* Moderation note (web's orange callout) */}
                <View style={styles.reportNoteBox}>
                  <Text style={styles.reportNoteText}>
                    {t('reportModNote')}
                  </Text>
                </View>

              </>
            )}
            </ScrollView>

            {/* Inline outcome feedback — validation errors and per-target
                partial-failure results (root toasts are hidden behind the open
                modal's native window; success-and-close paths still toast
                normally). PINNED with the buttons, not inside the scroll —
                feedback below the fold is as invisible as an occluded toast. */}
            {!inPickerStep && reportFeedback.length > 0 && (
              <View style={styles.reportFeedbackBox}>
                {reportFeedback.map((f, i) => (
                  <Text
                    key={i}
                    style={[styles.reportFeedbackText, f.type === 'success' && styles.reportFeedbackSuccess]}
                  >
                    {f.text}
                  </Text>
                ))}
              </View>
            )}

            {/* Actions pinned below the scroll (web keeps its buttons outside
                the scrolling body too). */}
            <View style={styles.modalButtons}>
              {inPickerStep ? (
                <>
                  <Pressable onPress={closeReportModal} style={styles.modalCancelBtn}>
                    <Text style={styles.modalCancelText}>{t('cancel')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setReportStep('form')}
                    disabled={reportTargets.length === 0}
                    style={[styles.modalSubmitBtn, reportTargets.length === 0 && { opacity: 0.5 }]}
                  >
                    <Text style={styles.modalSubmitText}>{t('next')}</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable
                    onPress={usePicker ? () => setReportStep('pick') : closeReportModal}
                    disabled={reportSubmitting}
                    style={styles.modalCancelBtn}
                  >
                    <Text style={styles.modalCancelText}>
                      {usePicker ? t('back') : t('cancel')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={handleSubmitReport}
                    disabled={submitDisabled}
                    style={[styles.modalSubmitBtn, submitDisabled && { opacity: 0.5 }]}
                  >
                    <Text style={styles.modalSubmitText}>
                      {t(reportSubmitting ? 'submitting' : 'submitReport', undefined, reportSubmitting ? 'Submitting...' : 'Submit Report')}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  };
  const renderBackButton = () => <BackButton onPress={handleBackPress} />;

  // ── Rounds list ────────────────────────────────────────────
  // Per-round team columns (My Team vs Enemy Team). Stamped server data wins;
  // an unstamped 2v2 round (pre-stamp server) computes closest-scoring team
  // points from the guesses and falls back to the raw gap for damage. Null
  // myTeam → no columns (render neutrally, never guess sides).
  const isTeamResults = !!(multiplayerInfo?.team2v2 || multiplayerInfo?.teamGame);

  const roundTeamInfo = (round: RoundResult) => {
    const myTeam = multiplayerInfo?.myTeam;
    if (!isTeamResults || !myTeam) return null;
    // Server stamp only counts when BOTH sides are real numbers (web's typeof
    // guard): old saves materialize the schema default {a:null,b:null}, a
    // truthy object that must NOT block the recompute — `!scores` did exactly
    // that and painted every pre-stamp 2v2 history round as 0 vs 0.
    const stamped = round.teamRoundScores;
    let scores: { a: number; b: number } | null =
      typeof stamped?.a === 'number' && typeof stamped?.b === 'number'
        ? { a: stamped.a, b: stamped.b }
        : null;
    // The fallback formula IS closest scoring (best guess per team) — under
    // 'average' it would crown the wrong team (4000+1000 beats 3000+3000).
    // Average rounds are always server-stamped; if the stamp is missing,
    // render no columns rather than wrong ones. (2v2 is always closest.)
    const closestScoring = !!multiplayerInfo?.team2v2 || multiplayerInfo?.teamScoring !== 'average';
    if (!scores && closestScoring && resultsTeams && round.allPlayerGuesses?.length) {
      const best = { a: 0, b: 0 };
      for (const g of round.allPlayerGuesses) {
        const team = resultsTeams[g.playerId];
        if (team === 'a' || team === 'b') best[team] = Math.max(best[team], g.points ?? 0);
      }
      scores = best;
    }
    if (!scores) return null;
    // Best guesser per team (web renderTeamColumn): whose guess carried the
    // column — real username + flag, with an "(You)" suffix for self (web
    // parity; never swap the name out for "You"). Suppressed under average
    // scoring — no single guess counted there.
    type BestGuesser = { name: string; countryCode?: string; isMe: boolean; nameGlow: string | null };
    const bestNames: { a: BestGuesser | null; b: BestGuesser | null } = { a: null, b: null };
    if (closestScoring && resultsTeams && round.allPlayerGuesses?.length) {
      const bestPts = { a: 0, b: 0 };
      for (const g of round.allPlayerGuesses) {
        const team = resultsTeams[g.playerId];
        if ((team === 'a' || team === 'b') && (g.points ?? 0) > bestPts[team] && g.username) {
          bestPts[team] = g.points ?? 0;
          bestNames[team] = {
            name: g.username,
            countryCode: g.countryCode,
            isMe: g.playerId === multiplayerInfo?.myId,
            nameGlow: glowOf(g.playerId),
          };
        }
      }
    }
    const enemyTeam = myTeam === 'a' ? 'b' : 'a';
    const damage = multiplayerInfo?.team2v2
      ? (round.teamDamage ?? Math.abs(scores.a - scores.b))
      : null;
    return {
      mine: scores[myTeam] ?? 0,
      enemy: scores[enemyTeam] ?? 0,
      mineBest: bestNames[myTeam],
      enemyBest: bestNames[enemyTeam],
      damage,
      multiplier: round.teamDamageMultiplier ?? null,
      wonRound: (scores[myTeam] ?? 0) > (scores[enemyTeam] ?? 0),
      tied: (scores[myTeam] ?? 0) === (scores[enemyTeam] ?? 0),
    };
  };

  const renderRoundsList = () => (
    <>
      <View style={styles.roundsHeader}>
        <Text style={styles.roundsHeaderText}>{t('roundDetails')}</Text>
      </View>
      {parsedRounds.map((round, index) => {
        const isActive = activeRound === index;
        const duelOpp = round.duelOpponent;
        const teamInfo = roundTeamInfo(round);

        return (
          <Animated.View
            key={index}
            style={{
              opacity: roundAnims[index] || 1,
              transform: [
                {
                  translateX: roundAnims[index]
                    ? roundAnims[index].interpolate({
                        inputRange: [0, 1],
                        outputRange: [30, 0],
                      })
                    : 0,
                },
              ],
            }}
          >
            <Pressable
              style={({ pressed }) => [
                styles.roundItem,
                isActive && styles.roundItemActive,
                pressed && { backgroundColor: 'rgba(255, 255, 255, 0.1)' },
              ]}
              onPress={() => handleRoundPress(index)}
            >
              {/* Round header row */}
              <View style={styles.roundItemHeader}>
                <Text style={styles.roundNumber}>{t('roundNumber', { round: index + 1 })}</Text>
                {/* Duel AND team rounds: time + Street View button on the right
                    (web parity: roundOverScreen.js round-header). A lone solo
                    pts number up here reads as "the round score" and contradicts
                    the team columns below — web never shows it. FFA/SP rounds
                    (about YOUR guess) keep the points. */}
                {multiplayerInfo?.isDuel || teamInfo ? (
                  <View style={styles.roundHeaderRight}>
                    {round.timeTaken != null && round.timeTaken > 0 && (
                      <Text style={styles.roundTimeText}>⏱️ {formatTime(round.timeTaken)}</Text>
                    )}
                    <QuizRoundTag round={round} lang={language} />
                    {/* Quiz rounds have no pano to open. */}
                    {!quizOf(round.mode) && round.actualLat != null && round.actualLong != null && (
                      <Pressable
                        onPress={() => openInGoogleMaps(round.actualLat!, round.actualLong!, round.panoId)}
                        style={({ pressed }) => [
                          styles.gmapsButton,
                          pressed && { backgroundColor: 'rgba(255, 255, 255, 0.2)' },
                        ]}
                        hitSlop={8}
                        accessibilityLabel={t('openInMaps')}
                      >
                        <Text style={styles.gmapsIcon}>📍</Text>
                      </Pressable>
                    )}
                  </View>
                ) : (
                  <View style={styles.roundHeaderRight}>
                    <QuizRoundTag round={round} lang={language} />
                    <Text style={[styles.roundPts, { color: getPointsColor(round.points) }]}>
                      {t('ptsCount', { points: round.points.toLocaleString() })}
                    </Text>
                  </View>
                )}
              </View>

              {/* Team modes: My Team vs Enemy Team round columns (reuses the
                  duel column styles — same layout, team totals instead of two
                  players). Damage chip on the loser (2v2 only), ×mult tag when
                  a multiplied round (never on team parties). */}
              {teamInfo ? (
                <View style={styles.duelRoundRow}>
                  <View style={styles.duelPlayerCol}>
                    <Text style={styles.duelPlayerName}>{t('yourTeam')}</Text>
                    {/* Whose guess carried the column (web renderTeamColumn):
                        username + flag + "(You)"; absent under average scoring. */}
                    {teamInfo.mineBest ? (
                      <PlayerName
                        name={teamInfo.mineBest.name}
                        countryCode={teamInfo.mineBest.countryCode}
                        flagSize={11}
                        gap={4}
                        textStyle={styles.teamBestName}
                        glow={teamInfo.mineBest.nameGlow}
                      >
                        {teamInfo.mineBest.isMe && (
                          <Text style={styles.teamBestYou}>({t('you')})</Text>
                        )}
                      </PlayerName>
                    ) : null}
                    <Text style={[styles.duelPlayerScore, { color: getPointsColor(teamInfo.mine) }]}>
                      {t('ptsCount', { points: teamInfo.mine.toLocaleString() })}
                    </Text>
                    {teamInfo.damage != null && teamInfo.damage > 0 && !teamInfo.wonRound && !teamInfo.tied && (
                      <Text style={styles.healthDamage}>
                        {t('duelHealthDamage', { damage: teamInfo.damage })}
                        {teamInfo.multiplier != null && teamInfo.multiplier !== 1
                          ? `  ×${teamInfo.multiplier}`
                          : ''}
                      </Text>
                    )}
                  </View>

                  <Text style={styles.vsDivider}>{t('versus')}</Text>

                  <View style={styles.duelPlayerCol}>
                    <Text style={styles.duelPlayerName}>{t('enemyTeam')}</Text>
                    {teamInfo.enemyBest ? (
                      <PlayerName
                        name={teamInfo.enemyBest.name}
                        countryCode={teamInfo.enemyBest.countryCode}
                        flagSize={11}
                        gap={4}
                        textStyle={styles.teamBestName}
                        glow={teamInfo.enemyBest.nameGlow}
                      >
                        {teamInfo.enemyBest.isMe && (
                          <Text style={styles.teamBestYou}>({t('you')})</Text>
                        )}
                      </PlayerName>
                    ) : null}
                    <Text style={[styles.duelPlayerScore, { color: getPointsColor(teamInfo.enemy) }]}>
                      {t('ptsCount', { points: teamInfo.enemy.toLocaleString() })}
                    </Text>
                    {teamInfo.damage != null && teamInfo.damage > 0 && teamInfo.wonRound && (
                      <Text style={styles.healthDamage}>
                        {t('duelHealthDamage', { damage: teamInfo.damage })}
                        {teamInfo.multiplier != null && teamInfo.multiplier !== 1
                          ? `  ×${teamInfo.multiplier}`
                          : ''}
                      </Text>
                    )}
                  </View>
                </View>
              ) : null}

              {/* Duel: side-by-side comparison */}
              {multiplayerInfo?.isDuel && duelOpp ? (
                <View style={styles.duelRoundRow}>
                  <View style={styles.duelPlayerCol}>
                    <PlayerName
                      name={t('you')}
                      countryCode={useAuthStore.getState().user?.countryCode}
                      flagSize={12}
                      gap={4}
                      textStyle={styles.duelPlayerName}
                      // "You" is still your name for glow purposes — the label
                      // is swapped, the identity is not.
                      glow={glowOf(multiplayerInfo?.myId)}
                    />
                    {round.didGuess ? (
                      <Text style={[styles.duelPlayerScore, { color: getPointsColor(round.points) }]}>
                        {t('ptsCount', { points: round.points })}
                      </Text>
                    ) : (
                      <Text style={[styles.duelPlayerScore, { color: 'rgba(255,255,255,0.4)' }]}>
                        {t('noGuess')}
                      </Text>
                    )}
                    {round.didGuess && duelOpp.didGuess && round.points < duelOpp.points && (
                      <Text style={styles.healthDamage}>
                        {t('duelHealthDamage', { damage: duelOpp.points - round.points })}
                      </Text>
                    )}
                  </View>

                  <Text style={styles.vsDivider}>{t('versus')}</Text>

                  <View style={styles.duelPlayerCol}>
                    <PlayerName
                      name={duelOpp.username}
                      countryCode={duelOpp.countryCode}
                      flagSize={12}
                      gap={4}
                      textStyle={styles.duelPlayerName}
                      glow={glowOf(duelOpp.playerId)}
                    />
                    {duelOpp.didGuess ? (
                      <Text style={[styles.duelPlayerScore, { color: getPointsColor(duelOpp.points) }]}>
                        {t('ptsCount', { points: duelOpp.points })}
                      </Text>
                    ) : (
                      <Text style={[styles.duelPlayerScore, { color: 'rgba(255,255,255,0.4)' }]}>
                        {t('noGuess')}
                      </Text>
                    )}
                    {round.didGuess && duelOpp.didGuess && duelOpp.points < round.points && (
                      <Text style={styles.healthDamage}>
                        {t('duelHealthDamage', { damage: round.points - duelOpp.points })}
                      </Text>
                    )}
                  </View>
                </View>
              ) : (
                null
              )}

              {/* Detail rows — FFA/SP only. Team rounds are columns-only (web):
                  time lives in the header, per-player detail behind Final Scores. */}
              {!multiplayerInfo?.isDuel && !teamInfo && (
                <View style={styles.roundDetails}>
                  {round.distance != null && round.distance > 0 && (
                    <View style={styles.detailRow}>
                      <View style={styles.detailLabel}>
                        <Text style={styles.detailIcon}>📏</Text>
                        <Text style={styles.detailText}>{t('distance')}</Text>
                      </View>
                      <Text style={styles.detailValue}>{formatDistance(round.distance, units)}</Text>
                    </View>
                  )}
                  {round.timeTaken != null && round.timeTaken > 0 && (
                    <View style={styles.detailRow}>
                      <View style={styles.detailLabel}>
                        <Text style={styles.detailIcon}>⏱️</Text>
                        <Text style={styles.detailText}>{t('timeTaken')}</Text>
                      </View>
                      <Text style={styles.detailValue}>{formatTime(round.timeTaken)}</Text>
                    </View>
                  )}
                  {round.xpEarned != null && round.xpEarned > 0 && (
                    <View style={styles.detailRow}>
                      <View style={styles.detailLabel}>
                        <Text style={styles.detailIcon}>⭐</Text>
                        <Text style={styles.detailText}>{t('xp')}</Text>
                      </View>
                      <Text style={[styles.detailValue, { color: '#FFC107' }]}>+{round.xpEarned}</Text>
                    </View>
                  )}
                </View>
              )}
            </Pressable>
          </Animated.View>
        );
      })}

      {/* Final Scores — BELOW the round breakdown (web sidebar order). */}
      {renderLeaderboard()}
    </>
  );

  // ═══════════════════════════════════════════════════════════
  // LANDSCAPE LAYOUT — map left, sidebar right (like web desktop)
  // ═══════════════════════════════════════════════════════════
  if (isLandscape) {
    return (
      <View style={styles.root}>
        <View style={{ flex: 1, flexDirection: 'row' }}>
          {/* Map area */}
          <View style={{ flex: 1 }}>
            <EmbeddedMap
              route="results"
              mapType={mapType}
              lang={language}
              onOpenMaps={({ lat, lng, panoId }) => openInGoogleMaps(lat, lng, panoId)}
              style={StyleSheet.absoluteFill}
              rounds={resultsRounds}
              activeRound={activeRound}
              isDuel={!!multiplayerInfo?.isDuel}
              teams={resultsTeams}
              myId={multiplayerInfo?.myId}
              myMarkerSkin={resultsViewerMarkerSkin}
              selectedPlayer={selectedPlayer}
            />
          </View>

          {/* Sidebar — matches web .game-summary-sidebar */}
          <View
            style={[styles.sidebar, { width: SIDEBAR_WIDTH }]}
          >
            <LinearGradient
              colors={['rgba(20, 65, 25, 0.97)', 'rgba(20, 65, 25, 0.88)']}
              style={styles.sidebarGradient}
            >
              <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingBottom: spacing.lg }}
                showsVerticalScrollIndicator={false}
              >
                {/* Keep landscape as one natural document. The result summary
                    scrolls away with the rounds instead of occupying a fixed
                    slab of a phone's short vertical axis. */}
                {renderHeader(restAnim)}
                <View style={styles.sidebarDivider} />
                {renderRoundsList()}
              </ScrollView>
            </LinearGradient>
          </View>
        </View>
        <View style={[styles.backButtonContainer, { paddingTop: insets.top + spacing.sm }]}>
          {renderBackButton()}
        </View>
        {/* Emote sender — bottom-left of the map area; the sidebar owns the right edge. */}
        {showEmotes && <EmoteReactions hideName={isDuelGame && !is2v2Game} />}
        {renderReportModal()}
        {/* Inline overlay — must exist in BOTH orientation layouts: the hook
            burns the ask (markShown) regardless of layout, so a layout without
            this component silently eats prompts (the iPad/landscape hole). */}
        <ReviewPromptModal
          visible={review.visible}
          onRate={review.onRate}
          onDismiss={review.onDismiss}
        />
      </View>
    );
  }

  // ═══════════════════════════════════════════════════════════
  // PORTRAIT LAYOUT — map top, bottom sheet panel (like web mobile)
  // ═══════════════════════════════════════════════════════════
  const bottomInsetPadding = Math.max(insets.bottom, 8);
  const panelBottomPadding = panelAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [COLLAPSED_SHEET_BOTTOM_PAD, bottomInsetPadding],
  });
  const collapsedHeight = collapsedContentHeight > 0
    ? collapsedContentHeight + COLLAPSED_SHEET_BOTTOM_PAD
    : Math.min(height * 0.35, 240 + COLLAPSED_SHEET_BOTTOM_PAD);
  const expandedHeight = height - insets.top - 72; // Leave the map's top controls accessible.
  panelTravelRef.current = Math.max(1, expandedHeight - collapsedHeight);

  const animatedPanelHeight = panelAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [collapsedHeight, expandedHeight],
  });

  return (
    <View style={styles.root}>
      {/* Fit pins above the resting sheet, extending under its rounded corners.
          Keep this viewport fixed during the slide so the camera can fly smoothly. */}
      <EmbeddedMap
        route="results"
        mapType={mapType}
        lang={language}
        onOpenMaps={({ lat, lng, panoId }) => openInGoogleMaps(lat, lng, panoId)}
        style={[StyleSheet.absoluteFill, { bottom: collapsedHeight - styles.portraitPanel.borderTopLeftRadius }]}
        rounds={resultsRounds}
        activeRound={activeRound}
        isDuel={!!multiplayerInfo?.isDuel}
        teams={resultsTeams}
        myId={multiplayerInfo?.myId}
        myMarkerSkin={resultsViewerMarkerSkin}
        selectedPlayer={selectedPlayer}
      />
      <View style={[styles.backButtonContainer, { paddingTop: insets.top + spacing.sm }]}>
        {renderBackButton()}
      </View>

      {/* Emote sender — lifted above the collapsed summary panel so it sits in the map
          area; reactions rise into the map. Hidden while details are expanded (the panel
          grows up over this corner), via the component's own fade-out. */}
      {showEmotes && (
        <EmoteReactions
          bottomOffset={collapsedHeight}
          hidden={detailsExpanded}
          hideName={isDuelGame && !is2v2Game}
        />
      )}

      {/* Chat FAB — bottom-right counterpart, same lift/hide contract. The
          store owns the log, so it carries over from the game screen. */}
      {showChat && (
        <GameChat bottomOffset={collapsedHeight} hidden={detailsExpanded} stackUp={showEmotes} />
      )}

      {/* Bottom panel — matches web .game-summary-sidebar on mobile */}
      <Animated.View
        style={[
          styles.portraitPanel,
          {
            height: animatedPanelHeight,
          },
        ]}
      >
        <AnimatedLinearGradient
          colors={['rgba(20, 65, 25, 0.97)', 'rgba(20, 65, 25, 0.90)']}
          style={[
            styles.portraitPanelGradient,
            {
              paddingBottom: panelBottomPadding,
            },
          ]}
        >
          <View
            {...panelPan.panHandlers}
            onLayout={(event) => {
              // Only a resting, fully collapsed head is the collapsed height.
              if (panelProgressRef.current !== 0) return;
              const nextHeight = Math.ceil(event.nativeEvent.layout.height);
              if (Math.abs(nextHeight - collapsedContentHeight) >= 2) {
                setCollapsedContentHeight(nextHeight);
              }
            }}
          >
            {/* Drag handle — tap OR swipe to toggle details; the swipe is the
                panelPan responder on the head above (sheet handles are divs
                on web, so no click sound) */}
            <Pressable sfx="none" onPress={toggleDetails} style={styles.handleBarTouchArea}>
              <View style={styles.handleBar} />
            </Pressable>

            {renderHeader(panelAnim)}
          </View>

          {/* Rounds section — always rendered, animated via panel height */}
          {detailsExpanded && (
            <>
              <View style={styles.sidebarDivider} />
              <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingBottom: spacing.lg + bottomInsetPadding }}
                showsVerticalScrollIndicator={true}
                bounces={true}
                nestedScrollEnabled={true}
              >
                {renderRoundsList()}
              </ScrollView>
            </>
          )}
        </AnimatedLinearGradient>
      </Animated.View>
      {renderReportModal()}
      <ReviewPromptModal
        visible={review.visible}
        onRate={review.onRate}
        onDismiss={review.onDismiss}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },

  // ── Sidebar (landscape) ────────────────────────────────────
  sidebar: {
    borderLeftWidth: 2,
    borderLeftColor: colors.primary,
    backgroundColor: 'rgba(20, 65, 25, 0.97)',
  },
  sidebarGradient: {
    flex: 1,
  },
  sidebarDivider: {
    height: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },

  // ── Portrait bottom panel ──────────────────────────────────
  portraitPanel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
    backgroundColor: 'rgba(20, 65, 25, 0.97)',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: -6 },
        shadowOpacity: 0.4,
        shadowRadius: 16,
      },
      android: { elevation: 24 },
    }),
  },
  portraitPanelGradient: {
    flex: 1,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  handleBarTouchArea: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingVertical: 8,
  },
  handleBar: {
    width: 40,
    height: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    borderRadius: 2,
  },
  backButtonContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    zIndex: 2000,
    paddingLeft: spacing.lg,
    paddingTop: spacing.sm,
  },

  // ── Header section (stars, score, buttons) ─────────────────
  header: {
    position: 'relative',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  starsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: spacing.sm,
  },
  scoreValue: {
    fontSize: 44,
    fontFamily: 'Lexend-Bold',
    color: '#4CAF50',
    letterSpacing: -1,
    textShadowColor: 'rgba(76, 175, 80, 0.4)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 12,
  },
  scoreSubtitle: {
    fontSize: fontSizes.sm,
    fontFamily: 'Lexend',
    color: 'rgba(255, 255, 255, 0.7)',
    marginTop: 2,
    marginBottom: spacing.md,
  },
  headerXpBadge: {
    position: 'absolute',
    top: spacing.lg,
    right: spacing.lg,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 193, 7, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255, 193, 7, 0.35)',
  },

  // Buttons row inside header
  headerButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  headerButtonsAfterStamps: {
    marginTop: spacing.xs,
  },
  placementHeaderButtons: {
    marginTop: spacing.sm,
  },
  placementReplayPressable: {
    minHeight: 48,
    justifyContent: 'center',
  },
  placementReplayButton: {
    minHeight: 48,
    paddingHorizontal: spacing.xl,
    borderRadius: borderRadius.lg,
    justifyContent: 'center',
  },
  placementReplayText: {
    fontSize: fontSizes.md,
  },
  detailsToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  detailsToggleBtnText: {
    color: colors.white,
    fontSize: fontSizes.sm,
    fontFamily: 'Lexend-SemiBold',
  },
  actionBtnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 8,
  },
  actionBtnPrimaryText: {
    color: colors.white,
    fontSize: fontSizes.sm,
    fontFamily: 'Lexend-SemiBold',
  },
  actionBtnSecondary: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  actionBtnSecondaryText: {
    color: colors.white,
    fontSize: fontSizes.sm,
    fontFamily: 'Lexend-SemiBold',
  },

  // ── Rounds list ────────────────────────────────────────────
  roundsHeader: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  roundsHeaderText: {
    color: colors.white,
    fontSize: fontSizes.md,
    fontFamily: 'Lexend-Bold',
  },
  // Team section header inside the Final Scores list (web sectionHeader).
  leaderboardTeamHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 2,
  },
  leaderboardTeamLabel: {
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend-SemiBold',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  leaderboardCrown: {
    fontSize: 13,
  },
  totalXpBadgeText: {
    color: '#FFC107',
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend-Bold',
  },
  roundItem: {
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
  },
  roundItemActive: {
    backgroundColor: 'rgba(76, 175, 80, 0.2)',
    borderLeftWidth: 4,
    borderLeftColor: '#4CAF50',
  },
  roundItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  roundNumber: {
    color: colors.white,
    fontSize: fontSizes.md,
    fontFamily: 'Lexend-SemiBold',
  },
  roundPts: {
    fontSize: fontSizes.md,
    fontFamily: 'Lexend-Bold',
  },
  roundHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  // Web shows the time using `.round-points` (bold white) — mirror it.
  roundTimeText: {
    fontSize: fontSizes.md,
    fontFamily: 'Lexend-Bold',
    color: colors.white,
  },
  // Matches web roundOverScreen.js `.gmaps-icon` inline style exactly.
  gmapsButton: {
    width: 20,
    height: 20,
    borderRadius: 3,
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  gmapsIcon: {
    fontSize: 12,
    lineHeight: 16,
  },
  roundDetails: {
    gap: 4,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  detailLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  detailIcon: {
    fontSize: 14,
  },
  detailText: {
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend',
  },
  detailValue: {
    color: colors.white,
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend-Medium',
  },
  // ── Callout tooltips ─────────────────────────────────────────
  calloutContainer: {
    minWidth: 180,
    padding: 8,
  },
  calloutTitle: {
    fontFamily: 'Lexend-Bold',
    fontSize: 13,
    marginBottom: 4,
    color: '#333',
  },
  calloutPoints: {
    fontFamily: 'Lexend-Bold',
    fontSize: 13,
    marginBottom: 2,
  },
  calloutDistance: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: '#666',
    marginBottom: 4,
  },
  calloutActionBtn: {
    marginTop: 6,
    backgroundColor: '#4285F4',
    borderRadius: 4,
    paddingVertical: 6,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  calloutActionText: {
    color: '#fff',
    fontSize: 12,
    fontFamily: 'Lexend-SemiBold',
  },

  // ── Duel header styles ─────────────────────────────────────
  duelTitle: {
    fontSize: 32,
    fontFamily: 'Lexend-Bold',
    marginBottom: 4,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 12,
  },
  eloContainer: {
    alignItems: 'center',
    marginBottom: 8,
  },
  eloLabel: {
    fontSize: 11,
    fontFamily: 'Lexend',
    color: 'rgba(255, 255, 255, 0.6)',
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  eloValue: {
    fontSize: 22,
    fontFamily: 'Lexend-Bold',
    color: colors.white,
  },
  eloChange: {
    fontSize: 16,
    fontFamily: 'Lexend-Bold',
  },
  rankText: {
    fontSize: 16,
    fontFamily: 'Lexend-Bold',
    color: colors.white,
    marginBottom: 4,
    opacity: 0.9,
  },

  // ── Duel round comparison styles ───────────────────────────
  duelRoundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    marginBottom: 4,
  },
  duelPlayerCol: {
    flex: 1,
    alignItems: 'center',
  },
  duelPlayerName: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: 'rgba(255, 255, 255, 0.7)',
    marginBottom: 2,
  },
  // Best guesser under a team column header ("whose guess carried").
  teamBestName: {
    fontSize: 11,
    fontFamily: 'Lexend-Medium',
    color: 'rgba(255, 255, 255, 0.55)',
    marginBottom: 2,
  },
  // "(You)" suffix after the carrier name (web's italic dim tag).
  teamBestYou: {
    fontSize: 10,
    fontFamily: 'Lexend',
    fontStyle: 'italic',
    color: 'rgba(255, 255, 255, 0.45)',
  },
  duelPlayerScore: {
    fontSize: 15,
    fontFamily: 'Lexend-Bold',
  },
  healthDamage: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: '#ff6b6b',
    marginTop: 2,
  },
  vsDivider: {
    paddingHorizontal: 12,
    fontSize: 12,
    fontFamily: 'Lexend-Bold',
    color: 'rgba(255, 255, 255, 0.4)',
  },
  // Game meta row (game ID + report)
  gameMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  gameIdBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  gameIdText: {
    fontSize: 11,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.4)',
  },
  reportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: 'rgba(244,67,54,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(244,67,54,0.2)',
  },
  reportBtnText: {
    fontSize: 11,
    fontFamily: 'Lexend-Medium',
    color: '#F44336',
  },
  // Player drill-down
  playerDrillDown: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderLeftWidth: 2,
    borderLeftColor: 'rgba(255,255,255,0.15)',
    marginLeft: 16,
    paddingLeft: 12,
    // Match roundItem's 20px right inset so the breakdown's points column
    // doesn't run to the card edge (it has no paddingRight otherwise).
    paddingRight: 20,
    paddingVertical: 4,
    marginBottom: 4,
  },
  playerDrillDownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
  },
  playerDrillDownLabel: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.6)',
  },
  playerDrillDownDetail: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.5)',
  },
  playerDrillDownPts: {
    fontSize: 12,
    fontFamily: 'Lexend-SemiBold',
  },
  // Report modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalContent: {
    backgroundColor: '#1a2a1a',
    borderRadius: 16,
    padding: 20,
    width: '100%',
    maxWidth: 400,
    // Cap the card so the pinned action row never leaves the screen — the
    // middle ScrollView absorbs the overflow (web: max-height min(80vh,100%),
    // scrolling .modal-content). Short landscape viewports + the open
    // keyboard both squeeze this hard.
    maxHeight: '85%',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: 'Lexend-Bold',
    color: '#fff',
    marginBottom: 8,
  },
  // Title + X close (web Modal header) — one-tap exit from any step.
  reportTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  // Inline outcome feedback (validation / partial-failure) — lives in the
  // card because root toasts paint behind the open native Modal.
  reportFeedbackBox: {
    gap: 4,
    marginBottom: 12,
  },
  reportFeedbackText: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: '#ff6b6b',
  },
  reportFeedbackSuccess: {
    color: '#4CAF50',
  },
  // Intro prompt under the title (web: neutral body copy; the amber warning
  // moved into the note box below the form, matching web's layout).
  modalWarning: {
    fontSize: 13,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.8)',
    marginBottom: 16,
  },
  // Right-aligned allegiance tag on picker rows (web relationshipLabel).
  reportRelationship: {
    fontSize: 11,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.5)',
  },
  // Description label + live word counter share one row (web).
  reportLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  reportHint: {
    fontSize: 11,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.5)',
    marginTop: 4,
    marginBottom: 12,
  },
  // Moderation note callout (web's orange box).
  reportNoteBox: {
    backgroundColor: 'rgba(255, 152, 0, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 152, 0, 0.3)',
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
  },
  reportNoteText: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.9)',
  },
  modalLabel: {
    fontSize: 13,
    fontFamily: 'Lexend-Medium',
    color: 'rgba(255,255,255,0.7)',
    marginBottom: 6,
  },
  reasonOption: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  reasonOptionActive: {
    backgroundColor: 'rgba(76, 175, 80, 0.3)',
    borderColor: '#4CAF50',
  },
  reasonOptionText: {
    fontSize: 13,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.7)',
  },
  reportInput: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    color: '#fff',
    fontFamily: 'Lexend',
    fontSize: 13,
    padding: 10,
    minHeight: 80,
    marginTop: 4,
  },
  wordCount: {
    fontSize: 11,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.4)',
    marginBottom: 6,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    fontFamily: 'Lexend-Medium',
    color: 'rgba(255,255,255,0.7)',
  },
  modalSubmitBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#F44336',
    alignItems: 'center',
  },
  modalSubmitText: {
    fontSize: 14,
    fontFamily: 'Lexend-Medium',
    color: '#fff',
  },
});
