/**
 * A drop in a game or lobby keeps that screen for a short time, so
 * a network blip that the server's rejoin heals does not send the player home
 * and back in. The game is torn down only when the rejoin fails. Web parity:
 * components/multiplayer/MultiplayerProvider.js (HOLD_MS, socketDropped).
 *
 * Every wait here ends on a timer. A game is never kept on the bet that the
 * server will replay it: past its ~30s rejoin window the server sends `verify`
 * and nothing about the game.
 */
import { usesPanorama } from '@shared/modes/catalog';
import { useMultiplayerStore, queueTeardownState } from '../store/multiplayerStore';
import { wsService } from './websocket';

// The server keeps a dropped seat for 30s (ws/ws.js disconnect purge). Giving up
// sooner throws away a game the rejoin would still have restored.
const HOLD_MS = 30000; // no verified socket by then: go home, as before the hold
const REPLAY_WAIT_MS = 2000; // verified, and the server sent no game: it is gone

type Timer = ReturnType<typeof setTimeout>;
type Place = { type: 'place'; latLong: [number, number]; final: boolean; round?: number };

// From a drop in a game until its rejoin is settled.
let hold: { deadline: Timer | null; replay: Timer | null } | null = null;
// The newest pin placed or locked during the hold. The server got none of it.
let heldPlace: { code: string | null | undefined; place: Place } | null = null;

function clearHold() {
  if (hold) {
    if (hold.deadline) clearTimeout(hold.deadline);
    if (hold.replay) clearTimeout(hold.replay);
  }
  hold = null;
  heldPlace = null;
}

// Ends a hold that no replay settles: nothing is held any more, and the
// service's budget follows the screen again (useWebSocket's inMultiplayer).
// A replay is settled by the store's `game` handler instead, which reads
// rejoiningGame first.
function endHold() {
  clearHold();
  const state = useMultiplayerStore.getState();
  wsService.setInGame(state.inGame || !!state.gameData || !!state.gameQueued);
  if (state.rejoiningGame) useMultiplayerStore.setState({ rejoiningGame: false });
}

// The rejoin failed: the game comes off the screen (game/[id]'s `!inGame`
// effect pops home) and the retry goes on with the full home budget.
function giveUp(key: 'connectionLostRecov' | 'rejoinFailed') {
  endHold();
  const state = useMultiplayerStore.getState();
  // The game already went another way (the player's own exit, a shutdown).
  if (!state.inGame) return;
  wsService.setInGame(false);
  useMultiplayerStore.setState({ inGame: false, gameData: null, emotes: [], rejoiningGame: false, partyOptionsPending: null, ...queueTeardownState });
  state.pushToast({ key, toastType: key === 'rejoinFailed' ? 'info' : 'error' });
}

function armDeadline() {
  const mine = hold;
  if (!mine) return;
  mine.deadline = setTimeout(() => {
    if (hold === mine) giveUp('connectionLostRecov');
  }, HOLD_MS);
}

/** True from a drop in a held game until its rejoin is settled. */
export function rejoinPending(): boolean {
  return !!hold && useMultiplayerStore.getState().inGame;
}

/**
 * The socket dropped or a forced reconnect started. True when the game stays
 * on screen; false when the caller must tear it down as before.
 */
export function holdGame(): boolean {
  const state = useMultiplayerStore.getState();
  if (hold && !state.inGame) endHold();
  if (hold) {
    // A second drop before the rejoin was settled. The first deadline stands,
    // unless a verify reply had stopped it.
    if (hold.replay) clearTimeout(hold.replay);
    hold.replay = null;
    if (!hold.deadline) armDeadline();
    return true;
  }
  // A matchmaking queue is never restored.
  if (!state.inGame || !state.gameData || state.gameQueued) return false;
  if (!usesPanorama(state.gameData.mode) && state.partyQuizVersion !== 2) return false;
  // The retry keeps the full budget, as it does after a teardown.
  wsService.setInGame(false);
  hold = { deadline: null, replay: null };
  useMultiplayerStore.setState({ rejoiningGame: true });
  armDeadline();
  return true;
}

/**
 * Run a leave once the rejoin is settled. While the socket is open with its
 * verify out, the server drops a leave sent to it, and its replay would bring
 * the game back. The hold's timers end the wait. No leave is run when the wait
 * ends with the game already torn down.
 */
export function leaveWhenSettled(leave: () => void) {
  const unsettled = () => rejoinPending() && wsService.isConnected;
  if (!unsettled()) {
    leave();
    return;
  }
  const wait = setInterval(() => {
    if (unsettled()) return;
    clearInterval(wait);
    if (useMultiplayerStore.getState().inGame) leave();
  }, 200);
}

/**
 * Send a pin. During a hold the server cannot take it, so the newest one waits
 * and goes out when the same round comes back still open.
 */
export function sendPlace(place: Place) {
  if (rejoinPending()) {
    heldPlace = { code: useMultiplayerStore.getState().gameData?.code, place };
    return;
  }
  wsService.send(place);
}

/**
 * Every server message passes here BEFORE the store handles it. Returns what
 * to send once the store has applied the message.
 */
export function holdMessage(data: any): Place[] {
  if (!hold) return [];
  const state = useMultiplayerStore.getState();
  if (!state.inGame) {
    endHold();
    return [];
  }
  if (data.type === 'verify') {
    // The server replays the game right after this when the seat is kept. The
    // socket is back, so the replay wait decides now, not the deadline.
    const mine = hold;
    if (mine.deadline) clearTimeout(mine.deadline);
    mine.deadline = null;
    if (mine.replay) clearTimeout(mine.replay);
    mine.replay = setTimeout(() => {
      if (hold === mine) giveUp('rejoinFailed');
    }, REPLAY_WAIT_MS);
    return [];
  }
  if (data.type === 'game') {
    const was = state.gameData;
    const waiting = heldPlace;
    clearHold();
    wsService.setInGame(true);
    // The same round carries on in place. Anything else (the game moved on
    // while we were away) starts from nothing, as a rejoin after a teardown.
    const loc = (gd: any) => gd?.locations?.[data.curRound - 1];
    if (!was || was.state !== data.state || was.curRound !== data.curRound || was.code !== data.code
      || was.gameId !== data.gameId || was.mode !== data.mode || was.runId !== data.runId || was.configRevision !== data.configRevision
      || loc(was)?.lat !== loc(data)?.lat || loc(was)?.long !== loc(data)?.long) {
      data.rejoinFresh = true;
      return [];
    }
    if (!usesPanorama(data.mode) || !waiting || data.state !== 'guess' || waiting.code !== data.code || waiting.place.round !== data.curRound) return [];
    // The replay carries the pin the server last saw. Put the held one on it,
    // so the screen keeps the pin the player placed.
    if (Array.isArray(data.players)) {
      data.players = data.players.map((p: any) => (p.id === data.myId
        ? { ...p, guess: waiting.place.latLong, final: waiting.place.final || p.final }
        : p));
    }
    // The server scores the last pin it was sent before the lock (Game.js
    // setGuess), and it never got this one: send the pin, then the lock.
    return waiting.place.final ? [{ ...waiting.place, final: false }, waiting.place] : [waiting.place];
  }
  if (data.type === 'gameShutdown') {
    endHold();
    // The game on screen ended while we were away (the store ignores a
    // shutdown for a finished public game).
    if (!(state.gameData?.public && state.gameData?.state === 'end')) {
      state.pushToast({ key: 'rejoinFailed', toastType: 'info' });
    }
  }
  return [];
}
