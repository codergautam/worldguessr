import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import User, { STARTING_ELO } from '../models/User.js';
import Game from '../models/Game.js';
import eloRank from '../api/eloRank.js';
import { profileHistory } from '../serverUtils/profileHistory.js';
import { closePlayTime, recordVisibility } from '../ws/playTime.js';

// Like the account merge tests, exercise MongoDB's actual array projection
// and atomic updates in a unique database on a throwaway test server.
const uri = process.env.MONGO_TEST_URI;
const dbName = 'wg_profile_test_' + new mongoose.Types.ObjectId();

describe.skipIf(!uri)('saved profile history', () => {
  beforeAll(async () => {
    await mongoose.connect(uri, { dbName, autoIndex: false });
  });
  afterAll(async () => {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it('keeps the rating and record defaults for accounts predating the fields', async () => {
    const { insertedId } = await User.collection.insertOne({ username: 'old' });
    const response = await eloRank(
      { method: 'GET', headers: {}, query: { id: String(insertedId) } },
      { status(code) { expect(code).toBe(200); return this; }, json(body) { return body; } },
    );
    expect(response).toMatchObject({ elo: STARTING_ELO, duels_wins: 0, duels_losses: 0, duels_tied: 0 });
  });

  it('matches teams by player even with missing guest fields and keeps only valid refunds', async () => {
    const id = String(new mongoose.Types.ObjectId());
    const row = (n, winningTeam, refundOffenderTeam) => ({
      gameId: 'team_' + n, gameType: '2v2', endedAt: new Date(n * 1000),
      players: [{ team: 'a' }, { accountId: id, team: 'b' }],
      result: { winningTeam }, eloRefunded: !!refundOffenderTeam, refundOffenderTeam,
    });
    await Game.collection.insertMany([
      row(4, 'a', 'b'), // teammate's loss still ends the run
      row(1, 'b'),
      row(2, 'a', 'a'), // refunded opposing loss
      row(3, 'b', 'a'), // a valid win survives a refund
      row(5, 'b'),
    ]);
    expect(await profileHistory({ _id: id })).toMatchObject({
      winStreak: { current: 0, best: 0 }, winStreak2v2: { current: 1, best: 2 },
    });
  });

  it('adds historical game time once, then counts only visible time across socket handoff', async () => {
    const { insertedId } = await User.collection.insertOne({ username: 'handoff' });
    const id = String(insertedId);
    const game = { gameType: 'singleplayer', players: [{ accountId: id }], totalDuration: 5 };
    await Game.collection.insertMany([
      { ...game, gameId: 'before', endedAt: new Date(5000) },
      { ...game, gameId: 'during', endedAt: new Date(20000) },
    ]);
    const a = {}, b = {};
    await recordVisibility(a, id, true, 10000);
    await recordVisibility(a, id, false, 25000);
    await recordVisibility(b, id, true, 30000);
    await closePlayTime(b, 40000);
    await closePlayTime(a, 45000);
    const user = await User.findById(id);
    expect(user.playTimeMs).toBe(25000);
    expect((await profileHistory(user)).playTimeSeconds).toBe(30);
  });
});
