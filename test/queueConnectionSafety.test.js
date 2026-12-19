import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHeartbeat } from '../ws/heartbeat.js';
import { isLiveDuel } from '../shared/game/leaveConfirmation.js';
import { DEFAULT_MODE, QUIZ_PARTIES, isQuizMode } from '../shared/modes/catalog.js';
import { partyExtrasApplied, partyStartStatus } from '../shared/modes/party.js';
import { PARTY_QUIZ_VERSION, QUIZ_GATE_SENTENCE, classicPreference, prepareClassicOptions, preparePartyComms, prepareQuizOptions } from '../ws/partyOptions.js';
import Game from '../ws/classes/Game.js';
import { players } from '../serverUtils/states.js';

const require = createRequire(import.meta.url);
const eslintRequire = createRequire(require.resolve('eslint'));
const espreeRequire = createRequire(eslintRequire.resolve('espree'));
const Parser = espreeRequire('acorn').Parser.extend(espreeRequire('acorn-jsx')());

// Run the actual callbacks without importing ws.js, which starts the server,
// timers and database connections. Only external services are replaced.
function readNodes(file) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const nodes = [];
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type) nodes.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value?.type) visit(value);
    }
  }
  visit(Parser.parse(source, { ecmaVersion: 'latest', sourceType: 'module' }));
  return { nodes, text: (node) => source.slice(node.start, node.end) };
}

const server = readNodes('../ws/ws.js');
const playerSource = readNodes('../ws/classes/Player.js');

function harness() {
  const counts = new Map();
  const env = {
    players: new Map(), playersInQueue: new Map(), games: new Map(),
    disconnectedPlayers: new Map(), ipConnectionCount: new Map(),
    bannedIps: new Set(), duelRequestsLast10: counts,
    console: { log: vi.fn(), error: vi.fn() }, TextDecoder, Date,
    BOTS_INSTANT: false, blockUnnamed: () => false, maintenanceMode: false,
    dodgeRemaining: () => 0, dodgeCooldowns: new Map(), dodgeKeyFor: (p) => p.id,
    refreshBotEligibility: vi.fn(() => Promise.resolve()),
    getStrictFloor: () => 1000, rangeForRatingV2: () => [1450, 1550],
    windowFor: () => 50, pushQueueEta: vi.fn(), log: vi.fn(),
    getActivePlayerCount: () => 1, getLeague: () => ({ name: 'Nomad' }),
    isQuizMode, PARTY_QUIZ_VERSION, QUIZ_GATE_SENTENCE, serverQuizVersion: PARTY_QUIZ_VERSION,
    currentDate: () => '', uuidv4: () => 'upgraded', json: {}, setCorsHeaders: vi.fn(),
    User: { updateOne: () => Promise.resolve() },
    dbEnabled: true, stopping: false, recordVisibility: vi.fn(), closePlayTime: vi.fn(),
  };
  env.heartbeat = createHeartbeat(env.players, env.getActivePlayerCount);
  for (const name of ['matchesIpBan', 'queueJoinRateLimited', 'joinGameByCode']) {
    const node = server.nodes.find((n) => n.type === 'FunctionDeclaration' && n.id.name === name);
    if (node) env[name] = runInNewContext(`(${server.text(node)})`, env);
  }
  function handler(name) {
    const node = server.nodes.find((n) => n.type === 'Property'
      && n.key.name === name && n.value.type === 'ArrowFunctionExpression');
    return runInNewContext(`(${server.text(node.value)})`, env);
  }
  const close = handler('close');
  const message = handler('message');
  const upgrade = handler('upgrade');
  function addPlayer(id, ip = '1.2.3.4', accountId = id) {
    const p = {
      id, ip, accountId, username: id, verified: true, elo: 1500, league: 'Nomad',
      strictMatchmaking: true, inQueue: false, send: vi.fn(),
    };
    p.ws = { id, ip, close: vi.fn(() => close(p.ws, 1000, null)) };
    env.players.set(id, p);
    env.heartbeat.add(p.ws);
    env.ipConnectionCount.set(ip, (env.ipConnectionCount.get(ip) || 0) + 1);
    return p;
  }
  function send(p, type) {
    message(p.ws, new TextEncoder().encode(JSON.stringify({ type })), false);
    expect(env.console.error).not.toHaveBeenCalled();
    expect(env.console.log.mock.calls.flat().some((x) => x instanceof Error)).toBe(false);
  }
  function resetRateWindow() {
    const call = server.nodes.find((n) => n.type === 'CallExpression'
      && n.callee.name === 'safeInterval'
      && n.arguments[0]?.value === 'duelReqReset');
    expect(call.arguments[1].value).toBe(10000);
    runInNewContext(`(${server.text(call.arguments[2])})()`, env);
  }
  function reconnect(p, accountId = 'account') {
    const node = playerSource.nodes.find((n) => n.type === 'VariableDeclarator'
      && n.id.name === 'handleReconnect');
    const factory = runInNewContext(`(function () { return ${playerSource.text(node.init)}; })`, env);
    return factory.call(p)('returning', accountId, accountId);
  }
  function banIp(ip) {
    const route = server.nodes.find((n) => n.type === 'CallExpression'
      && n.callee.type === 'MemberExpression' && n.callee.property.name === 'get'
      && n.arguments[0]?.type === 'TemplateLiteral'
      && n.arguments[0].quasis[0].value.raw === '/banIp/');
    const callback = runInNewContext(`(${server.text(route.arguments[1])})`, env);
    callback({ writeHeader: vi.fn(), end: vi.fn() }, { getParameter: () => ip });
  }
  return { env, close, message, upgrade, addPlayer, send, resetRateWindow, reconnect, banIp };
}

describe('private lobby compatibility', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    players.clear();
  });

  function lobby() {
    const h = harness();
    Object.assign(h.env, { players, DEFAULT_MODE, QUIZ_PARTIES, classicPreference, prepareClassicOptions, preparePartyComms, prepareQuizOptions });
    for (const name of ['commitQuizOptions', 'rejectPartyOptions', 'evictMembersLacking', 'isDodgeableExit', 'recordDodgeIfApplicable']) {
      const node = server.nodes.find(n => n.type === 'FunctionDeclaration' && n.id.name === name);
      h.env[name] = runInNewContext(`(${server.text(node)})`, h.env);
    }
    const game = new Game('party');
    game.locations = Array(game.rounds).fill({});
    h.env.games.set(game.id, game);
    const join = (id, partyQuizVersion = PARTY_QUIZ_VERSION) => {
      const p = Object.assign(h.addPlayer(id), { partyQuizVersion });
      game.addPlayer(p, id === 'host');
      return p;
    };
    const host = join('host');
    host.send.mockClear();
    const save = (patch, sender = host) => h.message(sender.ws, new TextEncoder().encode(JSON.stringify({
      type: 'setPrivateGameOptions', gameId: game.id, configRevision: game.configRevision, mode: 'countries', ...patch,
    })), false);
    const purge = server.nodes.find(n => n.type === 'ForOfStatement' && server.text(n.right) === 'disconnectedPlayers'
      && server.text(n).includes('keepsDroppedQuizSeat'));
    return { game, host, join, save, send: h.send, close: h.close, purge: () => runInNewContext(server.text(purge), h.env) };
  }

  it.each([false, true])('requires two connected players and a live opponent for team play (%s)', team => {
    const { game, host, join, close } = lobby();
    const guest = join('guest');
    if (team) {
      join('ally');
      game.teamGame = true;
      game.players.host.team = game.players.ally.team = 'a';
      game.players.guest.team = 'b';
    }
    close(guest.ws, 1000, null);
    expect(partyStartStatus(Object.values(game.players), team)).toMatchObject({ enoughPlayers: team, teamBlocked: team });
    game.start(host);
    expect(game.state).toBe('waiting');
    guest.ws = { send: vi.fn() };
    guest.disconnected = false;
    game.rejoinGame(guest);
    expect(partyStartStatus(Object.values(game.players), team)).toEqual({ enoughPlayers: true, teamBlocked: false });
    game.start(host);
    expect(game.state).toBe('getready');
  });

  it.each(['countries', 'shapes', 'states', 'capitals'])('returns the host to the same lobby when the last opponent quits %s', async mode => {
    const { game, host, join, save, send } = lobby();
    const guest = join('guest');
    await save({ mode });
    game.start(host);
    vi.spyOn(Date, 'now').mockReturnValue(game.nextEvtTime + 1000);
    if (game.race) {
      game.stepPartyRace(game.race.startAt);
      game.stepPartyRace(game.race.startAt + 1, host.id, { runId: game.runId, index: 0, choice: game.race.order[0] });
    } else {
      game.state = 'guess';
      game.setGuess(host.id, [1, 1], true, 1);
    }
    expect(game.state).toBe('guess');
    const run = game.runId;
    const finish = vi.spyOn(game, 'finishCasual').mockImplementation(() => {});
    host.send.mockClear();
    send(guest, 'leaveGame');
    expect(game.state).toBe('waiting');
    expect(game.runId).toBeNull();
    expect(game.raceTimer).toBeNull();
    expect(finish).not.toHaveBeenCalled();
    expect(host.gameId).toBe(game.id);
    expect(guest.gameId).toBeNull();
    expect(host.send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'player', action: 'remove' }));
    expect(host.send).toHaveBeenCalledWith(expect.objectContaining({
      type: 'game', gameId: game.id, mode, state: 'waiting', runId: null, race: null,
      players: [expect.objectContaining({ id: host.id, host: true })],
    }));
    expect(host.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'toast', key: 'quizOpponentLeft' }));
    join('new');
    game.start(host);
    expect(game.state).toBe('getready');
    expect(game.runId).not.toBe(run);
  });

  it.each(['countries', 'capitals'])('cancels the %s countdown as soon as the opponent leaves', async mode => {
    const { game, host, join, save, send } = lobby();
    const guest = join('guest');
    await save({ mode });
    game.start(host);
    expect(game.state).toBe('getready');
    send(guest, 'leaveGame');
    expect(game.state).toBe('waiting');
    expect(game.nextEvtTime).toBeNull();
  });

  it('keeps a larger quiz running and retains a disconnected opponent until they actually leave', async () => {
    const { game, host, join, save, close, purge } = lobby();
    const guest = join('guest');
    const other = join('other');
    await save({ mode: 'countries' });
    game.start(host);
    const { runId, race } = game;
    vi.spyOn(Date, 'now').mockReturnValue(race.startAt + 1000);
    game.stepPartyRace(race.startAt);
    game.removePlayer(other);
    expect(game.race.seats.find(seat => seat.id === other.id).left).toBe(true);
    close(guest.ws, 1000, null);
    guest.disconnectTime -= 31000;
    purge();
    expect(game.state).toBe('guess');
    expect(game.runId).toBe(runId);
    guest.ws = { send: vi.fn() };
    guest.disconnected = false;
    game.rejoinGame(guest);
    expect(guest.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'raceSnapshot', runId }));
    game.removePlayer(guest);
    expect(game.state).toBe('waiting');
  });

  it('keeps the host’s earned race time when the other player leaves', async () => {
    const { game, host, join, save } = lobby();
    const guest = join('guest');
    await save({ mode: 'states' });
    game.start(host);
    const { runId, race: { startAt, order } } = game;
    vi.spyOn(Date, 'now').mockReturnValue(startAt + 1000);
    const finish = vi.spyOn(game, 'finishCasual').mockImplementation(() => {});
    order.forEach((choice, index) => game.stepPartyRace(startAt + index + 1, host.id, { runId, index, choice }));
    game.removePlayer(guest);
    expect(game.state).toBe('end');
    expect(finish).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ id: host.id, rank: 1, elapsedMs: order.length }),
      expect.objectContaining({ id: guest.id, left: true }),
    ]);
  });

  it('advances an untimed classic team party as both held seats expire without another guess', () => {
    const { game, host, join, close, purge } = lobby();
    const a = join('ally');
    const b = join('rival');
    const opponent = join('opponent');
    game.teamGame = true;
    game.players.host.team = game.players.ally.team = 'a';
    game.players.opponent.team = game.players.rival.team = 'b';
    game.timePerRound = 86400000;
    game.start(host);
    expect(game.state).toBe('getready');
    game.state = 'guess';
    game.nextEvtTime = Date.now() + game.timePerRound;
    close(a.ws, 1000, null);
    close(b.ws, 1000, null);
    game.setGuess(host.id, [1, 1], true, 1);
    game.setGuess(opponent.id, [1, 1], true, 1);
    const recheck = vi.spyOn(game, 'checkRemaining');
    purge();
    expect(game.nextEvtTime - Date.now()).toBeGreaterThan(80000000);
    expect(recheck).not.toHaveBeenCalled();
    a.disconnectTime -= 31000;
    purge();
    expect(game.nextEvtTime - Date.now()).toBeLessThanOrEqual(20000);
    expect(game.nextEvtTime - Date.now()).toBeGreaterThan(19000);
    b.disconnectTime -= 31000;
    purge();
    purge();
    expect(game.nextEvtTime - Date.now()).toBeLessThanOrEqual(1000);
    expect(recheck).toHaveBeenCalledTimes(2);
    expect(Object.keys(game.players)).toHaveLength(4);
    expect(players.get(a.id)).toBe(a);
    expect(players.get(b.id)).toBe(b);
  });

  it('advances untimed Capitals on grace expiry with no further player actions', async () => {
    const { game, host, join, save, close, purge } = lobby();
    const other = join('other');
    join('last');
    await save({ mode: 'capitals', timePerRound: 86400 });
    game.start(host);
    game.state = 'guess';
    game.nextEvtTime = Date.now() + game.timePerRound;
    close(host.ws, 1000, null);
    close(other.ws, 1000, null);
    game.setGuess('last', [1, 1], true, 1);
    purge();
    expect(game.nextEvtTime - Date.now()).toBeGreaterThan(80000000);
    host.disconnectTime -= 31000;
    purge();
    expect(game.nextEvtTime - Date.now()).toBeGreaterThan(14000);
    expect(game.nextEvtTime - Date.now()).toBeLessThanOrEqual(15000);
    other.disconnectTime -= 31000;
    purge();
    expect(game.nextEvtTime - Date.now()).toBeLessThanOrEqual(1000);
    expect(Object.keys(game.players)).toHaveLength(3);
  });

  it('sends only roster changes to existing members during joins, drops, reconnects and departures', () => {
    const { game, host, join, close } = lobby();
    const guest = join('guest');
    expect(guest.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'game', myId: guest.id }));
    close(guest.ws, 1000, null);
    guest.ws = { send: vi.fn() };
    guest.disconnected = false;
    game.rejoinGame(guest);
    game.removePlayer(guest);
    expect(host.send.mock.calls.map(([m]) => [m.type, m.action, m.patch?.disconnected])).toEqual([
      ['player', 'add', undefined], ['player', 'update', true], ['player', 'update', false], ['player', 'remove', undefined],
    ]);
  });

  it.each(['countries', 'capitals', 'shapes', 'states'])('removes only unsupported clients before broadcasting %s', async mode => {
    const { game, host, join, save } = lobby();
    const current = join('current');
    const old = [join('legacy', 0), join('previous', 1)];
    expect(game.getInitialSendState(host).partyQuizBlocked).toBe(false);
    for (const p of old) p.send.mockClear();
    await save({ mode });
    expect(Object.keys(game.players)).toEqual(['host', 'current']);
    for (const p of old) {
      expect(p.gameId).toBeNull();
      expect(p.send.mock.calls.slice(-2).map(([m]) => m)).toEqual([
        { type: 'gameShutdown' },
        { type: 'toast', key: QUIZ_GATE_SENTENCE, toastType: 'error' },
      ]);
      expect(p.send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'game', mode }));
    }
    expect(current.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'game', mode, configRevision: 1 }));
    expect(host.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'partyOptionsAccepted', configRevision: 1 }));
  });

  it('keeps older clients for Classic edits and rejected or unauthorized switches', async () => {
    const { game, host, join, save } = lobby();
    const old = join('legacy', 0);
    await save({ mode: 'classic', disableChat: true });
    expect(host.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'partyOptionsAccepted' }));
    await save({ region: 'invalid' });
    await save({ configRevision: -1 });
    await save({}, old);
    host.partyQuizVersion = 0;
    await save({});
    expect(game.mode).toBe('classic');
    expect(old.gameId).toBe(game.id);
    expect(old.send).not.toHaveBeenCalledWith({ type: 'gameShutdown' });
  });
});

describe('web party options confirmation', () => {
  const home = readNodes('../components/home.js');
  const finish = home.nodes.find(n => n.type === 'VariableDeclarator' && n.id.name === 'finishPartyEdit').init.arguments[0];
  const onRoom = home.nodes.find(n => n.type === 'CallExpression' && n.callee.name === 'useEffect'
    && home.text(n).includes('finishPartyEdit(pending)')).arguments[0];
  const onTimeout = home.nodes.find(n => n.type === 'CallExpression' && n.callee.name === 'setTimeout'
    && home.text(n).includes('partyOptionsResync')).arguments[0];
  const team = { enabled: true, scoring: 'average', allowTeamPick: true };

  it('keeps Maps and invites open on a lobby refresh and closes them at countdown', () => {
    const handler = home.nodes.find(n => n.type === 'IfStatement' && home.text(n.test) === 'data.type === "game"').consequent;
    const room = { gameId: 'party', state: 'waiting', public: false };
    const env = {
      multiplayerStateRef: { current: { gameData: room } }, pendingGuessRef: {}, pendingOptionsRef: {},
      cancelledRoomRef: {}, partyCreateRef: {}, window: { dispatchEvent: vi.fn() }, CustomEvent,
      partyLogin: { keepsLoginOpen: () => false }, clearQueueConfirmWatchdog: vi.fn(),
    };
    for (const name of home.text(handler).match(/\bset[A-Z]\w+/g)) env[name] = vi.fn();
    const receive = runInNewContext(`(data => ${home.text(handler)})`, env);
    receive({ type: 'game', gameId: room.gameId, state: 'waiting', ready: true });
    expect(env.setMultiplayerState).toHaveBeenCalled();
    for (const close of [env.setSelectCountryModalShown, env.setAccountModalOpen, env.window.dispatchEvent]) {
      expect(close).not.toHaveBeenCalled();
    }
    receive({ type: 'game', gameId: room.gameId, state: 'getready' });
    expect(env.setSelectCountryModalShown).toHaveBeenCalledWith(false);
    expect(env.setAccountModalOpen).toHaveBeenCalledWith(false);
    expect(env.window.dispatchEvent).toHaveBeenCalledOnce();
  });

  function save(changes) {
    const room = { gameId: 'room', host: true, state: 'waiting', configRevision: 2, teamGame: false, allowGuests: true };
    const multiplayerState = { connected: true, gameData: room, partySaving: true };
    const pending = { gameId: room.gameId, timer: 1, ...changes };
    const env = {
      partyExtrasApplied, multiplayerState, multiplayerStateRef: { current: multiplayerState }, pendingOptionsRef: { current: pending },
      setMultiplayerState: update => Object.assign(multiplayerState, update(multiplayerState)),
      sendMessage: vi.fn(() => true), sendEvent: vi.fn(), clearTimeout: vi.fn(),
    };
    env.finishPartyEdit = runInNewContext(`(${home.text(finish)})`, env);
    const render = runInNewContext(`(${home.text(onRoom)})`, env);
    return { ...env, room, pending, render, accept: () => env.finishPartyEdit(pending, { configRevision: 2 }) };
  }

  it('keeps Start and Edit locked until the team revision and guest setting both arrive', () => {
    const h = save({ team, allowGuests: false });
    h.accept();
    expect(h.sendMessage.mock.calls).toEqual([
      [{ type: 'setTeamConfig', ...team, gameId: 'room', configRevision: 2 }],
      [{ type: 'setPartySecurity', gameId: 'room', allowGuests: false }],
    ]);
    h.render();
    expect(h.multiplayerState.partySaving).toBe(true);
    Object.assign(h.room, { configRevision: 3, teamGame: true, teamScoring: 'average', allowTeamPick: true });
    h.render();
    expect(h.pendingOptionsRef.current).toBe(h.pending);
    h.room.allowGuests = false;
    h.render();
    expect(h.pendingOptionsRef.current).toBeNull();
    expect(h.multiplayerState.partySaving).toBe(false);
    expect(h.clearTimeout).toHaveBeenCalledWith(h.pending.timer);
  });

  it('confirms guest-only changes without waiting for a new revision', () => {
    const h = save({ allowGuests: false });
    h.accept();
    expect(h.multiplayerState.partySaving).toBe(true);
    h.room.allowGuests = false;
    h.render();
    expect(h.multiplayerState.partySaving).toBe(false);
  });

  it('keeps Start locked after a lost team update while the replacement snapshot is in flight', () => {
    const h = save({ team });
    const setTimeout = vi.fn();
    const timeout = runInNewContext(`(${home.text(onTimeout)})`, {
      ...h, gameId: h.room.gameId, setTimeout, WS_QUEUE_CONFIRM_TIMEOUT_MS: 8000, toast: { error: vi.fn() }, text: key => key,
    });
    h.accept();
    timeout();
    expect(h.sendMessage).toHaveBeenLastCalledWith({ type: 'partyOptionsResync', gameId: 'room' });
    h.render();
    expect(h.multiplayerState.partySaving).toBe(true);
    setTimeout.mock.calls[0][0]();
    expect(h.multiplayerState.partySaving).toBe(false);
  });

  it('unlocks on a plain board acknowledgement, rejection or host loss', () => {
    const plain = save({});
    plain.accept();
    expect(plain.pendingOptionsRef.current).toBeNull();
    const rejected = save({ team });
    rejected.finishPartyEdit(rejected.pending);
    expect(rejected.sendMessage).not.toHaveBeenCalled();
    expect(rejected.pendingOptionsRef.current).toBeNull();
    const moved = save({ team });
    moved.accept();
    moved.room.host = false;
    moved.render();
    expect(moved.pendingOptionsRef.current).toBeNull();
  });
});

describe('queue socket ownership', () => {
  it('tracks visibility for the verified socket only and closes its timer on disconnect', () => {
    const h = harness();
    const p = h.addPlayer('player');
    const socket = p.ws;
    const pong = new TextEncoder().encode('{"type":"pong","visible":true,"accountId":"other"}');
    p.verified = false;
    h.message(socket, pong, false);
    p.verified = true;
    h.message({ id: p.id }, pong, false);
    expect(h.env.recordVisibility).not.toHaveBeenCalled();
    h.message(socket, pong, false);
    expect(h.env.recordVisibility).toHaveBeenCalledWith(socket, p.accountId, true, expect.any(Number));
    h.close(socket, 1000, null);
    expect(h.env.closePlayTime).toHaveBeenCalledWith(socket);
    expect(h.env.console.error).not.toHaveBeenCalled();
  });

  it.each(['idle', 'solo', 'queued', 'playing', 'locked', 'full', 'left', 'ordinary', 'existing'])(
    'handles party username requests when %s', async (scenario) => {
      const h = harness();
      const host = h.addPlayer('host');
      const guest = h.addPlayer('guest');
      for (const p of [host, guest]) {
        Object.assign(p, { friends: [], receivedReq: [], sentReq: [], screen: 'home', sendFriendData: vi.fn() });
      }
      const game = { id: 'room', state: 'waiting', code: 123456, players: { host: {} }, maxPlayers: 2, addPlayer: vi.fn() };
      host.gameId = game.id;
      h.env.games.set(game.id, game);
      h.env.partyRequestId = () => undefined;
      h.env.USERNAME_COLLATION = {};
      h.env.User.findOne = () => ({ collation: async () => ({ ...guest, _id: guest.id, allowFriendReq: true }) });
      const send = (p, data) => h.message(p.ws, new TextEncoder().encode(JSON.stringify(data)), false);
      if (scenario === 'existing') host.friends.push({ id: guest.id, name: guest.username });
      send(host, { type: 'sendFriendRequest', name: 'Guest', partyCode: scenario === 'ordinary' ? undefined : game.code });
      await new Promise(resolve => setImmediate(resolve));
      if (scenario === 'existing') {
        expect(guest.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'invite', code: game.code }));
        expect(host.sentReq).toHaveLength(0);
        expect(game.addPlayer).not.toHaveBeenCalled();
        return;
      }
      if (scenario === 'solo') guest.screen = 'singleplayer';
      if (scenario === 'queued') guest.inQueue = true;
      if (scenario === 'playing') guest.gameId = 'other';
      if (scenario === 'locked') game.locked = true;
      if (scenario === 'full') game.maxPlayers = 1;
      if (scenario === 'left') host.gameId = null;
      send(guest, { type: 'acceptFriend', id: host.id });
      await new Promise(resolve => setImmediate(resolve));
      for (const participant of [host, guest]) {
        const successes = participant.send.mock.calls.map(([msg]) => msg).filter(msg => msg.toastType === 'success');
        expect(successes).toHaveLength(1);
        expect(successes[0].joinedParty).toBe(scenario === 'idle' ? participant.id : undefined);
      }
      expect(host.friends[0]?.id).toBe(guest.id);
      expect(guest.friends[0]?.id).toBe(host.id);
      expect(game.addPlayer).toHaveBeenCalledTimes(scenario === 'idle' ? 1 : 0);
      expect(h.env.console.error).not.toHaveBeenCalled();
    });

  it('applies the same ranked exit check only after accepting a valid destination', () => {
    const h = harness();
    const player = h.addPlayer('ranked');
    player.gameId = 'duel';
    const duel = { id: 'duel', players: { ranked: {} }, removePlayer: vi.fn() };
    h.env.games.set('duel', duel);
    const target = { locked: true, addPlayer: vi.fn() };
    h.env.partyRequestId = json => json.requestId;
    h.env.joinGameByCode = (_, full, invalid, success) => success(target);
    h.env.recordDodgeIfApplicable = vi.fn();
    const accept = () => h.message(player.ws, new TextEncoder().encode(JSON.stringify({
      type: 'acceptInvite', code: '123456', requestId: 'invite', fromGameId: 'duel',
    })), false);
    accept();
    expect(h.env.recordDodgeIfApplicable).not.toHaveBeenCalled();
    expect(duel.removePlayer).not.toHaveBeenCalled();
    target.locked = false;
    accept();
    expect(target.addPlayer).toHaveBeenCalledOnce();
    expect(h.env.recordDodgeIfApplicable).toHaveBeenCalledExactlyOnceWith(player, duel, 'leaveGame');
  });

  it('rejects an incompatible account reconnect before touching a live quiz seat', async () => {
    const h = harness();
    const original = h.addPlayer('returning', '1.2.3.4', 'account');
    original.gameId = 'quiz';
    h.env.games.set('quiz', { mode: 'countries', players: { returning: { host: true } } });
    const incoming = h.addPlayer('temp');
    const liveSocket = original.ws;
    h.env.User.findById = vi.fn();

    await h.reconnect(incoming);

    expect(original.ws).toBe(liveSocket);
    expect(liveSocket.close).not.toHaveBeenCalled();
    expect(h.env.User.findById).not.toHaveBeenCalled();
    expect(incoming.send).toHaveBeenCalledWith({ type: 'gameJoinError', error: QUIZ_GATE_SENTENCE });
    expect(incoming.send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'verify' }));
    expect(incoming.send).toHaveBeenCalledWith({ type: 'error', message: 'uac' });
  });

  it('ignores a stale close while preserving the live queue and connection', () => {
    const h = harness();
    const p = h.addPlayer('returning');
    h.send(p, 'publicDuel');
    const queued = h.env.playersInQueue.get(p.id);
    const stale = { id: p.id, ip: p.ip };
    h.close(stale, 1000, null);
    expect(h.env.playersInQueue.get(p.id)).toBe(queued);
    expect(p.inQueue).toBe(true);
    expect(p.disconnected).not.toBe(true);
  });

  it('does not let a stale socket cancel the live queue', () => {
    const h = harness();
    const p = h.addPlayer('returning');
    h.send(p, 'publicDuel');
    h.message({ id: p.id }, new TextEncoder().encode('{"type":"leaveQueue"}'), false);
    expect(h.env.playersInQueue.has(p.id)).toBe(true);
    expect(p.inQueue).toBe(true);
  });

  it.each([false, true])('cleans up the current socket queue even if its handler throws: %s', (throws) => {
    const h = harness();
    const p = h.addPlayer('returning');
    h.send(p, 'publicDuel');
    if (throws) Object.defineProperty(p, 'username', { get() { throw new Error('cleanup failure'); } });
    h.close(p.ws, 1000, null);
    expect(h.env.playersInQueue.has(p.id)).toBe(false);
  });

  it.each([0, 1])('allows one owner when reconnect lookup %s resolves first', async (first) => {
    const h = harness();
    const original = h.addPlayer('returning', '1.2.3.4', 'account');
    h.close(original.ws, 1000, null);
    const contenders = [h.addPlayer('temp-a'), h.addPlayer('temp-b')];
    const resolve = [];
    h.env.User.findById = () => ({ select: () => new Promise((r) => resolve.push(r)) });
    const attempts = contenders.map((p) => h.reconnect(p));
    resolve[first]({ elo: 1500 });
    await attempts[first];
    const winner = contenders[first].ws;
    h.send(original, 'publicDuel');
    const queue = h.env.playersInQueue.get(original.id);
    resolve[1 - first]({ elo: 9999 });
    await attempts[1 - first];
    expect(original.ws).toBe(winner);
    expect(original.elo).toBe(1500);
    expect(h.env.playersInQueue.get(original.id)).toBe(queue);
    expect(contenders[1 - first].send).toHaveBeenCalledWith({ type: 'error', message: 'uac' });
    expect(contenders[1 - first].ws).toBeNull();
  });

  it('does not adopt a connection that closed during its account lookup', async () => {
    const h = harness();
    const original = h.addPlayer('returning', '1.2.3.4', 'account');
    h.close(original.ws, 1000, null);
    const incoming = h.addPlayer('temp');
    let resolve;
    h.env.User.findById = () => ({ select: () => new Promise((r) => { resolve = r; }) });
    const attempt = h.reconnect(incoming);
    h.close(incoming.ws, 1000, null);
    resolve({ elo: 9999 });
    await attempt;
    expect(original.ws).toBeNull();
    expect(original.elo).toBe(1500);
    expect(original.disconnected).toBe(true);
  });

  it('does not let a failed competing lookup replace the live connection', async () => {
    const h = harness();
    const original = h.addPlayer('returning', '1.2.3.4', 'account');
    h.close(original.ws, 1000, null);
    const contenders = [h.addPlayer('temp-a'), h.addPlayer('temp-b')];
    const pending = [];
    h.env.User.findById = () => ({ select: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) });
    const attempts = contenders.map((p) => h.reconnect(p));
    pending[0].resolve(null);
    await attempts[0];
    h.send(original, 'publicDuel');
    const queue = h.env.playersInQueue.get(original.id);
    pending[1].reject(new Error('database unavailable'));
    await attempts[1];
    expect(original.ws).toBe(contenders[0].ws);
    expect(h.env.playersInQueue.get(original.id)).toBe(queue);
    expect(contenders[1].ws).toBeNull();
  });

  it('still reconnects the current attempt when its lookup fails', async () => {
    const h = harness();
    const original = h.addPlayer('returning', '1.2.3.4', 'account');
    h.close(original.ws, 1000, null);
    const incoming = h.addPlayer('temp');
    h.env.User.findById = () => ({ select: () => Promise.reject(new Error('database unavailable')) });
    await h.reconnect(incoming);
    expect(original.ws).toBe(incoming.ws);
    expect(original.disconnected).toBe(false);
    expect(original.elo).toBe(1500);
  });

  it('does not revive a player purged during the reconnect lookup', async () => {
    const h = harness();
    const original = h.addPlayer('returning', '1.2.3.4', 'account');
    h.close(original.ws, 1000, null);
    const incoming = h.addPlayer('temp');
    let resolve;
    h.env.User.findById = () => ({ select: () => new Promise((r) => { resolve = r; }) });
    const attempt = h.reconnect(incoming);
    h.env.players.delete(original.id);
    resolve({ elo: 9999 });
    await attempt;
    expect(original.ws).toBeNull();
    expect(incoming.ws).toBeNull();
    expect(original.elo).toBe(1500);
  });

  it('preserves guest reconnects without an account lookup', async () => {
    const h = harness();
    const original = h.addPlayer('returning', '1.2.3.4', null);
    h.close(original.ws, 1000, null);
    const incoming = h.addPlayer('temp', '1.2.3.4', null);
    await h.reconnect(incoming, null);
    expect(original.ws).toBe(incoming.ws);
    expect(original.disconnected).toBe(false);
  });
});

describe('queue spam isolation', () => {
  it.each(['publicDuel', 'unrankedDuel'])('keeps 51 distinct players on a shared network connected: %s', (type) => {
    const h = harness();
    const players = Array.from({ length: 51 }, (_, i) => h.addPlayer(`player-${i}`));
    for (const p of players) h.send(p, type);
    expect(h.env.bannedIps.size).toBe(0);
    expect(h.env.playersInQueue.size).toBe(51);
    for (const p of players) expect(p.ws?.close).not.toHaveBeenCalled();
  });

  it('rejects excess requests before queue work, then allows joining after the reset', () => {
    const h = harness();
    const p = h.addPlayer('spammer');
    const neighbor = h.addPlayer('neighbor');
    const unrelated = h.addPlayer('unrelated', '11.2.30.4');
    for (let i = 0; i < 50; i++) h.send(p, 'publicDuel');
    h.send(p, 'leaveQueue');
    h.send(p, 'publicDuel');
    expect(h.env.playersInQueue.has(p.id)).toBe(false);
    expect(h.env.refreshBotEligibility).toHaveBeenCalledTimes(50);
    expect(p.send).toHaveBeenLastCalledWith({ type: 'toast', key: 'pleaseWaitSeconds', seconds: 10, toastType: 'error' });
    expect(h.env.bannedIps.size).toBe(0);
    expect(neighbor.ws.close).not.toHaveBeenCalled();
    expect(unrelated.ws.close).not.toHaveBeenCalled();
    h.resetRateWindow();
    h.send(p, 'publicDuel');
    expect(h.env.playersInQueue.has(p.id)).toBe(true);
  });

  it('shares an account limit across connections and queue types', () => {
    const h = harness();
    const first = h.addPlayer('first', '1.2.3.4', 'same-account');
    for (let i = 0; i < 50; i++) h.send(first, 'publicDuel');
    h.close(first.ws, 1000, null);
    const next = h.addPlayer('next', '5.6.7.8', 'same-account');
    h.send(next, 'unrankedDuel');
    expect(h.env.playersInQueue.has(next.id)).toBe(false);
  });

  it('limits IPv6 guests independently on the same address', () => {
    const h = harness();
    const first = h.addPlayer('guest-a', '2001:db8::1', null);
    const next = h.addPlayer('guest-b', '2001:db8::1', null);
    for (let i = 0; i < 50; i++) h.send(first, 'unrankedDuel');
    h.send(first, 'leaveQueue');
    h.send(first, 'unrankedDuel');
    h.send(next, 'unrankedDuel');
    expect(h.env.playersInQueue.has(first.id)).toBe(false);
    expect(h.env.playersInQueue.has(next.id)).toBe(true);
  });

  it('only disconnects the intended addresses when a manual prefix ban is applied', () => {
    const h = harness();
    const matching = h.addPlayer('matching', '1.2.3.4');
    const unrelated = h.addPlayer('unrelated', '11.2.30.4');
    const adjacent = h.addPlayer('adjacent', '1.2.30.4');
    h.banIp('1.2.3');
    expect(matching.ws).toBeNull();
    expect(unrelated.ws.close).not.toHaveBeenCalled();
    expect(adjacent.ws.close).not.toHaveBeenCalled();
    expect(h.env.bannedIps.has('1.2.3')).toBe(true);
  });

  it.each([
    ['1.2.3', '1.2.3.4', true],
    ['1.2.3', '11.2.30.4', false],
    ['1.2.3', '1.2.30.4', false],
    ['1.2.3.4', '1.2.3.4', true],
    ['1.2.3.4', '1.2.3.40', false],
    ['2001:db8::1', '2001:db8::1', true],
    ['2001:db8::1', '2001:db8::10', false],
  ])('enforces manual ban %s against %s with address boundaries', (ban, ip, blocked) => {
    const h = harness();
    h.env.bannedIps.add(ban);
    const res = { writeStatus: vi.fn(), end: vi.fn(), upgrade: vi.fn() };
    const req = { getHeader: (name) => name === 'x-forwarded-for' ? ip : '' };
    h.upgrade(res, req, {});
    expect(res.writeStatus).toHaveBeenCalledTimes(blocked ? 1 : 0);
    expect(res.upgrade).toHaveBeenCalledTimes(blocked ? 0 : 1);
  });
});

describe('web invite cancellation', () => {
  const home = readNodes('../components/home.js');
  const fn = name => home.text(home.nodes.find(n => n.type === 'FunctionDeclaration' && n.id.name === name));
  const branch = name => home.text(home.nodes.find(n => n.type === 'IfStatement'
    && home.text(n.test) === `data.type === "${name}"`).consequent);
  function client() {
    const sent = [];
    const state = { connected: true, verified: true, joinOptions: {} };
    const env = {
      isLiveDuel, multiplayerStateRef: { current: state },
      multiplayerState: state, initialMultiplayerState: { verified: false, joinOptions: {} }, modeScreens: [], screen: 'multiplayer', leavePrompt: null, showPublicDuelEndScreen: false,
      window: {}, ws: { send: raw => sent.push(JSON.parse(raw)) }, partyQuizVersion: 2,
      sendMessage: msg => { sent.push(msg); return true; }, sendEvent: vi.fn(),
      lastJoinCodeRef: {}, partyCreateRef: {}, pendingPartyJoinRef: {}, cancelledRoomRef: {},
      mapSwitchMaskShown: false, loading: false, multiplayerError: false, clearLocation: vi.fn(),
      setMultiplayerState: update => Object.assign(state, update(state)),
      setScreen: value => { env.screen = value; },
    };
    for (const setter of ['setOnboardingCompleted', 'setLatLong', 'setShowAnswer', 'setPinPoint', 'setPartyModalShown', 'setGameOptions']) env[setter] = vi.fn();
    const action = runInNewContext(`(${fn('handleMultiplayerAction')})`, env);
    const cancel = home.nodes.find(n => n.type === 'VariableDeclarator' && n.id.name === 'cancelLobbyEntry');
    env.cancelLobbyEntry = runInNewContext(`(${home.text(cancel.init.arguments[0])})`, env);
    const historyExit = home.nodes.find(n => n.type === 'CallExpression' && n.callee.name === 'useLayoutEffect'
      && home.text(n).includes('cancelLobbyEntry()'));
    const exit = runInNewContext(`(${home.text(historyExit.arguments[0])})`, env);
    const back = runInNewContext(`(${fn('backBtnPressed')})`, env);
    // Only run the reply gates, up to the normal lobby and error handlers.
    const gate = (name, stop) => {
      const body = branch(name);
      expect(body).toContain(stop);
      return runInNewContext(`(data => ${body.slice(0, body.indexOf(stop))} return true; })`, env);
    };
    return { env, sent, back, exit, join: code => action('joinPrivateGame', code),
      game: gate('game', 'const pendingEdit ='), error: gate('gameJoinError', "if (data.error === 'Link your Google") };
  }

  it.each(['join', 'leave', 'gameShutdown', 'gameCancelled'])('still reports solo play on the same socket after %s', action => {
    const { env, join, back, sent } = client();
    if (action === 'join') {
      join();
    } else {
      Object.assign(env.multiplayerState, { inGame: true, gameData: { state: 'waiting' } });
      Object.assign(env, {
        pendingGuessRef: {}, mpPanoRoundRef: {}, isPokiBuild: false, inCrazyGames: false,
        socketOpen: () => false, setMpPanoLoadedRound: vi.fn(), setPanoLocation: vi.fn(),
        toast: { info: vi.fn() }, text: key => key, data: { type: action },
      });
      if (action === 'leave') back();
      else runInNewContext(`(() => ${branch(action)})()`, env);
    }
    const report = home.nodes.find(n => n.type === 'CallExpression' && n.callee.name === 'useEffect'
      && home.text(n).includes('screen: presence'));
    env.presence = 'singleplayer';
    runInNewContext(`(${home.text(report.arguments[0])})()`, env);
    expect(sent.at(-1)).toEqual({ type: 'screen', screen: 'singleplayer' });
  });

  it.each([false, true])('blocks Back and party switches during ranked play (team2v2=%s)', team2v2 => {
    const c = client();
    const gameData = { public: true, duel: true, team2v2, state: 'guess' };
    Object.assign(c.env.multiplayerState, { inGame: true, gameData });
    c.back();
    c.back(false, undefined, true);
    c.join(391272);
    expect(c.sent).toHaveLength(0);
    expect(c.env.setLatLong).not.toHaveBeenCalled();
    expect(c.env.multiplayerState.gameData).toBe(gameData);
  });

  it('cancels a pending join after browser Back without leaving a live room', () => {
    const c = client();
    c.join(391272);
    c.env.screen = 'quizzes';
    c.exit();
    expect(c.sent.map(m => m.type)).toEqual(['joinPrivateGame', 'leaveGame']);
    expect(c.game({ requestId: c.sent[0].requestId, gameId: 'late', myId: 'me' })).toBeFalsy();
    c.join(391272);
    c.env.multiplayerState.inGame = true;
    c.env.screen = 'quizzes';
    c.exit();
    expect(c.sent).toHaveLength(3);
  });

  it('allows a retry after a failed send or rejection and suppresses duplicate clicks', () => {
    const c = client();
    const send = c.env.sendMessage;
    c.env.setConnectionErrorModalShown = vi.fn();
    c.env.sendMessage = () => false;
    c.join(391272);
    expect(c.env.setConnectionErrorModalShown).toHaveBeenCalledWith(true);
    c.env.sendMessage = send;
    c.join(391272);
    c.join(391272);
    expect(c.sent).toHaveLength(1);
    expect(c.error({ requestId: c.sent[0].requestId })).toBe(true);
    c.join(123456);
    expect(c.sent[1].gameCode).toBe(123456);
    expect(c.game({ requestId: c.sent[1].requestId, gameId: 'other', myId: 'guest' })).toBe(true);
  });

  it('leaves on Back, ignores late success, roster and error, and can rejoin the same room', () => {
    const c = client();
    c.join(391272);
    c.back();
    expect(c.env.screen).toBe('home');
    expect(c.sent.map(m => m.type)).toEqual(['joinPrivateGame', 'leaveGame']);
    const reply = { requestId: c.sent[0].requestId, gameId: 'room', myId: 'guest', code: 391272 };
    expect(c.game(reply)).toBeFalsy();
    expect(c.game({ gameId: 'room' })).toBeFalsy();
    c.join(391272);
    expect(c.error(reply)).toBeFalsy();
    expect(c.game({ ...reply, requestId: c.sent[2].requestId })).toBe(true);
    expect(c.game({ gameId: 'room' })).toBe(true);
  });
});

describe('invite link verification', () => {
  const provider = readNodes('../components/multiplayer/MultiplayerProvider.js');
  const functions = provider.nodes.filter(n => n.type === 'FunctionDeclaration'
    && ['partyLinkCode', 'sendVerify'].includes(n.id.name)).map(provider.text).join('\n');
  it.each(['', '?party=', '?party=abc', '?party=000000', '?party=1234567', '?party=391272'])('checks %s before abandoning a seat', search => {
    const payload = runInNewContext(functions + '\nlet result; sendVerify({readyState:1,send:raw=>result=JSON.parse(raw)});result', {
      window: { location: { search } }, URLSearchParams, isCrazyGamesHost: () => false,
      getPlatform: () => 'web', gameStorage: { getItem: () => null },
    });
    expect(!!payload.skipRejoin).toBe(search === '?party=391272');
  });
});
