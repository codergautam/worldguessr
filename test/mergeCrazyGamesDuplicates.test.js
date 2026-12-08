import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { mergeGroup, checkIndexes, loadGuestClaimers } from '../scripts/mergeCrazyGamesDuplicates.js';

// Runs against a real MongoDB (array filters, $addToSet and the unique daily
// index are what matter here, and mocks would not show them). Point
// MONGO_TEST_URI at a throwaway server; the test uses and drops its own
// database. Skipped when unset.
const URI = process.env.MONGO_TEST_URI;
const { ObjectId } = mongoose.Types;
const HOUR = 3600 * 1000;
const OLD = new Date(Date.now() - 30 * 24 * HOUR);

let client, db;
const oid = () => new ObjectId();

async function seedIndexes() {
  await db.collection('users').createIndex({ crazyGamesId: 1 });
  for (const f of ['friends', 'sentReq', 'receivedReq']) await db.collection('users').createIndex({ [f]: 1 });
  await db.collection('games').createIndex({ 'players.accountId': 1, createdAt: -1 });
  await db.collection('games').createIndex({ 'rounds.playerGuesses.accountId': 1 });
  await db.collection('maps').createIndex({ created_by: 1 });
  await db.collection('reports').createIndex({ 'reportedUser.accountId': 1 });
  await db.collection('reports').createIndex({ 'reportedBy.accountId': 1 });
  await db.collection('dailychallengescores').createIndex({ date: 1, userId: 1 }, { unique: true });
  await db.collection('dailychallengescores').createIndex({ userId: 1 });
  await db.collection('stampledgers').createIndex({ idempotencyKey: 1 }, { unique: true });
  await db.collection('stampledgers').createIndex({ userId: 1, createdAt: -1 });
  await db.collection('stampquests').createIndex({ userId: 1, periodType: 1, periodKey: 1 }, { unique: true });
  await db.collection('userstats').createIndex({ userId: 1 });
  await db.collection('namechangerequests').createIndex({ 'user.accountId': 1 });
  await db.collection('moderationlogs').createIndex({ 'targetUser.accountId': 1 });
}

const user = (fields) => ({
  _id: oid(), secret: String(Math.random()), totalXp: 0, totalGamesPlayed: 0, elo: 500, ratedGames: 0, stamps: 0,
  friends: [], sentReq: [], receivedReq: [], cosmetics: { owned: [], equipped: {} }, dailyStreakBest: 0, dailyDaysPlayed: 0,
  created_at: OLD, lastLogin: OLD, lastSeen: OLD, banned: false, ...fields,
});
const grantRow = (u) => ({ userId: u._id, delta: 100, reason: 'admin_adjust', idempotencyKey: `a:season1:${u._id}:league`, applied: true, createdAt: OLD });

describe.skipIf(!URI)('mergeCrazyGamesDuplicates', () => {
  beforeAll(async () => {
    client = await new mongoose.mongo.MongoClient(URI).connect();
    db = client.db(`wg_merge_test_${process.pid}`);
  });
  afterAll(async () => { await db?.dropDatabase(); await client?.close(); });
  beforeEach(async () => { await db.dropDatabase(); await seedIndexes(); });

  it('has every index the script requires once seeded', async () => {
    expect(await checkIndexes(db)).toEqual([]);
  });

  it('deletes an empty copy and its traces, keeps the real account unchanged', async () => {
    const live = user({ crazyGamesId: 'cg1', username: 'Skade92', totalXp: 129168, totalGamesPlayed: 410, elo: 903, ratedGames: 169, stamps: 53 });
    const ghost = user({ crazyGamesId: 'cg1', username: 'Skade92', stamps: 100 });
    await db.collection('users').insertMany([live, ghost]); // live first: what findOne returns
    await db.collection('stampledgers').insertMany([grantRow(live), grantRow(ghost)]);
    await db.collection('userstats').insertMany([1, 2, 3].map(() => ({ userId: String(ghost._id), totalXp: 0, timestamp: OLD })));
    await db.collection('stampquests').insertOne({ userId: ghost._id, periodType: 'day', periodKey: '2026-11-25' });

    const r = await mergeGroup(db, 'cg1', { apply: true });
    expect(r.status).toBe('merged');

    const users = await db.collection('users').find({ crazyGamesId: 'cg1' }).toArray();
    expect(users).toHaveLength(1);
    const kept = users[0];
    expect(String(kept._id)).toBe(String(live._id));
    expect(kept.totalXp).toBe(129168);
    expect(kept.stamps).toBe(53); // the copy's 100 free stamps are not added
    expect(kept.elo).toBe(903);
    expect(kept.mergedFrom).toBeUndefined();
    expect(await db.collection('userstats').countDocuments({ userId: String(ghost._id) })).toBe(0);
    expect(await db.collection('stampquests').countDocuments({ userId: ghost._id })).toBe(0);
    expect(await db.collection('stampledgers').countDocuments({ userId: ghost._id })).toBe(0);
    expect(await db.collection('stampledgers').countDocuments({ userId: live._id })).toBe(1);
  });

  it('moves a used copy onto the kept account', async () => {
    const friendX = user({ username: 'X' });
    const friendY = user({ username: 'Y' });
    const live = user({
      crazyGamesId: 'cg2', username: 'Main', totalXp: 500, totalGamesPlayed: 5, ratedGames: 2, elo: 600, stamps: 100, duels_wins: 1, dailyStreakBest: 2,
      cosmetics: { owned: ['bg1'], equipped: { background: 'bg1' } },
      dailyHistory: [{ date: '2026-10-03', score: 3000 }, { date: '2026-10-01', score: 4000 }], // newest first, as submit.js stores it
    });
    const copy = user({
      crazyGamesId: 'cg2', username: 'Main1', totalXp: 300, totalGamesPlayed: 3, ratedGames: 10, elo: 750, seasonPeakElo: 760, stamps: 160,
      duels_wins: 6, duels_losses: 4, dailyStreakBest: 5, friends: [friendY._id], cosmetics: { owned: ['glow1', 'bg1'], equipped: {} },
      dailyHistory: [{ date: '2026-10-02', score: 7000 }, { date: '2026-10-01', score: 9000 }], lastSeen: new Date(OLD.getTime() + 20 * 60000),
    });
    friendX.friends = [copy._id];
    friendY.friends = [copy._id];
    await db.collection('users').insertMany([live, copy, friendX, friendY]);
    await db.collection('stampledgers').insertMany([
      grantRow(live), grantRow(copy),
      { userId: copy._id, delta: 60, reason: 'ranked_win', idempotencyKey: `${copy._id}:ranked_win:g1`, applied: true, createdAt: OLD },
    ]);
    const sid = String(copy._id);
    await db.collection('games').insertOne({
      gameId: 'g1', players: [{ playerId: sid, accountId: sid, username: 'Main1' }, { playerId: 'p2', accountId: 'other', username: 'Opp' }],
      rounds: [{ playerGuesses: [{ playerId: sid, accountId: sid }, { playerId: 'p2', accountId: 'other' }] }],
      result: { winner: sid }, multiplayer: { hostPlayerId: sid }, createdAt: OLD,
    });
    await db.collection('maps').insertOne({ created_by: sid, map_creator_name: 'Main1', name: 'my map' });
    await db.collection('dailychallengescores').insertMany([
      { date: '2026-10-01', userId: copy._id, score: 9000 },
      { date: '2026-10-01', userId: live._id, score: 4000 },
      { date: '2026-10-02', userId: copy._id, score: 7000 },
    ]);
    await db.collection('reports').insertOne({ reportedBy: { accountId: sid }, reportedUser: { accountId: 'someone' } });

    const r = await mergeGroup(db, 'cg2', { apply: true });
    expect(r.status).toBe('merged');
    const lid = String(live._id);

    const kept = await db.collection('users').findOne({ _id: live._id });
    expect(await db.collection('users').countDocuments({ _id: copy._id })).toBe(0);
    expect(kept.totalXp).toBe(800);
    expect(kept.totalGamesPlayed).toBe(8);
    expect(kept.ratedGames).toBe(12);
    expect(kept.duels_wins).toBe(7);
    expect(kept.duels_losses).toBe(4);
    expect(kept.elo).toBe(750); // the copy had more rated games
    expect(kept.seasonPeakElo).toBe(760);
    expect(kept.stamps).toBe(160); // 100 + (160 - 100 free)
    expect(kept.dailyStreakBest).toBe(5);
    expect(kept.dailyDaysPlayed).toBe(1); // 2026-10-02 only; 10-01 was already counted
    expect(kept.cosmetics.owned.sort()).toEqual(['bg1', 'glow1']);
    expect(kept.cosmetics.equipped.background).toBe('bg1');
    expect(kept.friends.map(String)).toEqual([String(friendY._id)]);
    expect(kept.dailyHistory).toEqual([
      { date: '2026-10-03', score: 3000 },
      { date: '2026-10-02', score: 7000 },
      { date: '2026-10-01', score: 9000 },
    ]);
    expect(kept.lastSeen.getTime()).toBe(copy.lastSeen.getTime());
    expect(kept.mergedFrom).toBeUndefined();

    const game = await db.collection('games').findOne({ gameId: 'g1' });
    expect(game.players[0]).toMatchObject({ playerId: lid, accountId: lid, username: 'Main' });
    expect(game.players[1]).toMatchObject({ playerId: 'p2', accountId: 'other', username: 'Opp' });
    expect(game.rounds[0].playerGuesses[0]).toMatchObject({ playerId: lid, accountId: lid });
    expect(game.result.winner).toBe(lid);
    expect(game.multiplayer.hostPlayerId).toBe(lid);

    expect(await db.collection('maps').findOne({})).toMatchObject({ created_by: lid, map_creator_name: 'Main' });
    const daily = await db.collection('dailychallengescores').find({}).sort({ date: 1 }).toArray();
    expect(daily.map((d) => [d.date, String(d.userId), d.score])).toEqual([['2026-10-01', lid, 9000], ['2026-10-02', lid, 7000]]);
    expect((await db.collection('reports').findOne({})).reportedBy.accountId).toBe(lid);

    const ledger = await db.collection('stampledgers').find({}).toArray();
    expect(ledger.filter((l) => l.idempotencyKey.includes(sid) && l.idempotencyKey.endsWith(':league'))).toHaveLength(0);
    expect(ledger.find((l) => l.reason === 'ranked_win').userId.equals(live._id)).toBe(true);

    for (const f of [friendX, friendY]) {
      const doc = await db.collection('users').findOne({ _id: f._id });
      expect(doc.friends.map(String)).toEqual([lid]);
    }
  });

  it('keeps the live score when it is the better one', async () => {
    const live = user({ crazyGamesId: 'cg3', username: 'A' });
    const copy = user({ crazyGamesId: 'cg3', username: 'A1' });
    await db.collection('users').insertMany([live, copy]);
    await db.collection('dailychallengescores').insertMany([
      { date: '2026-10-01', userId: live._id, score: 8000 },
      { date: '2026-10-01', userId: copy._id, score: 100 },
    ]);
    await mergeGroup(db, 'cg3', { apply: true });
    const rows = await db.collection('dailychallengescores').find({}).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].score).toBe(8000);
  });

  it('skips groups that are risky and leaves them untouched', async () => {
    const recentLive = user({ crazyGamesId: 'cg4', username: 'R' });
    const recentCopy = user({ crazyGamesId: 'cg4', username: 'R1', lastSeen: new Date(Date.now() - HOUR) });
    const bannedLive = user({ crazyGamesId: 'cg5', username: 'B' });
    const bannedCopy = user({ crazyGamesId: 'cg5', username: 'B1', banned: true });
    const emailLive = user({ crazyGamesId: 'cg6', username: 'E' });
    const emailCopy = user({ crazyGamesId: 'cg6', username: 'E1', email: 'e@example.test' });
    await db.collection('users').insertMany([recentLive, recentCopy, bannedLive, bannedCopy, emailLive, emailCopy]);
    for (const cg of ['cg4', 'cg5', 'cg6']) {
      const r = await mergeGroup(db, cg, { apply: true });
      expect(r.status).toBe('skipped');
    }
    expect(await db.collection('users').countDocuments({})).toBe(6);
  });

  it('a dry run writes nothing', async () => {
    const live = user({ crazyGamesId: 'cg7', username: 'D', totalXp: 10 });
    const copy = user({ crazyGamesId: 'cg7', username: 'D1', totalXp: 20, stamps: 100 });
    await db.collection('users').insertMany([live, copy]);
    await db.collection('stampledgers').insertOne(grantRow(copy));
    const before = await db.collection('users').find({}).sort({ _id: 1 }).toArray();
    const r = await mergeGroup(db, 'cg7', { apply: false });
    expect(r.status).toBe('would merge');
    expect(r.copies[0]).toMatchObject({ xp: 20, stamps: 0, freeGrantDropped: 100 });
    expect(await db.collection('users').find({}).sort({ _id: 1 }).toArray()).toEqual(before);
    expect(await db.collection('stampledgers').countDocuments({})).toBe(1);
  });

  it('a run that stops halfway and is started again adds counters once', async () => {
    const live = user({ crazyGamesId: 'cg8', username: 'C', totalXp: 100, stamps: 0 });
    const copy = user({ crazyGamesId: 'cg8', username: 'C1', totalXp: 50, stamps: 30 });
    await db.collection('users').insertMany([live, copy]);
    await db.collection('maps').insertOne({ created_by: String(copy._id), map_creator_name: 'C1' });

    // Fail the first time the maps collection is written, after the counters.
    let failed = false;
    const flaky = new Proxy(db, {
      get(target, prop) {
        if (prop !== 'collection') return Reflect.get(target, prop);
        return (name) => {
          const c = target.collection(name);
          if (name !== 'maps' || failed) return c;
          return new Proxy(c, { get(t, p) {
            if (p === 'updateMany') return async () => { failed = true; throw new Error('simulated crash'); };
            const v = Reflect.get(t, p); return typeof v === 'function' ? v.bind(t) : v;
          } });
        };
      },
    });
    await expect(mergeGroup(flaky, 'cg8', { apply: true })).rejects.toThrow('simulated crash');
    const mid = await db.collection('users').findOne({ _id: live._id });
    expect(mid.totalXp).toBe(150);
    expect(await db.collection('users').countDocuments({ _id: copy._id })).toBe(1);

    await mergeGroup(db, 'cg8', { apply: true });
    const kept = await db.collection('users').findOne({ _id: live._id });
    expect(kept.totalXp).toBe(150);
    expect(kept.stamps).toBe(30);
    expect(kept.mergedFrom).toBeUndefined();
    expect(await db.collection('users').countDocuments({ _id: copy._id })).toBe(0);
    expect((await db.collection('maps').findOne({})).created_by).toBe(String(live._id));
  });

  it('moves a claimed guest profile only for copies found in the up-front pass', async () => {
    const live = user({ crazyGamesId: 'cg9', username: 'G' });
    const copy = user({ crazyGamesId: 'cg9', username: 'G1' });
    await db.collection('users').insertMany([live, copy]);
    await db.collection('guestprofiles').insertOne({ guestId: 'guest-1', claimedBy: copy._id });
    const guestClaimers = await loadGuestClaimers(db);
    expect(guestClaimers.has(String(copy._id))).toBe(true);
    await mergeGroup(db, 'cg9', { apply: true, guestClaimers });
    expect((await db.collection('guestprofiles').findOne({})).claimedBy.equals(live._id)).toBe(true);
  });
});
