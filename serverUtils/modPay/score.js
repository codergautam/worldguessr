// Weekly mod pay calculation. Pure: no DB, no clock, no env. Every rule that
// decides who gets real money lives here so it can be tested in isolation.
import { GRACE_MS, WEEK_MS } from './config.js';

// Dashboard decisions that earn a point (one point each).
export const COUNTED_ACTIONS = new Set([
  'report_ignored', 'report_resolved',
  'ban_permanent', 'ban_temporary', 'force_name_change',
  'name_change_approved', 'name_change_rejected',
]);
// Logs that can cancel an earlier decision.
export const UNDO_ACTIONS = new Set(['unban', 'undo_force_name_change']);
const REPORT_ACTIONS = new Set(['report_ignored', 'report_resolved']);
const BAN_ACTIONS = new Set(['ban_permanent', 'ban_temporary']);
const OVERTURN_ACTIONS = new Set(['ban_permanent', 'ban_temporary', 'force_name_change']);

// Why a decision or credit earned nothing (shown in the admin view).
export const REASONS = {
  not_eligible: 'Not a paid mod',
  own_account: 'Acted on own account',
  no_reports: 'Resolved no reports',
  own_report: 'Mod filed the report',
  undone: 'Undone later',
  overturned: 'Ignore overturned by a ban',
  repeat_player: 'Same player again this week',
  not_linked: 'Discord not linked or not confirmed',
};

const t = d => new Date(d).getTime();
const ids = list => (list || []).map(String);

/**
 * @param {object} p
 * @param {number} p.start          week start (ms, Monday 00:00 UTC)
 * @param {Array}  p.logs           ModerationLog docs from start to end + GRACE (sorted or not)
 * @param {Map}    p.reportFiledBy  report id -> reporter account id
 * @param {Array}  p.tickets        AppealTicket docs received in the week
 * @param {Array}  p.profiles       ModPayProfile docs
 * @param {Set}    p.eligibleIds    user ids who can earn (staff, not admin)
 * @param {Map}    p.usernames      user id -> username
 * @param {object} p.pots           { dashboardCents, appealsCents } for this week
 */
export function scoreWeek({ start, logs, reportFiledBy, tickets, profiles, eligibleIds, usernames, pots }) {
  const end = start + WEEK_MS;
  const cutoff = end + GRACE_MS;
  const sorted = [...logs].sort((a, b) => t(a.createdAt) - t(b.createdAt));

  const undoneBy = (log) => {
    const target = log.targetUser?.accountId;
    const at = t(log.createdAt);
    const undoType = BAN_ACTIONS.has(log.actionType) ? 'unban'
      : log.actionType === 'force_name_change' ? 'undo_force_name_change' : null;
    if (!undoType || !target) return false;
    return sorted.some(l => l.actionType === undoType && l.targetUser?.accountId === target
      && t(l.createdAt) > at && t(l.createdAt) < cutoff);
  };
  const overturned = (log) => {
    if (log.actionType !== 'report_ignored') return false;
    const mine = new Set(ids(log.relatedReports));
    const at = t(log.createdAt);
    return sorted.some(l => OVERTURN_ACTIONS.has(l.actionType) && t(l.createdAt) > at && t(l.createdAt) < cutoff
      && ids(l.relatedReports).some(id => mine.has(id)));
  };

  // ---- dashboard ----
  const dashPoints = new Map();
  const counted = new Set(); // modId|targetId
  const dashboard = [];
  for (const log of sorted) {
    const at = t(log.createdAt);
    if (at < start || at >= end || !COUNTED_ACTIONS.has(log.actionType)) continue;
    const mod = String(log.moderator?.accountId || '');
    const target = String(log.targetUser?.accountId || '');
    let reason = null;
    if (!eligibleIds.has(mod)) reason = 'not_eligible';
    else if (target && target === mod) reason = 'own_account';
    else if (REPORT_ACTIONS.has(log.actionType) && !(log.relatedReports || []).length) reason = 'no_reports';
    else if (ids(log.relatedReports).some(id => reportFiledBy.get(id) === mod)) reason = 'own_report';
    else if (undoneBy(log)) reason = 'undone';
    else if (overturned(log)) reason = 'overturned';
    else if (counted.has(`${mod}|${target || log._id}`)) reason = 'repeat_player';

    if (!reason) {
      counted.add(`${mod}|${target || log._id}`);
      dashPoints.set(mod, (dashPoints.get(mod) || 0) + 1);
    }
    dashboard.push({
      logId: String(log._id), modId: mod, modName: log.moderator?.username || usernames.get(mod) || mod,
      actionType: log.actionType, target: log.targetUser?.username || target, at: new Date(at).toISOString(),
      counted: !reason, reason,
    });
  }

  // ---- appeals ----
  const byDiscordId = new Map();
  const byDiscordName = new Map();
  for (const p of profiles) {
    if (!p.discordConfirmed) continue; // unconfirmed links earn nothing
    if (p.discordId) byDiscordId.set(p.discordId, p);
    if (p.discordUsername) byDiscordName.set(p.discordUsername, p);
  }
  const resolveProfile = (c) => {
    const pinned = byDiscordId.get(c.discordId);
    if (pinned) return pinned;
    const named = byDiscordName.get(String(c.discordUsername || '').toLowerCase());
    // A name match only counts while the profile is not pinned to ANOTHER Discord account.
    return named && (!named.discordId || named.discordId === c.discordId) ? named : null;
  };

  const appealSixths = new Map();
  let totalSixths = 0;
  const appeals = [];
  for (const tk of [...tickets].sort((a, b) => t(a.receivedAt) - t(b.receivedAt))) {
    const credits = [];
    for (const c of tk.credits || []) {
      totalSixths += c.sixths; // unpaid credits still count, so nobody absorbs them
      const profile = resolveProfile(c);
      const userId = profile ? String(profile.userId) : null;
      let reason = null;
      if (!userId) reason = 'not_linked';
      else if (!eligibleIds.has(userId)) reason = 'not_eligible';
      else appealSixths.set(userId, (appealSixths.get(userId) || 0) + c.sixths);
      credits.push({ discordUsername: c.discordUsername || c.discordId, sixths: c.sixths, userId, reason });
    }
    appeals.push({
      ticketId: tk.ticketId, wgUsername: tk.wgUsername, outcome: tk.outcome, note: tk.note || '',
      receivedAt: new Date(t(tk.receivedAt)).toISOString(), credits,
    });
  }

  // ---- money: proportional share, rounded DOWN to the cent ----
  const totalDash = [...dashPoints.values()].reduce((a, b) => a + b, 0);
  const rows = [];
  for (const userId of new Set([...dashPoints.keys(), ...appealSixths.keys()])) {
    const dp = dashPoints.get(userId) || 0;
    const as = appealSixths.get(userId) || 0;
    rows.push({
      userId,
      username: usernames.get(userId) || userId,
      dashboardPoints: dp,
      appealSixths: as,
      dashboardCents: totalDash ? Math.floor((pots.dashboardCents * dp) / totalDash) : 0,
      appealsCents: totalSixths ? Math.floor((pots.appealsCents * as) / totalSixths) : 0,
    });
  }
  rows.sort((a, b) => (b.dashboardCents + b.appealsCents) - (a.dashboardCents + a.appealsCents));

  return {
    pots: { dashboardCents: pots.dashboardCents, appealsCents: pots.appealsCents },
    totals: { dashboardPoints: totalDash, appealSixths: totalSixths },
    rows,
    detail: { dashboard, appeals },
  };
}
