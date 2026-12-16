import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The mobile reconnect hold (mobile/src/services/rejoinHold.ts) against a fake
// store and socket: a drop keeps a Street View game on screen, and every way
// the rejoin can fail ends with the game torn down.

const h = vi.hoisted(() => {
  const h = { state: {}, sent: [], inGameBudget: [], toasts: [], open: false };
  h.store = {
    getState: () => h.state,
    setState: (patch) => { h.state = { ...h.state, ...patch }; },
  };
  return h;
});

vi.mock('@shared/modes/catalog', () => ({ usesPanorama: (mode) => !mode || mode === 'classic' }));
vi.mock('../mobile/src/store/multiplayerStore', () => ({
  useMultiplayerStore: h.store,
  queueTeardownState: { gameQueued: false },
}));
vi.mock('../mobile/src/services/websocket', () => ({
  wsService: {
    send: (msg) => { h.sent.push(msg); return true; },
    setInGame: (v) => h.inGameBudget.push(v),
    get isConnected() { return h.open; },
  },
}));

const { holdGame, holdMessage, leaveWhenSettled, rejoinPending, sendPlace } = await import('../mobile/src/services/rejoinHold.ts');

const game = (over = {}) => ({
  state: 'guess', curRound: 2, code: '123456', myId: 'me',
  locations: [{ lat: 1, long: 1 }, { lat: 2, long: 2 }],
  players: [{ id: 'me', final: false }, { id: 'other', final: false }],
  ...over,
});
const replay = (over = {}) => ({ type: 'game', ...game(over) });
const pin = (final) => ({ type: 'place', latLong: [10, 20], final, round: 2 });

describe('mobile reconnect hold', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    h.sent = [];
    h.inGameBudget = [];
    h.toasts = [];
    h.open = false;
    h.state = {
      inGame: true, gameData: game(), gameQueued: false,
      pushToast: (t) => h.toasts.push(t.key),
    };
  });
  afterEach(() => {
    // Settle any hold a test left open.
    h.state = { ...h.state, inGame: false };
    holdGame();
    vi.useRealTimers();
  });

  it('holds a Street View game and not a quiz game, a queue or no game', () => {
    h.state.gameData = game({ mode: 'countries' });
    expect(holdGame()).toBe(false);
    h.state.gameData = game();
    h.state.gameQueued = '2v2';
    expect(holdGame()).toBe(false);
    h.state = { ...h.state, gameQueued: false, inGame: false, gameData: null };
    expect(holdGame()).toBe(false);
    expect(rejoinPending()).toBe(false);

    h.state = { ...h.state, inGame: true, gameData: game() };
    expect(holdGame()).toBe(true);
    expect(rejoinPending()).toBe(true);
    expect(h.state.inGame).toBe(true);
  });

  it('goes home after the server\'s 30s rejoin window with no socket', () => {
    holdGame();
    vi.advanceTimersByTime(29999);
    expect(h.state.inGame).toBe(true);
    vi.advanceTimersByTime(1);
    expect(h.state.inGame).toBe(false);
    expect(h.state.gameData).toBeNull();
    expect(h.toasts).toEqual(['connectionLostRecov']);
    expect(rejoinPending()).toBe(false);
  });

  it('goes home 2s after a verify that brings no game', () => {
    holdGame();
    vi.advanceTimersByTime(8000);
    holdMessage({ type: 'verify' });
    // The verify stopped the 30s deadline; the replay wait decides now.
    vi.advanceTimersByTime(1999);
    expect(h.state.inGame).toBe(true);
    vi.advanceTimersByTime(1);
    expect(h.state.inGame).toBe(false);
    expect(h.toasts).toEqual(['rejoinFailed']);
  });

  it('a second drop after a verify arms the deadline again', () => {
    holdGame();
    holdMessage({ type: 'verify' });
    vi.advanceTimersByTime(1000);
    expect(holdGame()).toBe(true);
    vi.advanceTimersByTime(2000); // the old replay wait must not fire
    expect(h.state.inGame).toBe(true);
    vi.advanceTimersByTime(28000);
    expect(h.state.inGame).toBe(false);
    expect(h.toasts).toEqual(['connectionLostRecov']);
  });

  it('keeps the game when the same round is replayed', () => {
    holdGame();
    holdMessage({ type: 'verify' });
    const data = replay();
    expect(holdMessage(data)).toEqual([]);
    expect(data.rejoinFresh).toBeUndefined();
    expect(rejoinPending()).toBe(false);
    vi.advanceTimersByTime(31000);
    expect(h.state.inGame).toBe(true);
    expect(h.toasts).toEqual([]);
    expect(h.inGameBudget).toEqual([false, true]);
  });

  it('marks the replay fresh when the game moved on', () => {
    for (const over of [{ curRound: 3 }, { state: 'getready' }, { code: '654321' },
      { locations: [{ lat: 1, long: 1 }, { lat: 9, long: 9 }] }]) {
      h.state = { ...h.state, inGame: true, gameData: game() };
      holdGame();
      sendPlace(pin(true));
      const data = replay(over);
      expect(holdMessage(data)).toEqual([]);
      expect(data.rejoinFresh).toBe(true);
    }
    expect(h.sent).toEqual([]);
  });

  it('holds a locked pin and sends pin then lock when the round comes back', () => {
    holdGame();
    sendPlace(pin(false));
    sendPlace(pin(true));
    expect(h.sent).toEqual([]);
    const data = replay();
    const toSend = holdMessage(data);
    expect(toSend).toEqual([pin(false), pin(true)]);
    // The replay now shows the held pin as locked, so the screen keeps it.
    expect(data.players[0]).toEqual({ id: 'me', final: true, guess: [10, 20] });
    expect(data.players[1]).toEqual({ id: 'other', final: false });
  });

  it('sends only the moved pin when it was not locked', () => {
    holdGame();
    sendPlace(pin(false));
    const data = replay();
    expect(holdMessage(data)).toEqual([pin(false)]);
    expect(data.players[0]).toEqual({ id: 'me', final: false, guess: [10, 20] });
  });

  it('drops a held pin when the round is over on the replay', () => {
    holdGame();
    sendPlace(pin(true));
    expect(holdMessage(replay({ state: 'getready' }))).toEqual([]);
  });

  it('sends a pin straight away when nothing is held', () => {
    sendPlace(pin(true));
    expect(h.sent).toEqual([pin(true)]);
  });

  it('tells the player when the held game was shut down', () => {
    holdGame();
    holdMessage({ type: 'gameShutdown' });
    expect(h.toasts).toEqual(['rejoinFailed']);
    expect(rejoinPending()).toBe(false);
  });

  it('keeps finished results through a shutdown and ends the hold fully', () => {
    h.state.gameData = game({ public: true, duel: true, state: 'end' });
    holdGame();
    expect(h.state.rejoiningGame).toBe(true);
    holdMessage({ type: 'gameShutdown' });
    expect(h.toasts).toEqual([]);
    expect(h.state).toMatchObject({ inGame: true, rejoiningGame: false });
    expect(h.inGameBudget).toEqual([false, true]);
    expect(rejoinPending()).toBe(false);
  });

  it('ends the hold fully when the game was torn down elsewhere', () => {
    holdGame();
    // onReconnectFailed tears the game down without touching the hold.
    h.state = { ...h.state, inGame: false, gameData: null };
    vi.advanceTimersByTime(30000);
    expect(h.state.rejoiningGame).toBe(false);
    expect(h.inGameBudget).toEqual([false, false]);
    expect(h.toasts).toEqual([]);
  });

  it('leaves at once with no hold, and during a hold with the socket down', () => {
    const leave = vi.fn();
    h.open = true;
    leaveWhenSettled(leave);
    expect(leave).toHaveBeenCalledTimes(1);
    h.open = false;
    holdGame();
    leaveWhenSettled(leave);
    expect(leave).toHaveBeenCalledTimes(2);
  });

  it('holds a leave back while the verify is out, then leaves the replayed game', () => {
    const leave = vi.fn();
    holdGame();
    h.open = true;
    leaveWhenSettled(leave);
    holdMessage({ type: 'verify' });
    vi.advanceTimersByTime(1000);
    expect(leave).not.toHaveBeenCalled();
    holdMessage(replay());
    vi.advanceTimersByTime(200);
    expect(leave).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('runs no leave when the wait ends with the game torn down', () => {
    const leave = vi.fn();
    holdGame();
    h.open = true;
    leaveWhenSettled(leave);
    holdMessage({ type: 'verify' });
    vi.advanceTimersByTime(5000);
    expect(h.state.inGame).toBe(false);
    expect(leave).not.toHaveBeenCalled();
  });

  it('does nothing more once the player left the held game', () => {
    holdGame();
    h.state = { ...h.state, inGame: false, gameData: null };
    expect(rejoinPending()).toBe(false);
    vi.advanceTimersByTime(31000);
    expect(h.toasts).toEqual([]);
    expect(holdMessage(replay())).toEqual([]);
  });
});
