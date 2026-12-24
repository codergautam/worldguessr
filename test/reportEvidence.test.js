import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Game from '../models/Game.js';
import Report from '../models/Report.js';
import ModerationLog from '../models/ModerationLog.js';
import getReports from '../api/mod/getReports.js';
import submitReport from '../api/submitReport.js';
import { run as backfill } from '../scripts/backfillReportEvidence.js';
import lookup from '../api/mod/userLookup.js';
import { confidenceOf, hasModel, predict } from '../serverUtils/cheatScore.js';
import { TIER, byRevealing, evidenceForReport, gameFacts, loadEvidence, tierOf } from '../serverUtils/reportEvidence.js';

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
const score = (mix, extra = {}) => predict({
  rounds: rounds(mix).map(r => {
    const g = r.playerGuesses[1];
    return { points: g.points, meters: Math.round((g.guessLat - LOC.lat) * 111000), time: extra.time ?? 40, reported: false, game: 0 };
  }),
  wins: [0], games: 1, reporters: 1, reporters30: 1, reporterBans: 0, reporterMisses: 0, priorBans: 0, ageDays: 30, ...extra
});

describe('cheat score', () => {
  it.skipIf(!hasModel)('rises with exact guesses and with more reporters', () => {
    expect(score({ plain: 60 })).toBeLessThan(0.15);
    expect(score({ strong: 30, near: 10, plain: 20 })).toBeGreaterThan(0.6);
    expect(score({ strong: 15, plain: 45 }, { reporters: 5, reporters30: 5 })).toBeGreaterThan(score({ strong: 15, plain: 45 }));
  });

  it.skipIf(!hasModel)('works with no high rounds, no guesses on the map and no reports', () => {
    const p = predict({ rounds: Array.from({ length: 10 }, () => ({ points: 0, meters: null, time: 60, reported: true, game: 0 })),
      wins: [], games: 1, reporters: 0, reporters30: 0, reporterBans: 0, reporterMisses: 0, priorBans: 0, ageDays: 0 });
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(0.5);
  });

  it.skipIf(!hasModel)('is not fooled by a long honest history before the cheating', () => {
    const game = (g, mix) => rounds(mix).map(() => ({ points: mix.strong ? 4990 : 2000, meters: mix.strong ? 500 : 3e6, time: 10, reported: false, game: g }));
    const history = (cheating) => predict({
      rounds: Array.from({ length: 400 }, (_, g) => game(g, g < cheating ? { strong: 5 } : { plain: 5 })).flat(),
      wins: [], games: 400, reporters: 1, reporters30: 1, reporterBans: 0, reporterMisses: 0, priorBans: 0, ageDays: 400
    });
    expect(history(0)).toBeLessThan(0.15);
    expect(history(40)).toBeGreaterThan(0.6);
  });

  it('sorts into tiers and confidence', () => {
    expect([99, 90, 89, 70, 69, 16, 15, 1, null].map(tierOf)).toEqual([2, 2, 1, 1, 0, 0, -1, -1, 0]);
    expect([95, 85, 60, 31, 30, 5].map(confidenceOf)).toEqual(['high', 'medium', 'low', 'low', 'medium', 'medium']);
  });
});

describe('most revealing report first', () => {
  const facts = (...guesses) => gameFacts({ rounds: guesses.map(([points, timeTaken, km]) => ({ location: LOC, playerGuesses: [{ accountId: 'x', points: 0, timeTaken: 1 }, { accountId: ME, points, timeTaken, guessLat: LOC.lat + (km ?? 9) / 111, guessLong: LOC.long }] })) }, ME);

  it('describes the reported player only', () => {
    expect(facts([5000, 5], [4900, 9], [100, 60])).toMatchObject({ rounds: 3, high: 2, average: 3333, time: 9 });
    expect(gameFacts({ rounds: [{ playerGuesses: [] }] }, ME)).toBeNull();
    expect(gameFacts(undefined, ME)).toBeNull();
  });

  it('puts a full strong game before a short one, then faster guesses', () => {
    const full = facts(...Array(5).fill([5000, 9]));
    const order = [null, facts([5000, 5]), facts([100, 5]), facts(...Array(5).fill([5000, 40])), full, null]
      .map((gameFacts, id) => ({ id, gameFacts })).sort(byRevealing).map(r => r.id);
    expect(order).toEqual([4, 3, 1, 2, 0, 5]);
  });

  it.skipIf(!hasModel)('puts one fast exact guess before five strong rounds', () => {
    const exact = facts([4711, 23], [2595, 34], [5000, 5, 0]);
    expect(exact.pinpoint).toBe(1);
    expect(byRevealing({ gameFacts: exact }, { gameFacts: facts(...Array(5).fill([4920, 15])) })).toBeLessThan(0);
    expect(facts([5000, 60, 0], [5000, 10, 0.5]).pinpoint).toBe(0); // too slow, too far
  });
});

describe('evidenceForReport', () => {
  it('skips other reasons and survives a failed read', async () => {
    const find = vi.spyOn(Game, 'aggregate').mockImplementation(() => { throw new Error('down'); });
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

  const evidence = (chance) => ({ rounds: 40, high: 0, near: 0, chance, tier: tierOf(chance) });

  it.skipIf(!hasModel)('sorts, filters and counts by tier, clearest first', async () => {
    await report('Obvious', 'RepA', { evidence: evidence(91) });
    await report('New', 'RepA', { evidence: evidence(98) });
    await report('Likely', 'RepA', { evidence: evidence(75) });
    await report('Plain', 'RepA', { evidence: evidence(50) });
    await report('Weak', 'RepA', { evidence: evidence(5) });
    // Two reporters, or another reason, keeps a player out of Weak.
    for (const by of ['RepA', 'RepB']) await report('WeakTwice', by, { evidence: evidence(5) });
    await report('WeakOther', 'RepA', { evidence: evidence(5) });
    await report('WeakOther', 'RepA', { reason: 'other', gameId: 'g2' });
    await report('WeakOther', 'RepB', { reason: 'other', gameId: 'g2' });

    const data = await queue();
    expect(names(data).slice(0, 3)).toEqual(['New', 'Obvious', 'Likely']);
    expect(names(data).at(-1)).toBe('Weak');
    expect(data.groupedReports[0]).toMatchObject({ tier: TIER.obvious, evidence: { chance: 98, confidence: 'high' } });
    expect(data.stats.pendingByPriority).toEqual({ obvious: 2, likely: 1, normal: 3, weak: 1 });
    expect(data.pagination.total).toBe(7);

    const weak = await queue({ priority: 'weak' });
    expect(names(weak)).toEqual(['Weak']);
    expect(weak.pagination).toMatchObject({ total: 1, hasMore: false });
    expect(names(await queue({ priority: 'constructor' }))).toHaveLength(7);
    const page = await queue({ priority: 'normal', limit: 2, skip: 2 });
    expect(names(page)).toHaveLength(1);
    expect(page.pagination).toMatchObject({ total: 3, hasMore: false });
  });

  it.skipIf(!hasModel)('backfills reports with no AI score, once', async () => {
    await fileAll();
    await Report.updateMany({ 'reportedUser.username': 'Obvious' }, { $set: { evidence: { rounds: 40, high: 20, near: 0, tier: 2 } } });
    expect(await backfill({ dryRun: true })).toMatchObject({ players: 6, reports: 0 });
    expect(await Report.countDocuments({ 'evidence.chance': { $exists: true } })).toBe(0);
    expect(await backfill()).toMatchObject({ players: 6, reports: 8, failed: 0 });
    expect(await backfill()).toMatchObject({ players: 0, reports: 0 });
    expect(await backfill({ all: true, dryRun: true })).toMatchObject({ players: 6, reports: 0 });
    expect(await Report.countDocuments({ reason: 'other', evidence: { $exists: true } })).toBe(0);
    const chance = async (name) => (await Report.findOne({ 'reportedUser.username': name, reason: 'cheating' }).lean()).evidence.chance;
    expect(await chance('Obvious')).toBeGreaterThan(await chance('Weak'));
  });

  it.skipIf(!hasModel)('scores any profile a mod opens, from unreported games too', async () => {
    const open = (username) => call(lookup, { secret: 'Mod', username });
    const { targetUser } = await open('Obvious');
    expect(targetUser.cheatScore).toMatchObject({ rounds: 40, high: 20, near: 0, highTime: 5, tier: tierOf(targetUser.cheatScore.chance) });
    expect(targetUser.cheatScore.chance).toBeGreaterThan((await open('Weak')).targetUser.cheatScore.chance);
    expect((await open('New')).targetUser.cheatScore).toMatchObject({ rounds: 0, chance: null });
    expect((await open('self')).targetUser.cheatScore).toBeNull();

  });

  it.skipIf(!hasModel)('scores a banned player as they were before the ban', async () => {
    const open = async (username) => (await call(lookup, { secret: 'Mod', username })).targetUser.cheatScore;
    await saveGame('Obvious', { strong: 5 }, { gameId: 'old', createdAt: new Date(Date.now() - 864e5) });
    await report('Obvious', 'RepA', { createdAt: new Date(Date.now() - 80_000_000) });
    await report('Obvious', 'RepB', { createdAt: new Date(Date.now() - 80_000_000) });
    const before = await open('Obvious');

    const ban = (fields) => User.updateOne({ username: 'Obvious' }, { banned: true, ...fields });
    await ban({ banType: 'permanent' });
    expect(await open('Obvious')).toEqual({ banned: true }); // no record of when
    const bannedAt = new Date(Date.now() + 61_000); // after every game above
    await Report.updateMany({ 'reportedUser.username': 'Obvious' }, { status: 'action_taken', actionTaken: 'ban_permanent', reviewedAt: bannedAt });
    await ModerationLog.create({ targetUser: { accountId: id('Obvious'), username: 'Obvious' }, moderator: { accountId: id('Mod'), username: 'Mod' }, actionType: 'ban_permanent', reason: 'test', createdAt: bannedAt });
    expect(await open('Obvious')).toEqual({ ...before, banned: true });

    await ban({ banType: 'temporary', banExpiresAt: new Date(Date.now() - 60_000) });
    expect((await open('Obvious')).banned).toBeUndefined();
  });

  it.skipIf(!hasModel)('counts old games and 2v2 team wins, not games after the report', async () => {
    const old = new Date(Date.now() - 200 * 864e5);
    await saveGame('New', { strong: 5, plain: 5 }, { createdAt: old, gameType: '2v2' });
    await saveGame('New', { plain: 5 }, { gameId: 'later' });
    expect(await loadEvidence(id('New'))).toMatchObject({ rounds: 15, high: 5 });
    expect(await loadEvidence(id('New'), { at: new Date(+old + 1000) })).toMatchObject({ rounds: 10, high: 5 });
  });

  it('keeps automatic bans first', async () => {
    await fileAll();
    await backfill();
    await report('New', 'RepA', { auto: true });
    expect(names(await queue())[0]).toBe('New');
  });

  it.skipIf(!hasModel)('flags a fast exact guess in a reported game only, even with few rounds', async () => {
    await saveGame('New', {}, { gameId: 'exact', rounds: [round(0, 5000, id('New')), round(3000, 100, id('New'))] });
    expect(await loadEvidence(id('New'))).toMatchObject({ pinpoint: 0, chance: null, tier: TIER.normal });
    expect(await loadEvidence(id('New'), { filing: { reporterId: id('RepA'), gameId: 'exact' } })).toMatchObject({ pinpoint: 1, chance: 95, tier: TIER.obvious });
    await saveGame('Weak', {}, { gameId: 'exact2', rounds: [round(0, 5000, id('Weak'))] });
    await report('Weak', 'RepA', { gameId: 'exact2' });
    expect(await loadEvidence(id('Weak'))).toMatchObject({ rounds: 41, pinpoint: 1, chance: 95 });
  });

  it('sorts Unclear by chance and each player by their most revealing game', async () => {
    await report('Plain', 'RepA', { evidence: evidence(20) });
    await report('Likely', 'RepA', { evidence: evidence(65) });
    await report('New', 'RepB', { reason: 'other' });
    await saveGame('Plain', { strong: 5 }, { gameId: 'best' });
    await report('Plain', 'RepB', { gameId: 'best', createdAt: new Date(1000), evidence: evidence(20) });
    await report('Plain', 'RepB', { gameId: 'gone', createdAt: new Date(2000), evidence: evidence(20) });
    const { groupedReports } = await queue();
    expect(groupedReports.map(g => g.reportedUser.username)).toEqual(['Likely', 'New', 'Plain']);
    expect(groupedReports[2].reports.map(r => r.gameId)).toEqual(['best', 'g_Plain', 'gone']);
    expect(groupedReports[2].reports[0].gameFacts).toMatchObject({ rounds: 5, high: 5, average: 4950, time: 5 });
  });

  it('uses the latest cheating report', async () => {
    await report('Plain', 'RepA', { createdAt: new Date(1000), evidence: evidence(95) });
    await report('Plain', 'RepA', { createdAt: new Date(2000), evidence: evidence(75), gameId: 'g2' });
    expect((await queue()).groupedReports[0].tier).toBe(TIER.likely);
  });

  it.skipIf(!hasModel)('scores a report when a player files it', async () => {
    await call(submitReport, { secret: 'RepA', reason: 'cheating', description: 'always exact spot', gameId: 'g_Obvious', gameType: 'ranked_duel' }, 201);
    const saved = (await Report.findOne().lean()).evidence;
    expect(saved).toMatchObject({ rounds: 40, high: 20, near: 0, highTime: 5, tier: tierOf(saved.chance) });
    expect(saved.chance).toBeGreaterThan(0);
  });
});
