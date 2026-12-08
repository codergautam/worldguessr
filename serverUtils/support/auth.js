import { timingSafeEqual } from 'crypto';
import mongoose from 'mongoose';
import User from '../../models/User.js';
import SupportAction from '../../models/SupportAction.js';
import { canonicalEmail } from '../emailDomains.js';
import { verifySender } from './verifySender.js';

/**
 * Shared plumbing for the support agent API (api/support/*).
 *
 * The agent authenticates with the `x-support-key` header, compared in
 * constant time against SUPPORT_AGENT_KEY. With the env var unset the whole
 * API answers 503, so it is off unless deliberately turned on. Approvals
 * (api/support/decide.js) never accept this key: they need a staff user's
 * session secret, so the agent alone can never finish a recovery-mode email
 * change or a login move.
 */

function keyMatches(given, expected) {
  if (typeof given !== 'string' || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Returns true when the request may go on; otherwise it has already answered. */
export function requireSupportKey(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return false;
  }
  const expected = process.env.SUPPORT_AGENT_KEY;
  if (!expected) {
    res.status(503).json({ error: 'Support API is disabled' });
    return false;
  }
  if (!keyMatches(req.headers?.['x-support-key'], expected)) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }
  return true;
}

/** Staff check for approvals. Resolves to the staff user, or answers and resolves null. */
export async function requireStaff(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return null;
  }
  const { secret } = req.body || {};
  if (!secret || typeof secret !== 'string') {
    res.status(400).json({ error: 'Invalid secret' });
    return null;
  }
  const user = await User.findOne({ secret }).select('_id username staff').lean();
  if (!user || !user.staff) {
    res.status(403).json({ error: 'Unauthorized' });
    return null;
  }
  return user;
}

/** A string body field, trimmed, or null. Rejects objects (NoSQL injection). */
export function str(value, max = 500) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return v ? v.slice(0, max) : null;
}

export function isObjectId(id) {
  return typeof id === 'string' && id.length === 24 && mongoose.Types.ObjectId.isValid(id);
}

/**
 * Who sent the support email: { email, verified }. Proof comes only from
 * body.rawHeaders, the email's raw header block as the mailbox stores it
 * (serverUtils/support/verifySender.js). Without it nobody is verified.
 */
export function requesterOf(body) {
  const raw = typeof body?.rawHeaders === 'string' ? body.rawHeaders.slice(0, 64 * 1024) : '';
  return verifySender(raw);
}

/** True when `requesterEmail` is the account's own address (plus-tags and Gmail dots ignored). */
export function ownsAccount(user, requesterEmail) {
  if (!user?.email || !requesterEmail) return false;
  const a = canonicalEmail(user.email);
  const b = canonicalEmail(requesterEmail);
  return !!a && a === b;
}

/** "d***@gmail.com": enough for a player to recognise, not enough to leak. */
export function maskEmail(email) {
  if (typeof email !== 'string' || !email.includes('@')) return null;
  const [local, domain] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

export async function logSupportAction({ tool, accountId = null, requesterEmail = null, detail = null, actor = 'agent' }) {
  try {
    await SupportAction.create({ tool, accountId, requesterEmail, detail, actor });
  } catch (e) {
    console.error('[support] audit log write failed:', e?.message);
  }
}
