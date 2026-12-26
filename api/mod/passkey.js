import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import User from '../../models/User.js';
import { ModChallenge, ModPasskey, ModSession } from '../../models/ModPasskey.js';
import { createModSession, hasModSession } from '../../serverUtils/modSession.js';
import { matchTotp, newTotpSecret } from '../../serverUtils/totp.js';

/**
 * Optional passkey, security key or authenticator app step for the mod dashboard (staff only)
 *
 * action 'status'          -> { enrolled, verified, hasKey, hasApp }
 * action 'registerOptions' -> start adding a key
 * action 'register'        -> save it, and unlock
 * action 'loginOptions'    -> start unlocking
 * action 'login'           -> check the key, and unlock
 * action 'appSetup'        -> start adding an authenticator app
 * action 'appAdd'          -> save it once its first code is right, and unlock
 * action 'appLogin'        -> check a code, and unlock
 * action 'turnOff'         -> remove every key and app (needs an unlocked dashboard)
 *
 * The first key or app only needs the account login. Every later one needs an
 * unlocked dashboard, so a stolen login cannot add its own.
 */
const CHALLENGE_MS = 5 * 60 * 1000;
const MAX_KEYS = 10;
// A 6-digit code can be guessed, so wrong ones are limited per account.
const MAX_TRIES = 5;
const TRIES_MS = 60 * 60 * 1000;

// Page origin -> the domain its passkeys belong to.
const SITES = { 'https://www.worldguessr.com': 'worldguessr.com' };
if (process.env.NODE_ENV !== 'production') SITES['http://localhost:3000'] = 'localhost';

async function saveChallenge(userId, type, options) {
  const row = await ModChallenge.create({ userId, type, challenge: options.challenge, expiresAt: new Date(Date.now() + CHALLENGE_MS) });
  return { options, challengeId: String(row._id) };
}

const isId = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);

async function takeChallenge(userId, type, id) {
  if (!isId(id)) return null;
  const row = await ModChallenge.findOneAndDelete({ _id: id, userId, type, expiresAt: { $gt: new Date() } });
  return row?.challenge || null;
}

async function addRow(res, user, rows, row) {
  const userId = String(user._id);
  try {
    await ModPasskey.create({ userId, slot: rows.length ? rows.at(-1).slot + 1 : 0, ...row });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ message: 'Something was already added. Reload the page.' });
    throw error;
  }
  console.log(`[modPasskey] ${user.username} (${userId}) added ${row.type} ${rows.length + 1}`);
  return res.status(200).json({ token: await createModSession(userId) });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  const { secret, action, challengeId, response, code } = req.body || {};
  if (!secret || typeof secret !== 'string') return res.status(400).json({ message: 'Invalid secret' });

  const user = await User.findOne({ secret }, { _id: 1, username: 1, staff: 1 }).lean();
  if (!user?.staff) return res.status(403).json({ message: 'Unauthorized - staff access required' });

  const origin = req.headers.origin;
  const rpID = Object.hasOwn(SITES, origin ?? '') ? SITES[origin] : null;
  if (!rpID) return res.status(403).json({ message: 'Open the dashboard on www.worldguessr.com' });

  const userId = String(user._id);
  const rows = await ModPasskey.find({ userId }).sort({ slot: 1 }).lean();
  const app = rows.find(r => r.type === 'app');
  const keys = rows.filter(r => r !== app);
  const verified = await hasModSession(req, userId);
  const known = keys.map(k => ({ id: k.credentialId, transports: k.transports }));

  if (action === 'status') return res.status(200).json({ enrolled: rows.length > 0, verified: verified || !rows.length, hasKey: keys.length > 0, hasApp: !!app });

  if (action === 'turnOff') {
    if (rows.length && !verified) return res.status(401).json({ code: 'PASSKEY_REQUIRED', message: 'Unlock the dashboard first' });
    await ModPasskey.deleteMany({ userId });
    await ModSession.deleteMany({ userId });
    console.log(`[modPasskey] ${user.username} (${userId}) turned 2FA off`);
    return res.status(200).json({ ok: true });
  }

  if (['registerOptions', 'register', 'appSetup', 'appAdd'].includes(action)) {
    if (rows.length && !verified) return res.status(401).json({ code: 'PASSKEY_REQUIRED', message: 'Unlock the dashboard first' });
    if (keys.length >= MAX_KEYS) return res.status(400).json({ message: `You can have at most ${MAX_KEYS} keys` });
  }

  if (action === 'registerOptions') {
    const options = await generateRegistrationOptions({
      rpName: 'WorldGuessr Mod', rpID,
      userName: user.username || 'mod', userID: new TextEncoder().encode(userId),
      excludeCredentials: known,
      // Asking for more than this fails on a touch-only security key with no
      // PIN. Login always lists the user's keys, so none has to be discoverable.
      authenticatorSelection: { residentKey: 'discouraged', userVerification: 'preferred' },
    });
    return res.status(200).json(await saveChallenge(userId, 'register', options));
  }

  if (action === 'loginOptions') {
    if (!keys.length) return res.status(400).json({ message: 'No key set up yet' });
    const options = await generateAuthenticationOptions({ rpID, allowCredentials: known, userVerification: 'preferred' });
    return res.status(200).json(await saveChallenge(userId, 'login', options));
  }

  if (action === 'appSetup' || action === 'appAdd') {
    if (app) return res.status(400).json({ message: 'You already have an authenticator app' });
  }

  if (action === 'appSetup') {
    const totpSecret = newTotpSecret();
    const { challengeId: id } = await saveChallenge(userId, 'app', { challenge: totpSecret });
    const label = encodeURIComponent(`WorldGuessr Mod:${user.username || 'mod'}`);
    return res.status(200).json({ challengeId: id, secret: totpSecret, uri: `otpauth://totp/${label}?secret=${totpSecret}&issuer=WorldGuessr%20Mod` });
  }

  if (action === 'appAdd') {
    // Kept until a code is right, so a typo does not mean scanning again.
    const row = isId(challengeId) && await ModChallenge.findOne({ _id: challengeId, userId, type: 'app', expiresAt: { $gt: new Date() } }).lean();
    if (!row) return res.status(400).json({ message: 'That took too long. Start again.' });
    const step = matchTotp(row.challenge, code);
    if (step === null) return res.status(400).json({ message: 'Wrong code. Try the next one.' });
    await ModChallenge.deleteOne({ _id: row._id });
    return addRow(res, user, rows, { type: 'app', credentialId: `app:${userId}`, totpSecret: row.challenge, counter: step });
  }

  if (action === 'appLogin') {
    if (!app) return res.status(400).json({ message: 'No authenticator app set up yet' });
    const now = new Date();
    await ModPasskey.updateOne({ _id: app._id, triesResetAt: { $lte: now } }, { $set: { tries: 0, triesResetAt: new Date(now.getTime() + TRIES_MS) } });
    // Counted before the check, so parallel guesses cannot slip past the limit.
    const counted = await ModPasskey.updateOne({ _id: app._id, tries: { $lt: MAX_TRIES } }, { $inc: { tries: 1 } });
    if (!counted.modifiedCount) {
      console.warn(`[modPasskey] ${user.username} (${userId}) locked out of authenticator codes`);
      return res.status(429).json({ message: 'Too many wrong codes. Try again in an hour, or use a passkey.' });
    }
    const step = matchTotp(app.totpSecret, code);
    const used = step !== null && await ModPasskey.updateOne({ _id: app._id, counter: { $lt: step } }, { $set: { counter: step, tries: 0 } });
    if (!used?.modifiedCount) return res.status(400).json({ message: 'Wrong or already used code. Try the next one.' });
    return res.status(200).json({ token: await createModSession(userId) });
  }

  if (action !== 'register' && action !== 'login') return res.status(400).json({ message: 'Invalid action' });

  const expectedChallenge = await takeChallenge(userId, action, challengeId);
  if (!expectedChallenge) return res.status(400).json({ message: 'That took too long. Try again.' });
  const expected = { response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false };

  if (action === 'register') {
    const result = await verifyRegistrationResponse(expected).catch(() => null);
    if (!result?.verified) return res.status(400).json({ message: 'That key could not be verified' });
    const { credential } = result.registrationInfo;
    return addRow(res, user, rows, {
      type: 'passkey',
      credentialId: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter, transports: credential.transports || [],
    });
  }

  const key = keys.find(k => k.credentialId === response?.id);
  if (!key) return res.status(400).json({ message: 'That key is not set up for this account' });
  const result = await verifyAuthenticationResponse({
    ...expected,
    credential: { id: key.credentialId, publicKey: new Uint8Array(Buffer.from(key.publicKey, 'base64url')), counter: key.counter, transports: key.transports },
  }).catch(() => null);
  if (!result?.verified) return res.status(400).json({ message: 'That key could not be verified' });
  await ModPasskey.updateOne({ _id: key._id }, { $set: { counter: result.authenticationInfo.newCounter } });
  return res.status(200).json({ token: await createModSession(userId) });
}
