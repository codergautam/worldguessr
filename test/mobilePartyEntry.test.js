import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { send, alert, refreshSeat, skipNextRejoin } = vi.hoisted(() => ({ refreshSeat: vi.fn(), skipNextRejoin: vi.fn(), send: vi.fn(() => true), alert: vi.fn() }));
vi.mock('../mobile/node_modules/react-native/index.js', () => ({ Alert: { alert } }));
vi.mock('../mobile/src/services/websocket', () => ({ wsService: { send, setDontReconnect: vi.fn(), refreshSeat, skipNextRejoin, isVerified: true } }));
vi.mock('../mobile/src/services/websocketConfig', () => ({ WS_QUEUE_CONFIRM_TIMEOUT_MS: 8000 }));
vi.mock('../mobile/src/store/authStore', () => ({ useAuthStore: { getState: () => ({ applyGameResult: vi.fn() }) } }));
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

describe('mobile party join cancellation', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each(['logout', 'takeover'])('discards the previous session’s join on %s', exit => {
    store.getState().joinPrivateGame('123456');
    const { requestId } = store.getState().partyJoin;
    if (exit === 'logout') store.getState().resetAccount();
    else receive({ type: 'error', message: 'uac' });
    receive({ type: 'verify', partyQuizVersion: 2, guestName: 'Guest' });
    send.mockClear();
    receive({ ...room, requestId });
    vi.advanceTimersByTime(8100);
    expect(store.getState()).toMatchObject({ inGame: false, partyJoin: null, joinError: null });
    expect(send).not.toHaveBeenCalled();
    expect(refreshSeat).not.toHaveBeenCalled();
  });

  it('never sends a delayed leave on a new account after logout', () => {
    store.getState().joinPrivateGame('123456');
    store.getState().resetAccount();
    receive({ type: 'verify', partyQuizVersion: 2, guestName: 'Guest' });
    send.mockClear();
    vi.advanceTimersByTime(8100);
    expect(send).not.toHaveBeenCalled();
  });

  it('settles a join and a rejoin answered by a queue-bound duo lobby', () => {
    store.getState().joinPrivateGame('123456', true);
    const { requestId } = store.getState().partyJoin;
    store.setState({ rejoiningGame: true, awaitingPartyReplay: true });
    receive({ type: 'game', gameId: 'lobby', code: '123456', myId: 'me', requestId,
      is2v2Lobby: true, state: 'waiting', queueBoundDuo: true, players: [{ id: 'me' }] });
    expect(store.getState()).toMatchObject({ gameQueued: '2v2', partyJoin: null, rejoiningGame: false, awaitingPartyReplay: false });
  });

  it('ignores a delayed destination after leaving during a room switch', () => {
    receive(room);
    store.getState().joinPrivateGame('654321', true, room.gameId);
    const { requestId } = store.getState().partyJoin;
    store.getState().leaveGame();
    receive({ ...room, gameId: 'destination', code: '654321', requestId });
    vi.advanceTimersByTime(8100);
    expect(store.getState()).toMatchObject({ inGame: false, partyJoin: null });
    expect(refreshSeat).not.toHaveBeenCalled();
  });

  it('does not create a prior account’s queued quiz after logout', () => {
    const id = store.getState().requestQuizCreate({ mode: 'states', region: 'US', islands: false, lengthChoice: 'default' });
    expect(id).toBeTruthy();
    store.getState().resetAccount();
    receive({ type: 'verify', partyQuizVersion: 2, guestName: 'Guest' });
    store.getState().sendQuizCreate(id);
    vi.advanceTimersByTime(8100);
    expect(store.getState()).toMatchObject({ quizCreate: null, quizCreateError: null });
    expect(send).not.toHaveBeenCalled();
  });

  it('retains a login-gated party through sign-in but forgets it on logout', () => {
    store.getState().joinPrivateGame('123456');
    const reject = () => receive({ type: 'gameJoinError', requestId: store.getState().partyJoin.requestId,
      error: 'Log in to join this party' });
    reject();
    receive({ type: 'verify', partyQuizVersion: 2 });
    expect(store.getState().partyJoin?.code).toBe('123456');
    reject();
    store.getState().resetAccount();
    expect(store.getState().pendingLoginJoin).toBeNull();
  });

  it('does not send a join during a replacement socket handshake', () => {
    store.setState({ verified: false });
    expect(store.getState().joinPrivateGame('123456')).toBe(false);
    expect(send).not.toHaveBeenCalled();
    receive({ type: 'verify', partyQuizVersion: 2 });
    expect(store.getState().joinPrivateGame('123456')).toBe(true);
    receive({ ...room, requestId: store.getState().partyJoin.requestId });
  });

  it.each(['123456', '654321'])('ignores the expired seat while retrying %s', code => {
    store.getState().joinPrivateGame('123456');
    const first = store.getState().partyJoin;
    vi.advanceTimersByTime(8100);
    expect(store.getState().partyJoin).toBeNull();
    expect(store.getState().joinPrivateGame(code)).toBe(true);
    const retry = store.getState().partyJoin;
    receive({ ...room, requestId: first.requestId });
    receive(roster);
    receive({ type: 'gameJoinError', requestId: first.requestId, error: 'Game is full' });
    expect(store.getState()).toMatchObject({ inGame: false, partyJoin: retry });
    expect(send.mock.calls[1][0]).toEqual({ type: 'leaveGame' });
    receive({ ...room, code, requestId: retry.requestId });
    expect(store.getState()).toMatchObject({ inGame: true, partyJoin: null, gameData: { code } });
  });

  it('only cancels the join owned by the departing screen and skips a disconnected seat', () => {
    const state = store.getState();
    state.joinPrivateGame('123456');
    const { requestId } = store.getState().partyJoin;
    state.cancelPartyJoin('other');
    expect(send).toHaveBeenCalledOnce();
    send.mockReturnValueOnce(false);
    state.cancelPartyJoin(requestId);
    expect(skipNextRejoin).toHaveBeenCalledOnce();
    receive({ ...room, requestId });
    vi.advanceTimersByTime(9000);
    expect(store.getState()).toMatchObject({ inGame: false, partyJoin: null, joinError: null });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('replaces a legacy socket that cannot identify a cancelled reply', () => {
    receive({ type: 'verify' });
    store.getState().joinPrivateGame('123456');
    expect(send.mock.calls[0][0].requestId).toBeUndefined();
    vi.advanceTimersByTime(8100);
    expect(skipNextRejoin).toHaveBeenCalledOnce();
    expect(refreshSeat).toHaveBeenCalledOnce();
  });

  it('resolves a timed-out switch from the server without leaving the original room', () => {
    receive(room);
    store.getState().joinPrivateGame('654321', true, room.gameId);
    vi.advanceTimersByTime(8100);
    expect(refreshSeat).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalledWith({ type: 'leaveGame' });
    receive({ ...room, code: '654321', gameId: 'next' });
    expect(store.getState().gameData.gameId).toBe('next');
  });
});

describe('mobile party entry', () => {
  it('keeps the lobby and discards late race updates after the last opponent leaves', () => {
    receive({ ...room, state: 'guess', runId: 'run', players: [...room.players, { id: 'guest' }] });
    receive({ type: 'raceSnapshot', runId: 'run', seq: 1, progress: { me: 3, guest: 1 } });
    expect(store.getState().gameData.race.progress.me).toBe(3);
    receive({ ...roster, configRevision: 1, race: null });
    receive({ type: 'toast', key: 'quizOpponentLeft', toastType: 'info' });
    receive({ type: 'raceSnapshot', runId: 'run', seq: 2, progress: { me: 4 } });
    expect(store.getState()).toMatchObject({
      inGame: true,
      gameData: { gameId: room.gameId, code: room.code, host: true, state: 'waiting', players: room.players, runId: null, race: null },
      toasts: [{ key: 'quizOpponentLeft' }],
    });
  });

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

  it.each([{ type: 'duelEnd' }, { ...roster, state: 'end' }])('allows leaving results after $type', (result) => {
    receive({ ...room, public: true, host: false, state: 'guess', duel: true });
    receive(result);
    send.mockClear();
    store.getState().leaveGame();
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'leaveGame' });
    expect(store.getState().inGame).toBe(false);
  });

  it.each([false, true])('confirms the forfeit before joining a party from a live duel (team2v2=%s)', (team2v2) => {
    receive({ ...room, public: true, host: false, state: 'guess', duel: true, team2v2 });
    send.mockClear();
    confirmPartyEntry('654321', send, 'Friend');
    expect(alert.mock.calls[0][1]).toBe('acceptInviteWarning');
    expect(send).not.toHaveBeenCalled();
    alert.mock.calls[0][2][1].onPress();
    expect(send).toHaveBeenCalledExactlyOnceWith('room');
    alert.mockClear();
    confirmPartyEntry('654321', vi.fn(() => true));
    expect(alert.mock.calls[0][1]).toBe('leaveMatchWarning');
  });

  it('joins a party from a live duel once confirmed, but Back still cannot leave it', () => {
    receive({ ...room, public: true, host: false, state: 'guess', duel: true });
    send.mockClear();
    store.getState().leaveGame();
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().joinPrivateGame('654321', true, 'room')).not.toBe(false);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'joinPrivateGame', gameCode: '654321' }));
  });

  it.each([
    [{ public: true, host: false, state: 'guess' }, 'leaveMatchWarning'],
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
