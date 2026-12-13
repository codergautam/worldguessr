import SupportRequest from '../../models/SupportRequest.js';
import { codeMatches } from '../../serverUtils/loginCodeHash.js';
import { applyRequest } from '../../serverUtils/support/apply.js';
import { requireSupportKey, str, isObjectId, logSupportAction } from '../../serverUtils/support/auth.js';

/**
 * POST /api/support/emailChangeConfirm  (header x-support-key)
 * Body: { requestId, code }  (the code emailChangeStart mailed)
 *
 * Only for requests emailChangeStart left at 'code_sent'. A right code that
 * went to the account's CURRENT address proves the owner and applies the
 * change ('applied'). A code that went to the new address proves only that
 * inbox, so the request goes to staff approval (api/support/decide.js).
 * Five wrong codes end the request.
 */
const MAX_ATTEMPTS = 5;

export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const requestId = str(req.body?.requestId, 24);
  const code = String(req.body?.code ?? '').replace(/\D/g, '');
  if (!isObjectId(requestId)) return res.status(400).json({ error: 'Invalid requestId' });
  if (code.length !== 6) return res.status(400).json({ error: 'invalidCode' });

  const request = await SupportRequest.findById(requestId).lean();
  if (!request || request.kind !== 'emailChange') return res.status(404).json({ error: 'Request not found' });
  if (request.status !== 'code_sent') return res.status(409).json({ error: 'notAwaitingCode', status: request.status });
  if (!request.codeExpiresAt || request.codeExpiresAt < new Date()) {
    await SupportRequest.updateOne({ _id: requestId, status: 'code_sent' }, { $set: { status: 'expired' } });
    return res.status(410).json({ error: 'codeExpired' });
  }

  if (!codeMatches(requestId, code, request.codeHash)) {
    // $inc, so parallel wrong guesses all count.
    const after = await SupportRequest.findOneAndUpdate(
      { _id: requestId, status: 'code_sent' }, { $inc: { codeAttempts: 1 } }, { new: true },
    );
    const attempts = after?.codeAttempts ?? MAX_ATTEMPTS;
    if (attempts >= MAX_ATTEMPTS) await SupportRequest.updateOne({ _id: requestId, status: 'code_sent' }, { $set: { status: 'expired' } });
    await logSupportAction({ tool: 'emailChangeConfirm', accountId: request.accountId, detail: { requestId, wrongCode: true, attempts } });
    return res.status(400).json({ error: 'wrongCode', attemptsLeft: Math.max(0, MAX_ATTEMPTS - attempts) });
  }

  // A code sent to the account's own address proves the owner: apply now.
  const ownerProven = request.codeTo === 'current';
  // Claimed atomically, so two right codes at once cannot both apply it.
  const moved = await SupportRequest.findOneAndUpdate(
    { _id: requestId, status: 'code_sent', codeAttempts: { $lt: MAX_ATTEMPTS } },
    { $set: ownerProven
      ? { status: 'applying', mode: 'self', verifiedAt: new Date(), codeHash: null }
      : { status: 'awaiting_approval', verifiedAt: new Date(), codeHash: null } },
    { new: true },
  );
  if (!moved) return res.status(409).json({ error: 'notAwaitingCode' });
  if (ownerProven) {
    const result = await applyRequest(moved);
    await logSupportAction({ tool: 'emailChangeConfirm', accountId: request.accountId, detail: { requestId, applied: result.ok, error: result.error || null } });
    if (!result.ok) return res.status(409).json({ error: result.error, status: moved.status });
    return res.status(200).json({ success: true, status: 'applied', newEmail: request.newEmail });
  }
  await logSupportAction({ tool: 'emailChangeConfirm', accountId: request.accountId, detail: { requestId, status: 'awaiting_approval' } });
  return res.status(200).json({ success: true, status: 'awaiting_approval' });
}
