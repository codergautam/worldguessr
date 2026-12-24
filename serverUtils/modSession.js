import { createHash, randomBytes } from 'crypto';
import User from '../models/User.js';
import { ModSession } from '../models/ModPasskey.js';

const SESSION_MS = 12 * 60 * 60 * 1000;
// passkey is how a session is made. appealCredits is the Discord bot, which has its own key.
const OPEN_PATHS = new Set(['/passkey', '/appealCredits']);

const hash = token => createHash('sha256').update(token).digest('hex');

export async function createModSession(userId) {
  const token = randomBytes(32).toString('base64url');
  await ModSession.create({ tokenHash: hash(token), userId: String(userId), expiresAt: new Date(Date.now() + SESSION_MS) });
  return token;
}

export async function hasModSession(req, userId) {
  const token = req.headers['x-mod-session'];
  if (!token || typeof token !== 'string') return false;
  // expiresAt is checked here too: Mongo's TTL cleanup runs up to a minute late.
  return !!(await ModSession.findOne({ tokenHash: hash(token), userId: String(userId), expiresAt: { $gt: new Date() } }).lean());
}

/** Sits in front of every /api/mod route (server.js), so a new one is covered by default. */
export async function requireModSession(req, res, next) {
  if (OPEN_PATHS.has(req.path)) return next();
  try {
    const secret = req.body?.secret;
    const user = secret && typeof secret === 'string' ? await User.findOne({ secret }, { _id: 1, staff: 1 }).lean() : null;
    if (!user?.staff) return res.status(403).json({ message: 'Unauthorized - staff access required' });
    if (!(await hasModSession(req, user._id))) {
      return res.status(401).json({ code: 'PASSKEY_REQUIRED', message: 'Unlock the dashboard with your passkey or security key' });
    }
  } catch (error) {
    console.error('[modSession] check failed:', error?.message || error);
    return res.status(500).json({ message: 'Server error' });
  }
  return next();
}
