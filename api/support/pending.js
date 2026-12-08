import User from '../../models/User.js';
import SupportRequest from '../../models/SupportRequest.js';
import { requireStaff, maskEmail } from '../../serverUtils/support/auth.js';

/**
 * POST /api/support/pending  (body.secret: a STAFF session secret, not the agent key)
 *
 * The support requests waiting for a human: confirmed recovery-mode email
 * changes and every login move, oldest first, with the agent's note and the
 * usernames involved.
 */
export default async function handler(req, res) {
  const staff = await requireStaff(req, res);
  if (!staff) return;

  // Older requests can only be rejected (decide.js), so they would only crowd the queue.
  const requests = await SupportRequest.find({ status: 'awaiting_approval', createdAt: { $gte: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) } })
    .sort({ createdAt: 1 }).limit(100).lean();
  const ids = [...new Set(requests.flatMap((r) => [r.accountId, r.fromAccountId]).filter(Boolean))];
  const users = await User.find({ _id: { $in: ids } }).select('_id username email').lean();
  const byId = Object.fromEntries(users.map((u) => [String(u._id), u]));
  const who = (id) => (id && byId[id] ? { accountId: id, username: byId[id].username || null, email: maskEmail(byId[id].email) } : null);

  return res.status(200).json({
    requests: requests.map((r) => ({
      requestId: String(r._id),
      kind: r.kind,
      mode: r.mode,
      account: who(r.accountId),
      fromAccount: who(r.fromAccountId),
      login: r.login,
      newEmail: r.newEmail,
      requesterEmail: r.requesterEmail,
      requesterVerified: !!r.requesterVerified,
      note: r.note,
      verifiedAt: r.verifiedAt,
      createdAt: r.createdAt,
    })),
  });
}
