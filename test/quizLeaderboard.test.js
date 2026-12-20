import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Game from '../models/Game.js';
import leaderboard from '../api/quizLeaderboard.js';
import storeGame from '../api/storeGame.js';
import { quizBoard, quizTopRows, rankedBoard } from '../serverUtils/quizLeaderboard.js';
import { scoreGuess } from '../shared/modes/score.js';
import { generateRounds } from '../shared/modes/rounds.js';
import { raceBoardCodes } from '../ws/partyOptions.js';

vi.mock('../components/utils/ratelimitMiddleware.js', () => ({ default: handler => handler }));
vi.mock('../components/utils/userStatsService.js', () => ({ default: { recordGameStats: vi.fn() } }));

function scored(mode, region) {
  const rounds = generateRounds({ mode, region, count: 10 }).map(({ country, lat, long }) => ({
    country, lat, long, actualLat: lat, actualLong: long, points: 5000, roundTime: 3, xp: 20,
  }));
  return { mode, region, rounds, official: true };
}

it('keeps board choices separate and rejects invalid combinations', () => {
  expect(quizBoard('countries', 'all', false)).not.toEqual(quizBoard('countries', 'all', true));
  expect(quizBoard('states', 'US', false)).not.toEqual(quizBoard('states', 'DE', false));
  expect(quizBoard('classic', 'all', false)).toBeNull();
  expect(quizBoard('countries', 'Europe', false)).toBeNull();
  expect(quizBoard('shapes', 'all', true)).toBeNull();
});

it.each([['shapes', 'Oceania'], ['capitals', 'Europe']])('checks %s targets, scores and run length', (mode, region) => {
  const run = scored(mode, region);
  expect(rankedBoard(run)).toBeTruthy();
  run.rounds[0].points = 4999;
  expect(rankedBoard(run)).toBeNull();
  run.rounds[0].points = 5000;
  run.rounds[0].actualLat += 1;
  expect(rankedBoard(run)).toBeNull();
  run.rounds.shift();
  expect(rankedBoard(run)).toBeNull();
});

async function request(handler, body, status = 200) {
  const res = { status(code) { expect(code).toBe(status); return this; }, json(data) { return data; } };
  return handler({ method: 'POST', body }, res);
}

it('rejects malformed credentials instead of treating them as guests', async () => {
  await request(leaderboard, { mode: 'countries', region: 'all', islands: false, secret: {} }, 401);
});

const uri = process.env.MONGO_TEST_URI;
const dbName = 'wg_quiz_top_' + new mongoose.Types.ObjectId();
describe.skipIf(!uri)('rolling solo quiz placements', () => {
  beforeAll(async () => {
    await mongoose.connect(uri, { dbName, autoIndex: false });
    await User.collection.insertOne({ secret: 'test', username: 'Alex' });
  });
  afterAll(async () => {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it('shares one database query across concurrent and repeated board reads', async () => {
    const query = { mode: 'countries', region: 'all', islands: false, secret: 'test' };
    const aggregate = vi.spyOn(Game.collection, 'aggregate');
    try {
      await Promise.all([request(leaderboard, query), request(leaderboard, query)]);
      await request(leaderboard, query);
      expect(aggregate).toHaveBeenCalledTimes(1);
    } finally {
      aggregate.mockRestore();
    }
  });

  it('previews a guest score privately, then ranks the authenticated submission at the current cutoff', async () => {
    const query = { mode: 'shapes', region: 'Africa', islands: false };
    const board = quizBoard(query.mode, query.region, false);
    const users = Array.from({ length: 51 }, (_, i) => ({ _id: new mongoose.Types.ObjectId(), username: 'Place' + i }));
    await User.collection.insertMany(users);
    await Game.collection.insertMany(users.map((user, i) => ({
      gameId: 'rank-' + i, gameType: 'singleplayer', quizBoard: board, endedAt: new Date(Date.now() - 10000),
      players: [{ accountId: String(user._id), totalPoints: i < 49 ? 50000 : 48000 }],
    })));
    const preview = value => request(leaderboard, { ...query, value });
    expect(await preview(50000)).toEqual({ rank: 1 });
    expect(await preview(48000)).toEqual({ rank: 50 });
    expect(await preview(47000)).toEqual({ rank: null });
    await request(leaderboard, { ...query, value: -1 }, 400);
    expect(await Game.countDocuments({ quizBoard: board })).toBe(51);
    const body = { ...scored('shapes', 'Africa'), secret: 'test' };
    body.rounds[0].points = 3000;
    expect(await request(storeGame, body)).toEqual({ success: true, rank: 50 });
    const { rows } = await request(leaderboard, query);
    expect(rows).toHaveLength(50);
    expect(rows[49]).toEqual({ username: 'Alex', value: 48000, me: false });
  });

  it('awards tenth on a cold board and refreshes it for a new best', async () => {
    const board = quizBoard('shapes', 'Europe', false);
    const users = Array.from({ length: 9 }, (_, i) => ({ _id: new mongoose.Types.ObjectId(), username: 'Earlier' + i }));
    await User.collection.insertMany(users);
    await Game.collection.insertMany(users.map((user, i) => ({
      gameId: 'earlier-' + i, gameType: 'singleplayer', quizBoard: board, endedAt: new Date(Date.now() - 5000),
      players: [{ accountId: String(user._id), totalPoints: 49000 }],
    })));
    const body = { ...scored('shapes', 'Europe'), secret: 'test' };
    body.rounds[0].points = 3000;
    expect(await request(storeGame, body)).toEqual({ success: true, rank: 10 });
    body.rounds[0].points = 0;
    expect(await request(storeGame, body)).toEqual({ success: true });
    body.rounds[0].points = 5000;
    expect(await request(storeGame, body)).toEqual({ success: true, rank: 1 });
  });

  it('puts the newest perfect score first on a cached full board, even on a repeat', async () => {
    const query = { mode: 'shapes', region: 'Asia', islands: false };
    const board = quizBoard('shapes', 'Asia', false);
    const users = Array.from({ length: 50 }, (_, i) => ({ _id: new mongoose.Types.ObjectId(), username: 'Perfect' + i }));
    await User.collection.insertMany(users);
    const now = Date.now();
    await Game.collection.insertMany(users.map((user, i) => ({
      gameId: 'perfect-' + i, gameType: 'singleplayer', quizBoard: board, endedAt: new Date(now - 10000 + i),
      players: [{ accountId: String(user._id), totalPoints: 50000 }],
    })));
    expect((await request(leaderboard, query)).rows).toHaveLength(50);
    const body = { ...scored('shapes', 'Asia'), secret: 'test' };
    expect(await request(storeGame, body)).toEqual({ success: true, rank: 1 });
    expect(await request(storeGame, body)).toEqual({ success: true, rank: 1 });
    const { rows } = await request(leaderboard, query);
    expect(rows.map(r => r.username)).toEqual(['Alex', ...users.slice(1).reverse().map(u => u.username)]);
  });

  it('drops a run at 24 hours even if the cache is still warm', async () => {
    const query = { mode: 'shapes', region: 'Oceania', islands: false, secret: 'test' };
    const { _id } = await User.findOne({ secret: 'test' });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await Game.collection.insertOne({
        gameId: 'expiring', gameType: 'singleplayer', quizBoard: quizBoard('shapes', 'Oceania', false),
        endedAt: new Date(Date.now() - 86400000 + 1000), players: [{ accountId: String(_id), totalPoints: 50000 }],
      });
      expect((await request(leaderboard, query)).rows).toHaveLength(1);
      vi.setSystemTime(Date.now() + 1000);
      expect((await request(leaderboard, query)).rows).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns only the rank of the submitted run, and only to signed-in players', async () => {
    const query = { mode: 'shapes', region: 'all', islands: false, secret: 'test' };
    await request(leaderboard, { ...query, secret: 'invalid' }, 401);
    const body = { ...scored('shapes', 'all'), secret: 'test' };
    expect(await request(storeGame, body)).toEqual({ success: true, rank: 1 });
    body.rounds[0].points = 3000;
    expect(await request(storeGame, body)).toEqual({ success: true });
    expect(await request(leaderboard, { ...query, secret: undefined })).toEqual({
      rows: [{ username: 'Alex', me: false, value: 50000 }],
    });
    expect(await request(leaderboard, query)).toEqual({ rows: [{ username: 'Alex', me: true, value: 50000 }] });
  });

  it('ranks same-second finishes by milliseconds, including a new personal best on a cached board', async () => {
    const board = { mode: 'countries', region: 'South America', islands: true };
    const codes = raceBoardCodes(board);
    await User.collection.insertOne({ secret: 'second', username: 'Sam' });
    const submit = (secret, elapsedMs) => request(storeGame, {
      ...board, secret, official: true, rounds: [],
      race: { islands: true, count: codes.length, first: codes.length, elapsedMs,
        finds: codes.map(code => ({ code, tier: 'first', took: Math.round(elapsedMs / codes.length) })) },
    });
    expect(await request(leaderboard, { ...board, value: 8123 })).toEqual({ rank: 1 });
    expect(await submit('test', 8123)).toEqual({ success: true, rank: 1 });
    expect(await request(leaderboard, { ...board, value: 8124 })).toEqual({ rank: 2 });
    expect(await request(leaderboard, { ...board, value: 8123 })).toEqual({ rank: 1 });
    expect(await submit('second', 8124)).toEqual({ success: true, rank: 2 });
    expect(await submit('second', 8122)).toEqual({ success: true, rank: 1 });
    expect((await request(leaderboard, board)).rows).toEqual([
      { username: 'Sam', value: 8122, me: false }, { username: 'Alex', value: 8123, me: false },
    ]);
    // Only an exact millisecond tie falls back to the newest finish.
    expect(await submit('test', 8122)).toEqual({ success: true, rank: 1 });
  });

  it.each([['states', 'US', false], ['countries', 'Europe', true]])('ranks full %s replays by elapsed time', async (mode, region, islands) => {
    const codes = raceBoardCodes({ mode, region, islands });
    const race = { islands, count: codes.length, first: codes.length, elapsedMs: codes.length * 1000,
      finds: codes.map(code => ({ code, tier: 'first', took: 1000 })) };
    const body = { mode, region, official: true, secret: 'test', rounds: [], race };
    expect(await request(storeGame, body)).toEqual({ success: true, rank: 1 });
    // An exact repeat replaces the previous run, but a slower one does not.
    expect(await request(storeGame, body)).toEqual({ success: true, rank: 1 });
    race.elapsedMs *= 2;
    race.finds.forEach(find => { find.took *= 2; });
    expect(await request(storeGame, body)).toEqual({ success: true });
    race.finds.pop();
    expect(await request(storeGame, body)).toEqual({ success: true });
    const { rows } = await request(leaderboard, { mode, region, islands, secret: 'test' });
    expect(rows).toEqual([{ username: 'Alex', value: codes.length * 1000, me: true }]);
  });

  it('expires at 24 hours, breaks ties by latest finish and limits eligible accounts to fifty', async () => {
    const board = quizBoard('capitals', 'all', false);
    const now = new Date();
    const users = Array.from({ length: 53 }, (_, i) => ({ _id: new mongoose.Types.ObjectId(), username: 'P' + i, banned: i === 0 }));
    await User.collection.insertMany(users);
    const entry = (i, points, age, gameType = 'singleplayer') => ({
      gameId: String(age), gameType, quizBoard: board, endedAt: new Date(now - age),
      players: [{ accountId: String(users[i]._id), totalPoints: points }],
    });
    await Game.collection.insertMany([
      ...users.map((_, i) => entry(i, 40000, 100 + i)),
      entry(1, 50000, 86400000), entry(2, 50000, 500, 'private_multiplayer'),
      entry(3, 48000, 86399999), entry(3, 45000, 600),
    ]);
    const top = await quizTopRows(board, 'capitals', now);
    expect(top.map(r => r.username)).toEqual(['P3', 'P1', 'P2', ...users.slice(4, 51).map(u => u.username)]);
    expect((await quizTopRows(board, 'capitals', new Date(+now + 1)))[0].value).toBe(45000);
    const body = { ...scored('capitals', 'all'), secret: 'test' };
    body.rounds.forEach(r => {
      r.lat = -r.actualLat;
      r.long = r.actualLong > 0 ? r.actualLong - 180 : r.actualLong + 180;
      r.points = scoreGuess({ mode: body.mode, location: { lat: r.actualLat, long: r.actualLong }, guess: { lat: r.lat, lng: r.long } });
    });
    expect(rankedBoard(body)).toBe(board);
    expect(await request(storeGame, body)).toEqual({ success: true });
  });
});
