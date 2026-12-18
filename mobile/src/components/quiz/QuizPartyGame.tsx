import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AppState, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { canEndQuizRound, partyQuizOf } from '@shared/modes/party';
import { useMultiplayerStore } from '../../store/multiplayerStore';
import { useSettingsStore } from '../../store/settingsStore';
import { wsService } from '../../services/websocket';
import SiteBackground from '../SiteBackground';
import GameChat from '../multiplayer/GameChat';
import EmoteReactions from '../multiplayer/EmoteReactions';
import BackButton from '../ui/BackButton';
import QuizWebView from './QuizWebView';

type Pick = { type?: string; runId?: string; round?: number; index?: number; choice?: string; latLong?: unknown; final?: unknown };

export default function QuizPartyGame({ focused, onLeave, closeLayerRef }: {
  focused: boolean; onLeave: () => void; closeLayerRef: RefObject<(() => boolean) | null>;
}) {
  const game = useMultiplayerStore((s) => s.gameData);
  const verified = useMultiplayerStore((s) => s.verified);
  const rejoining = useMultiplayerStore((s) => s.rejoiningGame);
  const emotes = useSettingsStore((s) => s.multiplayerEmotesEnabled);
  const chat = useSettingsStore((s) => s.multiplayerChatEnabled);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [probing, setProbing] = useState(() => wsService.checkingLiveness);
  const router = useRouter();
  const sentRace = useRef<{ gameId: string; runId: string; snapshot: number; next: number } | null>(null);
  // One review screen per tap burst: a second intent before this screen
  // loses focus would push another copy.
  const reviewOpen = useRef(false);
  useEffect(() => { if (focused) reviewOpen.current = false; }, [focused]);

  useEffect(() => {
    const state = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || wsService.checkingLiveness || !wsService.isVerified) setProbing(true);
    });
    const unsub = wsService.onMessage((msg) => {
      if (msg.type === 'timeSync' || msg.type === 'verify') setProbing(false);
    });
    return () => { state.remove(); unsub(); };
  }, []);

  // The store sends the first request immediately. Retry if the server
  // throttled it or the connection dropped before the snapshot arrived.
  const syncRoom = game?.gameId;
  const syncRun = game?.race?.needsSync && game.state === 'guess' ? game.runId : null;
  useEffect(() => {
    if (!syncRoom || !syncRun || !focused || !verified || rejoining || probing) return;
    const timer = setInterval(() => {
      const live = useMultiplayerStore.getState();
      const gd = live.gameData;
      if (gd?.gameId !== syncRoom || gd.runId !== syncRun || gd.race?.runId !== syncRun || !gd.race.needsSync || gd.state !== 'guess'
        || !live.verified || live.rejoiningGame || wsService.checkingLiveness || !wsService.isVerified
        || AppState.currentState !== 'active') return;
      wsService.send({ type: 'raceResync', runId: syncRun });
    }, 2000);
    return () => clearInterval(timer);
  }, [syncRoom, syncRun, focused, verified, rejoining, probing]);

  const offset = wsService.timeOffset;
  const blocked = !verified || rejoining || probing || !focused || !!game?.race?.needsSync;
  const liveParty = useMemo(() => game && ({ gameData: game, seat: game.myId, timeOffset: offset, blocked }), [game, offset, blocked]);
  // Leaving clears gameData before the screen fades out. Keep the last frame
  // in the embed so the fade shows the round; onIntent ignores input without a game.
  const heldParty = useRef(liveParty);
  if (liveParty) heldParty.current = liveParty;
  const party = liveParty ?? heldParty.current;

  const onIntent = useCallback((gameId: string, runId: string, raw: unknown) => {
    const state = useMultiplayerStore.getState();
    const gd = state.gameData;
    if (!focused || AppState.currentState !== 'active' || !gd || gd.gameId !== gameId || gd.runId !== runId
      || !raw || typeof raw !== 'object') return;
    const pick = raw as Pick;
    const me = gd.players.find((p) => p.id === gd.myId);
    const quiz = partyQuizOf(gd.mode);
    if (!quiz || !me || pick.runId !== runId) return;
    if (pick.type === 'reviewRounds') {
      if (gd.state !== 'end' || quiz.race || !gd.roundHistory?.length || reviewOpen.current) return;
      reviewOpen.current = true;
      // Open the completed rounds read-only. Back returns to standings,
      // and a new party run dismisses the review via the live room identity.
      router.push({
        pathname: '/game/results',
        params: {
          fromHistory: 'true', multiplayer: 'true', public: 'false', myId: gd.myId,
          totalScore: String(me.score ?? 0), rounds: JSON.stringify(gd.roundHistory), players: JSON.stringify(gd.players),
        },
      });
      return;
    }
    if (!state.verified || !wsService.isVerified || wsService.checkingLiveness || state.rejoiningGame
      || !gd.ready || gd.state !== 'guess' || me.disconnected) return;

    if (quiz.race) {
      const race = gd.race;
      if (pick.type !== 'racePick' || !race || race.runId !== runId || race.standings || race.needsSync
        || !race.seats.some((seat) => seat.id === me.id)) return;
      const confirmed = race.progress[me.id] ?? 0;
      const snapshot = race.snapshotVersion ?? 0;
      const sent = sentRace.current;
      const next = sent?.gameId === gameId && sent.runId === runId && sent.snapshot === snapshot
        ? Math.max(confirmed, sent.next) : confirmed;
      const active = Date.now() + wsService.timeOffset;
      if (pick.index === next && next < race.raceCount && typeof pick.choice === 'string' && race.order[next] === pick.choice
        && active >= race.startAt && active < race.deadlineAt && wsService.send({ type: 'racePick', runId, index: next, choice: pick.choice })) {
        sentRace.current = { gameId, runId, snapshot, next: next + 1 };
      } else if (Number.isInteger(pick.index) && pick.index! >= next) {
        sentRace.current = null;
        useMultiplayerStore.setState({ gameData: { ...gd, race: { ...race, needsSync: true, snapshotVersion: snapshot + 1 } } });
        if (wsService.isVerified) wsService.send({ type: 'raceResync', runId });
      }
      return;
    }

    if (pick.round !== gd.curRound) return;
    if (pick.type === 'forceEndRound') {
      if (!canEndQuizRound(gd, Date.now() + wsService.timeOffset)) return;
      wsService.send({ type: 'forceEndRound', gameId, configRevision: gd.configRevision,
        runId, expectedPhase: gd.state, round: gd.curRound });
      return;
    }
    if (me.final) return;
    if (pick.type === 'hint' && quiz.hint && !me.usedHint) {
      wsService.send({ type: 'hint', runId, round: gd.curRound });
    } else if (pick.type === 'place' && typeof pick.final === 'boolean'
      && Array.isArray(pick.latLong) && pick.latLong.length === 2 && pick.latLong.every(Number.isFinite)
      && Math.abs(pick.latLong[0]) <= 90) {
      const [lat, long] = pick.latLong;
      wsService.send({ type: 'place', runId, round: gd.curRound, latLong: [lat, ((long % 360) + 540) % 360 - 180], final: pick.final });
    }
  }, [focused, router]);

  const onEmbedExit = useCallback((gameId: string, runId: string) => {
    const gd = useMultiplayerStore.getState().gameData;
    if (focused && gd?.gameId === gameId && gd.runId === runId && gd.host && gd.state === 'end') onLeave();
  }, [focused, onLeave]);

  const actions = [styles.actions, { top: insets.top + 8, left: insets.left + 12 }];
  // On phones the previous answer and final standings occupy the bottom corners.
  const hideSocial = !game || width < 1000 && (game.state === 'end' || (game.state === 'getready' && game.curRound > 1));

  return (
    <View style={styles.fill}>
      <SiteBackground style={StyleSheet.absoluteFill} />
      <View style={styles.dim} pointerEvents="none" />
      {party?.gameData.runId && <QuizWebView party={party} closeLayerRef={closeLayerRef} onPartyIntent={onIntent} onExit={onEmbedExit} />}
      <BackButton style={actions} onPress={onLeave} />
      {game?.runId && focused && emotes && !game.disableEmotes && <EmoteReactions hidden={hideSocial} />}
      {game?.runId && focused && chat && !game.disableChat && !game.hostGuest && <GameChat hidden={hideSocial} stackUp={emotes && !game.disableEmotes} />}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#0a1a0c' },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,.6)' },
  actions: { position: 'absolute' },
});
