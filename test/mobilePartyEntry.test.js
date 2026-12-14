import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { send, alert } = vi.hoisted(() => ({ send: vi.fn(() => true), alert: vi.fn() }));
vi.mock('../mobile/node_modules/react-native/index.js', () => ({ Alert: { alert } }));
vi.mock('../mobile/src/services/websocket', () => ({ wsService: { send, isVerified: true } }));
vi.mock('../mobile/src/services/websocketConfig', () => ({ WS_QUEUE_CONFIRM_TIMEOUT_MS: 8000 }));
vi.mock('../mobile/src/store/authStore', () => ({}));
vi.mock('../mobile/src/shared/emotes', () => ({}));
vi.mock('../mobile/src/shared/locale', () => ({ t: key => key }));
vi.mock('../mobile/src/shared', () => ({ t: key => key }));
vi.mock('@shared/modes/catalog', () => import('../shared/modes/catalog.js'));
vi.mock('@shared/modes/client', () => import('../shared/modes/client.js'));
vi.mock('@shared/modes/party', () => import('../shared/modes/party.js'));
vi.mock('@shared/game/leaveConfirmation', () => import('../shared/game/leaveConfirmation.js'));

const { useMultiplayerStore: store } = await import('../mobile/src/store/multiplayerStore.ts');
const { confirmPartyEntry } = await import('../mobile/src/services/partyEntry.ts');
const roster = {
  type: 'game', gameId: 'room', state: 'waiting', configRevision: 0,
  mode: 'states', region: 'US', runId: null, players: [{ id: 'me' }],
};
const room = { ...roster, public: false, myId: 'me', host: true, code: '123456' };
const receive = store.getState().handleMessage;

beforeEach(() => {
  vi.clearAllMocks();
  store.setState(store.getInitialState(), true);
  receive({ type: 'verify', partyQuizVersion: 2 });
});

describe('mobile party entry', () => {
  it('ignores both the cancelled create reply and the roster broadcast that follows it', () => {
    const state = store.getState();
    const requestId = state.requestQuizCreate({ mode: 'states', region: 'US', islands: false, lengthChoice: 'default' });
    state.sendQuizCreate(requestId);
    state.cancelQuizCreate(requestId);
    expect(send).toHaveBeenLastCalledWith({ type: 'cancelPrivateGameCreate', requestId });
    receive({ ...room, requestId });
    receive(roster);
    expect(store.getState()).toMatchObject({ inGame: false, gameData: null });
    receive({ type: 'gameCreateCancelled', requestId });
    receive({ ...room, gameId: 'next' });
    receive({ ...roster, gameId: 'next', state: 'getready', runId: 'run' });
    receive(roster);
    expect(store.getState().gameData).toMatchObject({ gameId: 'next', state: 'getready', myId: 'me' });
  });

  it.each([
    ['new run', { host: false }, { runId: 'new', state: 'getready' }],
    ['new disband consequence', {}, { players: [...room.players, { id: 'other' }] }],
    ['host transfer', {}, { host: false }],
  ])('discards a stale invite after %s', (_, initial, change) => {
    receive({ ...room, ...initial });
    confirmPartyEntry('654321', send);
    receive({ ...roster, ...change });
    alert.mock.calls[0][2][1].onPress();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    [{ public: true, host: false, state: 'guess' }, 'leaveMatchWarning'],
    [{ public: true, host: false, state: 'guess', duel: true }, 'leaveDuelWarning'],
    [{ players: [...room.players, { id: 'guest' }] }, 'disbandPartyWarning'],
  ])('warns before switching and accepts a current confirmation for %o', (game, warning) => {
    receive({ ...room, ...game });
    confirmPartyEntry('654321', send);
    expect(alert.mock.calls[0][1]).toBe(warning);
    expect(send).not.toHaveBeenCalled();
    alert.mock.calls[0][2][1].onPress();
    expect(send).toHaveBeenCalledExactlyOnceWith('room');
  });
});

describe('mobile party options', () => {
  const team = { enabled: true, scoring: 'average', allowTeamPick: true };
  const classic = { ...roster, mode: 'classic', teamGame: false, teamScoring: 'closest', allowTeamPick: false, allowGuests: true };
  const accepted = { type: 'partyOptionsAccepted', gameId: 'room', configRevision: 0 };
  const savedTeam = { ...classic, teamGame: true, teamScoring: 'average', allowTeamPick: true, configRevision: 1 };

  beforeEach(() => {
    vi.useFakeTimers();
    receive({ ...room, ...classic });
  });
  afterEach(() => vi.useRealTimers());

  it('blocks Start and further saves until the server echoes both the new teams and guest access', () => {
    const { setPartyOptions } = store.getState();
    expect(setPartyOptions({ mode: 'classic' }, { team, allowGuests: false })).toBe(true);
    receive(accepted);
    expect(send).toHaveBeenCalledWith({ type: 'setTeamConfig', gameId: 'room', configRevision: 0, ...team });
    expect(send).toHaveBeenCalledWith({ type: 'setPartySecurity', gameId: 'room', allowGuests: false });
    expect(store.getState().partyOptionsPending).not.toBeNull();
    expect(setPartyOptions({ rounds: 2 })).toBe(false);
    receive(classic);
    expect(store.getState().partyOptionsPending).not.toBeNull();
    receive(savedTeam);
    expect(store.getState().partyOptionsPending).not.toBeNull();
    receive({ ...savedTeam, allowGuests: false });
    expect(store.getState().partyOptionsPending).toBeNull();
    expect(setPartyOptions({ rounds: 2 })).toBe(true);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'setPrivateGameOptions', configRevision: 1 }));
  });

  it('accepts a guest-only echo at the current revision and completes ordinary saves immediately', () => {
    const { setPartyOptions } = store.getState();
    setPartyOptions({}, { allowGuests: false });
    receive(accepted);
    expect(store.getState().partyOptionsPending).not.toBeNull();
    receive({ ...classic, allowGuests: false });
    expect(store.getState().partyOptionsPending).toBeNull();
    setPartyOptions({ rounds: 2 });
    receive({ ...classic, rounds: 2, configRevision: 1 });
    receive({ ...accepted, configRevision: 1 });
    expect(store.getState().partyOptionsPending).toBeNull();
    vi.advanceTimersByTime(8000);
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'partyOptionsResync' }));
  });

  it('requires the team revision after the board revision and does not replay a duplicate acceptance', () => {
    store.getState().setPartyOptions({ rounds: 3 }, { team });
    receive({ ...classic, rounds: 3, configRevision: 1 });
    receive({ ...accepted, configRevision: 1 });
    receive({ ...accepted, configRevision: 1 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({ type: 'setTeamConfig', gameId: 'room', configRevision: 1, ...team });
    receive(savedTeam);
    expect(store.getState().partyOptionsPending).not.toBeNull();
    receive({ ...savedTeam, configRevision: 2, teamScoring: 'closest' });
    expect(store.getState().partyOptionsPending).not.toBeNull();
    receive({ ...savedTeam, configRevision: 2 });
    expect(store.getState().partyOptionsPending).toBeNull();
  });

  it('requests a fresh snapshot if the team update never arrives', () => {
    store.getState().setPartyOptions({}, { team });
    receive(accepted);
    vi.advanceTimersByTime(8000);
    expect(send).toHaveBeenLastCalledWith({ type: 'partyOptionsResync', gameId: 'room' });
    expect(store.getState().partyOptionsPending?.recovering).toBe(true);
    receive(classic);
    expect(store.getState().partyOptionsPending?.recovering).toBe(true);
    receive({ ...room, ...classic });
    expect(store.getState().partyOptionsPending).toBeNull();
  });
});
