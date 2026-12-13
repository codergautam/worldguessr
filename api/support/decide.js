import SupportRequest from '../../models/SupportRequest.js';
import { applyRequest, claimRequest } from '../../serverUtils/support/apply.js';
import { requireSupportKey, str, isObjectId, logSupportAction } from '../../serverUtils/support/auth.js';

/**
 * POST /api/support/decide  (header x-support-key)
 * Body: { requestId, decision: 'approve' | 'reject', decidedBy? }
 *
 * The human step for anything that hands an account to someone: email
 * changes not proven by the owner, and Apple login moves. Approve applies the
 * change (re-checking every precondition); reject closes the request. Waiting
 * requests older than 14 days can only be rejected. The agent calls this only
 * for the owner's signed APPROVE/REJECT email, never from a model tool.
 */
const MAX_WAIT_MS = 14 * 24 * 60 * 60 * 1000;

export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const requestId = str(req.body?.requestId, 24);
  const decision = str(req.body?.decision, 10);
  if (!isObjectId(requestId)) return res.status(400).json({ error: 'Invalid requestId' });
  if (decision !== 'approve' && decision !== 'reject') return res.status(400).json({ error: "decision must be 'approve' or 'reject'" });

  // Claim it atomically so two staff clicks cannot both apply it.
  const request = await claimRequest(requestId, 'awaiting_approval');
  if (!request) {
    const current = await SupportRequest.findById(requestId).select('status').lean();
    return res.status(current ? 409 : 404).json({ error: current ? 'notAwaitingApproval' : 'Request not found', status: current?.status });
  }
  const decidedBy = str(req.body?.decidedBy, 100) || 'support key';
  request.decidedBy = decidedBy;
  request.decidedAt = new Date();

  let result = { ok: true };
  if (decision === 'reject') {
    request.status = 'rejected';
    await request.save();
  } else if (Date.now() - new Date(request.createdAt).getTime() > MAX_WAIT_MS) {
    request.status = 'expired';
    await request.save();
    result = { ok: false, error: 'requestTooOld' };
  } else {
    // Temporary failures (address taken right now) go back to the queue.
    result = await applyRequest(request, 'awaiting_approval');
    if (!result.ok && request.status === 'awaiting_approval') {
      request.decidedBy = null;
      request.decidedAt = null;
      await request.save();
    }
  }

  await logSupportAction({
    tool: 'decide', accountId: request.accountId, actor: decidedBy,
    detail: { requestId, kind: request.kind, decision, applied: decision === 'approve' && result.ok, error: result.error || null },
  });
  if (!result.ok) return res.status(409).json({ error: result.error, status: request.status });
  return res.status(200).json({
    success: true, status: request.status, sourceLeftWithoutLogin: result.sourceLeftWithoutLogin,
    // The player's own new address, for the done email the agent sends them.
    newEmail: request.status === 'applied' && request.kind === 'emailChange' ? request.newEmail : undefined,
  });
}
