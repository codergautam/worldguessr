import mongoose from 'mongoose';
import User from '../../models/User.js';
import ModPayProfile from '../../models/ModPayProfile.js';
import ModPayWeek from '../../models/ModPayWeek.js';
import ModPayout from '../../models/ModPayout.js';
import { payMode, isPayAdmin, weekStartMs, monthKeyUTC, weekKeyUTC, WEEK_MS } from '../../serverUtils/modPay/config.js';
import { getSettings } from '../../serverUtils/modPay/settings.js';
import { completeMonths, estimateWeek, planPayouts } from '../../serverUtils/modPay/weeks.js';

/**
 * Mod Earnings API (any staff member, about themselves only)
 *
 * action 'me'   -> weekly amounts and estimates (reports / appeals, in cents) and each
 *                  month's status. Amounts ONLY: work counts are never
 *                  returned, because a visible count is what people learn to game.
 * action 'link' -> save the mod's Discord username (an admin then confirms it).
 *
 * Admins only, and read only:
 * action 'mods'              -> the mods whose page an admin can open.
 * action 'me' + asUserId     -> that mod's page, exactly as the mod gets it.
 *                               'link' ignores asUserId: an admin can look at a
 *                               mod's page but never change it.
 */
const DISCORD_RE = /^(?!.*\.\.)[a-z0-9_.]{2,32}$/;
const USER_FIELDS = { _id: 1, username: 1, staff: 1, admin: 1, email: 1 };
const validId = id => typeof id === 'string' && id.length === 24 && mongoose.Types.ObjectId.isValid(id);

export function normalizeDiscord(value) {
  const discord = String(value ?? '').trim().replace(/^@/, '').toLowerCase();
  if (discord && !DISCORD_RE.test(discord)) return { error: 'Enter your Discord username (not your display name).' };
  return { discord };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  const { secret, action = 'me' } = req.body || {};
  if (!secret || typeof secret !== 'string') return res.status(400).json({ message: 'Invalid secret' });

  const user = await User.findOne({ secret }, USER_FIELDS).lean();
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

  const adminOnly = () => res.status(403).json({ message: 'Unauthorized - admin access required' });

  if (action === 'mods') {
    if (!isPayAdmin(user)) return adminOnly();
    const mods = await User.find({ staff: true, admin: { $ne: true } }, { _id: 1, username: 1 }).lean();
    return res.status(200).json({
      mods: mods.map(m => ({ userId: String(m._id), username: m.username || 'No username' }))
        .sort((a, b) => a.username.localeCompare(b.username)),
    });
  }

  if (action !== 'me') return res.status(400).json({ message: 'Invalid action' });
  if (req.body.statusOnly && req.body.asUserId === undefined) return res.status(200).json({ enabled: true, admin: isPayAdmin(user) });

  if (req.body.asUserId !== undefined) {
    if (!isPayAdmin(user)) return adminOnly();
    const { asUserId } = req.body;
    const mod = validId(asUserId) ? await User.findOne({ _id: asUserId, staff: true }, USER_FIELDS).lean() : null;
    // An admin has no earnings page of their own to show.
    if (!mod || isPayAdmin(mod)) return res.status(404).json({ message: 'Mod not found' });
    return res.status(200).json({ ...(await modPage(mod, mode)), viewingAs: { userId: String(mod._id), username: mod.username || 'No username' } });
  }
  return res.status(200).json(await modPage(user, mode));
}

/** The Earnings page of one staff member, as that person gets it. */
async function modPage(user, mode) {
  const userId = String(user._id);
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
  if (admin) return out;

  const now = Date.now();
  const thisWeek = weekStartMs(now);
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
  const pending = [out.currentWeekStart, ...out.notFinalWeekStarts.slice().reverse()].filter(Boolean);
  out.estimates = await Promise.all(pending.map(async start => {
    const week = await estimateWeek(Date.parse(start), settings, now);
    const row = week.rows.find(r => r.userId === userId);
    return { start, dashboardCents: row?.dashboardCents || 0, appealsCents: row?.appealsCents || 0 };
  }));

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
  return out;
}
