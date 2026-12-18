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
import { raceHistory } from '../shared/modes/history.js';
import { postRun } from '../components/quiz/runStore.js';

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
  vi.spyOn(GameModel, 'countDocuments').mockImplementation(() => saved.length);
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
  await handler({ method: 'POST', body: { secret: user.secret, ...body } }, res);
  return res;
}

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
  const race = { elapsedMs: 62123, count, first: count - 1, islands };
  const body = runBody({ spec: getMode(mode), region, history: [], race });
  expect((await request(storeGame, body)).code).toBe(200);
  expect((await request(gameHistory)).data.games).toMatchObject([{
    gameType: 'singleplayer', totalDuration: 62.123, roundsPlayed: count,
    settings: { mode, region, rounds: count, islands },
    userStats: { totalXp: 0, race: { elapsedMs: 62123, count, first: count - 1 } },
  }]);
  expect(User.updateOne).toHaveBeenCalledWith({ secret: user.secret }, { $inc: { totalGamesPlayed: 1, totalXp: 0 } });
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
  expect(detail.players.map(p => p.race)).toEqual(saved[0].players.map(p => p.race));
});
