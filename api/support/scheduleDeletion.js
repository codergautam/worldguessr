import cachegoose from 'recachegoose';
import User from '../../models/User.js';
import { syncedClearCache } from '../../serverUtils/cacheBus.js';
import { requireSupportKey, logSupportAction } from '../../serverUtils/support/auth.js';
import { loadOwnedAccount } from '../../serverUtils/support/loadOwnedAccount.js';

/**
 * POST /api/support/scheduleDeletion  (header x-support-key)
 * Body: { accountId, rawHeaders }  (the support email's raw header block)
 *
 * The self-service deletion (api/deleteAccount.js) for a player who asked by
 * email: same 30-day grace, same cron purge, and logging back in before then
 * still offers the restore. Only when the email was signed by the account's
 * own address (loadOwnedAccount). Idempotent.
 */
const GRACE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000; // keep equal to api/deleteAccount.js

export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const owned = await loadOwnedAccount(req.body, '_id secret crazyGamesId scheduledDeletionAt email');
  if (owned.error) {
    await logSupportAction({ tool: 'scheduleDeletion', accountId: req.body?.accountId || null, detail: { refused: owned.error } });
    return res.status(owned.status).json({ error: owned.error, message: owned.message });
  }
  const { user, requesterEmail } = owned;

  if (user.scheduledDeletionAt) {
    return res.status(200).json({ success: true, scheduledDeletionAt: user.scheduledDeletionAt, alreadyScheduled: true });
  }

  const scheduledDeletionAt = new Date(Date.now() + GRACE_PERIOD_MS);
  await User.updateOne({ _id: user._id }, { $set: { scheduledDeletionAt, deletionRequestedAt: new Date() } });
  syncedClearCache(`userAuth_${user.secret}`);
  if (user.crazyGamesId) cachegoose.clearCache(`crazyAuth_${user.crazyGamesId}`, () => {});

  await logSupportAction({ tool: 'scheduleDeletion', accountId: String(user._id), requesterEmail, detail: { scheduledDeletionAt } });
  return res.status(200).json({ success: true, scheduledDeletionAt });
}
