import { createHash, timingSafeEqual } from 'crypto';
import AppealTicket from '../../models/AppealTicket.js';
import ModPayProfile from '../../models/ModPayProfile.js';
import { payMode } from '../../serverUtils/modPay/config.js';
import { getSettings } from '../../serverUtils/modPay/settings.js';

/**
 * Appeal Credits ingest (Discord bot -> game API)
 *
 * The bot posts each judged ban-appeal ticket once: the outcome and up to 3
 * staff who did significant work, splitting the ticket equally. Auth is the
 * bot key from the mod pay settings (the bot reads it through its read-only
 * DB access) in the x-mod-pay-key header. Tickets are write-once: a repeat
 * post returns ok without changing anything.
 */
const OUTCOMES = new Set(['accepted', 'denied', 'unresolved', 'not_appeal', 'no_staff']);
const PAYING_OUTCOMES = new Set(['accepted', 'denied']);
const SNOWFLAKE = /^\d{5,25}$/;

function keyMatches(given, expected) {
  const a = createHash('sha256').update(String(given || '')).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export function parseTicket(body) {
  const { ticketId, wgUsername, outcome, note, judgedAt, credits } = body || {};
  if (typeof ticketId !== 'string' || !SNOWFLAKE.test(ticketId)) return { error: 'Invalid ticketId' };
  if (!OUTCOMES.has(outcome)) return { error: 'Invalid outcome' };
  if (!Array.isArray(credits) || credits.length > 3) return { error: 'credits must be an array of at most 3' };
  if (!PAYING_OUTCOMES.has(outcome) && credits.length) return { error: `A ${outcome} ticket cannot credit anyone` };
  const judged = judgedAt == null ? null : new Date(judgedAt);
  if (judged && !Number.isFinite(judged.getTime())) return { error: 'Invalid judgedAt' };

  const n = credits.length;
  const seen = new Set();
  const parsed = [];
  for (const c of credits) {
    if (typeof c?.discordId !== 'string' || !SNOWFLAKE.test(c.discordId)) return { error: 'Invalid discordId' };
    if (seen.has(c.discordId)) return { error: 'Duplicate discordId' };
    seen.add(c.discordId);
    // Equal split only: every share must be exactly 1/n of the ticket.
    if (typeof c.share !== 'number' || Math.abs(c.share - 1 / n) > 1e-6) return { error: 'Shares must split the ticket equally' };
    parsed.push({ discordId: c.discordId, discordUsername: String(c.discordUsername || '').slice(0, 40).toLowerCase(), sixths: 6 / n });
  }
  return {
    ticket: {
      ticketId,
      wgUsername: String(wgUsername || '').slice(0, 40),
      outcome,
      note: String(note || '').slice(0, 1000),
      judgedAt: judged,
      credits: parsed,
    },
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  // Off: 503 so the bot keeps the ticket and retries once mod pay is on.
  if (payMode() === 'off') return res.status(503).json({ message: 'Mod pay is off' });
  const { botKey } = await getSettings();
  if (!keyMatches(req.headers?.['x-mod-pay-key'], botKey)) return res.status(401).json({ message: 'Invalid key' });

  const { ticket, error } = parseTicket(req.body);
  if (error) return res.status(400).json({ message: error });

  try {
    await AppealTicket.create({ ...ticket, receivedAt: new Date() });
  } catch (e) {
    if (e?.code === 11000) return res.status(200).json({ ok: true, duplicate: true });
    throw e;
  }

  // Pin each confirmed mod's Discord id the first time their username shows
  // up, so a later Discord rename keeps paying the same mod.
  for (const c of ticket.credits) {
    if (!c.discordUsername) continue;
    try {
      await ModPayProfile.updateOne(
        { discordUsername: c.discordUsername, discordConfirmed: true, discordId: { $exists: false } },
        { $set: { discordId: c.discordId } },
      );
    } catch (e) {
      if (e?.code !== 11000) console.error('[modPay] discord pin failed:', e?.message);
    }
  }
  return res.status(200).json({ ok: true });
}
