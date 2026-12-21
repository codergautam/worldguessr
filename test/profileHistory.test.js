import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import User, { STARTING_ELO } from '../models/User.js';
import Game from '../models/Game.js';
import ModerationLog from '../models/ModerationLog.js';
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

  it('keeps legacy losses when the player or a teammate triggered the refund, even after an unban', async () => {
    const id = String(new mongoose.Types.ObjectId());
    const at = new Date('2026-01-02T12:00:00Z');
    const other = new Date('2026-01-01T12:00:00Z');
    await ModerationLog.collection.insertMany([
      { targetUser: { accountId: id }, actionType: 'ban_permanent', createdAt: at },
      { targetUser: { accountId: id }, actionType: 'unban', createdAt: new Date(+at + 86400000) },
      { targetUser: { accountId: 'mate' }, actionType: 'ban_temporary', createdAt: other },
    ]);
    const duel = (n, winner, refundedAt = at) => ({
      gameId: 'duel_' + n, gameType: 'ranked_duel', createdAt: new Date(n * 1000),
      players: [{ accountId: id }, { accountId: 'mate' }], result: { winner },
      eloRefunded: true, winLossAdjusted: true, eloRefundedAt: refundedAt,
    });
    const team = (n, winningTeam, refundedAt) => ({
      gameId: 'legacy_team_' + n, gameType: '2v2', createdAt: new Date(n * 1000),
      players: [{ team: 'a' }, { accountId: id, team: 'b' }, { accountId: 'mate', team: 'b' }],
      result: { winningTeam }, eloRefunded: true, eloRefundedAt: refundedAt,
    });
    await Game.collection.insertMany([
      duel(1, id), duel(2, 'mate', other), duel(3, id),
      duel(4, 'mate', new Date(+at - 3000)), duel(5, id),
      team(1, 'b', at), team(2, 'a', other), team(3, 'b', at),
    ]);
    expect(await profileHistory({ _id: id })).toMatchObject({
      winStreak: { current: 1, best: 2 }, winStreak2v2: { current: 1, best: 1 },
    });
  });

  it('only skips a batched 1v1 loss or draw for the account with the refund receipt, even at zero ELO', async () => {
    const credited = new mongoose.Types.ObjectId();
    const uncredited = new mongoose.Types.ObjectId();
    const { insertedId } = await User.collection.insertOne({ refundReceipts: { [credited]: { amount: 0 } } });
    const id = String(insertedId);
    const duel = (n, winner, refundBatchId) => ({
      gameId: 'batch_' + n, gameType: 'ranked_duel', endedAt: new Date(n * 1000),
      players: [{ accountId: id }], result: { winner, isDraw: !winner },
      winLossAdjusted: true, refundBatchId,
    });
    await Game.collection.insertMany([
      duel(1, id, uncredited), duel(2, null, credited), duel(3, 'other', credited), duel(4, id, uncredited),
      duel(5, 'other', uncredited), duel(6, id, uncredited), duel(7, null, uncredited),
    ]);
    expect((await profileHistory({ _id: id })).winStreak).toEqual({ current: 0, best: 2 });
  });

  it('uses the first matching action after a legacy refund when both players were banned', async () => {
    const id = String(new mongoose.Types.ObjectId());
    const at = new Date('2026-01-03T12:00:00Z');
    await ModerationLog.collection.insertMany([
      { targetUser: { accountId: id }, actionType: 'ban_temporary', createdAt: new Date(+at - 1000) },
      { targetUser: { accountId: 'opponent' }, actionType: 'ban_permanent', createdAt: new Date(+at + 2000) },
      { targetUser: { accountId: id }, actionType: 'ban_permanent', createdAt: new Date(+at + 60000) },
    ]);
    await Game.collection.insertMany([id, 'opponent', id].map((winner, n) => ({
      gameId: 'overlap_' + n, gameType: 'ranked_duel', endedAt: new Date(n * 1000),
      players: [{ accountId: id }, { accountId: 'opponent' }], result: { winner },
      eloRefunded: true, eloRefundedAt: at,
    })));
    expect((await profileHistory({ _id: id })).winStreak).toEqual({ current: 2, best: 2 });
  });

  it('keeps losses with a deleted teammate or a teammate banned before the 2v2 backfill', async () => {
    const id = String(new mongoose.Types.ObjectId());
    const erased = { accountId: null, username: '[Deleted User]' };
    const at = new Date('2026-01-05T12:00:00Z');
    await ModerationLog.collection.insertOne({
      targetUser: { accountId: 'former' }, actionType: 'ban_permanent', createdAt: new Date(+at - 86400000),
    });
    const row = (n, winningTeam, mate, opponent) => ({
      gameId: 'erased_' + n, gameType: '2v2', endedAt: new Date(n * 1000),
      players: [{ accountId: id, team: 'a' }, { team: 'a', ...mate }, { team: 'b', ...opponent }],
      result: { winningTeam }, eloRefunded: true, eloRefundedAt: at,
    });
    await Game.collection.insertMany([
      row(1, 'a'), row(2, 'b', erased), row(3, 'a'), row(4, 'b', null, erased),
      row(5, 'a'), row(6, 'b', { accountId: 'former' }), row(7, 'a'),
    ]);
    expect((await profileHistory({ _id: id })).winStreak2v2).toEqual({ current: 1, best: 2 });
  });

  it('checks the saved record when deleted players leave no reliable refund side', async () => {
    const id = String(new mongoose.Types.ObjectId());
    const deleted = team => ({ accountId: null, username: '[Deleted User]', team });
    const row = (n, winningTeam, both) => ({
      gameId: 'ambiguous_' + n, gameType: '2v2', endedAt: new Date(n * 1000),
      players: [{ accountId: id, team: 'a' }, deleted('a'), ...(both ? [deleted('b')] : [])],
      result: { winningTeam }, eloRefunded: true, eloRefundedAt: new Date(10000),
    });
    await Game.collection.insertMany([row(1, 'a'), row(2, 'b'), row(3, 'a'), row(4, 'b', true), row(5, 'a')]);
    const record = losses => profileHistory({ _id: id, team2v2_wins: 3, team2v2_losses: losses });
    expect((await record(0)).winStreak2v2).toEqual({ current: 3, best: 3 });
    expect((await record(2)).winStreak2v2).toEqual({ current: 1, best: 1 });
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
