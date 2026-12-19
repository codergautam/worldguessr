// Loads one week's data, scores it, freezes finished weeks and creates
// monthly payouts. Run daily by cron; every step is idempotent.
import mongoose from 'mongoose';
import User from '../../models/User.js';
import Report from '../../models/Report.js';
import ModerationLog from '../../models/ModerationLog.js';
import AppealTicket from '../../models/AppealTicket.js';
import ModPayProfile from '../../models/ModPayProfile.js';
import ModPayWeek from '../../models/ModPayWeek.js';
import ModPayout from '../../models/ModPayout.js';
import {
  WEEK_MS, GRACE_MS, MIN_PAYOUT_CENTS, payMode, weekKeyUTC, monthKeyUTC, weekStartsInMonth, isWeekDue, potsForWeek,
} from './config.js';
import { getSettings } from './settings.js';
import { scoreWeek, COUNTED_ACTIONS, UNDO_ACTIONS } from './score.js';

const isDup = e => e?.code === 11000;
const validId = id => mongoose.Types.ObjectId.isValid(id) && String(id).length === 24;

/** Score one week from the live data. Does not save anything. */
export async function computeWeek(start, settings, until = Infinity) {
  const end = start + WEEK_MS;
  const logs = await ModerationLog.find({
    createdAt: { $gte: new Date(start), $lt: new Date(Math.min(end + GRACE_MS, until)) },
    actionType: { $in: [...COUNTED_ACTIONS, ...UNDO_ACTIONS] },
  }, { actionType: 1, moderator: 1, targetUser: 1, relatedReports: 1, createdAt: 1 }).lean();

  const reportIds = [...new Set(logs.flatMap(l => (l.relatedReports || []).map(String)))];
  const reports = reportIds.length
    ? await Report.find({ _id: { $in: reportIds } }, { 'reportedBy.accountId': 1 }).lean()
    : [];
  const reportFiledBy = new Map(reports.map(r => [String(r._id), String(r.reportedBy?.accountId || '')]));

  const tickets = await AppealTicket.find({ receivedAt: { $gte: new Date(start), $lt: new Date(Math.min(end, until)) } }).lean();
  const profiles = await ModPayProfile.find({}).lean();

  const candidateIds = [...new Set([
    ...logs.map(l => String(l.moderator?.accountId || '')),
    ...profiles.map(p => String(p.userId)),
  ])].filter(validId);
  const staff = candidateIds.length
    ? await User.find({ _id: { $in: candidateIds }, staff: true }, { _id: 1, username: 1, admin: 1 }).lean()
    : [];
  // Admins approve the money, so they never earn it.
  const eligibleIds = new Set(staff.filter(u => u.admin !== true).map(u => String(u._id)));
  const usernames = new Map(staff.map(u => [String(u._id), u.username]));

  return {
    weekKey: weekKeyUTC(start), start: new Date(start), end: new Date(end),
    ...scoreWeek({ start, logs, reportFiledBy, tickets, profiles, eligibleIds, usernames, pots: potsForWeek(settings.pots, start) }),
  };
}

/** Display only. Cron always freezes the full computeWeek result. */
export async function estimateWeek(start, settings, now = Date.now()) {
  // The queries use an exclusive upper bound. Include this millisecond.
  const week = await computeWeek(start, settings, now + 1);
  // Cap each credited decision at 1/300 of its pool and each whole ticket
  // at 1/10 while intake is open. Keep the 20% buffer through review.
  const inProgress = now < start + WEEK_MS;
  const estimate = (share, cap) => Math.floor(0.8 * (inProgress ? Math.min(share, cap) : share));
  for (const row of week.rows) {
    row.dashboardCents = estimate(row.dashboardCents, week.pots.dashboardCents * row.dashboardPoints / 300);
    row.appealsCents = estimate(row.appealsCents, week.pots.appealsCents * row.appealSixths / (10 * 6));
  }
  week.rows.sort((a, b) => (b.dashboardCents + b.appealsCents) - (a.dashboardCents + a.appealsCents));
  return week;
}

/** Freeze every finished week since the start week, then create due payouts. */
export async function runModPay(now = Date.now()) {
  if (payMode() === 'off') return { enabled: false };
  const settings = await getSettings(now);
  const payStart = new Date(settings.startWeek).getTime();
  const done = new Set((await ModPayWeek.find({}, { weekKey: 1 }).lean()).map(w => w.weekKey));
  let frozen = 0;
  for (let ws = payStart; isWeekDue(ws, now); ws += WEEK_MS) {
    if (done.has(weekKeyUTC(ws))) continue;
    const week = await computeWeek(ws, settings);
    try {
      await ModPayWeek.create({ ...week, finalizedAt: new Date(now) });
      frozen++;
    } catch (e) {
      if (!isDup(e)) throw e; // another run froze it first: theirs stands
    }
  }
  const created = await createDuePayouts(payStart);
  return { enabled: true, frozen, created };
}

/**
 * Months whose paid weeks are ALL frozen, oldest first, with each user's
 * earnings per month and per week.
 */
export async function completeMonths(payStart) {
  const weeks = await ModPayWeek.find({}, { weekKey: 1, start: 1, rows: 1 }).lean();
  const byKey = new Map(weeks.map(w => [w.weekKey, w]));
  const months = [];
  for (const month of [...new Set(weeks.map(w => monthKeyUTC(w.start)))].sort()) {
    const keys = weekStartsInMonth(month, payStart).map(ws => weekKeyUTC(ws));
    if (!keys.length || !keys.every(k => byKey.has(k))) continue;
    const users = new Map();
    for (const k of keys) {
      for (const r of byKey.get(k).rows || []) {
        const u = users.get(r.userId) || { username: r.username, cents: 0, weeks: [] };
        u.cents += (r.dashboardCents || 0) + (r.appealsCents || 0);
        u.username = r.username || u.username;
        u.weeks.push({ weekKey: k, dashboardCents: r.dashboardCents || 0, appealsCents: r.appealsCents || 0 });
        users.set(r.userId, u);
      }
    }
    months.push({ month, users });
  }
  return months;
}

/**
 * Walk complete months oldest first for each user, carrying any total under
 * MIN_PAYOUT_CENTS into the next month. An existing payout is never changed
 * and resets the carry. Returns { plan, carried } without writing.
 *   plan:    [{ userId, month, username, cents, carriedCents, weeks }] payouts to create
 *   carried: Map userId -> { cents, username, after: month } still waiting to reach the minimum
 */
export function planPayouts(months, existing) {
  const paid = new Set(existing.map(p => `${p.userId}|${p.month}`));
  const carry = new Map();
  const plan = [];
  for (const { month, users } of months) {
    const ids = new Set([...users.keys(), ...carry.keys()]);
    for (const userId of ids) {
      const earned = users.get(userId);
      const prev = carry.get(userId);
      if (paid.has(`${userId}|${month}`)) { carry.delete(userId); continue; }
      const cents = (prev?.cents || 0) + (earned?.cents || 0);
      const username = earned?.username || prev?.username;
      if (cents >= MIN_PAYOUT_CENTS) {
        plan.push({ userId, month, username, cents, carriedCents: prev?.cents || 0, weeks: earned?.weeks || [] });
        carry.delete(userId);
      } else if (cents > 0) {
        carry.set(userId, { cents, username, after: month });
      }
    }
  }
  return { plan, carried: carry };
}

export async function createDuePayouts(payStart) {
  const months = await completeMonths(payStart);
  if (!months.length) return 0;
  const existing = await ModPayout.find({}, { userId: 1, month: 1 }).lean();
  const { plan } = planPayouts(months, existing);
  // A deleted account gets nothing (its unpaid payouts were removed on purpose).
  const ids = [...new Set(plan.map(p => p.userId))].filter(validId);
  const alive = new Set((ids.length ? await User.find({ _id: { $in: ids } }, { _id: 1 }).lean() : []).map(u => String(u._id)));
  let created = 0;
  for (const p of plan) {
    if (!alive.has(p.userId)) continue;
    try {
      // $setOnInsert only: an existing payout is NEVER changed.
      const r = await ModPayout.updateOne(
        { userId: p.userId, month: p.month },
        { $setOnInsert: { ...p, status: 'pending', attempt: 0, createdAt: new Date() } },
        { upsert: true },
      );
      if (r.upsertedCount) created++;
    } catch (e) {
      if (!isDup(e)) throw e;
    }
  }
  return created;
}
