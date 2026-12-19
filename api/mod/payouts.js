import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import User from '../../models/User.js';
import ModPayProfile from '../../models/ModPayProfile.js';
import ModPaySettings from '../../models/ModPaySettings.js';
import ModPayWeek from '../../models/ModPayWeek.js';
import ModPayout from '../../models/ModPayout.js';
import {
  payMode, isPayAdmin, weekStartMs, weekKeyUTC, monthKeyUTC, weekStartsInMonth, potsForWeek, WEEK_MS, MIN_PAYOUT_CENTS,
} from '../../serverUtils/modPay/config.js';
import { getSettings, parsePotCents, setNextPots } from '../../serverUtils/modPay/settings.js';
import { estimateWeek, completeMonths, planPayouts } from '../../serverUtils/modPay/weeks.js';
import { tremendousConfig, sendReward, getOrderStatus } from '../../serverUtils/modPay/tremendous.js';

/**
 * Mod Payouts API (users with admin: true only)
 *
 * action 'overview' {month?}     -> settings, months, that month's payouts and weeks, links, carried balances
 * action 'week' {weekKey}        -> full calculation of one week (live if not frozen yet)
 * action 'settings' {dashboardCents, appealsCents, campaignId} -> pots from next week, campaign now
 * action 'approve' {payoutId, confirmation} -> send the payout shown in the overview
 * action 'refresh' {payoutId}    -> re-read a sent order's status from Tremendous
 * action 'markFailed' {payoutId, confirmation} -> verify an unclear order before allowing corrections
 * action 'confirmLink' / 'unlink' {userId} -> approve or remove a mod's Discord link
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// An approval that crashed mid-request leaves 'sending'. After this long it is
// treated like an unknown result: retried with the SAME external id.
const STALE_SENDING_MS = 10 * 60 * 1000;

const validId = id => mongoose.Types.ObjectId.isValid(id) && String(id).length === 24;

// Bind both clicks to the same row. A timeout retry keeps its external ID
// and attempt number, but has a new approvedAt even if it times out again.
function confirmationFor(p, email) {
  return createHash('sha256').update(JSON.stringify([
    p._id, p.status, p.attempt, p.approvedAt, p.externalId, p.cents, email?.trim().toLowerCase(),
  ])).digest('hex');
}

function claimFilter(p) {
  return {
    _id: p._id, status: p.status, attempt: p.attempt,
    approvedAt: p.approvedAt ?? { $exists: false },
    externalId: p.externalId ?? { $exists: false },
  };
}

const changed = [409, { message: 'Payout or recipient changed. Check the updated details and confirm again.' }];

async function usersById(ids) {
  const valid = [...new Set(ids)].filter(validId);
  const users = valid.length ? await User.find({ _id: { $in: valid } }, { _id: 1, username: 1, staff: 1, email: 1 }).lean() : [];
  return new Map(users.map(u => [String(u._id), u]));
}

async function overview(month, mode) {
  const settings = await getSettings();
  const payStart = new Date(settings.startWeek).getTime();
  const weeks = await ModPayWeek.find({}, { weekKey: 1, start: 1, pots: 1, rows: 1 }).sort({ start: -1 }).lean();
  const now = Date.now();
  const thisWeek = weekStartMs(now);
  const months = new Set(weeks.map(w => monthKeyUTC(w.start)));
  for (let ws = Math.max(payStart, thisWeek - 4 * WEEK_MS); ws <= thisWeek; ws += WEEK_MS) months.add(monthKeyUTC(ws));
  const monthList = [...months].sort().reverse();
  const open = await ModPayout.findOne({ status: { $ne: 'sent' } }, { month: 1 }).sort({ month: -1 }).lean();
  // Prioritize unsent payouts. Otherwise open on the current estimates.
  const selected = month && months.has(month) ? month : (open && months.has(open.month) ? open.month : monthList[0] || null);

  const profiles = await ModPayProfile.find({ discordUsername: { $exists: true } }).lean();
  const payouts = selected ? await ModPayout.find({ month: selected }).sort({ cents: -1 }).lean() : [];
  const existing = await ModPayout.find({}, { userId: 1, month: 1 }).lean();
  const { carried } = planPayouts(await completeMonths(payStart), existing);
  const users = await usersById([...payouts.map(p => p.userId), ...profiles.map(p => p.userId), ...carried.keys()]);
  const byUser = new Map(profiles.map(p => [p.userId, p]));
  const frozen = new Map(weeks.map(w => [w.weekKey, w]));
  const nextWeek = thisWeek + WEEK_MS;

  return {
    enabled: true,
    mode,
    settings: {
      current: potsForWeek(settings.pots, thisWeek),
      next: potsForWeek(settings.pots, nextWeek),
      nextFrom: new Date(nextWeek).toISOString(),
      campaignId: settings.campaignId || '',
    },
    minPayoutCents: MIN_PAYOUT_CENTS,
    months: monthList,
    month: selected,
    payouts: payouts.map(p => {
      const u = users.get(p.userId);
      const email = (p.status === 'unknown' || p.status === 'sending' || (p.status === 'sent' && !(p.sandbox && mode === 'live')))
        ? (p.email || null)
        : (String(u?.email || '').trim() || null);
      return {
        id: String(p._id), userId: p.userId, username: p.username, cents: p.cents, carriedCents: p.carriedCents || 0,
        dashboardCents: (p.weeks || []).reduce((a, w) => a + (w.dashboardCents || 0), 0),
        appealsCents: (p.weeks || []).reduce((a, w) => a + (w.appealsCents || 0), 0),
        status: p.status, sandbox: !!p.sandbox, error: p.error || null, tremendousStatus: p.tremendousStatus || null,
        stale: p.status === 'sending' && Date.now() - new Date(p.approvedAt).getTime() > STALE_SENDING_MS,
        email, confirmation: confirmationFor(p, email),
        discordUsername: byUser.get(p.userId)?.discordUsername || null,
        stillStaff: !!u?.staff,
      };
    }),
    weeks: selected ? await Promise.all(weekStartsInMonth(selected, payStart).filter(ws => ws <= thisWeek).map(async ws => {
      const key = weekKeyUTC(ws);
      const w = frozen.get(key) || await estimateWeek(ws, settings, now);
      const dashboardCents = w.rows.reduce((a, r) => a + r.dashboardCents, 0);
      const appealsCents = w.rows.reduce((a, r) => a + r.appealsCents, 0);
      return {
        weekKey: key, start: new Date(ws).toISOString(), frozen: frozen.has(key), inProgress: ws === thisWeek,
        dashboardCents, appealsCents, spentCents: dashboardCents + appealsCents,
        potCents: w.pots.dashboardCents + w.pots.appealsCents,
      };
    })) : [],
    links: profiles
      .map(p => ({ userId: p.userId, username: users.get(p.userId)?.staff ? users.get(p.userId).username : null, discordUsername: p.discordUsername, confirmed: !!p.discordConfirmed }))
      .sort((a, b) => Number(a.confirmed) - Number(b.confirmed)),
    carried: [...carried].filter(([id]) => users.has(id)).map(([id, c]) => ({ userId: id, username: c.username, cents: c.cents })),
  };
}

async function week(weekKey) {
  const settings = await getSettings();
  const frozen = await ModPayWeek.findOne({ weekKey }).lean();
  if (frozen) return { frozen: true, ...frozen, _id: undefined };
  // Not frozen yet: compute live for a started paid week (provisional numbers).
  for (let ws = new Date(settings.startWeek).getTime(); ws <= Date.now(); ws += WEEK_MS) {
    if (weekKeyUTC(ws) === weekKey) return { frozen: false, ...(await estimateWeek(ws, settings)) };
  }
  return null;
}

async function saveSettings(body) {
  const dashboardCents = parsePotCents(body.dashboardCents);
  const appealsCents = parsePotCents(body.appealsCents);
  if (dashboardCents == null || appealsCents == null) return [400, { message: 'Enter amounts between $0 and $1,000.' }];
  const campaignId = String(body.campaignId || '').trim();
  if (campaignId && !/^[A-Z0-9]{4,20}$/.test(campaignId)) return [400, { message: 'That does not look like a Tremendous campaign ID.' }];
  const settings = await getSettings();
  const next = potsForWeek(settings.pots, weekStartMs(Date.now()) + WEEK_MS);
  if (next.dashboardCents !== dashboardCents || next.appealsCents !== appealsCents) await setNextPots({ dashboardCents, appealsCents });
  await ModPaySettings.updateOne({ key: 'modpay' }, { $set: { campaignId } });
  return [200, { ok: true }];
}

async function approve(payoutId, admin, mode, confirmation) {
  if (!validId(payoutId)) return [400, { message: 'Invalid payout' }];
  const payout = await ModPayout.findById(payoutId).lean();
  if (!payout) return [404, { message: 'Payout not found' }];
  const cfg = mode === 'live' ? tremendousConfig() : null;
  const settings = await getSettings();

  // A sandbox send moved no money, so it may be sent again for real.
  const sandboxResend = payout.status === 'sent' && payout.sandbox && mode === 'live';
  if (payout.status === 'sent' && !sandboxResend) return [409, { message: 'This payout was already sent.' }];

  const now = Date.now();
  const stale = payout.status === 'sending' && now - new Date(payout.approvedAt).getTime() > STALE_SENDING_MS;
  if (payout.status === 'sending' && !stale) return [409, { message: 'This payout is being sent right now.' }];

  // unknown / stale sending: a live order may exist, so resend the IDENTICAL order.
  const reuse = payout.status === 'unknown' || stale;
  // Never "settle" a possibly-live order in sandbox: that would hide a real payment.
  const keepId = reuse || payout.retrySameId;
  if (keepId && mode !== 'live') return [409, { message: 'This payout may have been sent for real. Check it with the live key.' }];
  // A retry reuses the campaign it first used, so only a new order needs one set now.
  if (mode === 'live' && !reuse && !settings.campaignId) return [400, { message: 'Set the Tremendous campaign in settings first.' }];
  let attempt = payout.attempt || 0;
  let email = payout.email;
  let externalId = payout.externalId;
  let campaignId = payout.campaignId || settings.campaignId;
  if (!reuse) {
    campaignId = settings.campaignId;
    const user = validId(payout.userId) ? await User.findById(payout.userId, { email: 1 }).lean() : null;
    email = String(user?.email || '').trim().toLowerCase();
    if (!email || !EMAIL_RE.test(email)) return [400, { message: 'This mod has no email on their account.' }];
    if (!keepId) {
      attempt += 1;
      externalId = `wgmodpay-${payout._id}-${attempt}`;
    }
  }
  if (!email || !externalId) return [409, { message: 'Missing the original order details. Check Tremendous before retrying.' }];
  if (confirmation !== confirmationFor(payout, email)) return changed;

  // Claim atomically: only one approval can move it out of its current state.
  const claimAt = new Date(Math.max(now, Number(payout.approvedAt || 0) + 1));
  const claimed = await ModPayout.findOneAndUpdate(
    claimFilter(payout),
    {
      $set: {
        status: 'sending', attempt, email, externalId, campaignId, retrySameId: false, error: null, approvedAt: claimAt,
        approvedBy: { accountId: String(admin._id), username: admin.username },
      },
    },
    { new: true },
  ).lean();
  if (!claimed) return changed;

  const result = mode === 'sandbox'
    ? { kind: 'sent', orderId: null, status: 'SANDBOX' }
    : await sendReward({ externalId, cents: payout.cents, email, name: payout.username, campaignId }, cfg);
  let set;
  if (result.kind === 'sent') {
    set = { status: 'sent', sentAt: new Date(), tremendousOrderId: result.orderId, tremendousStatus: result.status, sandbox: mode === 'sandbox', error: null };
  } else if (result.kind === 'failed' && keepId && !result.orderSeen) {
    // Retrying an unclear order: a refusal now does not prove the first one
    // was never created. Stay unknown; only Tremendous's own answer or an
    // admin who checked Tremendous (markFailed) may start a new order.
    set = { status: 'unknown', error: `${result.error}. The first order may exist: check Tremendous for ${externalId}.` };
  } else {
    set = { status: result.kind, error: result.error };
  }
  // A real send always wins. Anything else only updates our own claim.
  const filter = result.kind === 'sent'
    ? { _id: payout._id, status: { $ne: 'sent' } }
    : { _id: payout._id, status: 'sending', attempt, approvedAt: claimAt };
  await ModPayout.updateOne(filter, { $set: set });
  console.log(`[modPay] payout ${payout._id} (${payout.username}, ${payout.month}, ${payout.cents}c, ${externalId}, ${mode}) -> ${set.status}${set.error ? `: ${set.error}` : ''}`);
  return [200, { ok: set.status === 'sent', status: set.status, error: set.error || null }];
}

// Tremendous can hold an order (PENDING APPROVAL) and later cancel it.
async function refresh(payoutId, mode) {
  if (mode !== 'live') return [409, { message: 'Status checks need the live key.' }];
  if (!validId(payoutId)) return [400, { message: 'Invalid payout' }];
  const payout = await ModPayout.findById(payoutId).lean();
  if (!payout || payout.status !== 'sent' || payout.sandbox || !payout.tremendousOrderId) return [409, { message: 'Only a sent order can be checked.' }];
  const r = await getOrderStatus(payout.tremendousOrderId, tremendousConfig());
  if (r.error) return [502, { message: r.error }];
  await ModPayout.updateOne(
    { _id: payout._id, status: 'sent', tremendousOrderId: payout.tremendousOrderId },
    { $set: r.dead ? { status: 'failed', tremendousStatus: r.status, error: `Order ${payout.tremendousOrderId} is ${r.status}` } : { tremendousStatus: r.status } },
  );
  return [200, { ok: true, status: r.dead ? 'failed' : 'sent', tremendousStatus: r.status }];
}

// A missing order may still be in flight. Allow correcting the recipient
// but keep the idempotency key unless Tremendous confirms a dead order.
async function markFailed(payoutId, admin, confirmation) {
  if (!validId(payoutId)) return [400, { message: 'Invalid payout' }];
  const payout = await ModPayout.findById(payoutId).lean();
  const stuck = payout?.status === 'sending' && Date.now() - new Date(payout.approvedAt).getTime() > STALE_SENDING_MS;
  if (!payout || !(payout.status === 'unknown' || stuck)) return [409, { message: 'Only an unclear or stuck payout can be marked failed.' }];
  if (confirmation !== confirmationFor(payout, payout.email)) return changed;
  const cfg = tremendousConfig();
  if (!cfg || !payout.externalId) return [409, { message: 'Checking this order requires its original ID and the live key.' }];
  const order = await getOrderStatus(payout.externalId, cfg);
  if (!order.missing && order.error) return [502, { message: order.error }];
  if (!order.missing && !order.dead) return [409, { message: 'Tremendous already has this order. Retry to recover its status.' }];
  const r = await ModPayout.updateOne(
    claimFilter(payout),
    { $set: { status: 'failed', retrySameId: !!order.missing, error: `Marked failed by ${admin.username} after checking Tremendous` } },
  );
  return r.matchedCount ? [200, { ok: true }] : changed;
}

async function setLink(userId, action, discordUsername) {
  if (!validId(userId)) return [400, { message: 'Invalid user' }];
  if (action === 'confirmLink') {
    // Confirm only the exact name the admin saw: the mod may have changed it since.
    if (typeof discordUsername !== 'string' || !discordUsername) return [400, { message: 'Missing Discord name' }];
    const r = await ModPayProfile.updateOne({ userId, discordUsername }, { $set: { discordConfirmed: true } });
    return r.matchedCount ? [200, { ok: true }] : [409, { message: 'This mod changed their Discord link. Reload and check it again.' }];
  }
  const r = await ModPayProfile.updateOne({ userId }, { $unset: { discordUsername: '', discordId: '' }, $set: { discordConfirmed: false } });
  return r.matchedCount ? [200, { ok: true }] : [404, { message: 'No Discord link for this mod.' }];
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  const { secret, action = 'overview' } = req.body || {};
  if (!secret || typeof secret !== 'string') return res.status(400).json({ message: 'Invalid secret' });
  const user = await User.findOne({ secret }, { _id: 1, username: 1, staff: 1, admin: 1 }).lean();
  if (!isPayAdmin(user)) return res.status(403).json({ message: 'Unauthorized - admin access required' });
  const mode = payMode();
  if (mode === 'off') return res.status(200).json({ enabled: false });

  if (action === 'overview') {
    const month = typeof req.body.month === 'string' && /^\d{4}-\d{2}$/.test(req.body.month) ? req.body.month : null;
    return res.status(200).json(await overview(month, mode));
  }
  if (action === 'week') {
    if (typeof req.body.weekKey !== 'string' || !/^\d{4}-W\d{2}$/.test(req.body.weekKey)) return res.status(400).json({ message: 'Invalid week' });
    const w = await week(req.body.weekKey);
    return w ? res.status(200).json(w) : res.status(404).json({ message: 'Week not found' });
  }
  let result;
  if (action === 'settings') result = await saveSettings(req.body);
  else if (action === 'approve') result = await approve(String(req.body.payoutId || ''), user, mode, req.body.confirmation);
  else if (action === 'refresh') result = await refresh(String(req.body.payoutId || ''), mode);
  else if (action === 'markFailed') result = await markFailed(String(req.body.payoutId || ''), user, req.body.confirmation);
  else if (action === 'confirmLink' || action === 'unlink') result = await setLink(String(req.body.userId || ''), action, req.body.discordUsername);
  else return res.status(400).json({ message: 'Invalid action' });
  return res.status(result[0]).json(result[1]);
}
