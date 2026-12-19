import { afterEach, expect, it, vi } from 'vitest';
import Player from '../ws/classes/Player.js';
import Game from '../ws/classes/Game.js';
import User from '../models/User.js';
import { disconnectedPlayers, games, players, playersInQueue } from '../serverUtils/states.js';

const login = { type: 'partyLogin', requestId: 'request', gameId: 'room', secret: 'token' };
const ack = { type: login.type, requestId: login.requestId, gameId: login.gameId, ok: true };
const account = {
  _id: 'account', username: 'Alice', elo: 1500, countryCode: 'US', friends: [], receivedReq: [], sentReq: [],
  cosmetics: { equipped: { nameGlow: 'sun', markerSkin: 'star' } },
};

function connect(id) {
  const messages = [];
  const ws = { id, send: bytes => messages.push(JSON.parse(typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes))), close: vi.fn() };
  const p = new Player(ws, id, '127.0.0.1');
  players.set(id, p);
  p.messages = messages;
  return p;
}

async function party(host = true) {
  vi.spyOn(User, 'findOne').mockResolvedValue(account);
  vi.spyOn(User, 'updateOne').mockResolvedValue({});
  const game = new Game('room');
  games.set(game.id, game);
  game.teamGame = true;
  game.disableChat = true;
  game.locked = true;
  const guest = connect('guest');
  const peer = connect('peer');
  for (const p of [guest, peer]) {
    await p.verify({ secret: 'not_logged_in', teamSupport: true });
    expect(p.messages[0].partyLoginSupported).toBe(true);
    game.addPlayer(p, p === guest ? host : !host, undefined, p === guest ? 'a' : 'b');
  }
  guest.messages.length = peer.messages.length = 0;
  return { game, guest, peer };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const state of [players, games, disconnectedPlayers, playersInQueue]) state.clear();
});

it.each([true, false])('updates the same party seat and broadcasts before team start (host %s)', async host => {
  const { game, guest, peer } = await party(host);
  const seat = game.players.guest;
  await guest.partyLogin(login);
  expect(guest.messages[0]).toEqual(ack);
  expect(guest.messages[1].type).toBe('verify');
  expect(game.players.guest).toBe(seat);
  expect(seat).toMatchObject({ id: guest.id, host, team: 'a', score: 0, accountId: 'account', username: 'Alice',
    countryCode: 'US', elo: 1500, league: guest.league, nameGlow: 'sun', markerSkin: 'star' });
  expect(peer.messages.at(-1)).toMatchObject({ type: 'game', hostGuest: !host, disableChat: true, locked: true,
    players: expect.arrayContaining([expect.objectContaining({ accountId: 'account' })]) });
  game.locations = Array(game.rounds).fill({});
  game.start();
  expect(game.persistentPlayerData.guest.accountId).toBe('account');
  guest.messages.length = 0;
  await guest.partyLogin(login);
  expect(guest.messages[0]).toEqual(ack);
  expect(User.updateOne).toHaveBeenCalledTimes(1);
});

it.each([
  [null, 'invalid'], [{ ...account, username: null }, 'restricted'],
  [{ ...account, banned: true }, 'restricted'], [{ ...account, pendingNameChange: true }, 'restricted'],
])('rejects an ineligible account %j', async (user, error) => {
  const { guest, game } = await party();
  User.findOne.mockResolvedValue(user);
  await guest.partyLogin(login);
  expect(guest.messages).toEqual([{ ...ack, ok: false, error }]);
  expect(game.players.guest.accountId).toBeNull();
  expect(guest.ws.close).not.toHaveBeenCalled();
});

it.each(['live', 'disconnected', 'missing game', 'removed seat'])('takes over an idle %s account without moving the guest seat', async kind => {
  const { guest, game } = await party();
  const seat = game.players.guest;
  const old = connect('old');
  old.accountId = 'account';
  const socket = old.ws;
  if (kind === 'missing game') old.gameId = 'gone';
  if (kind === 'removed seat') old.gameId = game.id;
  if (kind === 'disconnected') {
    old.ws = null;
    old.disconnected = true;
    disconnectedPlayers.set('account', old.id);
  }
  socket.close.mockImplementation(() => players.has(old.id));
  await guest.verify({ type: 'verify', secret: 'token' });
  expect(players.get(guest.id)).toBe(guest);
  expect(guest.accountId).toBeNull();
  await guest.partyLogin(login);
  expect(guest.messages[0]).toEqual(ack);
  expect(game.players.guest).toBe(seat);
  expect(seat).toMatchObject({ host: true, team: 'a', accountId: 'account' });
  expect(players.has(old.id)).toBe(false);
  expect(disconnectedPlayers.has('account')).toBe(false);
  expect(old.messages).toEqual(kind === 'disconnected' ? [] : [{ type: 'error', message: 'uac' }]);
  expect(socket.close).toHaveBeenCalledTimes(kind === 'disconnected' ? 0 : 1);
  if (kind !== 'disconnected') expect(socket.close).toHaveReturnedWith(false);
});

it.each([
  ['game', { gameId: 'other' }],
  ['disconnected game', { gameId: 'other', disconnected: true }],
  ['solo', { screen: 'singleplayer' }],
  ['queue flag', { inQueue: true }],
  ['queue entry', {}, true],
  ['disconnected queue', { disconnected: true }, true],
  ['pending dodge', { pendingDodge: true, disconnected: true }],
])('leaves a busy account untouched (%s)', async (_, state, queued) => {
  const { guest, game } = await party();
  const old = Object.assign(connect('old'), { accountId: 'account' }, state);
  if (old.gameId) {
    const other = new Game(old.gameId);
    games.set(other.id, other);
    other.addPlayer(old, true);
    old.messages.length = 0;
  }
  const socket = old.ws;
  const pending = guest.partyLogin(login);
  if (old.disconnected) {
    old.ws = null;
    disconnectedPlayers.set('account', old.id);
  }
  if (queued) playersInQueue.set(old.id, {});
  await pending;
  expect(guest.messages[0]).toEqual({ ...ack, ok: false, error: 'conflict' });
  expect(game.players.guest.accountId).toBeNull();
  expect(players.get(old.id)).toBe(old);
  if (queued) expect(playersInQueue.has(old.id)).toBe(true);
  if (old.disconnected) expect(disconnectedPlayers.get('account')).toBe(old.id);
  expect(socket.close).not.toHaveBeenCalled();
  expect(old.messages).toEqual([]);
});

it.each(['started', 'replayed', 'socket', 'seat', 'room', 'queue'])('rechecks a pending login when ownership changes (%s)', async kind => {
  const { guest, game } = await party();
  let resolve;
  User.findOne.mockReturnValue(new Promise(done => { resolve = done; }));
  const pending = guest.partyLogin(login);
  if (kind === 'started') game.state = 'getready';
  if (kind === 'replayed') game.gameCount++;
  if (kind === 'socket') guest.ws = connect('replacement').ws;
  if (kind === 'seat') game.players.guest = { ...game.players.guest };
  if (kind === 'room') games.delete(game.id);
  if (kind === 'queue') playersInQueue.set('peer', {});
  resolve(account);
  await pending;
  expect(guest.accountId).toBeNull();
  if (kind !== 'socket') expect(guest.messages[0]).toEqual({ ...ack, ok: false, error: 'unavailable' });
});

it('requires the matching account secret to recover a lost success reply', async () => {
  const { guest, game } = await party();
  const rejoinCode = guest.rejoinCode;
  await guest.partyLogin(login);
  const verify = { secret: 'not_logged_in', teamSupport: true, rejoinCode };
  const fresh = connect('fresh');
  await fresh.verify(verify);
  expect(fresh.accountId).toBeNull();
  expect(guest.ws.id).toBe('guest');
  guest.disconnected = true;
  guest.ws = null;
  disconnectedPlayers.set('account', guest.id);
  const offline = connect('offline');
  User.findOne.mockRejectedValueOnce(new Error('offline'));
  await offline.verify({ ...verify, partyLoginResume: login });
  expect(offline.ws.close).toHaveBeenCalledOnce();
  expect(disconnectedPlayers.get('account')).toBe(guest.id);
  expect(guest.ws).toBeNull();
  User.findOne.mockResolvedValueOnce({ ...account, _id: 'another' });
  await connect('wrong').verify({ ...verify, partyLoginResume: login });
  expect(guest.ws).toBeNull();
  vi.spyOn(User, 'findById').mockReturnValue({ select: async () => account });
  const next = connect('next');
  await next.verify({ ...verify, partyLoginResume: login });
  expect(guest.ws).toBe(next.ws);
  expect(next.messages[0]).toEqual(ack);
  expect(next.messages).toContainEqual(expect.objectContaining({ type: 'game', myId: guest.id, host: true }));
  expect(next.messages).toContainEqual(expect.objectContaining({ type: 'verify', rejoinGameId: game.id }));
});

it.each(['public', 'is2v2Lobby', 'duel'])('keeps sign-in out of %s games', async flag => {
  const { guest, game } = await party();
  game[flag] = true;
  await guest.partyLogin(login);
  expect(guest.messages).toEqual([{ ...ack, ok: false, error: 'unavailable' }]);
  expect(User.findOne).not.toHaveBeenCalled();
});

it('allows retry after a database failure without closing the guest socket', async () => {
  const { guest } = await party();
  User.findOne.mockRejectedValueOnce(new Error('offline'));
  await guest.partyLogin(login);
  expect(guest.messages).toEqual([{ ...ack, ok: false, error: 'retry' }]);
  expect(guest.ws.close).not.toHaveBeenCalled();
  await guest.partyLogin(login);
  expect(guest.messages[1]).toEqual(ack);
});

it('restores the guest if the socket drops before sign-in commits', async () => {
  const { guest } = await party();
  let resolve;
  User.findOne.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const pending = guest.partyLogin(login);
  guest.ws = null;
  guest.disconnected = true;
  disconnectedPlayers.set(guest.rejoinCode, guest.id);
  const next = connect('next');
  await next.verify({ secret: 'not_logged_in', teamSupport: true, rejoinCode: guest.rejoinCode, partyLoginResume: login });
  resolve(account);
  await pending;
  expect(guest.accountId).toBeNull();
  expect(next.messages[0]).toMatchObject({ type: 'verify', partyLoginSupported: true, guestName: guest.username });
  await guest.partyLogin(login);
  expect(next.messages).toContainEqual(ack);
});

it.each([true, false])('restores guest access only for guest hosts (guest %s)', async guestHost => {
  const { game, guest } = await party();
  if (!guestHost) await guest.partyLogin(login);
  const restored = Game.fromJSON({ ...game.toJSON(), allowGuests: false });
  expect(restored.allowGuests).toBe(guestHost);
  expect(restored.locked).toBe(true);
});

it('keeps a full, locked quiz lobby intact when the host changes during login', async () => {
  const { guest, peer, game } = await party();
  game.teamGame = false;
  game.mode = 'capitals';
  game.maxPlayers = 2;
  game.allowGuests = false;
  const pending = guest.partyLogin(login);
  game.players.guest.host = false;
  game.players.peer.host = true;
  await pending;
  expect(guest.messages[0]).toEqual(ack);
  expect(peer.messages.at(-1)).toMatchObject({
    mode: 'capitals', locked: true, allowGuests: false, hostGuest: true,
    players: [expect.objectContaining({ id: 'guest', host: false, username: 'Alice' }),
      expect.objectContaining({ id: 'peer', host: true })],
  });
});

it('only attaches one seat when two players sign in to the same account at once', async () => {
  const { guest, peer, game } = await party();
  await Promise.all([guest.partyLogin(login), peer.partyLogin({ ...login, requestId: 'other' })]);
  const replies = [guest, peer].flatMap(player => player.messages.filter(m => m.type === 'partyLogin'));
  expect(replies).toHaveLength(2);
  expect(replies.filter(m => m.ok)).toHaveLength(1);
  expect(replies.filter(m => m.error === 'conflict')).toHaveLength(1);
  expect(Object.values(game.players).filter(p => p.accountId === account._id)).toHaveLength(1);
  expect(game.players.guest.host).toBe(true);
});
