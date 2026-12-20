import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import storeGame from '../api/storeGame.js';
import gameHistory from '../api/gameHistory.js';
import gameDetails from '../api/gameDetails.js';
import GameModel from '../models/Game.js';
import User from '../models/User.js';
import UserStatsService from '../components/utils/userStatsService.js';
import Game from '../ws/classes/Game.js';
import { getMode } from '../shared/modes/catalog.js';
import { runBody } from '../shared/modes/run.js';
import { raceHistory, savedPartyQuiz, canOpenHistory, opensAsQuiz } from '../shared/modes/history.js';
import { postRun, previewRun } from '../components/quiz/runStore.js';
import { raceBoardCodes } from '../ws/partyOptions.js';

vi.mock('../components/utils/ratelimitMiddleware.js', () => ({ default: handler => handler }));

const user = { _id: 'account-a', username: 'Player A', secret: 'test' };
let saved;
beforeEach(() => {
  saved = [];
  vi.spyOn(User, 'findOne').mockResolvedValue(user);
  vi.spyOn(User, 'updateOne').mockResolvedValue({});
  vi.spyOn(UserStatsService, 'recordGameStats').mockResolvedValue();
  vi.spyOn(GameModel.prototype, 'save').mockImplementation(async function () {
    await this.validate();
    saved.push(this.toObject());
  });
  vi.spyOn(GameModel, 'find').mockImplementation(query => ({
    sort() { return this; }, skip() { return this; }, limit() { return this; },
    lean: () => saved.filter(g => g.players.some(p => p.accountId === query['players.accountId'])),
  }));
  vi.spyOn(GameModel, 'aggregate').mockImplementation(() =>
    Object.entries(Object.groupBy(saved, game => game.gameType)).map(([_id, games]) => ({ _id, count: games.length }))
  );
  vi.spyOn(GameModel, 'findOne').mockImplementation(({ gameId }) => ({
    lean: () => saved.find(g => g.gameId === gameId),
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function request(handler, body = {}) {
  const res = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
  await handler({ method: 'POST', body: { secret: user.secret, ...(handler === gameHistory && { gameType: '' }), ...body } }, res);
  return res;
}

test('guest previews send only the board and score or time, without a session or replay', async () => {
  vi.stubGlobal('window', { cConfig: { apiUrl: 'https://example.test' } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => ({ rank: 42 }) }));
  const history = Array.from({ length: 10 }, () => ({ country: 'US', points: 5000 }));
  const race = { count: 195, first: 193, islands: true, elapsedMs: 45200, finds: [{ code: 'US' }] };
  expect(await previewRun({ spec: getMode('shapes'), region: 'Europe', history })).toEqual({ rank: 42 });
  await previewRun({ spec: getMode('countries'), region: 'all', history: [], race });
  expect(fetch.mock.calls.map(([url, req]) => [url, JSON.parse(req.body)])).toEqual([
    ['https://example.test/api/quizLeaderboard', { mode: 'shapes', region: 'Europe', islands: false, value: 50000 }],
    ['https://example.test/api/quizLeaderboard', { mode: 'countries', region: 'all', islands: true, value: 45200 }],
  ]);
});

test('web posts a race only for the signed-in player, even with no scored rounds', () => {
  vi.stubGlobal('window', { cConfig: { apiUrl: 'https://example.test' } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  const run = { spec: getMode('states'), region: 'US', history: [],
    race: { count: 50, first: 48, islands: false, elapsedMs: 45200 } };
  postRun(run);
  postRun({ ...run, session: { token: { secret: user.secret } } });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ ...runBody(run), secret: user.secret });
});

test.each([
  ['states', 'US', 50, false], ['countries', 'Africa', 54, true],
  ['countries', 'all', 155, false], ['countries', 'all', 195, true],
])('solo %s board %s (%i) reaches history with its time and first tries', async (mode, region, count, islands) => {
  // An older client sends no finds: the race saves and earns XP, but cannot be replayed.
  const race = { elapsedMs: 62123, count, first: count - 1, islands };
  const body = runBody({ spec: getMode(mode), region, history: [], race });
  expect((await request(storeGame, body)).code).toBe(200);
  const xp = Math.min(500, (count - 1) * 10 + 4);
  expect((await request(gameHistory)).data.games).toMatchObject([{
    gameType: 'singleplayer', totalDuration: 62.123, roundsPlayed: count,
    settings: { mode, region, rounds: count, islands },
    userStats: { totalXp: xp, race: { elapsedMs: 62123, count, first: count - 1 } },
  }]);
  const [solo] = (await request(gameHistory)).data.games;
  expect(canOpenHistory(solo)).toBe(true);
  expect(opensAsQuiz(solo)).toBe(true);
  const detail = (await request(gameDetails, { gameId: solo.gameId })).data.game;
  expect(savedPartyQuiz(detail)?.gameData).toMatchObject({
    solo: true, mode, region, race: { order: [], standings: [{ count, first: count - 1, elapsedMs: 62123 }] },
  });
  expect(User.updateOne).toHaveBeenCalledWith({ secret: user.secret }, { $inc: { totalGamesPlayed: 1, totalXp: xp } });
});

// Finds in board order, each 1.2s; the second and third took more tries.
function soloFinds(mode, region, islands) {
  const codes = raceBoardCodes({ mode, region, islands });
  const finds = codes.map((code, i) => ({ code, tier: i === 1 ? 'few' : i === 2 ? 'missed' : 'first', took: 1200 }));
  return { codes, finds, race: { elapsedMs: 1200 * codes.length, count: codes.length, first: codes.length - 2, islands, finds } };
}

test.each([['countries', 'Oceania', true], ['states', 'US', false]])('a solo %s race on %s keeps its finds and opens from history', async (mode, region, islands) => {
  const { codes, race } = soloFinds(mode, region, islands);
  expect((await request(storeGame, runBody({ spec: getMode(mode), region, history: [], race }))).code).toBe(200);
  const [row] = (await request(gameHistory)).data.games;
  expect(row.userStats.race).toEqual({ count: codes.length, elapsedMs: race.elapsedMs, first: codes.length - 2, replay: true });
  expect(row.userStats.totalXp).toBe(Math.min(500, (codes.length - 2) * 10 + 8));
  expect(canOpenHistory(row)).toBe(true);
  expect(opensAsQuiz(row)).toBe(true);
  const detail = (await request(gameDetails, { gameId: row.gameId })).data.game;
  expect(savedPartyQuiz(detail)).toMatchObject({
    seat: 'account-a',
    gameData: {
      mode, region, history: true, solo: true, state: 'end',
      race: { order: codes, standings: [{ id: 'account-a', rank: 1, elapsedMs: race.elapsedMs,
        findMs: codes.map(() => 1200), tiers: 'fwm' + 'f'.repeat(codes.length - 3) }] },
    },
  });
});

test.each([
  ['a code off the board', f => [{ ...f[0], code: 'ZZ' }, ...f.slice(1)]],
  ['a repeated code', f => [f[0], { ...f[1], code: f[0].code }, ...f.slice(2)]],
  ['times that do not add up', f => f.map(x => ({ ...x, took: 9000 }))],
  ['first tries that do not match', f => f.map(x => ({ ...x, tier: 'first' }))],
  ['a missing find', f => f.slice(1)],
])('a solo race with %s saves without its finds', async (_, broken) => {
  const { race } = soloFinds('countries', 'Oceania', true);
  const body = runBody({ spec: getMode('countries'), region: 'Oceania', history: [], race: { ...race, finds: broken(race.finds) } });
  expect((await request(storeGame, body)).code).toBe(200);
  const [row] = (await request(gameHistory)).data.games;
  expect(row.userStats.race.replay).toBeUndefined();
  expect(canOpenHistory(row)).toBe(true);
  expect(saved[0].settings.raceOrder).toBeUndefined();
});

test('a race requires a real full board and cannot submit points or XP', async () => {
  const race = { elapsedMs: 60000, count: 50, first: 49, islands: false };
  const body = { mode: 'states', region: 'US', rounds: [], race };
  for (const patch of [
    { race: undefined }, { race: { ...race, first: 51 } }, { race: { ...race, count: 49 } },
    { race: { ...race, elapsedMs: -1 } }, { region: 'all' }, { mode: 'shapes' },
    { rounds: [{ points: 5000, xp: 100 }] },
  ]) expect((await request(storeGame, { ...body, ...patch })).code).toBe(400);
  expect(saved).toHaveLength(0);
});

test.each(['shapes', 'capitals'])('solo %s still saves scored rounds', async mode => {
  const history = [{ lat: 1, long: 2, guessLat: 3, guessLong: 4, points: 5000, timeTaken: 3, xpEarned: 20 }];
  const body = runBody({ spec: getMode(mode), region: 'all', history });
  expect((await request(storeGame, body)).code).toBe(200);
  const [game] = (await request(gameHistory)).data.games;
  expect(game.userStats).toMatchObject({ totalPoints: 5000, totalXp: 20 });
  expect(game.userStats.race).toBeUndefined();
  expect(game.roundsPlayed).toBe(1);
});

test('a Capitals party still saves its scored round for review', async () => {
  const game = new Game('party-capitals');
  Object.assign(game, {
    mode: 'capitals', region: 'Europe', startTime: Date.now() - 10000, sendStateUpdate: vi.fn(),
    players: { a: { id: 'a', accountId: user._id, username: user.username, score: 5000 } },
    roundHistory: [{
      location: { mode: 'capitals', country: 'FR', text: 'Paris', lat: 48.85, long: 2.35 },
      players: { a: { lat: 48.85, long: 2.35, points: 5000, timeTaken: 4 } },
    }],
  });
  await game.end();
  await vi.waitFor(() => expect(game.saveInProgress).toBe(false));
  const [row] = (await request(gameHistory)).data.games;
  expect(row).toMatchObject({ roundsPlayed: 1, userStats: { totalPoints: 5000, totalXp: 0 } });
  expect(raceHistory(row)).toBeNull();
  expect(opensAsQuiz(row)).toBe(true);
  const { game: detail } = (await request(gameDetails, { gameId: row.gameId })).data;
  expect(savedPartyQuiz(detail)).toMatchObject({
    seat: user._id, blocked: true, gameData: {
      mode: 'capitals', state: 'end', locations: [{ text: 'Paris' }],
      roundHistory: [{ round: 1, players: { [user._id]: { lat: 48.85, long: 2.35, points: 5000 } } }],
    },
  });
  expect(saved[0].rounds[0].location.text).toBe('Paris');
});

test.each(['countries', 'states', 'shapes'])('party %s saves standings once per run, including timeouts and departures', async mode => {
  const game = new Game('quiz-history', {});
  const region = mode === 'states' ? 'US' : 'all';
  const choice = mode === 'states' ? 'US-TX' : 'US';
  Object.assign(game, {
    mode, region, raceCount: 1, sendStateUpdate: vi.fn(), sendAllPlayers: vi.fn(),
    connectedPartyIds: () => Object.keys(game.players), heldPartyIds: () => Object.keys(game.players), partyQuizBlocked: () => false, refreshPartyLocations: vi.fn(),
    players: { b: { id: 'b', username: 'Guest', host: true }, a: { id: 'a', accountId: user._id, username: user.username } },
  });
  for (const gameCount of [1, 2]) {
    game.players.c = { id: 'c', accountId: 'account-c', username: 'Player C' };
    game.raceOrder = [choice];
    game.start();
    const { startAt, runId } = game.race;
    game.stepPartyRace(startAt);
    delete game.players.c;
    game.stepPartyRace(startAt + 1000, 'c');
    game.stepPartyRace(startAt + 1234, 'a', { runId, index: 0, choice });
    game.stepPartyRace(startAt + 70000);
    game.stepPartyRace(startAt + 71000);
    game.resetGame();
    await vi.waitFor(() => expect(game.saveInProgress).toBe(false));
    expect(saved).toHaveLength(gameCount);
  }
  expect(saved[0].gameId).not.toBe(saved[1].gameId);
  expect(saved[0].players).toMatchObject([
    { finalRank: 1, race: { count: 1, elapsedMs: 1234 } },
    { finalRank: 2, race: { count: 0, elapsedMs: null } },
    { accountId: 'account-c', finalRank: 0, race: { left: true } },
  ]);
  expect(saved[0].multiplayer.hostPlayerId).toBe('b');
  expect(User.updateOne).toHaveBeenCalledTimes(4);
  const [row] = (await request(gameHistory)).data.games;
  expect(row).toMatchObject({
    gameType: 'private_multiplayer', settings: { mode, region, rounds: 1 },
    userStats: { finalRank: 1, totalXp: 0, race: { count: 1, elapsedMs: 1234 } },
    multiplayer: { playerCount: 3 },
  });
  expect(raceHistory(row, k => k, c => c).stats).toEqual([['time', '0:01.234'], ['rank', '#1 / 3']]);
  const { game: detail } = (await request(gameDetails, { gameId: row.gameId })).data;
  expect(canOpenHistory(row)).toBe(true);
  expect(opensAsQuiz(row)).toBe(true);
  expect(detail.settings.raceOrder).toEqual([choice]);
  expect(savedPartyQuiz(detail)).toMatchObject({
    seat: user._id, blocked: true, gameData: {
      mode, state: 'end', race: { order: [choice], standings: [
        { id: user._id, rank: 1, elapsedMs: 1234, findMs: [1234] }, { id: 'b', rank: 2, elapsedMs: null },
        { id: 'account-c', rank: null, left: true },
      ] },
    },
  });
  delete detail.settings.raceOrder;
  const legacy = savedPartyQuiz(detail);
  expect(legacy.gameData.race.order).toEqual([]);
  expect(legacy.gameData.race.standings).toHaveLength(3);
  expect(detail.players.map(p => p.race)).toEqual(saved[0].players.map(p => p.race));
});
