import User from '../../models/User.js';
import ModPayProfile from '../../models/ModPayProfile.js';
import ModPayWeek from '../../models/ModPayWeek.js';
import ModPayout from '../../models/ModPayout.js';
import { payMode, isPayAdmin, weekStartMs, monthKeyUTC, weekKeyUTC, WEEK_MS } from '../../serverUtils/modPay/config.js';
import { getSettings } from '../../serverUtils/modPay/settings.js';
import { completeMonths, planPayouts } from '../../serverUtils/modPay/weeks.js';

/**
 * Mod Earnings API (any staff member, about themselves only)
 *
 * action 'me'   -> weekly amounts (dashboard / appeals, in cents) and each
 *                  month's status. Amounts ONLY: work counts are never
 *                  returned, because a visible count is what people learn to game.
 * action 'link' -> save the mod's Discord username (an admin then confirms it).
 */
const DISCORD_RE = /^(?!.*\.\.)[a-z0-9_.]{2,32}$/;

export function normalizeDiscord(value) {
  const discord = String(value ?? '').trim().replace(/^@/, '').toLowerCase();
  if (discord && !DISCORD_RE.test(discord)) return { error: 'Enter your Discord username (not your display name).' };
  return { discord };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  const { secret, action = 'me' } = req.body || {};
  if (!secret || typeof secret !== 'string') return res.status(400).json({ message: 'Invalid secret' });

  const user = await User.findOne({ secret }, { _id: 1, username: 1, staff: 1, admin: 1, email: 1 }).lean();
  if (!user || !user.staff) return res.status(403).json({ message: 'Unauthorized - staff access required' });
  const userId = String(user._id);
  const mode = payMode();
  if (mode === 'off') return res.status(200).json({ enabled: false });

  if (action === 'link') {
    const { discord, error } = normalizeDiscord(req.body.discordUsername);
    if (error) return res.status(400).json({ message: error });
    const save = async () => {
      const existing = await ModPayProfile.findOne({ userId }).lean();
      const discordChanged = (existing?.discordUsername || null) !== (discord || null);
      if (!discordChanged && existing) return !!existing.discordConfirmed;
      // A new Discord name must be confirmed by an admin and re-matched.
      const update = { $set: { userId, updatedAt: new Date(), discordConfirmed: false }, $unset: { discordId: '' } };
      if (discord) update.$set.discordUsername = discord; else update.$unset.discordUsername = '';
      await ModPayProfile.updateOne({ userId }, update, { upsert: true });
      return false;
    };
    const taken = () => res.status(409).json({ message: 'That Discord account is linked to another mod.' });
    let confirmed;
    try {
      confirmed = await save();
    } catch (e) {
      if (e?.code !== 11000) throw e;
      if (!e.keyPattern?.userId) return taken();
      // Two saves from this same mod raced on the first upsert: the row exists now.
      try { confirmed = await save(); } catch (e2) { if (e2?.code === 11000) return taken(); throw e2; }
    }
    return res.status(200).json({ ok: true, profile: { discordUsername: discord || null, discordConfirmed: confirmed } });
  }

  if (action !== 'me') return res.status(400).json({ message: 'Invalid action' });

  const settings = await getSettings();
  const payStart = new Date(settings.startWeek).getTime();
  const admin = isPayAdmin(user);
  const profile = await ModPayProfile.findOne({ userId }).lean();
  const out = {
    enabled: true,
    admin,
    hasEmail: !!String(user.email || '').trim(),
    profile: { discordUsername: profile?.discordUsername || null, discordConfirmed: !!profile?.discordConfirmed },
    currentWeekStart: null,
    notFinalWeekStarts: [],
    weeks: [],
    months: [],
    carriedCents: 0,
  };
  if (admin) return res.status(200).json(out);

  const thisWeek = weekStartMs(Date.now());
  if (thisWeek >= payStart) out.currentWeekStart = new Date(thisWeek).toISOString();

  // 7 months can hold 31 weeks: fetch enough that the oldest month shown is whole.
  const weeks = await ModPayWeek.find({}, { weekKey: 1, start: 1, rows: { $elemMatch: { userId } } })
    .sort({ start: -1 }).limit(32).lean();
  out.weeks = weeks.map(w => ({
    weekKey: w.weekKey,
    start: new Date(w.start).toISOString(),
    dashboardCents: w.rows?.[0]?.dashboardCents || 0,
    appealsCents: w.rows?.[0]?.appealsCents || 0,
  }));

  // Weeks that ended but are not frozen yet (the 24h grace, or cron was down).
  const frozenKeys = new Set(weeks.map(w => w.weekKey));
  for (let ws = Math.max(payStart, thisWeek - 4 * WEEK_MS); ws < thisWeek; ws += WEEK_MS) {
    if (!frozenKeys.has(weekKeyUTC(ws))) out.notFinalWeekStarts.push(new Date(ws).toISOString());
  }

  // Month status: paid / waiting (payout exists) or carried (complete, under the minimum).
  const payouts = await ModPayout.find({ userId }, { month: 1, cents: 1, carriedCents: 1, status: 1, sandbox: 1 }).lean();
  // A sandbox "send" moved no money: once live, it is still waiting.
  const isPaid = p => p.status === 'sent' && !(p.sandbox && mode === 'live');
  const payoutByMonth = new Map(payouts.map(p => [p.month, p]));
  const complete = await completeMonths(payStart);
  const monthKeys = new Set([...out.weeks.map(w => monthKeyUTC(w.start)), ...complete.map(m => m.month)]);
  if (out.currentWeekStart) monthKeys.add(monthKeyUTC(thisWeek));
  for (const ws of out.notFinalWeekStarts) monthKeys.add(monthKeyUTC(ws));
  const completeSet = new Set(complete.map(m => m.month));
  out.months = [...monthKeys].sort().reverse().slice(0, 7).map(month => {
    const p = payoutByMonth.get(month);
    if (p) return { month, status: isPaid(p) ? 'paid' : 'waiting', cents: p.cents, carriedInCents: p.carriedCents || 0 };
    const earned = complete.find(m => m.month === month)?.users.get(userId)?.cents || 0;
    return { month, status: completeSet.has(month) ? (earned > 0 ? 'carried' : 'none') : 'open', cents: null, carriedInCents: 0 };
  });
  // Money waiting to reach the $5 minimum (carry depends only on this mod's own payouts).
  out.carriedCents = planPayouts(complete, payouts).carried.get(userId)?.cents || 0;
  return res.status(200).json(out);
}
