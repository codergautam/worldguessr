// The single ModPaySettings document: created on first use, edited by admins.
import { randomBytes } from 'crypto';
import ModPaySettings from '../../models/ModPaySettings.js';
import { DEFAULT_POTS, WEEK_MS, weekStartMs } from './config.js';

const MAX_POT_CENTS = 100000; // $1,000 a week per pot: a typo guard, not a policy

/** Load the settings, creating them on first use (first paid week = this week). */
export async function getSettings(now = Date.now()) {
  const start = new Date(weekStartMs(now));
  await ModPaySettings.updateOne(
    { key: 'modpay' },
    { $setOnInsert: { key: 'modpay', startWeek: start, pots: [{ from: start, ...DEFAULT_POTS }], campaignId: '', botKey: randomBytes(24).toString('hex') } },
    { upsert: true },
  ).catch(e => { if (e?.code !== 11000) throw e; }); // two first calls at once: one wins
  return ModPaySettings.findOne({ key: 'modpay' }).lean();
}

/** Validate a pot amount from the admin page. */
export function parsePotCents(v) {
  // A real number only: Number(null) and Number('') are 0, which would
  // silently zero a pot when the form sends garbage.
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_POT_CENTS ? v : null;
}

/**
 * New weekly pots take effect next Monday, so the week already running (and
 * every frozen week) keeps the amounts it started with.
 */
export async function setNextPots({ dashboardCents, appealsCents }, now = Date.now()) {
  const from = new Date(weekStartMs(now) + WEEK_MS);
  const settings = await getSettings(now);
  const pots = (settings.pots || []).filter(p => new Date(p.from) < from);
  pots.push({ from, dashboardCents, appealsCents });
  await ModPaySettings.updateOne({ key: 'modpay' }, { $set: { pots } });
  return from;
}
