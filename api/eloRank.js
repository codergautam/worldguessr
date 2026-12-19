import mongoose from 'mongoose';
import { profileHistory } from '../serverUtils/profileHistory.js';
import User, { USERNAME_COLLATION } from '../models/User.js';
import { getLeague } from '../components/utils/leagues.js';
import { clampRating, RATING_FLOOR } from '../components/utils/eloSystem.js';
import { computeEloRank, computeElo2v2Rank } from '../serverUtils/eloRankQuery.js';
import { rateLimit } from '../utils/rateLimit.js';
import { syncForumUser } from '../serverUtils/syncForumUser.js';
import { clearUserEloCaches } from '../serverUtils/userEloCaches.js';

// given a username return the elo and the rank of the user
export default async function handler(req, res) {
  const { username, id } = req.query;
  // The secret comes in the x-wg-secret header, never the URL: URLs end up in
  // proxy and CDN logs. The query form is still read for app builds already
  // installed; drop it once they are gone.
  const secret = req.headers?.['x-wg-secret'] || req.query.secret;
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
  console.log(`[API] eloRank: ${username || '(by secret)'} | IP: ${ip}`);

  // Only allow GET requests
  if (req.method !== 'GET') {
    return res.status(405).json({ message: 'Method not allowed' });
  }

  // Rate limiting: 10 requests per 5 seconds per IP
  const limiter = rateLimit({ max: 10, windowMs: 5000 });
  if (!limiter(req, res)) {
    console.log(`[API] eloRank: RATE LIMITED | IP: ${ip}`);
    return; // Rate limit exceeded, response already sent
  }

  // Connect to MongoDB
  if (mongoose.connection.readyState !== 1) {
    try {
      await mongoose.connect(process.env.MONGODB);
    } catch (error) {
      return res.status(500).json({ message: 'Database connection failed', error: error.message });
    }
  }

  try {

    let user;
    let foundBySecret = false;

    // Keep schema defaults for legacy accounts missing ELO or a duel counter.
    const fields = 'banned pendingNameChange playTimeSince playTimeMs totalGamesPlayed elo elo2v2 ratedGames ratedGames2v2 ' +
      'duels_wins duels_losses duels_tied team2v2_wins team2v2_losses team2v2_tied';
    // The explicit keys are load-bearing: serverUtils/userEloCaches.js clears
    // all three after every rating write. A keyless .cache() could never be
    // cleared. A cached account can predate its latest game save by up to
    // 120s, so the profile history it keys can be that stale too.
    // .cache() exists only where recachegoose is initialised.
    const cached = (query, key) => (typeof query.cache === 'function' ? query.cache(120, key) : query);
    if (secret && typeof secret === 'string') {
      user = await cached(User.findOne({ secret }).select(fields), `eloRank_secret_${secret}`);
      if (user) foundBySecret = true;
    } else if (id && typeof id === 'string' && mongoose.Types.ObjectId.isValid(id)) {
      // Lowercased: isValid() accepts uppercase hex, and the clear side
      // derives its key from _id.toString(), which is always lowercase.
      user = await cached(User.findById(id).select(fields), `eloRank_id_${id.toLowerCase()}`);
    } else if (username && typeof username === 'string') {
      // Lowercased: USERNAME_COLLATION makes this lookup case-insensitive, so
      // every casing must share one clearable entry.
      user = await cached(User.findOne({ username }).collation(USERNAME_COLLATION).select(fields),
        `eloRank_name_${username.toLowerCase()}`);
    }

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // If not found by their own secret, hide banned or pending-name-change users
    if (!foundBySecret && (user.banned || user.pendingNameChange)) {
      return res.status(404).json({ message: 'User not found' });
    }

    const elo2v2 = Number.isFinite(user.elo2v2) ? user.elo2v2 : null;
    const [rank, rank2v2, history] = await Promise.all([
      computeEloRank(user.elo),
      elo2v2 != null ? computeElo2v2Rank(elo2v2) : null,
      profileHistory(user).catch(error => {
        console.error('Error reading profile history:', error.message);
        return { playTimeSeconds: null, winStreak: null, winStreak2v2: null };
      }),
    ]);

    // Return the user's elo and rank
    return res.status(200).json({
      id: user._id,
      elo: user.elo,
      rank,
      ...history,
      league: getLeague(user.elo),
      duels_wins: user.duels_wins,
      duels_losses: user.duels_losses,
      duels_tied: user.duels_tied,
      ratedGames: user.ratedGames || 0,
      // `|| 0` guards the 0/0 -> NaN case (e.g. a user whose only ranked games
      // were all refunded), matching crazyAuth/googleAuth's win_rate guard.
      win_rate: user.duels_wins / (user.duels_wins + user.duels_losses + user.duels_tied) || 0,
      elo2v2,
      rank2v2,
      league2v2: elo2v2 != null ? getLeague(elo2v2) : null,
      ratedGames2v2: user.ratedGames2v2 || 0,
      team2v2_wins: user.team2v2_wins || 0,
      team2v2_losses: user.team2v2_losses || 0,
      team2v2_tied: user.team2v2_tied || 0,
      team2v2_win_rate: ((user.team2v2_wins || 0) + (user.team2v2_losses || 0) + (user.team2v2_tied || 0)) > 0
        ? (user.team2v2_wins || 0) / ((user.team2v2_wins || 0) + (user.team2v2_losses || 0) + (user.team2v2_tied || 0))
        : 0
     });
  } catch (error) {
    return res.status(500).json({ message: 'An error occurred', error: error.message });
  }
}

/**
 * The win/loss/tie (and rated-game) counters for one finished duel, as a $inc
 * fragment. Pure and exported so the draw case can be asserted in a unit test.
 *
 * `draw` MUST be tested before `winner`: a draw is signalled as {draw:true}
 * with no `winner` key at all, so reading `winner` first makes undefined falsy
 * and books the draw as a LOSS as well as a tie (the bug this replaces).
 */
export function duelCounterIncs({ winner, draw, rated = true }) {
  const ratedGames = rated ? 1 : 0;
  if (draw) return { duels_wins: 0, duels_losses: 0, duels_tied: 1, ratedGames };
  if (winner) return { duels_wins: 1, duels_losses: 0, duels_tied: 0, ratedGames };
  return { duels_wins: 0, duels_losses: 1, duels_tied: 0, ratedGames };
}

export async function setElo(accountId, newElo, gameData) {

  // gamedata -> {draw:true|false, winner: true|false, rated: true|false}
  try {

    // Last line of defense: a stored elo of 0 (falsy) voids the ranked
    // gates in ws.js/Game.js, so the floor is enforced at the write itself.
    // Floors at RATING_FLOOR (100) via clampRating.
    newElo = clampRating(newElo);

    // Bot games are unrated under v2, so the caller decides. Default rated.
    const rated = gameData.rated ?? true;

    const setFields = { elo: newElo };
    // Only a rated game is ladder activity: the 14-day leaderboard inactivity
    // rule must not be held open by unrated (bot) games.
    if (rated) setFields.lastRankedAt = new Date();

    await User.updateOne({ _id: accountId }, {
      $set: setFields,
      // `duels_played: 1` used to be inc'd here; the field is not in the User
      // schema, so mongoose strict mode was already discarding it every write.
      $inc: {
        ...duelCounterIncs({ winner: gameData.winner, draw: gameData.draw, rated }),
        elo_today: newElo - gameData.oldElo,
      }
    });

    // This write runs in the WS PROCESS; the cached copies of this document
    // live in the API and auth processes. Cleared AFTER the write so any read
    // racing it repopulates with the new rating, never the old one.
    await clearUserEloCaches(accountId);

    // If this game moved the player into a different league, push the new
    // league color (and byline) to the forum. League changes are rare, so this
    // fires far less often than every game.
    if (gameData.oldElo != null &&
        getLeague(gameData.oldElo).name !== getLeague(newElo).name) {
      const u = await User.findById(accountId);
      if (u) syncForumUser(u);
    }
  } catch (error) {
    console.error('Error setting elo:', error.message);
  }

}

/**
 * Write one ranked 2v2 result. W/L counters are booked by the game save
 * (saveTeamDuelToMongoDB), so this only moves the 2v2 rating, its rated-game
 * count and its activity stamp.
 *
 * The change is applied as a DELTA onto the stored rating, never as an
 * absolute value: the ws process computes it from an in-memory copy that can
 * be stale (a restart, a refund, a failed refresh), and an absolute write
 * would replace the real rating with that stale one. `seed` is used only when
 * the account has no 2v2 rating yet.
 *
 * Returns the stored { oldElo, newElo, ratedGames } this write moved between,
 * so callers show and save the real rating, or null when nothing was written.
 */
export async function setElo2v2(accountId, delta, seed) {
  try {
    const change = Math.round(Number(delta) || 0);
    const current = { $ifNull: ['$elo2v2', clampRating(seed)] };
    const before = await User.findOneAndUpdate({ _id: accountId }, [{
      $set: {
        elo2v2: { $max: [RATING_FLOOR, { $add: [current, change] }] },
        ratedGames2v2: { $add: [{ $ifNull: ['$ratedGames2v2', 0] }, 1] },
        lastRanked2v2At: '$$NOW',
      },
    }], { new: false, projection: { elo2v2: 1, ratedGames2v2: 1 } }).lean();
    await clearUserEloCaches(accountId);
    if (!before) return null;
    const oldElo = before.elo2v2 ?? clampRating(seed);
    return { oldElo, newElo: Math.max(RATING_FLOOR, oldElo + change), ratedGames: (Number(before.ratedGames2v2) || 0) + 1 };
  } catch (error) {
    console.error('Error setting 2v2 elo:', error.message);
    return null;
  }
}

/**
 * Write a brand-new account's placement rating (see placementSeed()).
 *
 * Deliberately does NOT touch ratedGames: the K schedule starts at game 2, so
 * a placement must leave the counter where it is.
 *
 * Returns true only if the seed actually landed.
 */
export async function applyPlacementSeed(accountId, seed, playerObj) {
  try {
    const rating = clampRating(seed);
    // A NaN rating is falsy and would void every ranked gate downstream.
    if (!Number.isFinite(rating)) {
      console.error('Invalid placement seed:', seed, 'for account:', accountId);
      return false;
    }

    // The `ratedGames: 0` in the FILTER is load-bearing: it makes the seed
    // write a structural no-op against any account that has ever played a
    // rated game, including a veteran who somehow reached a placement match.
    // Legacy documents predating the field have no ratedGames at all and so
    // match nothing either, which fails in the safe direction.
    const result = await User.updateOne(
      { _id: accountId, ratedGames: 0 },
      { $set: { elo: rating, lastRankedAt: new Date() } }
    );

    const applied = (result?.matchedCount ?? result?.n ?? 0) > 0;

    // Mirror into the live ws Player only once the DB accepted the seed: on a
    // filtered-out account the write was a no-op and their real rating stands.
    // Done by hand rather than via playerObj.setElo(), which would issue a
    // second, UNGATED write and defeat the filter above.
    if (applied && playerObj) {
      playerObj.elo = rating;
      playerObj.league = getLeague(rating).name;
      playerObj.send?.({ type: 'elo', elo: rating, league: getLeague(rating) });
    }

    // Same invalidation contract as setElo: a landed seed is an elo write,
    // and the auth/eloRank caches would otherwise serve the pre-seed rating
    // for up to 120s.
    if (applied) await clearUserEloCaches(accountId);

    return applied;
  } catch (error) {
    console.error('Error applying placement seed:', error.message);
    return false;
  }
}
