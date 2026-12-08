import User, { USERNAME_COLLATION } from '../../models/User.js';
import { requireSupportKey, logSupportAction, str } from '../../serverUtils/support/auth.js';
import { isValidRestoredStreak, setCountryStreakRestore, MAX_RESTORED_STREAK } from '../../serverUtils/countryStreakRestore.js';

/**
 * POST /api/support/restoreCountryStreak  (header x-support-key)
 * Body: { username, streak }
 *
 * For a person on the team, not the agent: gives back a country streak a
 * player lost to a bug. Mods do the same from the mod dashboard. The streak
 * lives on the player's device, so this only stores the value on the account;
 * the first client that logs in claims it once (api/claimCountryStreak.js) and
 * overwrites its local streak with it. Calling again before the claim
 * replaces the waiting value.
 */
export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const username = str(req.body?.username, 100);
  const streak = req.body?.streak;
  if (!username) return res.status(400).json({ error: 'username is required' });
  if (!isValidRestoredStreak(streak)) {
    return res.status(400).json({ error: `streak must be a whole number from 1 to ${MAX_RESTORED_STREAK}` });
  }

  const user = await User.findOne({ username }).collation(USERNAME_COLLATION).select('_id username secret').lean();
  if (!user) return res.status(404).json({ error: 'accountNotFound' });

  await setCountryStreakRestore(user, streak);
  await logSupportAction({ tool: 'restoreCountryStreak', accountId: String(user._id), detail: { streak }, actor: 'manual' });
  return res.status(200).json({ success: true, username: user.username, streak });
}
