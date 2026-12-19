import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mod pay data loading, weekly freezing and monthly payouts with carry-over:
// which data a week is scored from, who can earn, that a frozen week is
// written once, and that small months carry until they reach $5.

const m = vi.hoisted(() => ({
  logFind: vi.fn(), reportFind: vi.fn(), ticketFind: vi.fn(), profileFind: vi.fn(), userFind: vi.fn(),
  weekFind: vi.fn(), weekCreate: vi.fn(), payoutFind: vi.fn(), payoutUpdate: vi.fn(), settings: null,
}));
const lean = v => ({ lean: async () => v });
vi.mock('../models/ModerationLog.js', () => ({ default: { find: (...a) => lean(m.logFind(...a)) } }));
vi.mock('../models/Report.js', () => ({ default: { find: (...a) => lean(m.reportFind(...a)) } }));
vi.mock('../models/AppealTicket.js', () => ({ default: { find: (...a) => lean(m.ticketFind(...a)) } }));
vi.mock('../models/ModPayProfile.js', () => ({ default: { find: (...a) => lean(m.profileFind(...a)) } }));
vi.mock('../models/User.js', () => ({ default: { find: (...a) => lean(m.userFind(...a)) } }));
vi.mock('../models/ModPayWeek.js', () => ({ default: { find: (...a) => lean(m.weekFind(...a)), create: (...a) => m.weekCreate(...a) } }));
vi.mock('../models/ModPayout.js', () => ({ default: { find: (...a) => lean(m.payoutFind(...a)), updateOne: (...a) => m.payoutUpdate(...a) } }));
vi.mock('../models/ModPaySettings.js', () => ({
  default: {
    updateOne: async (f, u) => { if (!m.settings) m.settings = { ...u.$setOnInsert }; return {}; },
    findOne: () => lean(m.settings),
  },
}));

const START = Date.UTC(2026, 10, 2); // Monday
const DAY = 864e5, WEEK = 7 * DAY;
const A = 'a'.repeat(24), ADMIN = 'd'.repeat(24), EXMOD = 'e'.repeat(24), B = 'b'.repeat(24);
const POTS = [{ from: new Date(START), dashboardCents: 2500, appealsCents: 2500 }];
const log = (mod, h) => ({ _id: 'l' + h, actionType: 'report_ignored', createdAt: new Date(START + h * 3600e3), moderator: { accountId: mod, username: mod.slice(0, 3) }, targetUser: { accountId: 'p' + h, username: 'p' }, relatedReports: ['r' + h] });

let weeks;
beforeEach(async () => {
  vi.resetModules();
  Object.values(m).forEach(f => typeof f === 'function' && f.mockReset());
  m.settings = { key: 'modpay', startWeek: new Date(START), pots: POTS, campaignId: '', botKey: 'k' };
  vi.stubEnv('TREMENDOUS_API_KEY', 'sandbox');
  m.logFind.mockReturnValue([log(A, 1), log(ADMIN, 2), log(EXMOD, 3)]);
  m.reportFind.mockReturnValue([]);
  m.ticketFind.mockReturnValue([]);
  m.profileFind.mockReturnValue([]);
  // EXMOD lost staff, ADMIN is staff with admin: true
  m.userFind.mockReturnValue([{ _id: A, username: 'modA' }, { _id: ADMIN, username: 'owner', admin: true }]);
  m.weekFind.mockReturnValue([]);
  m.weekCreate.mockResolvedValue({});
  m.payoutFind.mockReturnValue([]);
  m.payoutUpdate.mockResolvedValue({ upsertedCount: 1 });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  weeks = await import('../serverUtils/modPay/weeks.js');
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('computeWeek', () => {
  it('loads logs through the grace period and tickets inside the week only', async () => {
    await weeks.computeWeek(START, m.settings);
    const logQuery = m.logFind.mock.calls[0][0];
    expect(logQuery.createdAt.$gte.getTime()).toBe(START);
    expect(logQuery.createdAt.$lt.getTime()).toBe(START + 8 * DAY);
    expect(logQuery.actionType.$in).toEqual(expect.arrayContaining(['unban', 'undo_force_name_change', 'report_ignored']));
    const ticketQuery = m.ticketFind.mock.calls[0][0];
    expect(ticketQuery.receivedAt.$gte.getTime()).toBe(START);
    expect(ticketQuery.receivedAt.$lt.getTime()).toBe(START + WEEK);
    expect(m.userFind.mock.calls[0][0]).toMatchObject({ staff: true });
  });

  it('pays only current staff who are not admins', async () => {
    const w = await weeks.computeWeek(START, m.settings);
    expect(w.rows.map(r => r.userId)).toEqual([A]);
    expect(w.rows[0]).toMatchObject({ username: 'modA', dashboardCents: 2500 });
    expect(w.weekKey).toBe('2026-W45');
  });

  it('uses the pots in force for that week', async () => {
    const settings = { ...m.settings, pots: [...POTS, { from: new Date(START + WEEK), dashboardCents: 700, appealsCents: 0 }] };
    expect((await weeks.computeWeek(START, settings)).pots.dashboardCents).toBe(2500);
    m.logFind.mockReturnValue([log(A, 7 * 24 + 1)]);
    expect((await weeks.computeWeek(START + WEEK, settings)).pots.dashboardCents).toBe(700);
  });

  it('skips non-ObjectId actors (system, AutoMod) in the staff lookup', async () => {
    m.logFind.mockReturnValue([log('system', 1), log(A, 2)]);
    await weeks.computeWeek(START, m.settings);
    expect(m.userFind.mock.calls[0][0]._id.$in).toEqual([A]);
  });
});

describe('estimateWeek', () => {
  it('caps credited decisions and fractional tickets without changing actual earnings', async () => {
    m.profileFind.mockReturnValue([{ userId: A, discordConfirmed: true, discordId: '111111' }]);
    m.ticketFind.mockReturnValue([{ receivedAt: new Date(START + DAY), credits: [
      { discordId: '111111', sixths: 3 }, { discordId: '222222', sixths: 3 },
    ] }]);
    const estimate = await weeks.estimateWeek(START, m.settings, START + 6 * DAY);
    expect(estimate.rows[0]).toMatchObject({ dashboardCents: 6, appealsCents: 100, dashboardPoints: 1, appealSixths: 3 });
    expect((await weeks.computeWeek(START, m.settings)).rows[0]).toMatchObject({ dashboardCents: 2500, appealsCents: 1250 });
    expect(m.weekCreate).not.toHaveBeenCalled();
    expect(m.payoutUpdate).not.toHaveBeenCalled();
  });

  it('keeps the same cap at any pace and only the review buffer once intake closes', async () => {
    m.logFind.mockReturnValue(Array.from({ length: 251 }, (_, i) => log(A, i / 10)));
    const at = async ms => (await weeks.estimateWeek(START, m.settings, START + ms)).rows[0];
    expect((await at(WEEK / 3)).dashboardCents).toBe(1673);
    expect((await at(WEEK - 1)).dashboardCents).toBe(1673);
    expect((await at(WEEK)).dashboardCents).toBe(2000);
    expect((await at(WEEK + DAY)).appealsCents).toBe(0);
  });

  it('never exceeds the buffered current share when credits exceed the cap threshold', async () => {
    m.logFind.mockReturnValue(Array.from({ length: 400 }, (_, i) => log(A, i / 10)));
    const week = await weeks.estimateWeek(START, m.settings, START + 2 * DAY);
    expect(week.rows[0].dashboardCents).toBe(2000);
  });

  it('orders mods by displayed earnings after the different per-credit caps apply', async () => {
    m.userFind.mockReturnValue([{ _id: A }, { _id: B }]);
    m.logFind.mockReturnValue(Array.from({ length: 40 }, (_, i) => log(i ? B : A, i)));
    m.profileFind.mockReturnValue([{ userId: A, discordConfirmed: true, discordId: '111111' }]);
    m.ticketFind.mockReturnValue([{ receivedAt: new Date(START + DAY), credits: [{ discordId: '111111', sixths: 6 }] }]);
    const week = await weeks.estimateWeek(START, m.settings, START + 2 * DAY);
    expect(week.rows.map(r => [r.userId, r.dashboardCents + r.appealsCents])).toEqual([[B, 260], [A, 206]]);
    expect((await weeks.computeWeek(START, m.settings)).rows.map(r => r.userId)).toEqual([A, B]);
  });
});

describe('runModPay', () => {
  it('is off when TREMENDOUS_API_KEY is empty, and creates no settings', async () => {
    vi.stubEnv('TREMENDOUS_API_KEY', '');
    m.settings = null;
    expect(await weeks.runModPay(START + 30 * DAY)).toEqual({ enabled: false });
    expect(m.weekCreate).not.toHaveBeenCalled();
    expect(m.settings).toBe(null);
  });

  it('first run creates settings with this week as the start and $25 pots', async () => {
    m.settings = null;
    const now = START + 3 * DAY; // a Thursday
    await weeks.runModPay(now);
    expect(new Date(m.settings.startWeek).getTime()).toBe(START);
    expect(m.settings.pots).toEqual([{ from: new Date(START), dashboardCents: 2500, appealsCents: 2500 }]);
    expect(m.settings.botKey).toMatch(/^[0-9a-f]{48}$/);
  });

  it('freezes only weeks whose grace period is over, and skips frozen ones', async () => {
    m.weekFind.mockReturnValueOnce([{ weekKey: '2026-W45' }]).mockReturnValue([]);
    const r = await weeks.runModPay(START + 15 * DAY); // W45 frozen already, W46 due, W47 not
    expect(m.weekCreate.mock.calls.map(c => c[0].weekKey)).toEqual(['2026-W46']);
    expect(r.frozen).toBe(1);
  });

  it('one hour before the grace ends, the week is not frozen', async () => {
    await weeks.runModPay(START + 8 * DAY - 3600e3);
    expect(m.weekCreate).not.toHaveBeenCalled();
  });

  it('a duplicate freeze (another run won) is fine; other errors fail the run', async () => {
    m.weekCreate.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }));
    await expect(weeks.runModPay(START + 8 * DAY)).resolves.toMatchObject({ enabled: true, frozen: 0 });
    m.weekCreate.mockRejectedValueOnce(new Error('db down'));
    await expect(weeks.runModPay(START + 8 * DAY)).rejects.toThrow('db down');
  });
});

describe('monthly payouts with carry-over', () => {
  const month = (key, users) => ({ month: key, users: new Map(Object.entries(users).map(([id, c]) => [id, { username: 'u' + id.slice(0, 1), cents: c, weeks: [] }])) });

  it('pays a month of $5 or more', () => {
    const { plan, carried } = weeks.planPayouts([month('2026-11', { [A]: 500 })], []);
    expect(plan).toEqual([expect.objectContaining({ userId: A, month: '2026-11', cents: 500, carriedCents: 0 })]);
    expect(carried.size).toBe(0);
  });

  it('carries a month under $5 into the next month', () => {
    const { plan, carried } = weeks.planPayouts([month('2026-11', { [A]: 320 }), month('2026-12', { [A]: 250 })], []);
    expect(plan).toEqual([expect.objectContaining({ userId: A, month: '2026-12', cents: 570, carriedCents: 320 })]);
    expect(carried.size).toBe(0);
  });

  it('keeps carrying until the total reaches $5, even through months with $0', () => {
    const months = [month('2026-11', { [A]: 100 }), month('2026-12', {}), month('2027-01', { [A]: 150 })];
    const r1 = weeks.planPayouts(months, []);
    expect(r1.plan).toEqual([]);
    expect(r1.carried.get(A)).toMatchObject({ cents: 250, after: '2027-01' });
    const r2 = weeks.planPayouts([...months, month('2027-02', { [A]: 250 })], []);
    expect(r2.plan).toEqual([expect.objectContaining({ month: '2027-02', cents: 500, carriedCents: 250 })]);
  });

  it('an existing payout is never redone, and resets the carry', () => {
    const months = [month('2026-11', { [A]: 900 }), month('2026-12', { [A]: 100 })];
    const { plan, carried } = weeks.planPayouts(months, [{ userId: A, month: '2026-11' }]);
    expect(plan).toEqual([]);
    expect(carried.get(A).cents).toBe(100); // only December carries; November was already paid
  });

  it('carry is tracked per mod', () => {
    const { plan } = weeks.planPayouts([month('2026-11', { [A]: 400, [B]: 600 }), month('2026-12', { [A]: 200 })], []);
    expect(plan.map(p => [p.userId, p.month, p.cents])).toEqual([[B, '2026-11', 600], [A, '2026-12', 600]]);
  });

  it('never creates a payout for a deleted account', async () => {
    const week = (k, d, rows) => ({ weekKey: k, start: new Date(d), rows });
    m.weekFind.mockReturnValue(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'].map((d, i) => week(`2026-W${45 + i}`, d, [
      { userId: A, username: 'modA', dashboardCents: 200, appealsCents: 0 },
      { userId: B, username: 'gone', dashboardCents: 200, appealsCents: 0 },
    ])));
    m.userFind.mockReturnValue([{ _id: A }]); // B was deleted
    expect(await weeks.createDuePayouts(START)).toBe(1);
    expect(m.payoutUpdate.mock.calls.map(c => c[0].userId)).toEqual([A]);
    expect(m.payoutUpdate.mock.calls[0][1].$setOnInsert).toMatchObject({ cents: 1000, status: 'pending' });
  });
});
