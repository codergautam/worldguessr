/**
 * Private-game lobby (the `state === 'waiting'` view of the unified multiplayer
 * screen). Lifted out of app/party/create.tsx so the lobby is rendered in ONE
 * place — both a freshly created game and a private game that was reset back to
 * the lobby (host "Play Again" / host back mid-game) show this same component.
 *
 * Reads everything from the multiplayer store; the parent owns leaving via the
 * `onLeave` prop (web backBtnPressed parity lives in the unified screen).
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { DEFAULT_MODE, NO_TIMER_SECONDS, QUIZ_PARTIES, usesPanorama } from '@shared/modes/catalog';
import { useQuizCountry } from '../quiz/useQuizCountry';
import { defaultRegion, HUB_ORDER, playChoice } from '@shared/modes/client';
import { partyQuizLabels, partyQuizOf, partyStartStatus, type QuizPreference } from '@shared/modes/party';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
  Animated,
  Modal,
  Platform,
  PixelRatio,
  Share,
  useWindowDimensions,
} from 'react-native';
import SiteBackground from '../SiteBackground';
import ReAnimated, {
  Easing as ReEasing,
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
} from 'react-native-reanimated';
import { Pressable } from '../ui/SfxPressable';
import BackButton from '../ui/BackButton';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import FontAwesome6 from '@expo/vector-icons/FontAwesome6';
import { colors, t } from '../../shared';
import { haptics } from '../../services/haptics';
import { spacing, fontSizes, borderRadius } from '../../styles/theme';
import { wsService } from '../../services/websocket';
import { TEAM_SUPPORT } from '../../services/websocketConfig';
import { useMultiplayerStore, type GameData } from '../../store/multiplayerStore';
import { getPartyLink } from '../../shared/utils/partyLink';
import { runGameInterstitial } from '../../services/ads';
import { useSettingsStore } from '../../store/settingsStore';
import { useAuthStore } from '../../store/authStore';
import PlayerList from './PlayerList';
import InviteFriendsModal from './InviteFriendsModal';
import MapSelectorModal, { type PartyField, type SvMode, type TeamConfig } from '../game/MapSelectorModal';
import { PartyGameArtwork, PartyQuizOptions, partyGameLabel, partyRegionLabel, readQuizDraft } from './PartyQuizSettings';
import VolumeSliders from '../VolumeSliders';
import EmoteReactions from './EmoteReactions';
import GameChat from './GameChat';

interface MultiplayerLobbyProps {
  game: GameData;
  /** Leave/back handler owned by the unified screen (web backBtnPressed parity). */
  onLeave?: () => void;
  /**
   * 2v2 rescue link ("Have a game code? Join a party"). Owned by the unified
   * screen too: it is a deliberate leave that must clear that screen's
   * removal/teardown guards before it navigates (see [id].tsx).
   */
  onJoinWithCode: () => void;
  /**
   * Emote FAB gate, fused by the parent screen (settings toggle && screen focus —
   * see [id].tsx). Web renders emotes in every waiting lobby, not just mid-match.
   */
  emotesShown?: boolean;
  chatShown?: boolean;
}

export default function MultiplayerLobby({ game, onLeave, onJoinWithCode, emotesShown = false, chatShown = false }: MultiplayerLobbyProps) {
  // Read insets via the hook (synchronous from context) rather than the native
  // <SafeAreaView> component, whose padding lands a frame late — under the
  // 'fade' screen transition that one-frame jump is visible as the header
  // flashing up under the status bar then snapping down. The hook is correct on
  // the first paint.
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const partyVersion = useMultiplayerStore((s) => s.partyQuizVersion);
  const optionsPending = useMultiplayerStore((s) => !!s.partyOptionsPending);
  const rejoining = useMultiplayerStore((s) => s.rejoiningGame);
  const connected = useMultiplayerStore((s) => s.connected);
  const gameCode = game?.code;
  const isHost = game.host;
  const players = game.players;
  const myId = game.myId;
  const serverRounds = game.rounds;
  const generated = game.generated;
  const serverTimePerRound = game.timePerRound;
  const serverDisplayLocation = game.displayLocation;
  const serverNm = game.nm;
  const serverNpz = game.npz;
  // Party security — server truth drives the switches directly; the store
  // action merges optimistically so they don't lag the round trip.
  const serverLocked = !!game.locked;
  const serverAllowGuests = game.allowGuests !== false;
  // ── 2v2 staging lobby (web partyLobby.js parity: same server object as a
  // party, only the title and the single primary action differ) ─────────────
  const is2v2Lobby = !!game.is2v2Lobby;
  const lobbyIntent = useMultiplayerStore((s) => s.lobbyIntent);
  const gameQueued = useMultiplayerStore((s) => s.gameQueued);
  const queueStage = useMultiplayerStore((s) => s.queueStage);
  const maxPlayers = game.maxPlayers;
  const autoQueueInMs = game.autoQueueInMs;
  const is2v2 = lobbyIntent === '2v2' || is2v2Lobby;
  const activeMode = game?.mode ?? DEFAULT_MODE;
  const quiz = partyQuizOf(activeMode);
  const quizPickerEnabled = QUIZ_PARTIES && partyVersion === 2 && game?.configRevision != null && !is2v2;
  const partyControlsBlocked = optionsPending || rejoining || !connected;
  // Stage 1 of 2v2 matchmaking lives inside this card: the empty seat turns
  // into the teammate-search indicator and Find Match becomes Cancel.
  const teammateSearch = gameQueued === '2v2' && queueStage === 'teammate';

  // ── Intra-party team mode (web partyLobby.js). All team UI is gated !is2v2
  // so the 2v2 staging lobby stays pixel-identical to before.
  // TEAM_SUPPORT gate: this is a TEAM surface, so it rides the rollout switch
  // — the server's setTeamConfig handler trusts the sender's client to hide
  // the control (its rollout logic assumes "the host always has teamSupport"),
  // so a flag-off build showing it could flip a party to teams and get every
  // flagless member KICKED, the host included on their next reconnect. ──────
  const serverTeamGame = !!game.teamGame;
  const teamScoring = game.teamScoring ?? 'closest';
  const allowTeamPick = !!game.allowTeamPick;
  const serverDisableEmotes = !!game.disableEmotes;
  const serverDisableChat = !!game.disableChat;
  // Guest hosts pick emotes or off only — never chat, which they can neither
  // send nor moderate. The server pins their room chat-free regardless.
  const countryCode = useQuizCountry();
  const canHostChat = !!useAuthStore((s) => s.user?.username);
  const guestHost = game?.hostGuest ?? !canHostChat;
  const teamGame = TEAM_SUPPORT && !is2v2 && !quiz && serverTeamGame;

  // Regular parties use the full width for teams. Only ranked 2v2 keeps a sidebar.
  const safeWidth = width - insets.left - insets.right;
  const wideParty = !is2v2 && safeWidth >= 548;
  const sidebar = isLandscape && is2v2;
  const stackTeams = safeWidth - spacing.lg * 2 < 500;

  // The wide footer reserves its corners for the social buttons. Elsewhere
  // wait for the measured height so they appear above the actions on first paint.
  const [footerHeight, setFooterHeight] = useState(0);
  const fabOffset = sidebar ? 0 : wideParty ? Math.max(1, insets.bottom) : footerHeight + insets.bottom;
  const fabOffsetReady = sidebar || wideParty || footerHeight > 0;

  // "Queueing in 3…" — the server stamps the lobby state with the remaining
  // ms before it auto-queues (post-pairing preview / pregame-cancel regroup).
  const [queueCountdown, setQueueCountdown] = useState<number | null>(null);
  useEffect(() => {
    if (autoQueueInMs == null) {
      setQueueCountdown(null);
      return;
    }
    const deadline = Date.now() + autoQueueInMs;
    // Clamp to 1: the handoff to the queue screen replaces "0".
    const tick = () => {
      const left = deadline - Date.now();
      // The server drives the handoff; 3s past the deadline the stamp is dead
      // (dropped transition / stale state) — free the button instead of
      // painting a disabled "Queueing in 1…" forever. Find Match re-queues
      // idempotently, so re-pressing is a safe recovery.
      if (left < -3000) {
        setQueueCountdown(null);
        return;
      }
      setQueueCountdown(Math.max(1, Math.ceil(left / 1000)));
    };
    tick();
    const iv = setInterval(tick, 200);
    return () => clearInterval(iv);
  }, [autoQueueInMs]);

  const copyIconScale = useRef(new Animated.Value(1)).current;

  const [rounds, setRounds] = useState(5);
  const [timePerRound, setTimePerRound] = useState(30);
  const [svMode, setSvMode] = useState<SvMode>('moving');
  const [comms, setComms] = useState<'chat' | 'emotes' | 'none'>('chat');
  const [mapSlug, setMapSlug] = useState('all');
  const [mapName, setMapName] = useState(t('world'));
  const [draftTeam, setDraftTeam] = useState<TeamConfig>({ enabled: false, scoring: 'closest', allowTeamPick: false });
  const [draftGuests, setDraftGuests] = useState(true);
  const [editMode, setEditMode] = useState<string | null>(null);
  const [quizDrafts, setQuizDrafts] = useState<Record<string, QuizPreference>>({});
  const quizDraft = editMode && editMode !== DEFAULT_MODE ? quizDrafts[editMode] : null;
  const draftScope = useRef<{ id?: string; revision?: number } | null>(null);
  const [inviteModalVisible, setInviteModalVisible] = useState(false);
  const [codeHidden, setCodeHidden] = useState(false);
  const [soundModalVisible, setSoundModalVisible] = useState(false);
  const bothMuted = useSettingsStore((s) => s.musicVolume <= 0 && s.sfxVolume <= 0);

  useEffect(() => {
    if (!draftScope.current) return;
    if (!isHost || rejoining || draftScope.current.id !== game?.gameId || draftScope.current.revision !== game?.configRevision) {
      draftScope.current = null;
      setEditMode(null);
    }
  }, [game?.gameId, game?.configRevision, isHost, rejoining]);

  const classicSaved = quiz ? game?.partyPreferences?.[DEFAULT_MODE] : undefined;
  const classicTeam = quiz && game?.classicTeam
    ? { enabled: game.classicTeam.enabled, scoring: game.classicTeam.scoring, allowTeamPick: game.classicTeam.allowPick }
    : { enabled: serverTeamGame, scoring: teamScoring, allowTeamPick };

  const [editField, setEditField] = useState<PartyField>();
  const openEditor = (field?: PartyField) => {
    if (partyControlsBlocked || !game?.host) return;
    draftScope.current = { id: game.gameId, revision: game.configRevision };
    const initialQuizDraft = quiz ? readQuizDraft(game, activeMode, countryCode) : undefined;
    setQuizDrafts(initialQuizDraft ? { [activeMode]: initialQuizDraft } : {});
    setEditField(field);
    setEditMode(activeMode);
    const seconds = Math.round((classicSaved?.timePerRound ?? (quiz ? 30_000 : serverTimePerRound ?? 30_000)) / 1000);
    const noMove = classicSaved?.nm ?? (!quiz && serverNm);
    const noZoom = classicSaved?.npz ?? (!quiz && serverNpz);
    setRounds(classicSaved?.rounds ?? (quiz ? 5 : serverRounds ?? 5));
    setTimePerRound(seconds >= NO_TIMER_SECONDS ? 0 : seconds);
    setSvMode(noZoom ? 'nmpz' : noMove ? 'noMove' : 'moving');
    setMapSlug(classicSaved?.location ?? (quiz ? 'all' : game.map ?? 'all'));
    setMapName(classicSaved?.displayLocation ?? (quiz ? t('world') : serverDisplayLocation ?? t('world')));
    setComms(serverDisableChat ? serverDisableEmotes ? 'none' : 'emotes' : canHostChat ? 'chat' : 'emotes');
    setDraftTeam(classicTeam);
    setDraftGuests(serverAllowGuests);
  };

  const draftIsCurrent = () => {
    const live = useMultiplayerStore.getState();
    return !!draftScope.current && live.gameData?.host && live.gameData.state === 'waiting' && !live.rejoiningGame
      && draftScope.current.id === live.gameData.gameId && draftScope.current.revision === live.gameData.configRevision;
  };

  const saveOptions = () => {
    if (!editMode || !draftIsCurrent() || wsService.checkingLiveness) return false;
    const state = useMultiplayerStore.getState();
    const communication = { disableEmotes: comms !== 'emotes', disableChat: !canHostChat || comms !== 'chat' };
    const allowGuests = !guestHost && draftGuests !== serverAllowGuests ? draftGuests : undefined;
    if (editMode !== DEFAULT_MODE) {
      return !!quizDraft && quizPickerEnabled && state.setPartyOptions({
        mode: editMode, ...playChoice(editMode, quizDraft.region, quizDraft.worldIslands),
        lengthChoice: quizDraft.lengthChoice, timePerRound: quizDraft.seconds, ...communication,
      }, { allowGuests });
    }
    const patch = { rounds, timePerRound: timePerRound || NO_TIMER_SECONDS, location: mapSlug,
      displayLocation: mapName, nm: svMode !== 'moving', npz: svMode === 'nmpz', ...communication };
    const teamChanged = TEAM_SUPPORT && (draftTeam.enabled !== classicTeam.enabled
      || draftTeam.scoring !== classicTeam.scoring || draftTeam.allowTeamPick !== classicTeam.allowTeamPick);
    const extras = { team: teamChanged ? draftTeam : undefined, allowGuests };
    if (quizPickerEnabled) return state.setPartyOptions({ mode: DEFAULT_MODE, ...patch }, extras);
    if (!wsService.isVerified || !wsService.send({ type: 'setPrivateGameOptions', ...patch })) return false;
    if (extras.team) state.setTeamConfig(extras.team);
    if (extras.allowGuests !== undefined) state.setPartySecurity({ allowGuests: extras.allowGuests });
    return true;
  };

  const chooseGame = (mode: string) => {
    if (partyControlsBlocked || !quizPickerEnabled || !game || !draftIsCurrent()) return;
    if (mode !== DEFAULT_MODE && !quizDrafts[mode]) {
      const draft = readQuizDraft(game, mode, countryCode);
      if (!draft) return;
      setQuizDrafts((previous) => ({ ...previous, [mode]: draft }));
    }
    setEditMode(mode);
  };

  const playerCount = players?.length ?? 0;
  // 2v2 staging caps at 2 seats; open parties effectively never fill. Full →
  // the invite button greys out (the friends modal + server re-check too, so
  // all layers agree — web partyLobby.js `partyFull`).
  const seatCount = maxPlayers ?? (is2v2 ? 2 : Infinity);
  const partyFull = playerCount >= seatCount;

  // Team columns. The unassigned strip should be empty by server invariant —
  // render it defensively anyway so no payload ordering can ever drop a
  // player from the roster (rule carried to the results grouping too).
  const roster = players ?? [];
  const teamA = teamGame ? roster.filter((p) => p.team === 'a') : [];
  const teamB = teamGame ? roster.filter((p) => p.team === 'b') : [];
  const unassigned = teamGame ? roster.filter((p) => p.team !== 'a' && p.team !== 'b') : [];
  const { enoughPlayers, teamBlocked } = partyStartStatus(roster, teamGame);
  // Web parity (partyLobby.js generatingBlocked): locations generate while the
  // lobby sits open, and MID-GAME broadcasts never re-send them (only start()
  // and end() include `locations`) — so a game started early leaves every
  // client permanently missing the ungenerated rounds' panoramas: an
  // unrecoverable "Loading…" the moment such a round begins. Block Start until
  // the server holds all of them. Only blocks when both counts are known
  // (matching web's `rounds > generated` undefined semantics).
  const generatingBlocked = game?.ready === false || (usesPanorama(activeMode) &&
    typeof serverRounds === 'number' && typeof generated === 'number' && generated < serverRounds);
  const startDisabled = !enoughPlayers || teamBlocked || generatingBlocked || partyControlsBlocked;
  const canMove = (p: { id: string }) => !!(isHost || (allowTeamPick && p.id === myId));

  // Pulse the row that just switched columns (optimistic move or broadcast) —
  // web partyLobby.js movedIds. The clear-timer lives in a REF, decoupled
  // from the effect cleanup: any fingerprint change inside the 450ms window
  // (another player moving, a roster broadcast) re-runs the effect, and an
  // effect-owned timer would be cancelled by the cleanup — leaving the pulse
  // highlight stuck on until the next move.
  const [movedIds, setMovedIds] = useState<Set<string>>(() => new Set());
  const prevTeamsRef = useRef<Record<string, string | undefined>>({});
  const movedClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const teamFingerprint = roster.map((p) => `${p.id}:${p.team ?? ''}`).join(',');
  useEffect(() => {
    const cur: Record<string, string | undefined> = {};
    for (const p of roster) cur[p.id] = p.team;
    const moved = Object.keys(cur).filter(
      (id) => prevTeamsRef.current[id] && cur[id] && prevTeamsRef.current[id] !== cur[id],
    );
    prevTeamsRef.current = cur;
    if (moved.length) {
      setMovedIds(new Set(moved));
      if (movedClearTimerRef.current) clearTimeout(movedClearTimerRef.current);
      movedClearTimerRef.current = setTimeout(() => {
        movedClearTimerRef.current = null;
        setMovedIds(new Set());
      }, 450);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamFingerprint]);
  useEffect(
    () => () => {
      if (movedClearTimerRef.current) clearTimeout(movedClearTimerRef.current);
    },
    [],
  );

  // Per-row lobby controls: team-move chevron(s) + host kick. Rendered into
  // PlayerList's rowAccessory slot so the shared row shell stays team-blind.
  const rowAccessory = (p: (typeof roster)[number], opts?: { unassigned?: boolean }) => {
    const showKick = !!isHost && !is2v2 && p.id !== myId;
    const showMove = teamGame && canMove(p);
    if (!showKick && !showMove) return null;
    return (
      <View style={styles.rowControls}>
        {showMove && opts?.unassigned && (
          <>
            <Pressable hitSlop={6} style={styles.moveBtn} onPress={() => useMultiplayerStore.getState().setPlayerTeam(p.id, 'a')}>
              <Ionicons name="chevron-back" size={16} color="rgba(255,255,255,0.8)" />
            </Pressable>
            <Pressable hitSlop={6} style={styles.moveBtn} onPress={() => useMultiplayerStore.getState().setPlayerTeam(p.id, 'b')}>
              <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.8)" />
            </Pressable>
          </>
        )}
        {showMove && !opts?.unassigned && (p.team === 'a' || p.team === 'b') && (
          <Pressable
            hitSlop={6}
            style={styles.moveBtn}
            onPress={() => useMultiplayerStore.getState().setPlayerTeam(p.id, p.team === 'a' ? 'b' : 'a')}
          >
            {/* Arrow points at the OTHER team's card: beside it in the grid,
                above/below it when the narrow layout stacks the teams. */}
            <Ionicons
              name={
                stackTeams
                  ? p.team === 'a' ? 'chevron-down' : 'chevron-up'
                  : p.team === 'a' ? 'chevron-forward' : 'chevron-back'
              }
              size={16}
              color="rgba(255,255,255,0.8)"
            />
          </Pressable>
        )}
        {showKick && (
          <Pressable
            hitSlop={6}
            style={styles.kickBtn}
            onPress={() => {
              haptics.light();
              Alert.alert(t('makeHost'), t('makeHostConfirm', { name: p.username }), [
                { text: t('cancel'), style: 'cancel' },
                {
                  text: t('makeHost'),
                  onPress: () => useMultiplayerStore.getState().transferHost(p.id),
                },
              ]);
            }}
          >
            {/* Crown, not a star — web parity (partyLobby.js FaCrown make-host
                button; FontAwesome6 is the same glyph family). */}
            <FontAwesome6 name="crown" size={13} color="#e7c04b" />
          </Pressable>
        )}
        {showKick && (
          <Pressable
            hitSlop={6}
            style={styles.kickBtn}
            onPress={() => {
              haptics.light();
              Alert.alert(t('kickPlayer'), t('kickConfirm', { name: p.username }), [
                { text: t('cancel'), style: 'cancel' },
                {
                  text: t('kickPlayer'),
                  style: 'destructive',
                  onPress: () => useMultiplayerStore.getState().kickPlayer(p.id),
                },
              ]);
            }}
          >
            <Ionicons name="close" size={16} color="#ff6b6b" />
          </Pressable>
        )}
      </View>
    );
  };

  const handleStart = () => {
    if (!enoughPlayers) {
      Alert.alert(t('needPlayersTitle'), t('needMorePlayers'));
      return;
    }
    if (teamBlocked) {
      Alert.alert(t('teams'), t('teamNeedsPlayers'));
      return;
    }
    const live = useMultiplayerStore.getState();
    const gd = live.gameData;
    if (startDisabled || live.partyOptionsPending || live.rejoiningGame || !gd?.host || gd.state !== 'waiting' || wsService.checkingLiveness) return;
    haptics.medium();
    wsService.send({ type: 'startGameHost', ...(gd.configRevision == null ? {} : {
      gameId: gd.gameId, configRevision: gd.configRevision, runId: gd.runId, expectedPhase: gd.state,
    }) });
  };

  // Find Match: host queues the 2v2 staging lobby (solo or duo). The ad runs
  // BEFORE the queue entry, exactly like the 1v1 queue joins in home.tsx — the
  // server matches on its own clock, so queueing behind a covering ad could
  // start the round unseen. (Web has no ad here; deliberate mobile pattern.)
  const handleFindMatch = async () => {
    haptics.medium(); // click rides SfxPressable

    await runGameInterstitial('2v2');
    useMultiplayerStore.getState().find2v2Match();
  };

  const handleCancelSearch = () => {
    haptics.light(); // click rides SfxPressable

    useMultiplayerStore.getState().cancelTeammateSearch();
  };

  const handleShareCode = async () => {
    if (!gameCode) return;
    haptics.light();
    Animated.sequence([
      Animated.timing(copyIconScale, { toValue: 1.4, duration: 150, useNativeDriver: true }),
      Animated.timing(copyIconScale, { toValue: 1, duration: 150, useNativeDriver: true }),
    ]).start();
    try {
      await Share.share({
        message: t('shareJoinPartyMessage', { link: getPartyLink(gameCode) }),
        title: t('sharePartyInviteTitle'),
      });
    } catch {
      // User cancelled the share sheet — no-op.
    }
  };

  // On short phones, put the actions beside the social controls to leave more room for players.
  const safeHeight = height - insets.top - insets.bottom;
  const compact = !is2v2 && safeHeight <= 640;
  const shortWide = wideParty && safeHeight < 320;
  const smallCode = !is2v2 && (safeWidth < 340 || (wideParty && (compact || safeWidth < 720)));
  const compactFooter = compact && !wideParty;
  const editInFooter = wideParty && compact;
  const social = (emotesShown && !serverDisableEmotes) || (chatShown && !serverDisableChat && !game?.hostGuest);
  const waitingForHost = !isHost && !is2v2 && (
    <Text style={styles.waitingText}>{t('waitingForHostToStart')}...</Text>
  );
  // In a full 2v2 duo the invite button leaves the layout. Only iOS animates
  // its removal to avoid Android's addViewAt crash on exiting views.
  const inviteButton = isHost && !(is2v2 && partyFull) && (
    <ReAnimated.View
      style={wideParty && styles.wideAction}
      entering={Platform.OS === 'ios' ? FadeIn.duration(220) : undefined}
      exiting={Platform.OS === 'ios' ? FadeOut.duration(180) : undefined}
    >
      <Pressable
        style={({ pressed }) => [
          styles.optionsBtn,
          editInFooter && styles.footerInvite,
          pressed && { opacity: 0.85 },
          (partyFull || teammateSearch) && styles.optionsBtnDisabled,
        ]}
        onPress={() => {
          haptics.light();
          setInviteModalVisible(true);
        }}
        // Disabled while full, and during stage-1 teammate matchmaking:
        // the matcher can claim the one empty seat at any moment, so an
        // invite accepted mid-search would race the random pairing for
        // it. Cancel the search first to invite a friend instead.
        disabled={partyFull || teammateSearch}
      >
        {!editInFooter && <Ionicons name="people" size={18} color={colors.white} />}
        <Text style={styles.optionsBtnText}>{t('inviteFriends')}</Text>
      </Pressable>
    </ReAnimated.View>
  );

  // Keep the roster visible on short landscape phones even when the edit label wraps.
  const editable = isHost && !partyControlsBlocked;
  const editButton = !is2v2 && game && isHost && (
    <Pressable style={({ pressed }) => [
      styles.optionsBtn, editInFooter ? [styles.wideAction, styles.footerAction] : styles.editButton,
      (pressed || !editable) && styles.optionsBtnDisabled,
    ]} accessibilityRole="button" disabled={!editable} onPress={() => openEditor()}>
      <Text style={styles.optionsBtnText}>{t('editOptions')}</Text>
    </Pressable>
  );

  const summary = !is2v2 && game && (() => {
    const seconds = (serverTimePerRound ?? 30_000) / 1000;
    const count = quiz?.race ? game.raceCount : serverRounds;
    const title = quiz ? partyGameLabel(activeMode) : serverDisplayLocation ?? t('world');
    const detailItems = ([
      { field: 'region', label: quiz?.supportsRegion && game.region && partyRegionLabel(activeMode, game.region) },
      { field: 'streetView', label: !quiz && (serverNpz ? 'NMPZ' : serverNm && 'NM') },
      { field: 'rounds', label: count != null && (quiz ? partyQuizLabels(t, activeMode, game.region).summary(count) : t('roundsCount', { rounds: count })) },
      { field: 'timer', label: !quiz?.race && (seconds >= NO_TIMER_SECONDS ? t('timerOff') : t('secondsShort', { secs: seconds })) },
      { field: 'format', label: teamGame && t('teamDuel') },
    ] as const).filter(item => item.label);
    const editGame = () => openEditor(quiz ? 'game' : undefined);
    return (
      <View style={[styles.settingsPreview, wideParty && styles.widePreview]}>
        <View style={styles.settingsGame}>
          <Pressable disabled={!editable} accessible={false} onPress={editGame}>
            <PartyGameArtwork mode={activeMode} map={game.map} region={game.region} size={safeWidth < 380 || (wideParty && compact) ? 34 : 40} />
          </Pressable>
          <View style={styles.settingsDetails}>
            <Pressable disabled={!editable} accessibilityRole={editable ? 'button' : 'text'} onPress={editGame}>
              <Text style={styles.settingsValue}>{title}</Text>
            </Pressable>
            <View style={styles.settingsMeta}>
              {detailItems.map(({ field, label }, index) => {
                const canEdit = editable && !(field === 'rounds' && quiz?.pool === 'board');
                return <Pressable key={field} disabled={!canEdit} style={styles.settingsMetaItem}
                  accessibilityLabel={String(label)} accessibilityRole={canEdit ? 'button' : 'text'} onPress={() => openEditor(field)}>
                  {index > 0 && (
                    <Text accessible={false} style={[styles.settingsPreviewText, styles.settingsDash]}>-</Text>
                  )}
                  <Text style={styles.settingsPreviewText}>{label}</Text>
                </Pressable>;
              })}
            </View>
          </View>
        </View>
        {!editInFooter && editButton}
      </View>
    );
  })();

  return (
    <View style={styles.container}>
      <SiteBackground style={StyleSheet.absoluteFill}/>
      <View style={styles.darkOverlay} />
      <LinearGradient
        colors={[
          'rgba(20, 65, 25, 0.85)',
          'rgba(20, 65, 25, 0.6)',
          'rgba(0, 0, 0, 0.7)',
        ]}
        style={StyleSheet.absoluteFill}
      />
      <ReAnimated.View
        key={game.gameId}
        entering={!isHost && !is2v2 ? FadeIn.duration(320).reduceMotion(ReduceMotion.Never) : undefined}
        style={[
          styles.flex,
          {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={[styles.header, (isLandscape || compact) && styles.headerLandscape, shortWide && styles.noVerticalPadding]}>
          {onLeave && <BackButton onPress={onLeave} />}
          <Text style={styles.headerTitle}>
            {is2v2
              ? t('twovtwoTeamLobby')
              : isHost
                ? t('yourPrivateGame')
                : t('gameLobby')}
          </Text>
          {/* Sound settings — the header slot mirrors web's navbar speaker
              (private waiting lobbies only, guests included). */}
          <Pressable
            onPress={() => {
              haptics.light(); // click rides SfxPressable
              setSoundModalVisible(true);
            }}
            style={styles.backBtn}
            accessibilityLabel={t('audioSettings')}
          >
            <Ionicons
              name={bothMuted ? 'volume-mute-outline' : 'volume-high-outline'}
              size={22}
              color={colors.white}
            />
          </Pressable>
        </View>

        {/* Rescue link (web partyLobby.js subtitle slot): players holding a
            friend's code keep tapping 2v2 and landing here instead of the
            join screen. Navigation + leave are owned by the unified screen
            (onJoinWithCode): both guards that can stomp this exit — the
            removal guard and the ownerless-teardown effect — live
            there, and only there can the leave be flagged as deliberate. */}
        {is2v2 && playerCount < 2 && (
          <Pressable
            disabled={teammateSearch}
            aria-hidden={teammateSearch}
            onPress={() => {
              haptics.light();
              onJoinWithCode();
            }}
            hitSlop={{ top: 8, bottom: 8, left: 16, right: 16 }}
            style={({ pressed }) => [styles.joinLink, pressed && { opacity: 0.7 }, teammateSearch && styles.hiddenWhileSearching]}
          >
            <Text style={styles.joinLinkText}>{t('twovtwoHaveCode')}</Text>
          </Pressable>
        )}

        <View style={[styles.body, sidebar && styles.bodyLandscape, wideParty && styles.wideParty]}>
        <View style={styles.flex}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.scrollContent, sidebar && styles.scrollContentLandscape, compact && styles.compactScroll, shortWide && styles.shortScroll]}
        >
          <View style={[
            styles.partyInfo,
            compact && styles.compactInfo,
            wideParty && styles.wideInfo,
            shortWide && styles.noVerticalPadding,
          ]}>
            <View style={[
              styles.codeSection,
              isLandscape && styles.codeSectionLandscape,
              compact && styles.compactCode,
              wideParty && styles.wideCode,
              shortWide && styles.noVerticalPadding,
            ]}>
              <View style={[styles.codeLabelRow, compact && isLandscape && { marginBottom: 2 }]}>
                <Text style={styles.codeLabel}>{t('gameCode')}</Text>
                {/* Streamer mode: mask the code on screen while keeping it
                    shareable (web partyLobby.js eye toggle). */}
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    haptics.light();
                    setCodeHidden((v) => !v);
                  }}
                  accessibilityLabel={t(codeHidden ? 'showCode' : 'hideCode')}
                >
                  <Ionicons
                    name={codeHidden ? 'eye-off-outline' : 'eye-outline'}
                    size={16}
                    color="rgba(255,255,255,0.5)"
                  />
                </Pressable>
                {/* Lock lives by the code (web partyLobby parity): one tap,
                    instant, sends ONLY the locked field. Gold while engaged. */}
                {!!isHost && !is2v2 && (
                  <Pressable
                    hitSlop={8}
                    onPress={() => {
                      haptics.light();
                      useMultiplayerStore.getState().setPartySecurity({ locked: !serverLocked });
                    }}
                  >
                    <Ionicons
                      name={serverLocked ? 'lock-closed' : 'lock-open-outline'}
                      size={16}
                      color={serverLocked ? '#e7c04b' : 'rgba(255,255,255,0.5)'}
                    />
                  </Pressable>
                )}
              </View>
              <Pressable onPress={handleShareCode} accessibilityRole="button" style={styles.shareCode}>
                <View style={styles.codeRow}>
                  <Text maxFontSizeMultiplier={1.1} style={[styles.codeText, smallCode && styles.smallCode]}>{codeHidden ? '••••••' : gameCode}</Text>
                  <Animated.View style={{ transform: [{ scale: copyIconScale }] }}>
                    <Ionicons
                      name="share-outline"
                      size={20}
                      color="rgba(255,255,255,0.6)"
                    />
                  </Animated.View>
                </View>
                {!compact && <Text style={styles.codeHint}>{t('tapToShareInviteLink')}</Text>}
              </Pressable>
            </View>

            {summary}
          </View>

          {/* Players / Teams */}
          <View style={[styles.section, compact && { gap: 6 }]}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>
                {/* Web parity: show the cap whenever the server sent one
                    ("3/200"), not only for 2v2. */}
                {teamGame
                  ? t('teams')
                  : t('playersCount', {
                      cnt: Number.isFinite(seatCount) ? `${playerCount}/${seatCount}` : playerCount,
                    })}
              </Text>
              {teamGame && isHost && (
                <Pressable
                  style={({ pressed }) => [
                    styles.shuffleBtn,
                    pressed && { opacity: 0.7 },
                    playerCount < 2 && { opacity: 0.4 },
                  ]}
                  disabled={playerCount < 2}
                  onPress={() => {
                    haptics.light();
                    useMultiplayerStore.getState().shuffleTeams();
                  }}
                >
                  <Ionicons name="shuffle" size={14} color={colors.white} />
                  <Text style={styles.shuffleBtnText}>{t('shuffleTeams')}</Text>
                </Pressable>
              )}
              {teamGame && (
                <Text style={styles.teamCount}>{`${teamA.length}v${teamB.length}`}</Text>
              )}
            </View>

            {teamGame ? (
              <>
                <View style={[styles.teamColumns, stackTeams && styles.teamColumnsStacked]}>
                  {([['a', teamA], ['b', teamB]] as const).map(([teamKey, teamPlayers]) => (
                    <View
                      key={teamKey}
                      style={[
                        styles.teamColumn,
                        shortWide && styles.shortTeam,
                        roster.find((p) => p.id === myId)?.team === teamKey && styles.teamColumnMine,
                      ]}
                    >
                      <View style={styles.teamColumnHead}>
                        <Text style={styles.teamColumnName}>
                          {t(teamKey === 'a' ? 'team1' : 'team2')}
                        </Text>
                        <Text style={styles.teamColumnCount}>{teamPlayers.length}</Text>
                      </View>
                      <PlayerList
                        players={teamPlayers}
                        myId={myId}
                        mode="lobby"
                        showLobbyElo
                        highlightIds={movedIds}
                        rowAccessory={(p) => rowAccessory(p)}
                      />
                      {teamPlayers.length === 0 && (
                        <Text style={styles.teamEmptyText}>
                          {isHost ? t('teamNeedsPlayer') : t('noPlayersYet')}
                        </Text>
                      )}
                    </View>
                  ))}
                </View>
                {unassigned.length > 0 && (
                  <PlayerList
                    players={unassigned}
                    myId={myId}
                    mode="lobby"
                    showLobbyElo
                    highlightIds={movedIds}
                    rowAccessory={(p) => rowAccessory(p, { unassigned: true })}
                  />
                )}
                {!isHost && allowTeamPick && (
                  <Text style={styles.teamHintText}>{t('youCanSwitchTeams')}</Text>
                )}
              </>
            ) : (
              <>
                <PlayerList
                  players={roster}
                  myId={myId}
                  mode="lobby"
                  showLobbyElo
                  rowAccessory={(p) => rowAccessory(p)}
                />
                {/* The 2v2 staging lobby shows its one empty seat explicitly —
                    idle it waits for a teammate, mid-search it spins (web
                    partyLobby.js empty-seat row). */}
                {is2v2 && playerCount < 2 && (
                  <View style={styles.emptySeat}>
                    {teammateSearch && <ActivityIndicator size="small" color="rgba(255,255,255,0.7)" />}
                    <Text style={styles.emptySeatText}>
                      {teammateSearch ? t('findingTeammate') : t('waitingForTeammate')}...
                    </Text>
                  </View>
                )}
              </>
            )}
          </View>

          {!wideParty && !(compact && social) && waitingForHost}
        </ScrollView>
        {compactFooter && (social || isHost) && (
          <View style={[styles.socialRow, social && styles.socialSpace]}>
            {isHost ? inviteButton : waitingForHost}
          </View>
        )}
        </View>

        <View
          style={[
            styles.footer,
            sidebar && styles.footerLandscape,
            sidebar && { width: Math.min(320, Math.max(260, width * 0.4)) },
            compactFooter && styles.compactFooter,
            wideParty && styles.wideFooter,
            editInFooter && isHost && styles.phoneActions,
            shortWide && styles.shortFooter,
          ]}
          onLayout={(e) => setFooterHeight(e.nativeEvent.layout.height)}
        >
          {wideParty && waitingForHost}
          {editInFooter && editButton}
          {!compactFooter && inviteButton}

          {is2v2 && (
            <ReAnimated.View
              layout={LinearTransition.duration(220).easing(ReEasing.out(ReEasing.cubic))}
              style={styles.footerCluster}
            >
          {/* 2v2 primary action: Find Match (host, idle) / Cancel (searching).
              One button + at most one status line, web footer parity. */}
          {isHost && !teammateSearch && (
            <Pressable
              style={({ pressed }) => [
                styles.startBtn,
                queueCountdown != null && styles.startBtnDisabled,
                pressed && queueCountdown == null && { opacity: 0.85 },
              ]}
              onPress={handleFindMatch}
              disabled={queueCountdown != null}
            >
              <Text style={styles.startBtnText}>
                {queueCountdown != null
                  ? `${t('queueingIn', { s: queueCountdown })}…`
                  : t('findMatch')}
              </Text>
            </Pressable>
          )}

          {teammateSearch && (
            <Pressable
              style={({ pressed }) => [styles.optionsBtn, pressed && { opacity: 0.85 }]}
              onPress={handleCancelSearch}
            >
              <Text style={styles.optionsBtnText}>{t('cancel')}</Text>
            </Pressable>
          )}

          {/* 2v2 status line (priority mirrors web): non-host countdown →
              solo hint. Parties keep their existing body status text. */}
          {(() => {
            let status: string | null = null;
            if (queueCountdown != null && !isHost) status = `${t('queueingIn', { s: queueCountdown })}…`;
            else if (!isHost) status = `${t('waitingForHostToStart')}...`;
            else if (playerCount < 2) status = t('twovtwoSoloHint');
            return status ? <Text aria-hidden={teammateSearch} style={[styles.waitingText, teammateSearch && styles.hiddenWhileSearching]}>{status}</Text> : null;
          })()}
            </ReAnimated.View>
          )}

          {isHost && !is2v2 && (
            <Pressable
              style={({ pressed }) => [
                styles.startBtn,
                wideParty && styles.wideAction,
                editInFooter && styles.footerAction,
                startDisabled ? styles.startBtnDisabled : styles.startReady,
                pressed && !startDisabled && { opacity: 0.85 },
              ]}
              onPress={handleStart}
              disabled={startDisabled}
            >
              {!startDisabled && <Ionicons name="play" size={17} color={colors.white} />}
              <Text style={[styles.startBtnText, editInFooter && styles.optionsBtnText]}>
                {!enoughPlayers
                  ? t('waitingForPlayersShort')
                  : teamBlocked
                    ? t('teamNeedsPlayers')
                    : generatingBlocked
                      ? game?.partyMapUnavailable ? t('selectMap') : `${t('generating')}...`
                      : t('startGame')}
              </Text>
            </Pressable>
          )}
        </View>
        </View>
      </ReAnimated.View>

      {/* Emote FAB — web parity: lobbies are chatty (server broadcasts emotes in
          the 'waiting' state; stage-1 teammate search included). Names always show
          here: lobby gameData is never a duel, matching web's hideName derivation.
          hidden while the options sheet is up: MapSelectorModal is an INLINE
          sheet (zIndex 100), not a native Modal, so the FAB (zIndex 1300) would
          float on top of it — the native invite/sound Modals cover it for free. */}
      {emotesShown && !serverDisableEmotes && fabOffsetReady && (
        <EmoteReactions hidden={!!editMode} bottomOffset={fabOffset} />
      )}

      {/* Chat FAB — bottom-right (emotes own bottom-left). Lobbies are always
          private, so the audience gate is trivially satisfied here; the host
          disableChat toggle and the raw server gates still apply. */}
      {chatShown && !serverDisableChat && fabOffsetReady && (
        <GameChat
          hidden={!!editMode}
          bottomOffset={fabOffset}
          stackUp={emotesShown && !serverDisableEmotes}
        />
      )}

      <InviteFriendsModal
        visible={inviteModalVisible}
        onClose={() => setInviteModalVisible(false)}
      />

      {/* Sound modal — ONLY the two shared slider rows (web soundModal.js:
          a true centered modal, deliberately not the full settings page). */}
      <Modal
        visible={soundModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSoundModalVisible(false)}
        supportedOrientations={['portrait', 'landscape']}
      >
        <Pressable sfx="none" style={styles.soundModalOverlay} onPress={() => setSoundModalVisible(false)}>
          {/* Inner pressable swallows taps so touching a slider can't close. */}
          <Pressable sfx="none" style={styles.soundModalCard} onPress={() => {}}>
            <View style={styles.soundModalHeader}>
              <Text style={styles.soundModalTitle}>{t('audioSettings')}</Text>
              <Pressable
                hitSlop={8}
                onPress={() => setSoundModalVisible(false)}
                accessibilityLabel={t('cancel')}
              >
                <Ionicons name="close" size={22} color="rgba(255,255,255,0.7)" />
              </Pressable>
            </View>
            <VolumeSliders />
          </Pressable>
        </Pressable>
      </Modal>

      <MapSelectorModal
        visible={!!editMode}
        onClose={() => { draftScope.current = null; setEditMode(null); }}
        onSave={() => {
          if (!saveOptions()) return false;
          // Our own revision update can arrive before the exit animation finishes.
          // Retire the draft now, but let onClose remove the visible editor.
          draftScope.current = null;
          return true;
        }}
        partyGame={editMode ? {
          initialField: editField,
          mode: editMode,
          label: partyGameLabel(editMode),
          artwork: <PartyGameArtwork mode={editMode} region={quizDraft?.region} size={width <= 560 ? 32 : 44} />,
          mapArtwork: <PartyGameArtwork mode={DEFAULT_MODE} map={mapSlug} size={49} />,
          mapLabel: editMode === DEFAULT_MODE ? mapName : undefined,
          choices: quizPickerEnabled ? [DEFAULT_MODE, ...HUB_ORDER].map((id) => ({
            key: id, label: partyGameLabel(id),
            artwork: <PartyGameArtwork mode={id} region={quizDrafts[id]?.region ?? game?.partyPreferences?.[id]?.region ?? defaultRegion(id, countryCode)} size={30} />,
            disabled: id !== DEFAULT_MODE && !!game?.partyQuizBlocked,
          })) : [],
          onChange: chooseGame,
          unavailable: game?.partyQuizBlocked,
        } : undefined}
        quizOptions={quizDraft ? <PartyQuizOptions countryCode={countryCode} key={quizDraft.mode} draft={quizDraft} initialField={editMode === activeMode ? editField : undefined}
          onChange={(draft) => setQuizDrafts((previous) => ({ ...previous, [draft.mode]: draft }))} /> : undefined}
        onSelectMap={(slug, name) => {
          setMapSlug(slug);
          setMapName(name);
        }}
        currentMapSlug={mapSlug}
        svMode={svMode}
        onSvModeChange={setSvMode}
        timerEnabled={timePerRound !== 0}
        onTimerToggle={(v) => setTimePerRound(v ? 30 : 0)}
        timerDuration={timePerRound}
        onTimerDurationChange={setTimePerRound}
        rounds={rounds}
        onRoundsChange={setRounds}
        comms={comms}
        onCommsChange={setComms}
        // Guests choose emotes or off; only account hosts may open a chat room.
        commsChoices={canHostChat ? ['chat', 'emotes', 'none'] : ['emotes', 'none']}
        // Guest access rides its own wire message (store action), never
        // sendOptions — setPrivateGameOptions regenerates locations. The
        // LOCK control is the button by the game code, not in this modal.
        allowGuests={draftGuests}
        onAllowGuestsChange={guestHost ? undefined : setDraftGuests}
        teamConfig={TEAM_SUPPORT ? draftTeam : undefined}
        onTeamConfigChange={TEAM_SUPPORT ? (next) => {
          if (next.enabled && !draftTeam.enabled && timePerRound === 30) setTimePerRound(60);
          if (!next.enabled && draftTeam.enabled && timePerRound === 60) setTimePerRound(30);
          setDraftTeam(next);
        } : undefined}
      />
    </View>
  );
}

// A fractional pixel in the gap can make Yoga wrap the last item even when it fits.
const detailGap = PixelRatio.roundToNearestPixel(14);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  darkOverlay: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  headerLandscape: { paddingVertical: spacing.xs },
  backBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { flexShrink: 1, textAlign: 'center', color: colors.white, fontSize: fontSizes.lg, fontFamily: 'Lexend-Bold' },
  body: { flex: 1 },
  bodyLandscape: { flexDirection: 'row' },
  scroll: { flex: 1 },
  scrollContent: { padding: spacing.lg, gap: spacing.xl },
  compactScroll: { paddingVertical: 4, gap: 8 },
  compactCode: { paddingVertical: 6, paddingHorizontal: 8 },
  socialRow: { paddingHorizontal: spacing.lg, paddingBottom: 12, paddingTop: 4, minHeight: 64, justifyContent: 'center' },
  socialSpace: { paddingLeft: 72 },
  compactFooter: { paddingVertical: 4, gap: 6 },
  wideParty: { width: '100%', maxWidth: 880, alignSelf: 'center' },
  partyInfo: { gap: spacing.xl },
  compactInfo: { gap: 8 },
  wideInfo: {
    flexDirection: 'row', alignItems: 'center', gap: 0, paddingVertical: spacing.xs,
    backgroundColor: 'rgba(255, 255, 255, 0.08)', borderRadius: 16,
  },
  wideCode: {
    width: '42%', backgroundColor: 'transparent', borderRadius: 0,
    borderRightWidth: 1, borderRightColor: 'rgba(255, 255, 255, 0.12)',
  },
  widePreview: { flex: 1, paddingHorizontal: spacing.md },
  wideFooter: {
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center',
    paddingHorizontal: 72, paddingVertical: spacing.sm, minHeight: 72, gap: spacing.md,
  },
  noVerticalPadding: { paddingVertical: 0 },
  shortScroll: { paddingVertical: 0, gap: 4 },
  shortTeam: { paddingVertical: 2, gap: 0 },
  shortFooter: { minHeight: 62, paddingVertical: 6 },
  phoneActions: { alignItems: 'stretch', gap: spacing.sm, paddingRight: spacing.lg },
  footerInvite: { flexGrow: 1, paddingVertical: 6 },
  footerAction: { paddingVertical: 6, paddingHorizontal: 4 },
  wideAction: { flex: 1, maxWidth: 288, justifyContent: 'center' },
  scrollContentLandscape: { paddingRight: spacing.md, gap: spacing.md },
  codeSection: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 16,
    padding: spacing.xl,
  },
  codeSectionLandscape: { padding: spacing.md },
  codeLabel: {
    flexShrink: 1,
    color: 'rgba(255, 255, 255, 0.5)',
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend-SemiBold',
    letterSpacing: 2,
    // No marginBottom: codeLabelRow owns the spacing — a leftover margin here
    // shoved the label up inside the centered row, sinking the eye toggle.
  },
  shareCode: { alignSelf: 'stretch', alignItems: 'center' },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, maxWidth: '100%' },
  codeText: { flexShrink: 1, color: colors.white, fontSize: 36, fontFamily: 'Lexend-Bold', letterSpacing: 8 },
  smallCode: { fontSize: 26, letterSpacing: 4 },
  codeHint: {
    textAlign: 'center',
    color: 'rgba(255,255,255,0.45)',
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend',
    marginTop: spacing.sm,
  },
  section: { gap: spacing.md },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  sectionTitle: { color: colors.white, fontSize: fontSizes.md, fontFamily: 'Lexend-Bold', flex: 1 },
  codeLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  // ── Team-mode roster (web party-lobby__teams) ──────────────────────────
  shuffleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 5,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.full,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  shuffleBtnText: { color: colors.white, fontSize: fontSizes.xs, fontFamily: 'Lexend-SemiBold' },
  teamCount: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: fontSizes.sm,
    fontFamily: 'Lexend-Bold',
  },
  teamColumns: { flexDirection: 'row', gap: spacing.sm },
  // Narrow layouts: one full-width team card under the other (web ≤560px).
  teamColumnsStacked: { flexDirection: 'column' },
  teamColumn: {
    flex: 1,
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  teamColumnMine: { borderColor: 'rgba(74, 222, 128, 0.45)' },
  teamColumnHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
    marginBottom: 2,
  },
  teamColumnName: { color: colors.white, fontSize: fontSizes.sm, fontFamily: 'Lexend-Bold' },
  teamColumnCount: { color: 'rgba(255,255,255,0.5)', fontSize: fontSizes.xs, fontFamily: 'Lexend-Bold' },
  teamEmptyText: {
    color: 'rgba(255,255,255,0.4)',
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend',
    textAlign: 'center',
    paddingVertical: spacing.md,
  },
  teamHintText: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: fontSizes.xs,
    fontFamily: 'Lexend',
    textAlign: 'center',
  },
  // Per-row controls in PlayerList's accessory slot (move chevrons + kick).
  rowControls: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  moveBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  kickBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,107,107,0.12)',
    marginLeft: 4,
  },
  settingsPreview: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 12, paddingVertical: 4 },
  settingsGame: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%' },
  settingsDetails: { flexShrink: 1 },
  settingsValue: { color: colors.white, fontFamily: 'Lexend-Bold', fontSize: 18 },
  editButton: { paddingVertical: 8, paddingHorizontal: 8, minHeight: 42, maxWidth: '100%', borderRadius: 9 },
  // Keep each dash in the preceding gap so it disappears at the start of a wrapped line.
  settingsMeta: { flexDirection: 'row', flexWrap: 'wrap', columnGap: detailGap, overflow: 'hidden' },
  settingsDash: { position: 'absolute', left: -detailGap, width: detailGap, textAlign: 'center' },
  settingsMetaItem: { justifyContent: 'center', minHeight: 24, maxWidth: '100%' },
  settingsPreviewText: { color: 'rgba(255,255,255,0.75)', fontSize: 13, fontFamily: 'Lexend-Medium' },
  // Keep the code, roster and Cancel in place when Find Match is tapped.
  hiddenWhileSearching: { opacity: 0 },
  waitingText: {
    color: colors.textSecondary,
    fontSize: fontSizes.sm,
    fontFamily: 'Lexend',
    textAlign: 'center',
  },
  // 2v2 rescue link under the header ("Have a game code? Join a party").
  // Web is a 0.85rem underlined text link (.party-lobby__join-link). It keeps
  // the text-link look here, but on a phone the row itself is the touch
  // target: a full 44pt row instead of a 12px label with 4px of padding.
  joinLink: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  joinLinkText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: fontSizes.sm,
    fontFamily: 'Lexend',
    textDecorationLine: 'underline',
  },
  // The 2v2 staging lobby's single empty seat (idle wait / teammate search).
  emptySeat: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: 14,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  emptySeatText: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: fontSizes.sm,
    fontFamily: 'Lexend',
  },
  optionsBtnDisabled: { opacity: 0.5 },
  // Sound modal (web soundModal.js shape: centered card, dim overlay).
  soundModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  soundModalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#12241a',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    padding: spacing.lg,
    gap: spacing.md,
  },
  soundModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  soundModalTitle: { color: colors.white, fontSize: fontSizes.md, fontFamily: 'Lexend-Bold' },
  footer: { padding: spacing.lg, gap: spacing.sm },
  // 2v2 action+status wrapper: restates the footer's gap so grouping those
  // rows under the layout-animated view changes no spacing.
  footerCluster: { gap: spacing.sm },
  // Ranked 2v2 keeps its queue controls in the landscape sidebar.
  footerLandscape: {
    justifyContent: 'center',
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: 'rgba(255, 255, 255, 0.1)',
  },
  optionsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: 14,
    borderRadius: borderRadius.lg,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  optionsBtnText: { flexShrink: 1, textAlign: 'center', color: colors.white, fontSize: fontSizes.sm, fontFamily: 'Lexend-SemiBold' },
  startBtn: {
    backgroundColor: colors.primary,
    paddingVertical: spacing.md,
    borderRadius: borderRadius.lg,
    alignItems: 'center',
  },
  startReady: {
    flexDirection: 'row', justifyContent: 'center', gap: 8,
    backgroundColor: '#208344', borderColor: '#43aa64', borderWidth: 1,
  },
  startBtnDisabled: { opacity: 0.5 },
  startBtnText: { textAlign: 'center', color: colors.white, fontSize: fontSizes.md, fontFamily: 'Lexend-Bold' },
});
