import { describe, expect, it } from 'vitest';
import { scoreWeek } from '../serverUtils/modPay/score.js';
import {
  payMode, isPayAdmin, potsForWeek, weekStartsInMonth, isWeekDue, monthKeyUTC, weekKeyUTC, WEEK_MS, GRACE_MS,
} from '../serverUtils/modPay/config.js';

// Mod pay: every rule that decides who gets real money.

const START = Date.UTC(2026, 10, 2); // Monday 2026-11-02
const H = 3600e3;
const A = 'a'.repeat(24), B = 'b'.repeat(24), C = 'c'.repeat(24), ADMIN = 'd'.repeat(24);
const P1 = '1'.repeat(24), P2 = '2'.repeat(24), P3 = '3'.repeat(24);
const names = new Map([[A, 'modA'], [B, 'modB'], [C, 'modC']]);
let n = 0;
const log = (mod, actionType, target, hoursIn, relatedReports = ['r' + (++n)]) => ({
  _id: 'log' + (++n), actionType, createdAt: new Date(START + hoursIn * H),
  moderator: { accountId: mod, username: names.get(mod) || mod }, targetUser: { accountId: target, username: 'p_' + target.slice(0, 2) },
  relatedReports,
});
const score = (over = {}) => scoreWeek({
  start: START, logs: [], reportFiledBy: new Map(), tickets: [], profiles: [],
  eligibleIds: new Set([A, B, C]), usernames: names, pots: { dashboardCents: 2500, appealsCents: 2500 }, ...over,
});
const row = (r, id) => r.rows.find(x => x.userId === id);
const reasonOf = (r, logId) => r.detail.dashboard.find(d => d.logId === logId)?.reason;

describe('dashboard pot', () => {
  it('splits $25 by counted decisions, rounding down to the cent', () => {
    const r = score({ logs: [log(A, 'report_ignored', P1, 1), log(A, 'ban_permanent', P2, 2), log(B, 'report_resolved', P3, 3)] });
    expect(row(r, A).dashboardCents).toBe(1666); // 2/3 of 2500 = 1666.67
    expect(row(r, B).dashboardCents).toBe(833);
    expect(row(r, A).dashboardCents + row(r, B).dashboardCents).toBeLessThanOrEqual(2500);
    expect(r.totals.dashboardPoints).toBe(3);
  });

  it('pays the whole pot to the only mod who worked', () => {
    const r = score({ logs: [log(A, 'name_change_approved', P1, 5, [])] });
    expect(row(r, A).dashboardCents).toBe(2500);
  });

  it('uses the week pot amounts', () => {
    const r = score({ pots: { dashboardCents: 1000, appealsCents: 0 }, logs: [log(A, 'report_ignored', P1, 1), log(B, 'report_ignored', P2, 2), log(C, 'report_ignored', P3, 3)] });
    expect(r.rows.map(x => x.dashboardCents)).toEqual([333, 333, 333]);
    expect(r.pots).toEqual({ dashboardCents: 1000, appealsCents: 0 });
  });

  it('pays nobody when nothing counted', () => {
    const r = score({ logs: [log(ADMIN, 'ban_permanent', P1, 1)] });
    expect(r.rows).toEqual([]);
    expect(reasonOf(r, r.detail.dashboard[0].logId)).toBe('not_eligible');
  });

  it('ignores system, AutoMod, admin and non-staff actors', () => {
    const logs = [log('system', 'ban_temporary', P1, 1), log(ADMIN, 'report_ignored', P2, 2), log(A, 'report_ignored', P3, 3)];
    const r = score({ logs });
    expect(r.rows.map(x => x.userId)).toEqual([A]);
    expect(row(r, A).dashboardCents).toBe(2500);
  });

  it('only counts decisions made inside the week', () => {
    const r = score({ logs: [log(A, 'report_ignored', P1, -1), log(A, 'report_ignored', P2, 7 * 24 + 1), log(B, 'report_ignored', P3, 7 * 24 - 0.01)] });
    expect(r.rows.map(x => x.userId)).toEqual([B]);
  });

  it('never counts unban, undo, deletion, warning or voluntary name changes', () => {
    const logs = ['unban', 'undo_force_name_change', 'user_deleted', 'warning', 'name_change_manual'].map((t, i) => log(A, t, P1, i + 1));
    expect(score({ logs }).rows).toEqual([]);
  });

  it('a ban undone before the week freezes earns nothing, by anyone', () => {
    const ban = log(A, 'ban_permanent', P1, 10);
    const r = score({ logs: [ban, log(B, 'unban', P1, 7 * 24 + 20)] }); // undone Monday, inside grace
    expect(reasonOf(r, ban._id)).toBe('undone');
    expect(r.rows).toEqual([]);
  });

  it('an unban after the grace period does not cancel the ban', () => {
    const ban = log(A, 'ban_temporary', P1, 10);
    const r = score({ logs: [ban, log(B, 'unban', P1, 7 * 24 + 25)] });
    expect(reasonOf(r, ban._id)).toBe(null);
  });

  it('an unban BEFORE the ban does not cancel it', () => {
    const ban = log(A, 'ban_permanent', P1, 10);
    expect(reasonOf(score({ logs: [log(B, 'unban', P1, 5), ban] }), ban._id)).toBe(null);
  });

  it('ban, unban, ban again: only the final ban counts', () => {
    const b1 = log(A, 'ban_permanent', P1, 1), b2 = log(A, 'ban_permanent', P1, 3);
    const r = score({ logs: [b1, log(A, 'unban', P1, 2), b2] });
    expect(reasonOf(r, b1._id)).toBe('undone');
    expect(reasonOf(r, b2._id)).toBe(null);
    expect(row(r, A).dashboardPoints).toBe(1);
  });

  it('a force name change that is undone earns nothing', () => {
    const f = log(A, 'force_name_change', P1, 1);
    expect(reasonOf(score({ logs: [f, log(A, 'undo_force_name_change', P1, 2)] }), f._id)).toBe('undone');
  });

  it('an ignore overturned by a later ban on the same reports earns nothing', () => {
    const ignore = log(A, 'report_ignored', P1, 1, ['r1', 'r2']);
    const ban = log(B, 'ban_permanent', P1, 30, ['r9', 'r2']);
    const r = score({ logs: [ignore, ban] });
    expect(reasonOf(r, ignore._id)).toBe('overturned');
    expect(row(r, B).dashboardCents).toBe(2500);
  });

  it('an ignore is not overturned by a ban on different reports', () => {
    const ignore = log(A, 'report_ignored', P1, 1, ['r1']);
    expect(reasonOf(score({ logs: [ignore, log(B, 'ban_permanent', P1, 30, ['r5'])] }), ignore._id)).toBe(null);
  });

  it('report decisions that claimed zero reports earn nothing', () => {
    const l = log(A, 'report_resolved', P1, 1, []);
    expect(reasonOf(score({ logs: [l] }), l._id)).toBe('no_reports');
  });

  it('a mod handling a report they filed earns nothing', () => {
    const l = log(A, 'report_ignored', P1, 1, ['mine', 'other']);
    const r = score({ logs: [l], reportFiledBy: new Map([['mine', A], ['other', P2]]) });
    expect(reasonOf(r, l._id)).toBe('own_report');
  });

  it('a mod acting on their own account earns nothing', () => {
    const l = log(A, 'name_change_approved', A, 1, []);
    expect(reasonOf(score({ logs: [l] }), l._id)).toBe('own_account');
  });

  it('counts one decision per mod per player per week (no farming one account)', () => {
    const logs = [1, 2, 3].map(h => log(A, 'report_ignored', P1, h));
    const r = score({ logs: [...logs, log(B, 'report_ignored', P1, 4)] });
    expect(row(r, A).dashboardPoints).toBe(1);
    expect(row(r, B).dashboardPoints).toBe(1);
    expect(reasonOf(r, logs[1]._id)).toBe('repeat_player');
  });

  it('an undone decision does not use up the one-per-player slot', () => {
    const b1 = log(A, 'ban_permanent', P1, 1), ig = log(A, 'report_ignored', P1, 5);
    const r = score({ logs: [b1, log(B, 'unban', P1, 2), ig] });
    expect(reasonOf(r, ig._id)).toBe(null);
  });
});

describe('appeals pot', () => {
  const ticket = (credits, hoursIn = 1) => ({
    ticketId: 't' + (++n), outcome: 'denied', receivedAt: new Date(START + hoursIn * H),
    credits: credits.map(([id, name]) => ({ discordId: id, discordUsername: name, sixths: 6 / credits.length })),
  });
  const profiles = [
    { userId: A, discordUsername: 'alice', discordId: '100', discordConfirmed: true },
    { userId: B, discordUsername: 'bob', discordConfirmed: true },
    { userId: C, discordUsername: 'cat', discordConfirmed: true },
  ];

  it('an unconfirmed Discord link earns nothing (the credit stays unpaid)', () => {
    const unconfirmed = [{ userId: A, discordUsername: 'alice', discordId: '100', discordConfirmed: false }];
    const r = score({ profiles: unconfirmed, tickets: [ticket([['100', 'alice']])] });
    expect(r.rows).toEqual([]);
    expect(r.totals.appealSixths).toBe(6);
    expect(r.detail.appeals[0].credits[0].reason).toBe('not_linked');
  });

  it('3 people on one ticket share ONE ticket, not three', () => {
    const r = score({ profiles, tickets: [ticket([['100', 'alice'], ['200', 'bob'], ['300', 'cat']])] });
    expect(r.totals.appealSixths).toBe(6);
    expect([A, B, C].map(id => row(r, id).appealsCents)).toEqual([833, 833, 833]);
  });

  it('splits the pot by ticket credit across tickets', () => {
    const r = score({ profiles, tickets: [ticket([['100', 'alice']]), ticket([['100', 'alice'], ['200', 'bob']])] });
    // alice 1.5 tickets, bob 0.5 of 2 total
    expect(row(r, A).appealsCents).toBe(1875);
    expect(row(r, B).appealsCents).toBe(625);
  });

  it('matches a pinned Discord id even after a Discord rename', () => {
    const r = score({ profiles, tickets: [ticket([['100', 'alice_renamed']])] });
    expect(row(r, A).appealsCents).toBe(2500);
  });

  it('does not match a name whose profile is pinned to another Discord account', () => {
    const r = score({ profiles, tickets: [ticket([['999', 'alice']])] });
    expect(r.rows).toEqual([]);
    expect(r.detail.appeals[0].credits[0].reason).toBe('not_linked');
  });

  it('matches names case-insensitively', () => {
    expect(row(score({ profiles, tickets: [ticket([['200', 'BOB']])] }), B).appealsCents).toBe(2500);
  });

  it('unlinked credit stays in the total and is not paid to anyone else', () => {
    const r = score({ profiles, tickets: [ticket([['100', 'alice'], ['555', 'stranger']])] });
    expect(row(r, A).appealsCents).toBe(1250);
    expect(r.rows.length).toBe(1);
    expect(r.detail.appeals[0].credits[1].reason).toBe('not_linked');
  });

  it('a linked mod who is no longer staff (or is an admin) is not paid', () => {
    const r = score({ profiles, eligibleIds: new Set([A]), tickets: [ticket([['200', 'bob']])] });
    expect(r.rows).toEqual([]);
    expect(r.detail.appeals[0].credits[0].reason).toBe('not_eligible');
  });

  it('only counts tickets the caller passed (received in the week)', () => {
    const r = score({ profiles, tickets: [] });
    expect(r.totals.appealSixths).toBe(0);
  });

  it('dashboard and appeal money are paid separately to the same mod', () => {
    const r = score({ profiles, logs: [log(A, 'report_ignored', P1, 1), log(B, 'report_ignored', P2, 2)], tickets: [ticket([['100', 'alice']])] });
    expect(row(r, A)).toMatchObject({ dashboardCents: 1250, appealsCents: 2500 });
    expect(row(r, B)).toMatchObject({ dashboardCents: 1250, appealsCents: 0 });
  });
});

describe('pay calendar', () => {
  it('one key switches mod pay: empty = off, sandbox = no money, anything else = live', () => {
    expect(payMode({})).toBe('off');
    expect(payMode({ TREMENDOUS_API_KEY: '  ' })).toBe('off');
    expect(payMode({ TREMENDOUS_API_KEY: 'sandbox' })).toBe('sandbox');
    expect(payMode({ TREMENDOUS_API_KEY: 'SANDBOX' })).toBe('sandbox');
    expect(payMode({ TREMENDOUS_API_KEY: 'PROD_abc' })).toBe('live');
  });

  it('only admin: true is a pay admin (staff alone is not)', () => {
    expect(isPayAdmin({ admin: true })).toBe(true);
    expect(isPayAdmin({ staff: true })).toBe(false);
    expect(isPayAdmin({ admin: 'true' })).toBe(false);
    expect(isPayAdmin(null)).toBe(false);
  });

  it('a week uses the pots in force when it started; later changes do not reach back', () => {
    const pots = [
      { from: new Date(START), dashboardCents: 2500, appealsCents: 2500 },
      { from: new Date(START + 2 * WEEK_MS), dashboardCents: 4000, appealsCents: 1000 },
    ];
    expect(potsForWeek(pots, START + WEEK_MS)).toEqual({ dashboardCents: 2500, appealsCents: 2500 });
    expect(potsForWeek(pots, START + 2 * WEEK_MS)).toEqual({ dashboardCents: 4000, appealsCents: 1000 });
    expect(potsForWeek(pots, START + 9 * WEEK_MS)).toEqual({ dashboardCents: 4000, appealsCents: 1000 });
    expect(potsForWeek([...pots].reverse(), START)).toEqual({ dashboardCents: 2500, appealsCents: 2500 });
  });

  it('a week freezes only 24h after it ends', () => {
    expect(isWeekDue(START, START + WEEK_MS + GRACE_MS - 1)).toBe(false);
    expect(isWeekDue(START, START + WEEK_MS + GRACE_MS)).toBe(true);
  });

  it('a week belongs to the month its Monday is in', () => {
    // Nov 2026 Mondays: 2, 9, 16, 23, 30. The Nov 30 week runs into December but is November's.
    const weeks = weekStartsInMonth('2026-11', START);
    expect(weeks.map(w => new Date(w).getUTCDate())).toEqual([2, 9, 16, 23, 30]);
    expect(weekStartsInMonth('2026-12', START).map(w => new Date(w).getUTCDate())).toEqual([7, 14, 21, 28]);
    expect(monthKeyUTC(START + 4 * WEEK_MS)).toBe('2026-11');
  });

  it('weeks before the start date are not paid', () => {
    expect(weekStartsInMonth('2026-11', START + 2 * WEEK_MS).length).toBe(3);
    expect(weekStartsInMonth('2026-10', START)).toEqual([]);
    expect(weekStartsInMonth('2026-11', null)).toEqual([]);
  });

  it('ISO week keys cross the year boundary correctly', () => {
    expect(weekKeyUTC(Date.UTC(2026, 11, 28))).toBe('2026-W53');
    expect(weekKeyUTC(Date.UTC(2027, 0, 4))).toBe('2027-W01');
  });
});
