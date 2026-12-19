import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Game from '../models/Game.js';
import Duo from '../models/Duo.js';
import UserStats from '../models/UserStats.js';
import ModerationLog from '../models/ModerationLog.js';
import Report from '../models/Report.js';
import takeAction from '../api/mod/takeAction.js';
import lookup from '../api/mod/userLookup.js';
import moderation from '../api/userModerationData.js';
import history from '../api/gameHistory.js';
import * as refunds from '../serverUtils/eloRefunds.js';

const uri = process.env.MONGO_TEST_URI;
const dbName = 'wg_refund_test_' + new mongoose.Types.ObjectId();
const call = async (handler, body) => {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await handler({ method: 'POST', body }, res);
  expect(res.status).toHaveBeenCalledWith(200);
  return res.json.mock.calls[0][0];
};

describe.skipIf(!uri)('ranked refunds on standalone MongoDB', () => {
  let offender, mate, first, second, players, ban;
  beforeAll(async () => {
    await mongoose.connect(uri, { dbName, autoIndex: false });
    vi.stubEnv('MAINTENANCE_SECRET', '');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    expect(mongoose.connection.name).toBe(dbName);
    for (const collection of await mongoose.connection.db.collections()) await collection.deleteMany({});
    const users = await User.create(['Offender', 'Mate', 'First', 'Second', 'Mod'].map((username, i) => ({
      username, secret: username, staff: i === 4, elo: 1400, elo2v2: [1210, 1010, 1088, 891, null][i],
      team2v2_losses: 3, duels_losses: 3,
    })));
    [offender, mate, first, second] = users.map(u => u.id);
    players = users.slice(0, 4).map((u, i) => ({
      accountId: u.id, username: u.username, team: i < 2 ? 'a' : 'b', finalRank: i < 2 ? 1 : 2,
      elo: { change: [10, 10, -12, -9][i] }
    }));
    await Game.collection.insertOne({ gameId: 'team', gameType: '2v2', createdAt: new Date(), players, result: { winningTeam: 'a' } });
    const [a, b] = [first, second].sort();
    await Duo.create({ a, b, losses: 3 });
    ban = { secret: 'Mod', targetUserId: offender, action: 'ban_permanent', reason: 'Cheating' };
  });

  it('counts a shared opponent once across ladders and shows both credits in staff and player history', async () => {
    await Game.collection.insertOne({ gameId: 'solo', gameType: 'ranked_duel', createdAt: new Date(), players: [
      players[0], { ...players[2], elo: { change: -8 } }
    ] });
    const result = await call(takeAction, ban);
    expect(result.message).toContain('Refunded 29 ELO to 2 players across 2 games');
    expect(result.eloRefund).toMatchObject({ totalRefunded: 29, opponentsAffected: 2, gamesProcessed: 2 });
    expect((await ModerationLog.findById(result.moderationLogId).lean()).eloRefund.refundDetails2v2)
      .toEqual({ [first]: 12, [second]: 9 });
    const mod = await call(lookup, { secret: 'Mod', accountId: first });
    const player = await call(moderation, { secret: 'First' });
    for (const data of [mod.history, player]) {
      expect(data.eloRefunds).toHaveLength(2);
      expect(data.eloRefunds).toEqual(expect.arrayContaining([
        expect.objectContaining({ mode: '2v2', amount: 12, newElo: 1100 }),
        expect.objectContaining({ mode: '1v1', amount: 8, newElo: 1408 })
      ]));
    }
    expect(player.totalEloRefunded).toBe(20);
    expect(mod.history.summary).toMatchObject({ totalEloRefunds: 2, eloRefundTotals: { '1v1': 8, '2v2': 12 } });
    expect(player.eloRefunds[0]).not.toHaveProperty('moderationLogId');
    const { games } = await call(history, { secret: 'First', gameType: '' });
    expect(games.find(g => g.gameId === 'team').userStats.elo).toMatchObject({ change: -12, refund: 12 });
    expect(games.find(g => g.gameId === 'solo').userStats.elo).toMatchObject({ change: -8, refund: 8 });
    expect((await call(history, { secret: 'Mate', gameType: '' })).games[0].userStats.elo.refund).toBeUndefined();
  });

  it('recovers a partial temp ban after reports close, with concurrent retries and no repeated counter changes', async () => {
    await Report.collection.insertOne({ gameId: 'team', gameType: '2v2', status: 'pending',
      reportedUser: { accountId: offender }, reportedBy: { accountId: first } });
    await Game.collection.insertOne({ gameId: 'unreported', gameType: '2v2', players });
    const original = User.findOneAndUpdate.bind(User);
    const spy = vi.spyOn(User, 'findOneAndUpdate').mockImplementation((filter, ...args) => {
      if (String(filter._id) === second) throw new Error('Simulated write failure');
      return original(filter, ...args);
    });
    const result = await call(takeAction, { ...ban, action: 'ban_temporary', duration: 60000 });
    spy.mockRestore();
    expect(result.message).toMatch(/pending/i);
    expect(result.message).not.toContain('Refunded 21');
    expect((await User.findById(second)).elo2v2).toBe(891);
    expect((await Game.findOne({ gameId: 'team' })).eloRefunded).not.toBe(true);
    await Promise.all([refunds.retryPendingRefunds(), refunds.retryPendingRefunds()]);
    expect((await ModerationLog.findById(result.moderationLogId)).eloRefund)
      .toMatchObject({ totalRefunded: 21, gamesProcessed: 1, opponentsAffected: 2 });
    expect((await Game.findOne({ gameId: 'unreported' })).eloRefunded).not.toBe(true);
    expect(await User.findById(first)).toMatchObject({ elo2v2: 1100, elo: 1400, team2v2_losses: 2 });
    expect(await User.findById(second)).toMatchObject({ elo2v2: 900, elo: 1400, team2v2_losses: 2 });
    expect((await Duo.findOne()).losses).toBe(2);
    expect(await UserStats.countDocuments()).toBe(2);
  });

  it('replays a lost write acknowledgement without resetting a later rating or duplicating history', async () => {
    const write = Game.bulkWrite.bind(Game);
    vi.spyOn(Game, 'bulkWrite').mockImplementationOnce(async (...args) => {
      await write(...args);
      throw new Error('Lost acknowledgement after final game write');
    });
    const result = await call(takeAction, ban);
    expect(result.eloRefund.pending).toBe(true);
    expect((await Game.findOne({ gameId: 'team' })).eloRefunded).toBe(true);
    await User.updateOne({ _id: first }, { $inc: { elo2v2: 7 } });
    await Promise.all([refunds.retryPendingRefunds(), refunds.retryPendingRefunds()]);
    expect(await User.findById(first)).toMatchObject({ elo2v2: 1107, team2v2_losses: 2 });
    expect((await Duo.findOne()).losses).toBe(2);
    expect((await call(moderation, { secret: 'First' })).eloRefunds)
      .toEqual([expect.objectContaining({ mode: '2v2', amount: 12, newElo: 1100 })]);
    expect((await ModerationLog.findById(result.moderationLogId)).eloRefund)
      .toMatchObject({ totalRefunded: 21, opponentsAffected: 2, gamesProcessed: 1 });
  });

  it('lets only one ban claim a match, even when both teammates are banned together', async () => {
    await Game.collection.insertOne({ gameId: 'legacy', gameType: '2v2', players, eloRefunded: true });
    const results = await Promise.all([
      refunds.refundEloToOpponents(offender, 'Offender'),
      refunds.refundEloForReportedGames(mate, 'Mate', ['team']),
    ]);
    expect(results.map(r => r.totalRefunded).sort((a, b) => a - b)).toEqual([0, 21]);
    expect((await refunds.refundEloToOpponents(offender, 'Offender')).totalRefunded).toBe(0);
    expect(await User.findById(first)).toMatchObject({ elo2v2: 1100, team2v2_losses: 2 });
    expect(await User.findById(second)).toMatchObject({ elo2v2: 900, team2v2_losses: 2 });
    expect(await UserStats.countDocuments()).toBe(2);
    expect((await Duo.findOne()).losses).toBe(2);
  });

  it('retries a failed history write on a repeated request and keeps the original balance', async () => {
    vi.spyOn(UserStats, 'updateOne').mockRejectedValueOnce(new Error('History unavailable'));
    const result = await refunds.refundEloToOpponents(offender, 'Offender');
    expect(result.pending).toBe(true);
    await User.updateOne({ _id: first }, { $inc: { elo2v2: 5 } });
    await refunds.refundEloToOpponents(offender, 'Offender');
    expect(await User.findById(first)).toMatchObject({ elo2v2: 1105, team2v2_losses: 2 });
    expect((await Game.findOne({ gameId: 'team' })).eloRefunded).toBe(true);
    expect(await UserStats.countDocuments()).toBe(2);
    expect((await UserStats.findOne({ userId: first })).elo2v2).toBe(1100);
  });

  it('keeps the reported scope if the initial game lookup fails after closing reports', async () => {
    await Report.collection.insertOne({ gameId: 'team', status: 'pending',
      reportedUser: { accountId: offender }, reportedBy: { accountId: first } });
    await Game.collection.insertOne({ gameId: 'unreported', gameType: '2v2', players });
    vi.spyOn(Game, 'find').mockImplementationOnce(() => { throw new Error('Lookup interrupted'); });
    const result = await call(takeAction, { ...ban, action: 'ban_temporary', duration: 60000 });
    expect(result.eloRefund.pending).toBe(true);
    await refunds.retryPendingRefunds();
    expect((await ModerationLog.findById(result.moderationLogId)).eloRefund.totalRefunded).toBe(21);
    expect((await Game.findOne({ gameId: 'unreported' })).eloRefunded).not.toBe(true);
  });
});
