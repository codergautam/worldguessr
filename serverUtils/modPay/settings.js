// The single ModPaySettings document: created on first use, edited by admins.
import { randomBytes } from 'crypto';
import { isDeepStrictEqual } from 'node:util';
import ModPaySettings from '../../models/ModPaySettings.js';
import { DEFAULT_POTS, WEEK_MS, potsForWeek, weekStartMs } from './config.js';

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

export function adminSettings(settings, thisWeek) {
  const nextWeek = thisWeek + WEEK_MS;
  return {
    appliesThisWeek: true,
    current: potsForWeek(settings.pots, thisWeek),
    next: potsForWeek(settings.pots, nextWeek),
    nextFrom: new Date(nextWeek).toISOString(),
    campaignId: settings.campaignId || '',
  };
}

/** Apply this week's amounts going forward, replacing any old scheduled change. */
export async function savePaySettings({ dashboardCents, appealsCents, campaignId, previous }, now = Date.now()) {
  const from = new Date(weekStartMs(now));
  const settings = await getSettings(now);
  // The form may have been open across Monday or another admin's save.
  if (!isDeepStrictEqual(previous, adminSettings(settings, from.getTime()))) return false;
  const pots = (settings.pots || []).filter(p => new Date(p.from) < from);
  pots.push({ from, dashboardCents, appealsCents });
  const result = await ModPaySettings.updateOne(
    { key: 'modpay', pots: settings.pots, campaignId: settings.campaignId },
    { $set: { pots, campaignId } },
  );
  return result.matchedCount === 1;
}
