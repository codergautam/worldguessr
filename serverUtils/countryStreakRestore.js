import User from '../models/User.js';
import { syncedClearCache } from './cacheBus.js';

/**
 * Staff restoring a streak a player lost to a bug. Used by the mod dashboard
 * (api/mod/takeAction.js) and the support API
 * (api/support/restoreCountryStreak.js). The value waits on the account until
 * a client claims it once (api/claimCountryStreak.js).
 *
 * Modes, each its own streak on the device:
 *  classic        Street View, guess on the world map (web gameStorage
 *                 "countryStreak", app "world")
 *  countryGuessr  pick the country from buttons ("countryGuessrStreak", app "country")
 *  continent      pick the continent ("continentGuessrStreak", app "continent")
 */
export const MAX_RESTORED_STREAK = 100000;
export const STREAK_MODES = ['classic', 'countryGuessr', 'continent'];
export const STREAK_MODE_LABELS = { classic: 'Classic', countryGuessr: 'Country Guessr', continent: 'Continent' };

export function isValidRestoredStreak(streak) {
  return Number.isInteger(streak) && streak >= 1 && streak <= MAX_RESTORED_STREAK;
}

export function isValidStreakMode(mode) {
  return STREAK_MODES.includes(mode);
}

/** `user` needs _id and secret. Replaces any value still waiting. */
export async function setCountryStreakRestore(user, streak, mode) {
  await User.updateOne({ _id: user._id }, { $set: { countryStreakRestore: streak, countryStreakRestoreMode: mode } });
  // The login lookup is cached for 120 s; without this the player would not
  // see the restore until the cache ran out.
  syncedClearCache(`userAuth_${user.secret}`);
}
