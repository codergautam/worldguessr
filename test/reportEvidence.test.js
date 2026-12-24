import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Game from '../models/Game.js';
import Report from '../models/Report.js';
import getReports from '../api/mod/getReports.js';
import submitReport from '../api/submitReport.js';
import { run as backfill } from '../scripts/backfillReportEvidence.js';
import { TIER, evidenceForReport, scoreEvidence } from '../serverUtils/reportEvidence.js';

const LOC = { lat: 48.8584, long: 2.2945 };
const ME = 'acc1';
// 1 degree of latitude is about 111 km.
const round = (km, points, accountId = ME) => ({
  roundNumber: 1,
  location: LOC,
  playerGuesses: [
    { playerId: 'x', username: 'x', accountId: 'other', guessLat: LOC.lat, guessLong: LOC.long, points: 5000, timeTaken: 1 },
    { playerId: accountId, username: 'p', accountId, guessLat: km === null ? null : LOC.lat + km / 111, guessLong: km === null ? null : LOC.long, points, timeTaken: 5 }
  ]
});
// `strong` rounds are high-scoring but not close, `near` ones are close but not high-scoring.
const rounds = ({ strong = 0, near = 0, plain = 0 }, id) => [
  ...Array.from({ length: strong }, () => round(20, 4950, id)),
  ...Array.from({ length: near }, () => round(0.5, 100, id)),
  ...Array.from({ length: plain }, () => round(3000, 2000, id))
];
const tier = (mix) => scoreEvidence([{ rounds: rounds(mix) }], ME).tier;

describe('scoreEvidence', () => {
  it('counts only the reported player, and a missed guess as a plain round', () => {
    expect(scoreEvidence([{ rounds: [round(20, 4900), round(0.5, 4899), round(null, 0)] }, { rounds: [round(3000, 1, 'someone')] }], ME))
      .toMatchObject({ rounds: 3, high: 1, near: 1 });
  });

  it('sorts into tiers at the calibrated cuts', () => {
    expect(tier({ strong: 40, plain: 60 })).toBe(TIER.obvious);
    expect(tier({ near: 10, plain: 90 })).toBe(TIER.obvious);
    expect(tier({ strong: 39, plain: 61 })).toBe(TIER.likely);
    expect(tier({ near: 5, plain: 95 })).toBe(TIER.likely);
    expect(tier({ strong: 24, near: 4, plain: 72 })).toBe(TIER.normal);
    expect(tier({ strong: 5, plain: 95 })).toBe(TIER.normal);
    expect(tier({ strong: 4, plain: 96 })).toBe(TIER.weak);
    expect(tier({ near: 1, plain: 99 })).toBe(TIER.normal);
  });

  it('does not judge a player on too few rounds', () => {
    expect(tier({})).toBe(TIER.normal);
    expect(tier({ strong: 9 })).toBe(TIER.normal);
    expect(tier({ strong: 10 })).toBe(TIER.obvious);
    expect(tier({ plain: 29 })).toBe(TIER.normal);
    expect(tier({ plain: 30 })).toBe(TIER.weak);
  });
});

describe('evidenceForReport', () => {
  it('skips other reasons and survives a failed read', async () => {
    const find = vi.spyOn(Game, 'find').mockImplementation(() => { throw new Error('down'); });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await evidenceForReport('other', ME)).toBeUndefined();
    expect(find).not.toHaveBeenCalled();
    expect(await evidenceForReport('cheating', ME)).toBeUndefined();
    find.mockRestore();
    log.mockRestore();
  });
});

const uri = process.env.MONGO_TEST_URI;
const dbName = 'wg_evidence_test_' + new mongoose.Types.ObjectId();
const call = async (handler, body, status = 200) => {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await handler({ method: 'POST', body }, res);
  expect(res.status).toHaveBeenCalledWith(status);
  return res.json.mock.calls[0][0];
};

describe.skipIf(!uri)('report queue order on MongoDB', () => {
  let users;
  const NAMES = ['Mod', 'RepA', 'RepB', 'Obvious', 'Likely', 'Plain', 'Weak', 'WeakTwice', 'WeakOther', 'New'];
  const id = (name) => users[name].id;
  const queue = (extra = {}) => call(getReports, { secret: 'Mod', status: 'pending', ...extra });
  const names = (data) => data.groupedReports.map(g => g.reportedUser.username);
  const report = (target, reporter = 'RepA', extra = {}) => Report.create({
    reportedBy: { accountId: id(reporter), username: reporter },
    reportedUser: { accountId: id(target), username: target },
    reason: 'cheating', description: 'looks like cheating', gameId: `g_${target}`, gameType: 'ranked_duel', ...extra
  });
  const saveGame = (name, mix, extra = {}) => Game.create({
    gameId: `g_${name}`, gameType: 'ranked_duel', startedAt: new Date(), endedAt: new Date(), totalDuration: 60,
    createdAt: new Date(Date.now() - 60_000),
    rounds: rounds(mix, id(name)),
    players: [name, 'RepA'].map((n, i) => ({ playerId: id(n), accountId: id(n), username: n, totalPoints: 1, finalRank: i + 1 })),
    result: { maxPossiblePoints: 5000 }, ...extra
  });

  beforeAll(async () => { await mongoose.connect(uri, { dbName, autoIndex: false }); });
  afterAll(async () => {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    expect(mongoose.connection.name).toBe(dbName);
    for (const collection of await mongoose.connection.db.collections()) await collection.deleteMany({});
    const docs = await User.create(NAMES.map(n => ({ username: n, secret: n, staff: n === 'Mod' })));
    users = Object.fromEntries(docs.map(u => [u.username, u]));
    await saveGame('Obvious', { strong: 20, plain: 20 });
    await saveGame('Likely', { strong: 12, plain: 28 });
    await saveGame('Plain', { strong: 6, plain: 34 });
    for (const n of ['Weak', 'WeakTwice', 'WeakOther']) await saveGame(n, { plain: 40 });
  });

  const fileAll = async () => {
    for (const n of ['Weak', 'WeakOther', 'Plain', 'Likely', 'Obvious']) await report(n);
    await report('WeakOther', 'RepA', { reason: 'other' });
    await report('WeakTwice');
    await report('WeakTwice', 'RepB');
    await report('WeakTwice', 'RepB', { gameId: 'g2' });
  };

  it('backfills old reports, then sorts, filters and counts by tier', async () => {
    await fileAll();
    // Before the backfill: most reports first, as today.
    expect(names(await queue()).slice(0, 2)).toEqual(['WeakTwice', 'WeakOther']);

    expect(await backfill({ dryRun: true })).toMatchObject({ players: 6, reports: 0, obvious: 1, likely: 1, normal: 1, weak: 3 });
    expect(await Report.countDocuments({ evidence: { $exists: true } })).toBe(0);
    expect(await backfill()).toMatchObject({ players: 6, reports: 8, failed: 0 });
    expect(await backfill()).toMatchObject({ players: 0, reports: 0 });
    expect(await Report.countDocuments({ reason: 'other', evidence: { $exists: true } })).toBe(0);

    const data = await queue();
    // Two reporters, or another reason, keeps a player out of Weak.
    expect(names(data)).toEqual(['Obvious', 'Likely', 'WeakTwice', 'WeakOther', 'Plain', 'Weak']);
    expect(data.groupedReports[0]).toMatchObject({ tier: TIER.obvious, evidence: { rounds: 40, high: 20, near: 0 } });
    expect(data.stats.pendingByPriority).toEqual({ obvious: 1, likely: 1, normal: 3, weak: 1 });
    expect(data.pagination.total).toBe(6);

    const weak = await queue({ priority: 'weak' });
    expect(names(weak)).toEqual(['Weak']);
    expect(weak.pagination).toMatchObject({ total: 1, hasMore: false });
    expect(weak.stats.pendingByPriority.obvious).toBe(1);
    expect(names(await queue({ priority: 'constructor' }))).toHaveLength(6);

    const page = await queue({ priority: 'normal', limit: 2, skip: 2 });
    expect(names(page)).toEqual(['Plain']);
    expect(page.pagination).toMatchObject({ total: 3, hasMore: false });
  });

  it('keeps automatic bans first', async () => {
    await fileAll();
    await backfill();
    await report('New', 'RepA', { auto: true });
    expect(names(await queue())[0]).toBe('New');
  });

  it('uses the latest cheating report', async () => {
    const evidence = (t) => ({ rounds: 40, high: 0, near: 0, tier: t });
    await report('Plain', 'RepA', { createdAt: new Date(1000), evidence: evidence(TIER.obvious) });
    await report('Plain', 'RepA', { createdAt: new Date(2000), evidence: evidence(TIER.likely), gameId: 'g2' });
    expect((await queue()).groupedReports[0].tier).toBe(TIER.likely);
  });

  it('scores a report when a player files it', async () => {
    await call(submitReport, { secret: 'RepA', reason: 'cheating', description: 'always exact spot', gameId: 'g_Obvious', gameType: 'ranked_duel' }, 201);
    expect((await Report.findOne().lean()).evidence).toEqual({ rounds: 40, high: 20, near: 0, tier: TIER.obvious });
  });
});
