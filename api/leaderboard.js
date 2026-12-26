import User, { USERNAME_COLLATION, STARTING_ELO } from '../models/User.js';
import DailyLeaderboard from '../models/DailyLeaderboard.js';
import { registerStat } from '../serverUtils/statRegistry.js';
import { MIGRATION_AT } from '../components/utils/ratingFlags.js';
import { rankQueryRating } from '../components/utils/eloSystem.js';
import Duo from '../models/Duo.js';
import { read2v2Day } from '../serverUtils/day2v2.js';
import { VALID_COUNTRY_CODES } from '../serverUtils/timezoneToCountry.js';

// Cache for leaderboard data
const CACHE_DURATION = 60000; // 1 minute cache
const cache = new Map();
registerStat('api/leaderboard.cache', () => cache.size);

/**
 * ALL-TIME RANKED BOARD: 14-DAY ACTIVITY WINDOW
 *
 * Rating v2 is a competitive ladder, so a rating is only meaningful while its
 * owner is still putting it at risk. Under the old inflating ladder a player
 * could stop playing at 20,000 and sit on the board forever; under v2 the top
 * would freeze solid within weeks, occupied by accounts that can no longer lose.
 *
 * THIS IS A QUERY-SIDE FILTER AND NOTHING ELSE. It hides rows. It NEVER writes,
 * never decays and never touches a rating — an inactive player's number is
 * exactly where they left it, and the row comes back BY ITSELF on their next
 * ranked game, because api/eloRank.js stamps `lastRankedAt` on every rated
 * result (setFields.lastRankedAt / the placement-seed $set). There is no
 * restore job to run and nothing to un-hide.
 *
 * `lastRankedAt: null` is included in the hidden set on purpose: it means the
 * account has not completed a ranked game since the field shipped, which is the
 * same "not currently competing" state as a stale date.
 *
 * XP IS DELIBERATELY EXEMPT. Total XP is a lifetime accumulation, not a
 * contested position — hiding a dormant player's XP would be deleting a record,
 * not de-listing a competitor. Only the ranked (elo) all-time board filters.
 * The daily boards are already inherently active-only.
 */
const RANKED_ACTIVITY_WINDOW_DAYS = 14;
const RANKED_ACTIVITY_WINDOW_MS = RANKED_ACTIVITY_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/**
 * THE MIGRATION-DAY GRACE. READ THIS BEFORE CHANGING ANY OF IT.
 *
 * `lastRankedAt` is a NEW field with `default: null`, and
 * scripts/migrateRatingV2.js does NOT backfill it — its one $set writes elo,
 * ratedGames, seasonPeakElo and seasonPeakLeague, and nothing else. So the
 * instant v2 ships, every pre-existing account on the site has a null here.
 *
 * Apply the window naively on day one and the all-time ranked leaderboard is
 * EMPTY. Not short. Empty. For everybody, on the most scrutinised day of the
 * release, on a page that is a top-level nav item.
 *
 * A null lastRankedAt before the window has elapsed is not evidence of
 * dormancy — it is evidence that the field never had the chance to be stamped.
 * So the filter does not switch on until the site has been on v2 for a full
 * RANKED_ACTIVITY_WINDOW_DAYS, by which point every player who is still playing
 * has been stamped by api/eloRank.js setElo() and the transition is invisible.
 *
 * TWO WAYS THIS STAYS OFF, both failing towards "show the board":
 *   - MIGRATION_AT null  we cannot know how long we have been live. Note this
 *                        is the OPPOSITE polarity to placementGates.js, where
 *                        null fails closed: there, closed means "grant nothing",
 *                        which is safe. Here, closed would mean "hide everyone",
 *                        which is the outage. Safe direction, not fixed polarity.
 *   - inside the grace   fewer than 14 days since migration.
 *
 * If someone later backfills lastRankedAt in the migration, this grace becomes a
 * no-op rather than a bug — it just stops mattering.
 */
function rankedActivityFilterActive() {
  if (!MIGRATION_AT || Number.isNaN(MIGRATION_AT.getTime())) return false;
  return Date.now() - MIGRATION_AT.getTime() >= RANKED_ACTIVITY_WINDOW_MS;
}

/** Mongo filter for "has finished a ranked match inside the window". */
function activeRankedFilter() {
  return { lastRankedAt: { $gte: new Date(Date.now() - RANKED_ACTIVITY_WINDOW_MS) } };
}

/**
 * The 60s cache below is keyed by mode+period, and the activity cutoff moves
 * every second. That is fine and deliberate: a row can be at most CACHE_DURATION
 * stale on the way out, and a returning player's row reappears within 60s of
 * their first ranked finish. What is NOT fine is the key colliding with a list
 * cached under the OTHER filtering regime — which happens exactly once, at the
 * moment the grace above expires, and would otherwise pin a stale unfiltered
 * list for a minute. So the key carries the filter state.
 */
function getCacheKey(mode, pastDay, filtered, country = null) {
  const suffix = filtered ? `_active${RANKED_ACTIVITY_WINDOW_DAYS}d` : '';
  return `${mode}_${pastDay ? 'daily' : 'alltime'}${suffix}${country ? `_${country}` : ''}`;
}

/** Ranks for a sorted list: rows with the same score share a rank. */
function assignRanks(rows, sameScore) {
  for (const [index, row] of rows.entries()) {
    const previous = rows[index - 1];
    row.rank = previous && sameScore(previous, row) ? previous.rank : index + 1;
  }
}

function getCachedData(key) {
  const cached = cache.get(key);
  if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
    return cached.data;
  }
  return null;
}

function setCachedData(key, data) {
  // The per-score rank-count keys below make this map grow without bound;
  // sweep dead entries once it passes a size no minute of traffic reaches.
  if (cache.size > 1000) {
    for (const [k, v] of cache) {
      if (Date.now() - v.timestamp >= CACHE_DURATION) cache.delete(k);
    }
  }
  cache.set(key, { data, timestamp: Date.now() });
}

/**
 * The equipped name glow is public presentation, same class of fact as the
 * country flag beside it, and every board that prints a username has to be able
 * to print it or a purchase is invisible on the page a player is proudest of.
 *
 * FREE ON THIS PATH: the all-time board already pulls whole User documents, so
 * the sku is sitting in `user` and costs one property read. The daily path is
 * the one that has to work for it — see attachDailyGlows.
 */
function sendableUser(user) {
  if (!user.username) {
    return null;
  }
  return {
    username: user.username,
    countryCode: user.countryCode || null,
    nameGlow: user.cosmetics?.equipped?.nameGlow || null,
    totalXp: user.totalXp ?? user.xpGained ?? 0,
    createdAt: user.created_at,
    gamesLen: user.totalGamesPlayed ?? 0,
    elo: user.elo ?? STARTING_ELO,
    eloToday: user.elo_today ?? 0,
  };
}

/**
 * Stamp equipped glows onto rows that came out of the pre-computed daily board.
 *
 * ONE QUERY FOR THE WHOLE PAGE, and it only runs on a cache miss (the caller
 * caches the finished array for CACHE_DURATION), so this is one lookup a minute
 * per mode, not one per request and never one per row.
 *
 * RESOLVED LIVE, NOT BAKED INTO THE SNAPSHOT. The DailyLeaderboard collection is
 * written once at midnight by the cron; freezing the sku there would mean a glow
 * equipped at 9am does not appear on the daily board until tomorrow, on the
 * board a player checks most often. A cosmetic is current identity, not part of
 * the day's result.
 *
 * Failure is silent and total: a lookup that throws leaves every row un-glowed,
 * which is exactly what the page rendered yesterday. A leaderboard must not 500
 * over a decoration.
 */
async function attachDailyGlows(rows) {
  const ids = rows.map((r) => r.userId).filter(Boolean);
  if (!ids.length) return rows;
  try {
    const users = await User.find({ _id: { $in: ids } })
      .select('_id cosmetics.equipped.nameGlow')
      .lean()
      .maxTimeMS(2000);
    const glowById = new Map(
      users.map((u) => [u._id.toString(), u.cosmetics?.equipped?.nameGlow || null]),
    );
    for (const row of rows) row.nameGlow = glowById.get(row.userId) || null;
  } catch (e) {
    console.warn('[LEADERBOARD] glow lookup failed (non-critical):', e.message);
  }
  return rows;
}

// Load pre-computed daily leaderboard from DailyLeaderboard collection
async function getDailyLeaderboard(isXp = true, country = null) {
  const mode = isXp ? 'xp' : 'elo';
  const now = new Date();

  // Get today's midnight UTC for consistent lookups
  const todayMidnight = new Date(now);
  todayMidnight.setUTCHours(0, 0, 0, 0);

  // Fetch pre-computed leaderboard (fast query with date+mode index)
  const precomputedLeaderboard = await DailyLeaderboard.findOne({
    date: todayMidnight,
    mode: mode
  }).lean().maxTimeMS(2000);

  if (!precomputedLeaderboard) {
    console.warn('[LEADERBOARD] Pre-computed daily leaderboard not found');
    return { leaderboard: [] };
  }

  // A country board is the same day's list narrowed to that flag, ranked again.
  const entries = country
    ? precomputedLeaderboard.leaderboard.filter(entry => entry.countryCode === country)
    : precomputedLeaderboard.leaderboard;

  // Transform pre-computed data to match expected format (only top 100 for display)
  const leaderboard = entries.slice(0, 100).map(entry => ({
    username: entry.username,
    countryCode: entry.countryCode || null,
    totalXp: isXp ? entry.delta : entry.currentValue,
    createdAt: null,
    gamesLen: 0,
    elo: isXp ? entry.currentValue : entry.delta,
    eloToday: entry.delta,
    rank: entry.rank,
    // Carried through the map purely so attachDailyGlows has something to join
    // on, then dropped — the client never sees it.
    userId: entry.userId,
  }));
  if (country) assignRanks(leaderboard, (x, y) => x.eloToday === y.eloToday);

  await attachDailyGlows(leaderboard);
  for (const row of leaderboard) delete row.userId;

  return { leaderboard };
}

// Get user's position from pre-computed daily leaderboard (top 50k)
async function getUserDailyRank(username, isXp = true, country = null) {
  const user = await User.findOne({ username: username }).collation(USERNAME_COLLATION).maxTimeMS(2000);
  if (!user) return { rank: null, delta: null };

  const mode = isXp ? 'xp' : 'elo';
  const now = new Date();

  // Get today's midnight UTC
  const todayMidnight = new Date(now);
  todayMidnight.setUTCHours(0, 0, 0, 0);

  // Fetch pre-computed leaderboard (contains top 50k users)
  const precomputedLeaderboard = await DailyLeaderboard.findOne({
    date: todayMidnight,
    mode: mode
  }).lean().maxTimeMS(2000);

  if (!precomputedLeaderboard) {
    return { rank: null, delta: null };
  }

  // Find user in pre-computed leaderboard (searches through top 50k)
  const userEntry = precomputedLeaderboard.leaderboard.find(
    entry => entry.userId === user._id.toString()
  );

  if (userEntry && country) {
    if (userEntry.countryCode !== country) return { rank: null, delta: null };
    const ahead = precomputedLeaderboard.leaderboard.filter(
      entry => entry.countryCode === country && entry.delta > userEntry.delta
    ).length;
    return { rank: ahead + 1, delta: userEntry.delta };
  }

  if (userEntry) {
    return { rank: userEntry.rank, delta: userEntry.delta };
  }

  // User not in top 50k - no activity or very low delta
  return { rank: null, delta: null };
}

/**
 * Both past-day 2v2 boards for every flag, best first, without banned players
 * or those waiting on a name change. The promise is what gets cached, so
 * requests arriving together share one read.
 */
function day2v2Boards() {
  const cached = getCachedData('day2v2');
  if (cached) return cached;
  const boards = (async () => {
    const { gains, duos } = await read2v2Day();
    const ids = new Set([...gains.keys(), ...duos.flatMap(d => [d.a, d.b])]);
    const users = await User.find({ _id: { $in: [...ids] }, banned: { $ne: true }, pendingNameChange: { $ne: true } })
      .select('username countryCode cosmetics.equipped.nameGlow').lean().maxTimeMS(5000);
    const byId = new Map(users.filter(u => u.username).map(u => [u._id.toString(), duoPlayer(u)]));
    return {
      climbers: [...gains]
        .filter(([id, gain]) => gain > 0 && byId.has(id))
        .map(([id, gain]) => ({ id, elo: gain, ...byId.get(id) }))
        .sort((x, y) => y.elo - x.elo),
      duos: duos
        .filter(d => byId.has(d.a) && byId.has(d.b))
        .map(d => ({ ...d, players: [byId.get(d.a), byId.get(d.b)] }))
        .sort((x, y) => y.wins - x.wins || x.losses - y.losses),
    };
  })();
  setCachedData('day2v2', boards);
  boards.catch(() => cache.delete('day2v2'));
  return boards;
}

/** The past-day side of handle2v2 (`duos` false) and handleDuos (true), in the same response shapes. */
async function handleDay2v2(req, res, myUsername, country, duos) {
  const [boards, me] = await Promise.all([
    day2v2Boards(),
    myUsername && User.findOne({ username: myUsername }).collation(USERNAME_COLLATION)
      .select('countryCode cosmetics.equipped.nameGlow').lean().maxTimeMS(2000),
  ]);
  const myId = me?._id.toString();
  const mine = {
    myCountryCode: me?.countryCode || null,
    myNameGlow: me?.cosmetics?.equipped?.nameGlow || null,
  };

  if (!duos) {
    const rows = boards.climbers.filter(r => !country || r.countryCode === country).map(r => ({ ...r }));
    assignRanks(rows, (x, y) => x.elo === y.elo);
    const row = rows.find(r => r.id === myId);
    return res.status(200).json({
      leaderboard: rows.slice(0, 100).map(({ id, ...r }) => ({ ...r, eloToday: r.elo })),
      myRank: row?.rank ?? null,
      myElo: row?.elo ?? null,
      ...mine,
    });
  }

  const rows = boards.duos.filter(r => !country || r.players.every(p => p.countryCode === country)).map(r => ({ ...r }));
  assignRanks(rows, (x, y) => x.wins === y.wins && x.losses === y.losses);
  const myRows = rows.filter(r => r.a === myId || r.b === myId);
  return res.status(200).json({
    leaderboard: rows.slice(0, 100).map(({ a, b, ...r }) => r),
    myDuos: myRows.slice(0, MY_DUOS_SHOWN).map(({ a, b, players, ...r }) => ({ ...r, partner: players[a === myId ? 1 : 0] })),
    myDuoCount: myRows.length,
    ...mine,
  });
}

/**
 * The all-time ranked 2v2 board, sorted by elo2v2, hiding accounts with
 * no rated 2v2 in the activity window unless the viewer asks to see them.
 * Same response shape as the 1v1 board, with `elo` carrying the 2v2 rating.
 */
async function handle2v2(req, res, myUsername, country) {
  const includeInactive = req.query.includeInactive === 'true';
  const activity = includeInactive
    ? {}
    : { lastRanked2v2At: { $gte: new Date(Date.now() - RANKED_ACTIVITY_WINDOW_MS) } };
  const population = { ...(country ? { countryCode: country } : {}), banned: false, pendingNameChange: { $ne: true }, elo2v2: { $ne: null }, ...activity };

  const cacheKey = getCacheKey('elo2v2', false, !includeInactive, country);
  let leaderboard = getCachedData(cacheKey);
  if (!leaderboard) {
    const topUsers = await User.find(population).sort({ elo2v2: -1 }).limit(100).lean().maxTimeMS(5000);
    leaderboard = topUsers
      .map((user) => {
        const row = sendableUser(user);
        return row && { ...row, elo: user.elo2v2, eloToday: 0 };
      })
      .filter(Boolean);
    // Match the rank query below: tied scores have the same number of players ahead.
    assignRanks(leaderboard, (x, y) => x.elo === y.elo);
    setCachedData(cacheKey, leaderboard);
  }

  let myRank = null;
  let myScore = null;
  let myCountryCode = null;
  let myNameGlow = null;
  let myRankHidden = false;
  if (myUsername) {
    const user = await User.findOne({ username: myUsername }).collation(USERNAME_COLLATION).maxTimeMS(2000);
    if (user) {
      myCountryCode = user.countryCode || null;
      myNameGlow = user.cosmetics?.equipped?.nameGlow || null;
      if (Number.isFinite(user.elo2v2)) {
        myScore = user.elo2v2;
        if (!includeInactive) {
          myRankHidden = !user.lastRanked2v2At || user.lastRanked2v2At < activity.lastRanked2v2At.$gte;
        }
        // An inactive viewer still sees where they would stand among the active players.
        if (!user.banned && !user.pendingNameChange && (!country || user.countryCode === country)) {
          // Keep the personal card in sync with the cached list between refreshes.
          const row = leaderboard.find(entry => entry.username === user.username);
          myScore = row?.elo ?? myScore;
          myRank = row?.rank ?? await User.countDocuments({ ...population, elo2v2: { $gt: myScore } }).maxTimeMS(5000) + 1;
        }
      }
    }
  }

  return res.status(200).json({
    leaderboard,
    myRank,
    myCountryCode,
    myNameGlow,
    myElo: myScore,
    activityWindowDays: RANKED_ACTIVITY_WINDOW_DAYS,
    inactiveShown: includeInactive,
    myRankHidden,
  });
}

// Board order: most wins together, then fewest losses. a/b only make the order
// stable, and match the {wins, losses, a, b} index so the sort is free.
const DUO_SORT = { wins: -1, losses: 1, a: 1, b: 1 };
const MY_DUOS_SHOWN = 3;

// Banned or renamed duo members with no 2v2 rating: the duos backfill also
// counted unranked 2v2 games. Finding them costs one User read per duo member,
// so the list refreshes in the background at most hourly, one read at a time,
// and a board request never waits on it or fails with it.
const UNRATED_HIDDEN_MS = 60 * 60 * 1000;
let unratedHidden = { ids: [], at: 0, reading: false };
function unratedHiddenDuoAccounts() {
  if (!unratedHidden.reading && Date.now() - unratedHidden.at >= UNRATED_HIDDEN_MS) {
    unratedHidden.reading = true;
    (async () => {
      const [as, bs] = await Promise.all([Duo.distinct('a').maxTimeMS(30000), Duo.distinct('b').maxTimeMS(30000)]);
      const members = [...new Set([...as, ...bs])].filter(id => /^[a-f\d]{24}$/i.test(id));
      const users = await User.find({ _id: { $in: members }, elo2v2: null, $or: [{ banned: true }, { pendingNameChange: true }] })
        .select('_id').lean().maxTimeMS(30000);
      return users.map(u => u._id.toString());
    })().then(
      (ids) => { unratedHidden = { ids, at: Date.now(), reading: false }; },
      (e) => {
        console.error('[leaderboard] unrated hidden duo read failed:', e?.message || e);
        unratedHidden = { ...unratedHidden, at: Date.now(), reading: false };
      },
    );
  }
  return unratedHidden.ids;
}

/**
 * Accounts whose duos stay off the board: banned or waiting on a name change,
 * like the individual boards. Rated 2v2 players come from the elo2v2 index;
 * duo members without a rating come from unratedHiddenDuoAccounts. Cached
 * with the board.
 */
async function hiddenDuoAccounts() {
  let ids = getCachedData('duos_hidden');
  if (!ids) {
    const users = await User.find({ elo2v2: { $ne: null }, $or: [{ banned: true }, { pendingNameChange: true }] })
      .select('_id').lean().maxTimeMS(5000);
    ids = [...new Set([...users.map(u => u._id.toString()), ...unratedHiddenDuoAccounts()])];
    setCachedData('duos_hidden', ids);
  }
  return ids;
}

function duoPlayer(user) {
  return { username: user.username, countryCode: user.countryCode || null, nameGlow: user.cosmetics?.equipped?.nameGlow || null };
}

/**
 * The ranked 2v2 Duos board: pairs of players by wins together, all-time. A
 * player can appear once per partner. With `country`, both players must have
 * that flag. `myDuos` holds the viewer's best few duos on this board with their
 * ranks, and `myDuoCount` how many they have in all.
 */
async function handleDuos(req, res, myUsername, country) {
  const hidden = await hiddenDuoAccounts();
  const scope = {
    ...(country ? { country } : {}),
    ...(hidden.length ? { a: { $nin: hidden }, b: { $nin: hidden } } : {}),
  };
  const usersById = async (ids) => {
    const users = await User.find({ _id: { $in: ids } })
      .select('username countryCode cosmetics.equipped.nameGlow banned pendingNameChange')
      .lean().maxTimeMS(3000);
    return new Map(users.map(u => [u._id.toString(), u]));
  };
  const shown = (user) => user?.username && !user.banned && !user.pendingNameChange && (!country || user.countryCode === country);

  const cacheKey = `duos_${country || 'all'}`;
  let leaderboard = getCachedData(cacheKey);
  if (!leaderboard) {
    const rows = await Duo.find(scope).sort(DUO_SORT).limit(100).lean().maxTimeMS(5000);
    const byId = await usersById(rows.flatMap(r => [r.a, r.b]));
    leaderboard = rows
      .filter(r => shown(byId.get(r.a)) && shown(byId.get(r.b)))
      .map(r => ({
        a: r.a,
        b: r.b,
        wins: r.wins,
        losses: r.losses,
        ties: r.ties,
        players: [duoPlayer(byId.get(r.a)), duoPlayer(byId.get(r.b))],
      }));
    assignRanks(leaderboard, (x, y) => x.wins === y.wins && x.losses === y.losses);
    setCachedData(cacheKey, leaderboard);
  }

  let myDuos = [];
  let myDuoCount = 0;
  let myCountryCode = null;
  let myNameGlow = null;
  if (myUsername) {
    const user = await User.findOne({ username: myUsername }).collation(USERNAME_COLLATION)
      .select('_id countryCode cosmetics.equipped.nameGlow banned pendingNameChange').lean().maxTimeMS(2000);
    if (user) {
      myCountryCode = user.countryCode || null;
      myNameGlow = user.cosmetics?.equipped?.nameGlow || null;
      const id = user._id.toString();
      if (!user.banned && !user.pendingNameChange) {
        const mineFilter = { ...scope, $or: [{ a: id }, { b: id }] };
        const [mine, count] = await Promise.all([
          Duo.find(mineFilter).sort(DUO_SORT).limit(MY_DUOS_SHOWN).lean().maxTimeMS(3000),
          Duo.countDocuments(mineFilter).maxTimeMS(3000),
        ]);
        const partnerOf = (r) => (r.a === id ? r.b : r.a);
        const byId = await usersById(mine.map(partnerOf));
        const visible = mine.filter(r => shown(byId.get(partnerOf(r))));
        myDuoCount = count;
        myDuos = await Promise.all(visible.map(async (r) => {
          const listed = leaderboard.find(row => row.a === r.a && row.b === r.b);
          let rank = listed?.rank;
          if (!rank) {
            // Same count as the list's order: more wins, or as many with fewer losses.
            const countKey = `duorank_${country || 'all'}_${r.wins}_${r.losses}`;
            let ahead = getCachedData(countKey);
            if (ahead === null) {
              ahead = await Duo.countDocuments({
                ...scope,
                $or: [{ wins: { $gt: r.wins } }, { wins: r.wins, losses: { $lt: r.losses } }],
              }).maxTimeMS(5000);
              setCachedData(countKey, ahead);
            }
            rank = ahead + 1;
          }
          const partner = byId.get(partnerOf(r));
          return { rank, wins: listed?.wins ?? r.wins, losses: listed?.losses ?? r.losses, ties: r.ties, partner: duoPlayer(partner) };
        }));
      }
    }
  }

  return res.status(200).json({
    leaderboard: leaderboard.map(({ a, b, ...row }) => row),
    myDuos,
    myDuoCount,
    myCountryCode,
    myNameGlow,
  });
}

export default async function handler(req, res) {
  const myUsername = req.query.username;
  const pastDay = req.query.pastDay === 'true';
  const isXp = req.query.mode === 'xp';
  // Viewer opt-in to see the rows the activity window hides. Query-side only,
  // like the window itself: same unfiltered list the board served before the
  // window opened (and the same cache entry).
  const includeInactive = req.query.includeInactive === 'true';
  console.log(`[API] leaderboard: mode=${isXp ? 'xp' : 'elo'}, pastDay=${pastDay}, user=${myUsername || 'none'}${includeInactive ? ', includeInactive' : ''}`);

  // Prevent NoSQL injection - username must be a string if provided
  if (myUsername && typeof myUsername !== 'string') {
    return res.status(400).json({ message: 'Invalid username' });
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ message: 'Method not allowed' });
  }

  // Optional flag filter: only players (or duos whose two players) have it.
  const countryParam = typeof req.query.country === 'string' ? req.query.country.toUpperCase() : '';
  if (countryParam && !VALID_COUNTRY_CODES.includes(countryParam)) {
    return res.status(400).json({ message: 'Invalid country' });
  }
  const country = countryParam || null;

  try {
    if (pastDay && ['duos', 'elo2v2'].includes(req.query.mode)) {
      return await handleDay2v2(req, res, myUsername, country, req.query.mode === 'duos');
    }
    if (req.query.mode === 'duos') return await handleDuos(req, res, myUsername, country);
    if (req.query.mode === 'elo2v2') return await handle2v2(req, res, myUsername, country);

    // One decision, read everywhere below, so the query, the rank count, the
    // cache key and the client note can never disagree about whether the window
    // is in force.
    // windowActive: the rule is in force on this board (drives the note and
    // the toggle). windowApplies: rows are actually being filtered right now.
    const windowActive = !isXp && !pastDay && rankedActivityFilterActive();
    const windowApplies = windowActive && !includeInactive;
    const cacheKey = getCacheKey(isXp ? 'xp' : 'elo', pastDay, windowApplies, country);
    let leaderboard = getCachedData(cacheKey);
    let myRank = null;
    let myScore = null;

    if (!leaderboard) {
      if (pastDay) {
        // Daily leaderboard from pre-computed DailyLeaderboard collection
        const dailyResult = await getDailyLeaderboard(isXp, country);
        leaderboard = dailyResult.leaderboard;
        setCachedData(cacheKey, leaderboard);
      } else {
        // All-time leaderboard
        const sortField = isXp ? 'totalXp' : 'elo';
        const topUsers = await User.find({
          ...(country ? { countryCode: country } : {}),
          banned: false,
          pendingNameChange: { $ne: true },
          // Ranked board only, and only once the grace has elapsed — see
          // RANKED_ACTIVITY_WINDOW_DAYS. Spread so the XP board's query (and
          // every query before the window opens) is byte-for-byte what it was.
          ...(windowApplies ? activeRankedFilter() : {})
        })
          .sort({ [sortField]: -1 })
          .limit(100)
          .lean()
          .maxTimeMS(5000);

        leaderboard = topUsers.map(sendableUser).filter(user => user !== null);
        setCachedData(cacheKey, leaderboard);
      }
    }

    // Get user's rank and score
    let myCountryCode = null;
    // The viewer's own glow, for the "Your Rank" card. It cannot be read off
    // `leaderboard` — the whole point of that card is that the viewer is usually
    // NOT in the top 100.
    let myNameGlow = null;
    // True when the VIEWER is the one being hidden by the activity window. The
    // page needs this: without it they get a "Your Rank #12" card above a list
    // they are not in, which reads as a bug rather than as a consequence.
    let myRankHidden = false;
    if (myUsername) {
      if (pastDay) {
        const userResult = await getUserDailyRank(myUsername, isXp, country);
        myRank = userResult.rank;
        myScore = userResult.delta;
        // One extra projected field on a query this branch already makes.
        const user = await User.findOne({ username: myUsername }).collation(USERNAME_COLLATION).select('countryCode cosmetics.equipped.nameGlow').maxTimeMS(2000);
        myCountryCode = user?.countryCode || null;
        myNameGlow = user?.cosmetics?.equipped?.nameGlow || null;
      } else {
        // All-time ranking
        const user = await User.findOne({ username: myUsername }).collation(USERNAME_COLLATION).maxTimeMS(2000);
        if (user) {
          myCountryCode = user.countryCode || null;
          myNameGlow = user.cosmetics?.equipped?.nameGlow || null;
          const sortField = isXp ? 'totalXp' : 'elo';
          myScore = user[sortField];
          // A viewer with another flag is not on a country board.
          if (myScore && (!country || user.countryCode === country)) {
            // THE 670 BASELINE FLOOR APPLIES ONLY WHEN THE GHOST MASS IS IN
            // THE COUNTED POPULATION, which is exactly when the activity
            // window is NOT filtering. The floor exists to stop ~3.7M
            // never-played accounts at 670 from swallowing a player who dips
            // below it (see serverUtils/eloRankQuery.js). Once the window is
            // on, those accounts are already excluded by lastRankedAt, and
            // flooring anyway would merge genuinely different ACTIVE players
            // (say 500 and 670) onto one rank and break the invariant below.
            // XP is exempt: different mass, and a lifetime total is not a
            // contested position.
            const comparedScore = (!isXp && !windowApplies)
              ? rankQueryRating(myScore)
              : myScore;
            // Self-correcting 60s cache: the viewer's own score is IN the key,
            // so their own rating change always misses and recounts — only
            // OTHER players' movement can go stale, and the board list above
            // already carries the same 60s staleness. Counting 1.7M-4.5M index
            // keys is inherent to a live count, so the cache is what makes the
            // XP and unfiltered variants cheap.
            const countCacheKey = `rankcount_${sortField}_${comparedScore}_${windowApplies}_${country || 'all'}`;
            let betterUsersCount = getCachedData(countCacheKey);
            if (betterUsersCount === null) {
              const countQuery = User.countDocuments({
                ...(country ? { countryCode: country } : {}),
                [sortField]: { $gt: comparedScore },
                banned: false,
                // COUNT THE SAME POPULATION THE LIST SHOWS. Without this the rank
                // card said "#12" while the player sat 8th in the visible rows,
                // because the count still included everyone the window hid.
                // pendingNameChange joined Sep 1 2026 for the same reason: the
                // list has always excluded those rows, the count never did.
                pendingNameChange: { $ne: true },
                ...(windowApplies ? activeRankedFilter() : {})
              }).maxTimeMS(5000);
              if (windowApplies && country) {
                countQuery.hint({ countryCode: 1, banned: 1, pendingNameChange: 1, elo: -1, lastRankedAt: 1 });
              } else if (windowApplies) {
                // Planner fix, measured Sep 1 2026: left alone the planner picks
                // the bare {elo:-1} index and walks 4.48M documents (5.2s) to
                // apply the window filter; the ESR compound answers the same
                // count over ~45k index keys in 18ms. Hint only this variant —
                // it is the measured one, and the index is defined in User.js.
                countQuery.hint({ banned: 1, pendingNameChange: 1, elo: -1, lastRankedAt: 1 });
              }
              betterUsersCount = await countQuery;
              setCachedData(countCacheKey, betterUsersCount);
            }
            myRank = betterUsersCount + 1;
          }
          if (windowApplies) {
            const cutoff = Date.now() - RANKED_ACTIVITY_WINDOW_MS;
            myRankHidden = !user.lastRankedAt || new Date(user.lastRankedAt).getTime() < cutoff;
          }
        }
      }
    }

    const responseKey = isXp ? 'myXp' : 'myElo';
    // `activityWindowDays` is present ONLY when the window is in force on this
    // board. Both clients render the explanatory note and the show/hide toggle
    // off its presence, so during the migration grace they say nothing rather
    // than promising a rule that is not yet in force — and neither client needs
    // to know the rule to get it right. `inactiveShown` says which state the
    // rows are in; `myRankHidden` can only be true while they are filtered.
    return res.status(200).json({
      leaderboard,
      myRank,
      myCountryCode,
      myNameGlow,
      [responseKey]: myScore,
      ...(windowActive ? { activityWindowDays: RANKED_ACTIVITY_WINDOW_DAYS, inactiveShown: includeInactive, myRankHidden } : {})
    });

  } catch (error) {
    console.error('Leaderboard API error:', error);
    return res.status(500).json({
      message: 'An error occurred',
      error: error.message
    });
  }
}
