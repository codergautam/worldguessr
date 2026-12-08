import SupportRequest from '../../models/SupportRequest.js';
import { requireSupportKey, str, isObjectId, maskEmail } from '../../serverUtils/support/auth.js';

/**
 * POST /api/support/requestStatus  (header x-support-key)
 * Body: { requestId }
 *
 * Where an email change or login move stands, so the agent can tell the
 * player: code_sent, awaiting_approval, applied, rejected or expired.
 */
export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const requestId = str(req.body?.requestId, 24);
  if (!isObjectId(requestId)) return res.status(400).json({ error: 'Invalid requestId' });
  const r = await SupportRequest.findById(requestId).lean();
  if (!r) return res.status(404).json({ error: 'Request not found' });
  return res.status(200).json({
    requestId,
    kind: r.kind,
    mode: r.mode,
    // A code nobody confirmed in time is expired even before anyone tries it.
    status: r.status === 'code_sent' && r.codeExpiresAt && r.codeExpiresAt < new Date() ? 'expired' : r.status,
    accountId: r.accountId,
    newEmail: maskEmail(r.newEmail),
    login: r.login,
    createdAt: r.createdAt,
    decidedAt: r.decidedAt,
    appliedAt: r.appliedAt,
  });
}
