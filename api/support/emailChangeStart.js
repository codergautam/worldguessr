import crypto from 'crypto';
import User from '../../models/User.js';
import SupportRequest from '../../models/SupportRequest.js';
import { normalizeEmail } from '../../serverUtils/bannedIdentities.js';
import { isValidEmailSyntax, canonicalEmail } from '../../serverUtils/emailDomains.js';
import { emailTakenBy, emailBlocked, applyRequest } from '../../serverUtils/support/apply.js';
import { sendSupportMail } from '../../serverUtils/support/mail.js';
import { hashLoginCode } from '../../serverUtils/loginCodeHash.js';
import {
  requireSupportKey, str, isObjectId, ownsAccount, requesterOf, maskEmail, logSupportAction,
} from '../../serverUtils/support/auth.js';

/**
 * POST /api/support/emailChangeStart  (header x-support-key)
 * Body: { accountId, newEmail, rawHeaders, canReachCurrentEmail?, note? }
 *   rawHeaders: the support email's header block. canReachCurrentEmail: the
 *   player can still open the address on the account.
 *
 * Moves an account to a new address, with as few steps as the proof allows:
 *  1. Email signed by the account's CURRENT address: applied now. Both
 *     addresses get a notice.                                  -> 'applied'
 *  2. The player can still open the current address: one code goes THERE;
 *     a right code (emailChangeConfirm) applies the change.    -> 'code_sent'
 *  3. Current address lost, email signed by the NEW address: the new inbox
 *     is proven, so no code; a staff member approves.          -> 'awaiting_approval'
 *  4. Anything else: one code to the new address; after the player replies
 *     with it, a staff member approves.                        -> 'code_sent'
 * "Signed" means verifySender proved the From line; a bare From proves nothing.
 * CrazyGames-only accounts (no address) are refused with crazyGamesAccount.
 *
 * Moving the address also moves Google sign-in: Google logins find accounts
 * by email, so afterwards the player signs in with the new address.
 */
const CODE_TTL_MS = 48 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PER_DAY = 3;
const HOUR_MS = 60 * 60 * 1000;
const MAX_CODE_MAILS_PER_HOUR = 30;

export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const body = req.body || {};
  const accountId = str(body.accountId, 24);
  const newEmail = normalizeEmail(str(body.newEmail, 320));
  const note = str(body.note, 1000);
  if (!isObjectId(accountId)) return res.status(400).json({ error: 'Invalid accountId' });
  if (!newEmail || !isValidEmailSyntax(newEmail)) return res.status(400).json({ error: 'invalidEmail' });
  const requester = requesterOf(body);

  const user = await User.findById(accountId).select('_id username email crazyGamesId').lean();
  if (!user) return res.status(404).json({ error: 'Account not found' });
  // Out of scope for now: a CrazyGames-only account has no address that could
  // prove ownership, so staff could not verify such a request. A person handles it.
  if (!user.email && user.crazyGamesId) return res.status(409).json({ error: 'crazyGamesAccount' });
  if (user.email && normalizeEmail(user.email) === newEmail) return res.status(400).json({ error: 'sameEmail' });

  // Two accounts on one address would make sign-in pick one at random. The
  // other account is never named: the agent must not learn who owns an address.
  if (await emailTakenBy(newEmail, user._id)) return res.status(409).json({ error: 'emailInUse' });
  if (await emailBlocked(newEmail)) return res.status(403).json({ error: 'emailBlocked' });

  const verifiedOwner = requester.verified && ownsAccount(user, requester.email);
  const verifiedNew = requester.verified && canonicalEmail(requester.email) === canonicalEmail(newEmail);
  const newCanonical = canonicalEmail(newEmail);
  const codeToCurrent = !verifiedOwner && body.canReachCurrentEmail === true && !!user.email;

  // Caps on requests MADE (any status), so nobody can keep mailing codes to
  // one inbox (Gmail dot/plus spellings count as one) or keep queueing
  // requests against an account. The verified owner is never capped, so
  // strangers cannot use up the owner's own changes. The global hourly cap
  // bounds how much code mail the API can send at all.
  if (!verifiedOwner) {
    const since = new Date(Date.now() - DAY_MS);
    const [forAccount, forAddress, codesLastHour] = await Promise.all([
      SupportRequest.countDocuments({ kind: 'emailChange', accountId, mode: 'recovery', createdAt: { $gte: since } }),
      SupportRequest.countDocuments({ kind: 'emailChange', newCanonical, createdAt: { $gte: since } }),
      SupportRequest.countDocuments({ kind: 'emailChange', codeExpiresAt: { $ne: null }, createdAt: { $gte: new Date(Date.now() - HOUR_MS) } }),
    ]);
    if (forAccount >= MAX_PER_DAY || forAddress >= MAX_PER_DAY) return res.status(429).json({ error: 'tooManyRequests' });
    if ((codeToCurrent || !verifiedNew) && codesLastHour >= MAX_CODE_MAILS_PER_HOUR) return res.status(429).json({ error: 'tooManyRequests' });
  }

  const request = new SupportRequest({
    kind: 'emailChange', accountId, newEmail, newCanonical, note,
    emailAtStart: normalizeEmail(user.email) || null,
    requesterEmail: requester.email, requesterVerified: requester.verified,
    mode: verifiedOwner ? 'self' : 'recovery',
    status: verifiedOwner ? 'applying' : verifiedNew && !codeToCurrent ? 'awaiting_approval' : 'code_sent',
  });
  const id = String(request._id);
  const name = user.username || 'your account';

  if (verifiedOwner) {
    request.verifiedAt = new Date();
    const result = await applyRequest(request);
    if (!result.ok) {
      await logSupportAction({ tool: 'emailChangeStart', accountId, requesterEmail: requester.email, detail: { requestId: id, error: result.error } });
      return res.status(409).json({ error: result.error });
    }
    await logSupportAction({ tool: 'emailChangeStart', accountId, requesterEmail: requester.email, detail: { requestId: id, applied: true, newEmail: maskEmail(newEmail) } });
    return res.status(200).json({ success: true, requestId: id, status: 'applied' });
  }

  let codeSentTo = null;
  if (codeToCurrent || !verifiedNew) {
    const code = String(crypto.randomInt(100000, 1000000));
    const to = codeToCurrent ? user.email : newEmail;
    request.codeTo = codeToCurrent ? 'current' : 'new';
    request.codeHash = hashLoginCode(id, code);
    request.codeExpiresAt = new Date(Date.now() + CODE_TTL_MS);
    const sent = await sendSupportMail({
      to,
      subject: `${code} is your WorldGuessr email change code`,
      text: [
        ...(codeToCurrent ? [
          `Someone asked WorldGuessr support to move your account "${name}" to ${newEmail}.`,
          '',
          `If that was you, reply to your support email with this code: ${code}`,
          'Never give this code to anyone else. Whoever has it can take your account.',
        ] : [
          `Someone asked WorldGuessr support to move the account "${name}" to this email address.`,
          '',
          `If that was you, reply to your support email with this code: ${code}`,
        ]),
        '',
        'The code works for 48 hours. If you did not ask for this, ignore this email and nothing will change.',
        '',
        'The WorldGuessr Support Team',
      ].join('\n'),
    });
    if (!sent.ok) return res.status(502).json({ error: 'mailFailed' });
    codeSentTo = maskEmail(to);
  } else {
    request.verifiedAt = new Date();
  }
  await request.save();

  await logSupportAction({
    tool: 'emailChangeStart', accountId, requesterEmail: requester.email,
    detail: { requestId: id, status: request.status, verified: requester.verified, reason: requester.reason, newEmail: maskEmail(newEmail) },
  });
  return res.status(200).json({ success: true, requestId: id, status: request.status, codeSentTo });
}
