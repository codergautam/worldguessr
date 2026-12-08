import User from '../../models/User.js';
import { str, isObjectId, ownsAccount, requesterOf } from './auth.js';

/**
 * For the owner-only tools: load { accountId } and check that the support
 * email was SIGNED by the account's own address (body.rawHeaders, see
 * verifySender.js). A From line alone is never enough: it can be forged.
 * Resolves to { user, requesterEmail } or to { status, error } for the handler.
 */
export async function loadOwnedAccount(body, select) {
  const accountId = str(body?.accountId, 24);
  if (!isObjectId(accountId)) return { status: 400, error: 'Invalid accountId' };
  const requester = requesterOf(body);
  if (!requester.verified) {
    return { status: 403, error: 'senderNotVerified', message: `Sender could not be verified (${requester.reason})` };
  }
  const user = await User.findById(accountId).select(select);
  if (!user) return { status: 404, error: 'Account not found' };
  if (!ownsAccount(user, requester.email)) {
    return { status: 403, error: 'notAccountOwner', message: 'The email was not sent from this account\'s address' };
  }
  return { user, requesterEmail: requester.email };
}
