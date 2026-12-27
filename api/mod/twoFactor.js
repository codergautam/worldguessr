import User from '../../models/User.js';
import { ModAuthenticator, ModChallenge, ModSession } from '../../models/ModAuthenticator.js';
import { createModSession, hasModSession } from '../../serverUtils/modSession.js';
import { matchTotp, newTotpSecret } from '../../serverUtils/totp.js';

const CHALLENGE_MS = 5 * 60 * 1000;
const MAX_TRIES = 5;
const TRIES_MS = 60 * 60 * 1000;

const ORIGINS = new Set(['https://www.worldguessr.com']);
if (process.env.NODE_ENV !== 'production') ORIGINS.add('http://localhost:3000');

const isId = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  const { secret, action, challengeId, code } = req.body || {};
  if (!secret || typeof secret !== 'string') return res.status(400).json({ message: 'Invalid secret' });

  const user = await User.findOne({ secret }, { _id: 1, username: 1, staff: 1 }).lean();
  if (!user?.staff) return res.status(403).json({ message: 'Unauthorized - staff access required' });
  if (!ORIGINS.has(req.headers.origin)) return res.status(403).json({ message: 'Open the dashboard on www.worldguessr.com' });

  const userId = String(user._id);
  const app = await ModAuthenticator.findOne({ userId, type: 'app' }).lean();

  if (action === 'status') {
    return res.status(200).json({ enrolled: !!app, verified: !app || await hasModSession(req, userId, app._id) });
  }

  if (action === 'turnOff' || action === 'appSetup' || action === 'appAdd') {
    if (app && !(await hasModSession(req, userId, app._id))) {
      return res.status(401).json({ code: 'AUTHENTICATOR_REQUIRED', message: 'Unlock the dashboard first' });
    }
    if (action === 'turnOff') {
      if (app) {
        await ModAuthenticator.deleteOne({ _id: app._id });
        await ModSession.deleteMany({ userId });
        console.log(`[mod2FA] ${user.username} (${userId}) turned 2FA off`);
      }
      return res.status(200).json({ ok: true });
    }
    if (app) return res.status(400).json({ message: 'You already have an authenticator app' });
  }

  if (action === 'appSetup') {
    const totpSecret = newTotpSecret();
    const row = await ModChallenge.create({ userId, type: 'app', challenge: totpSecret, expiresAt: new Date(Date.now() + CHALLENGE_MS) });
    const label = encodeURIComponent(`WorldGuessr Mod:${user.username || 'mod'}`);
    return res.status(200).json({ challengeId: String(row._id), secret: totpSecret, uri: `otpauth://totp/${label}?secret=${totpSecret}&issuer=WorldGuessr%20Mod` });
  }

  if (action === 'appAdd') {
    // Kept until a code is right, so a typo does not mean scanning again.
    const row = isId(challengeId) && await ModChallenge.findOne({ _id: challengeId, userId, type: 'app', expiresAt: { $gt: new Date() } }).lean();
    if (!row) return res.status(400).json({ message: 'That took too long. Start again.' });
    const step = matchTotp(row.challenge, code);
    if (step === null) return res.status(400).json({ message: 'Wrong code. Try the next one.' });
    await ModChallenge.deleteOne({ _id: row._id });
    let added;
    try {
      added = await ModAuthenticator.create({ userId, type: 'app', slot: -1, credentialId: `app:${userId}`, totpSecret: row.challenge, counter: step });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ message: 'An authenticator app was already added. Reload the page.' });
      throw error;
    }
    console.log(`[mod2FA] ${user.username} (${userId}) added an authenticator app`);
    return res.status(200).json({ token: await createModSession(userId, added._id) });
  }

  if (action === 'appLogin') {
    if (!app) return res.status(400).json({ message: 'No authenticator app set up yet' });
    const now = new Date();
    await ModAuthenticator.updateOne({ _id: app._id, triesResetAt: { $lte: now } }, { $set: { tries: 0, triesResetAt: new Date(now.getTime() + TRIES_MS) } });
    // Counted before the check, so parallel guesses cannot slip past the limit.
    const counted = await ModAuthenticator.updateOne({ _id: app._id, tries: { $lt: MAX_TRIES } }, { $inc: { tries: 1 } });
    if (!counted.modifiedCount) {
      console.warn(`[mod2FA] ${user.username} (${userId}) locked out of authenticator codes`);
      return res.status(429).json({ message: 'Too many wrong codes. Try again in an hour.' });
    }
    const step = matchTotp(app.totpSecret, code);
    const used = step !== null && await ModAuthenticator.updateOne({ _id: app._id, counter: { $lt: step } }, { $set: { counter: step, tries: 0 } });
    if (!used?.modifiedCount) return res.status(400).json({ message: 'Wrong or already used code. Try the next one.' });
    return res.status(200).json({ token: await createModSession(userId, app._id) });
  }

  return res.status(400).json({ message: 'Invalid action' });
}
