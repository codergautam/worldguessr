import { createHash, randomBytes } from 'crypto';
import User from '../models/User.js';
import { ModAuthenticator, ModSession } from '../models/ModAuthenticator.js';

const DAY_MS = 24 * 60 * 60 * 1000;
// Counted from the last use, so a mod who keeps coming back stays unlocked until they sign out.
const SESSION_MS = 30 * DAY_MS;
// twoFactor is how a session is made. appealCredits is the Discord bot, which has its own key.
const OPEN_PATHS = new Set(['/twoFactor', '/appealCredits']);

const hash = token => createHash('sha256').update(token).digest('hex');

export async function createModSession(userId, appId) {
  const token = randomBytes(32).toString('base64url');
  await ModSession.create({ tokenHash: hash(token), userId: String(userId), appId: String(appId), expiresAt: new Date(Date.now() + SESSION_MS) });
  return token;
}

export async function hasModSession(req, userId, appId) {
  const token = req.headers['x-mod-session'];
  if (!token || typeof token !== 'string') return false;
  // expiresAt is checked here too: Mongo's TTL cleanup runs up to a minute late.
  const session = await ModSession.findOne({ tokenHash: hash(token), userId: String(userId), appId: String(appId), expiresAt: { $gt: new Date() } }).lean();
  if (!session) return false;
  // Renewed at most once a day, not on every request.
  const expiresAt = new Date(Date.now() + SESSION_MS);
  if (expiresAt - session.expiresAt > DAY_MS) await ModSession.updateOne({ tokenHash: session.tokenHash }, { $set: { expiresAt } });
  return true;
}

/**
 * Sits in front of every /api/mod route (server.js), so a new one is covered by default.
 * 2FA is optional: only a mod who has set it up needs an unlocked session.
 */
export async function requireModSession(req, res, next) {
  if (OPEN_PATHS.has(req.path)) return next();
  try {
    const secret = req.body?.secret;
    const user = secret && typeof secret === 'string' ? await User.findOne({ secret }, { _id: 1, staff: 1 }).lean() : null;
    if (!user?.staff) return res.status(403).json({ message: 'Unauthorized - staff access required' });
    const app = await ModAuthenticator.exists({ userId: String(user._id), type: 'app' });
    if (app && !(await hasModSession(req, user._id, app._id))) {
      return res.status(401).json({ code: 'AUTHENTICATOR_REQUIRED', message: 'Unlock the dashboard first' });
    }
  } catch (error) {
    console.error('[modSession] check failed:', error?.message || error);
    return res.status(500).json({ message: 'Server error' });
  }
  return next();
}
