import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import User from '../../models/User.js';
import { ModChallenge, ModPasskey } from '../../models/ModPasskey.js';
import { createModSession, hasModSession } from '../../serverUtils/modSession.js';

/**
 * Passkey / security key step for the mod dashboard (staff only)
 *
 * action 'status'          -> { enrolled, verified }
 * action 'registerOptions' -> start adding a key
 * action 'register'        -> save it, and unlock
 * action 'loginOptions'    -> start unlocking
 * action 'login'           -> check the key, and unlock
 *
 * The first key only needs the account login. Every later one needs an
 * unlocked dashboard, so a stolen login cannot add its own key.
 */
const CHALLENGE_MS = 5 * 60 * 1000;
const MAX_KEYS = 10;

// Page origin -> the domain its passkeys belong to.
const SITES = { 'https://www.worldguessr.com': 'worldguessr.com' };
if (process.env.NODE_ENV !== 'production') SITES['http://localhost:3000'] = 'localhost';

async function saveChallenge(userId, type, options) {
  const row = await ModChallenge.create({ userId, type, challenge: options.challenge, expiresAt: new Date(Date.now() + CHALLENGE_MS) });
  return { options, challengeId: String(row._id) };
}

async function takeChallenge(userId, type, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) return null;
  const row = await ModChallenge.findOneAndDelete({ _id: id, userId, type, expiresAt: { $gt: new Date() } });
  return row?.challenge || null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  const { secret, action, challengeId, response } = req.body || {};
  if (!secret || typeof secret !== 'string') return res.status(400).json({ message: 'Invalid secret' });

  const user = await User.findOne({ secret }, { _id: 1, username: 1, staff: 1 }).lean();
  if (!user?.staff) return res.status(403).json({ message: 'Unauthorized - staff access required' });

  const origin = req.headers.origin;
  const rpID = Object.hasOwn(SITES, origin ?? '') ? SITES[origin] : null;
  if (!rpID) return res.status(403).json({ message: 'Open the dashboard on www.worldguessr.com' });

  const userId = String(user._id);
  const keys = await ModPasskey.find({ userId }).sort({ slot: 1 }).lean();
  const verified = await hasModSession(req, userId);
  const known = keys.map(k => ({ id: k.credentialId, transports: k.transports }));

  if (action === 'status') return res.status(200).json({ enrolled: keys.length > 0, verified });

  if (action === 'registerOptions' || action === 'register') {
    if (keys.length && !verified) return res.status(401).json({ code: 'PASSKEY_REQUIRED', message: 'Unlock with an existing key first' });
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

  if (action !== 'register' && action !== 'login') return res.status(400).json({ message: 'Invalid action' });

  const expectedChallenge = await takeChallenge(userId, action, challengeId);
  if (!expectedChallenge) return res.status(400).json({ message: 'That took too long. Try again.' });
  const expected = { response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false };

  if (action === 'register') {
    const result = await verifyRegistrationResponse(expected).catch(() => null);
    if (!result?.verified) return res.status(400).json({ message: 'That key could not be verified' });
    const { credential } = result.registrationInfo;
    try {
      await ModPasskey.create({
        userId, slot: keys.length ? keys.at(-1).slot + 1 : 0,
        credentialId: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter, transports: credential.transports || [],
      });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ message: 'A key was already added. Reload the page.' });
      throw error;
    }
    console.log(`[modPasskey] ${user.username} (${userId}) added key ${keys.length + 1}`);
    return res.status(200).json({ token: await createModSession(userId) });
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
