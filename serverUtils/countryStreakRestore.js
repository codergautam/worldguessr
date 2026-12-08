import User from '../models/User.js';
import { syncedClearCache } from './cacheBus.js';

/**
 * Staff restoring a country streak a player lost to a bug. Used by the mod
 * dashboard (api/mod/takeAction.js) and the support API
 * (api/support/restoreCountryStreak.js). The value waits on the account until
 * a client claims it once (api/claimCountryStreak.js).
 */
export const MAX_RESTORED_STREAK = 100000;

export function isValidRestoredStreak(streak) {
  return Number.isInteger(streak) && streak >= 1 && streak <= MAX_RESTORED_STREAK;
}

/** `user` needs _id and secret. Replaces any value still waiting. */
export async function setCountryStreakRestore(user, streak) {
  await User.updateOne({ _id: user._id }, { $set: { countryStreakRestore: streak } });
  // The login lookup is cached for 120 s; without this the player would not
  // see the restore until the cache ran out.
  syncedClearCache(`userAuth_${user.secret}`);
}
