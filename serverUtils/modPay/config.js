// Mod pay switch and calendar helpers. Pure: env is read at call time.
//
// The only setting in env is TREMENDOUS_API_KEY:
//   empty / unset -> mod pay is off and hidden from the mod dashboard
//   'sandbox'     -> everything works and shows, but approving sends nothing
//   a real key    -> live payouts (a TEST_ key goes to Tremendous's test site)
// Everything else (start week, weekly pots, campaign, bot key) lives in the
// ModPaySettings document and is edited from the admin page.
import { startOfUtcWeek, weekKeyUTC } from '../stamps/periods.js';

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
// A week is frozen this long after it ends, so a decision undone early on
// Monday still cancels a Sunday decision.
export const GRACE_MS = 24 * 60 * 60 * 1000;
// A month under this total is not paid out; it carries into the next month.
export const MIN_PAYOUT_CENTS = 500;
// Starting weekly pots, used when the settings document is first created.
export const DEFAULT_POTS = { dashboardCents: 2500, appealsCents: 2500 };

export { weekKeyUTC };

/** 'off' | 'sandbox' | 'live' */
export function payMode(env = process.env) {
  const key = String(env.TREMENDOUS_API_KEY || '').trim();
  if (!key) return 'off';
  return key.toLowerCase() === 'sandbox' ? 'sandbox' : 'live';
}

/** Admins approve payouts and edit settings. The flag is set by hand in the DB. */
export function isPayAdmin(user) {
  return user?.admin === true;
}

export function weekStartMs(ts) {
  return startOfUtcWeek(ts).getTime();
}

/** 'YYYY-MM' in UTC. A week belongs to the month its Monday is in. */
export function monthKeyUTC(ts) {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Start (ms) of every paid week that starts in `month` ('YYYY-MM'). */
export function weekStartsInMonth(month, payStart) {
  const [y, m] = month.split('-').map(Number);
  const out = [];
  for (let ws = weekStartMs(Date.UTC(y, m - 1, 1)); ws < Date.UTC(y, m, 1); ws += WEEK_MS) {
    if (monthKeyUTC(ws) === month && payStart != null && ws >= payStart) out.push(ws);
  }
  return out;
}

/** A week can be frozen once its grace period is over. */
export function isWeekDue(weekStart, now) {
  return weekStart + WEEK_MS + GRACE_MS <= now;
}

/** The pots that apply to the week starting at `weekStart`. */
export function potsForWeek(pots, weekStart) {
  const sorted = [...(pots || [])].sort((a, b) => new Date(a.from) - new Date(b.from));
  let pick = sorted[0] || DEFAULT_POTS;
  for (const p of sorted) if (new Date(p.from).getTime() <= weekStart) pick = p;
  return { dashboardCents: pick.dashboardCents, appealsCents: pick.appealsCents };
}
