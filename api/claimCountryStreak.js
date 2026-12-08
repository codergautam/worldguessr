import User from '../models/User.js';
import { syncedClearCache } from '../serverUtils/cacheBus.js';

/**
 * POST /api/claimCountryStreak  Body: { token }  (the account secret)
 *
 * Hands a staff-restored streak (api/support/restoreCountryStreak.js) and its
 * mode (classic, countryGuessr, continent) to the client, ONCE. The read and
 * the clear are one atomic update, so when a web tab and the phone claim at the same moment only one of them gets the
 * value; the other gets { streak: null } and leaves its own streak alone.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  const { token } = req.body || {};
  // The secret must be a string, never an object (NoSQL injection).
  if (typeof token !== 'string' || !token) return res.status(400).json({ message: 'Invalid token' });

  try {
    const before = await User.findOneAndUpdate(
      { secret: token, countryStreakRestore: { $ne: null } },
      { $set: { countryStreakRestore: null, countryStreakRestoreMode: null } },
      { new: false, projection: { countryStreakRestore: 1, countryStreakRestoreMode: 1 } },
    ).lean();
    // Always: the cached login response may still carry the claimed value.
    syncedClearCache(`userAuth_${token}`);
    if (before?.countryStreakRestore == null) return res.status(200).json({ streak: null, mode: null });
    return res.status(200).json({ streak: before.countryStreakRestore, mode: before.countryStreakRestoreMode || 'classic' });
  } catch (error) {
    console.error('Error claiming country streak:', error);
    return res.status(500).json({ message: 'Server error' });
  }
}
