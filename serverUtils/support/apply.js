import { randomUUID } from 'crypto';
import cachegoose from 'recachegoose';
import User from '../../models/User.js';
import SupportRequest from '../../models/SupportRequest.js';
import { syncedClearCache } from '../cacheBus.js';
import { findUserByEmail } from '../findUserByEmail.js';
import { canonicalEmail } from '../emailDomains.js';
import { findBannedIdentity, normalizeEmail } from '../bannedIdentities.js';
import { sendSupportMail } from './mail.js';
import { maskEmail } from './auth.js';

/**
 * Applies a verified/approved SupportRequest. Every precondition is checked
 * again here, at apply time, because a request can sit for days between the
 * proof step, the approval and the write.
 * Errors never name another account: the agent must not learn who owns an address.
 *
 * A 'recovery' change hands an account to someone the owner check could not
 * confirm, so it also signs the account out everywhere (new session secret)
 * and tells the previous address.
 */

/** Another account already signs in with this address (exact, case-folded or canonical). */
export async function emailTakenBy(email, exceptAccountId) {
  for (const candidate of [email, canonicalEmail(email)]) {
    if (!candidate) continue;
    const other = await findUserByEmail(candidate, { select: '_id', lean: true });
    if (other && String(other._id) !== String(exceptAccountId)) return other;
  }
  return null;
}

/** A blocklisted (perm-banned or deleted-while-banned) identity, typed or canonical form. */
export async function emailBlocked(email) {
  for (const candidate of new Set([email, canonicalEmail(email)])) {
    if (candidate && await findBannedIdentity({ email: candidate })) return true;
  }
  return false;
}

/**
 * Atomically moves a request from one status to 'applying' so two calls
 * (two staff clicks) can never both apply it. Resolves to the claimed
 * document, or null when someone else got there first.
 */
export function claimRequest(requestId, fromStatus) {
  return SupportRequest.findOneAndUpdate(
    { _id: requestId, status: fromStatus },
    { $set: { status: 'applying' } },
    { new: true },
  );
}

function bust(user, oldSecret = user.secret) {
  syncedClearCache(`userAuth_${oldSecret}`);
  if (user.crazyGamesId) cachegoose.clearCache(`crazyAuth_${user.crazyGamesId}`, () => {});
}

/** Signs the account out of every device. Call before save(). Returns the old secret to bust. */
function rotateSecret(user) {
  const old = user.secret;
  user.secret = randomUUID();
  return old;
}

async function applyEmailChange(request) {
  const user = await User.findById(request.accountId).select('_id username secret email crazyGamesId');
  if (!user) return { ok: false, error: 'accountGone' };
  if ((normalizeEmail(user.email) || null) !== (request.emailAtStart || null)) return { ok: false, error: 'accountChanged' };
  if (await emailTakenBy(request.newEmail, user._id)) return { ok: false, error: 'emailInUse' };
  if (await emailBlocked(request.newEmail)) return { ok: false, error: 'emailBlocked' };

  const previous = user.email || null;
  request.previousEmail = previous;
  user.email = request.newEmail;
  const oldSecret = request.mode === 'recovery' ? rotateSecret(user) : user.secret;
  await user.save();
  bust(user, oldSecret);
  const name = user.username || 'your account';
  if (request.mode === 'self') {
    // The owner proved the current address: both addresses get a notice.
    const notice = (to, lines) => sendSupportMail({ to, subject: 'Your WorldGuessr account email was changed', text: [...lines, '', 'The WorldGuessr Support Team'].join('\n') });
    await Promise.all([
      notice(request.newEmail, [`The account "${name}" now uses this email address. Sign in with it from now on.`]),
      previous && notice(previous, [`At your request, the account "${name}" was moved to ${maskEmail(request.newEmail)}.`, 'If you did not ask for this, reply to this email right away.']),
    ]);
  } else if (previous) {
    await sendSupportMail({
      to: previous,
      subject: 'Your WorldGuessr account email was changed',
      text: [
        `WorldGuessr support moved the account "${name}" to ${maskEmail(request.newEmail)}, after checking the request.`,
        '',
        'If you did not ask for this, reply to this email right away.',
        '',
        'The WorldGuessr Support Team',
      ].join('\n'),
    });
  }
  return { ok: true };
}

// Moves the Apple login (the only login linkLoginStart accepts). Safe to
// retry: if a first attempt set the target but failed before clearing the
// source, the retry only finishes the clear.
async function applyLinkLogin(request) {
  const [from, to] = await Promise.all([
    User.findById(request.fromAccountId).select('_id secret email appleId crazyGamesId banned'),
    User.findById(request.accountId).select('_id username secret email appleId crazyGamesId'),
  ]);
  if (!from || !to) return { ok: false, error: 'accountGone' };
  if (!from.appleId) return { ok: false, error: 'loginNotOnSource' };
  // A banned account's login must not become a way into a clean account.
  if (from.banned) return { ok: false, error: 'sourceBanned' };
  const appleId = from.appleId;
  if (to.appleId && to.appleId !== appleId) return { ok: false, error: 'targetAlreadyHasLogin' };

  if (!to.appleId) {
    // Target first: appleId is not unique, so a failure here leaves the login
    // on the source (unchanged) rather than on neither account.
    to.appleId = appleId;
    const oldSecret = rotateSecret(to);
    await to.save();
    bust(to, oldSecret);
  }
  from.appleId = undefined;
  await from.save();
  bust(from);
  if (to.email) {
    await sendSupportMail({
      to: to.email,
      subject: 'A sign-in was added to your WorldGuessr account',
      text: [
        `WorldGuessr support linked a Sign in with Apple login to the account "${to.username || 'your account'}", after checking the request.`,
        '',
        'If you did not ask for this, reply to this email right away.',
        '',
        'The WorldGuessr Support Team',
      ].join('\n'),
    });
  }
  const sourceHasLogin = !!(from.email || from.appleId || from.crazyGamesId);
  return { ok: true, sourceLeftWithoutLogin: !sourceHasLogin };
}

/**
 * Applies a request in status 'applying'. On success it is 'applied'; on a
 * known failure it goes back to `fallbackStatus` (or 'rejected' when the
 * failure is permanent). A thrown error also puts it back to `fallbackStatus`,
 * so a request is never left stuck in 'applying'.
 */
export async function applyRequest(request, fallbackStatus = 'rejected') {
  let result;
  try {
    result = request.kind === 'emailChange'
      ? await applyEmailChange(request)
      : await applyLinkLogin(request);
  } catch (e) {
    console.error('[support] apply failed:', e?.message);
    result = { ok: false, error: 'applyFailed' };
  }
  if (result.ok) {
    request.status = 'applied';
    request.appliedAt = new Date();
  } else {
    request.status = ['accountChanged', 'accountGone', 'sourceBanned'].includes(result.error) ? 'rejected' : fallbackStatus;
  }
  await request.save();
  return result;
}
