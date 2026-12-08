import User from '../../models/User.js';
import SupportRequest from '../../models/SupportRequest.js';
import {
  requireSupportKey, str, isObjectId, ownsAccount, requesterOf, logSupportAction,
} from '../../serverUtils/support/auth.js';

/**
 * POST /api/support/linkLoginStart  (header x-support-key)
 * Body: { fromAccountId, toAccountId, login: 'apple', rawHeaders, note }
 *
 * Moves a Sign in with Apple login from one account to another, for "Apple
 * made me a new empty account; I want it to open my old one" (Apple's Hide My
 * Email hands us an address that matches no existing account). CrazyGames
 * accounts never need this: give them an address with emailChangeStart and
 * they open on the site and the app by email code. Always waits for a staff approval (api/support/decide.js), because it
 * hands an account to whoever controls that login. `note` must say why the
 * agent believes both accounts belong to the requester.
 *
 * Progress is never merged: the old account gets the login, the other account
 * keeps its data but loses that way in.
 */
const FIELD = { apple: 'appleId' };

export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const body = req.body || {};
  const fromAccountId = str(body.fromAccountId, 24);
  const toAccountId = str(body.toAccountId, 24);
  const login = str(body.login, 20);
  const requester = requesterOf(body);
  const requesterEmail = requester.email;
  const note = str(body.note, 1000);
  if (!isObjectId(fromAccountId) || !isObjectId(toAccountId) || fromAccountId === toAccountId) {
    return res.status(400).json({ error: 'Invalid account ids' });
  }
  if (!FIELD[login]) return res.status(400).json({ error: "login must be 'apple'" });
  if (!requesterEmail || !note) return res.status(400).json({ error: 'rawHeaders and note are required' });

  const field = FIELD[login];
  const [from, to] = await Promise.all([
    User.findById(fromAccountId).select(`_id username email ${field}`).lean(),
    User.findById(toAccountId).select(`_id username email ${field}`).lean(),
  ]);
  if (!from || !to) return res.status(404).json({ error: 'Account not found' });
  if (!from[field]) return res.status(409).json({ error: 'loginNotOnSource' });
  if (to[field]) return res.status(409).json({ error: 'targetAlreadyHasLogin' });

  const request = await SupportRequest.create({
    kind: 'linkLogin', accountId: toAccountId, fromAccountId, login, requesterEmail, note,
    requesterVerified: requester.verified,
    // Shown to staff. 'self' only when the email was SIGNED by the address of
    // the account RECEIVING the login: owning the source proves nothing about the target.
    mode: requester.verified && ownsAccount(to, requesterEmail) ? 'self' : 'recovery',
    status: 'awaiting_approval',
  });

  await logSupportAction({
    tool: 'linkLoginStart', accountId: toAccountId, requesterEmail,
    detail: { requestId: String(request._id), fromAccountId, login },
  });
  return res.status(200).json({ success: true, requestId: String(request._id), status: 'awaiting_approval' });
}
