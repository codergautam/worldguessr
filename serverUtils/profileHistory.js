import Game from '../models/Game.js';

const empty = { current: 0, best: 0 };

// Projecting players.team and players.accountId separately drops missing
// fields independently. Match the actual player before reading their team.
export function teamForAccount(id) {
  return { $let: {
    vars: { player: { $first: { $filter: {
      input: '$players', as: 'p', cond: { $eq: ['$$p.accountId', id] },
    } } } },
    in: '$$player.team',
  } };
}

function streakStages(id, team) {
  const playerTeam = teamForAccount(id);
  const won = team
    ? { $and: [{ $in: [playerTeam, ['a', 'b']] }, { $eq: [playerTeam, '$result.winningTeam'] }] }
    : { $eq: ['$result.winner', id] };
  const next = { $add: ['$$value.current', 1] };
  return [
    { $match: { gameType: team ? '2v2' : 'ranked_duel' } },
    { $project: {
      endedAt: { $ifNull: ['$endedAt', '$createdAt'] },
      won: { $and: [{ $not: ['$result.isDraw'] }, won] },
      refunded: { $or: ['$winLossAdjusted', '$eloRefunded'] },
      sameSide: team ? { $eq: [playerTeam, '$refundOffenderTeam'] } : { $literal: false },
    } },
    // The refund path reverses opposing losses/draws. Winners and the
    // offender's teammate keep their outcome.
    { $match: { $or: [{ refunded: false }, { won: true }, { sameSide: true }] } },
    { $sort: { endedAt: 1, _id: 1 } },
    { $group: { _id: null, results: { $push: '$won' } } },
    { $replaceWith: { $reduce: {
      input: '$results', initialValue: empty,
      in: {
        current: { $cond: ['$$this', next, 0] },
        best: { $cond: ['$$this', { $max: ['$$value.best', next] }, '$$value.best'] },
      },
    } } },
  ];
}

const MINUTE = 60 * 1000;
// A request waits this long; a slower read keeps running and fills the cache.
const WAIT_MS = 1000;
const MAX_ENTRIES = 20000;

// In-process cache of pending and settled reads. A pending read is shared by
// concurrent requests, and a failed or timed-out read is remembered as null
// for failMs so a slow account is not re-queried on every load.
const cache = new Map();

function remember(key, { ttlMs, failMs }, read) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const entry = { expires: Infinity };
  entry.value = read().then(result => {
    entry.expires = Date.now() + ttlMs;
    return result;
  }, error => {
    console.error('Error reading profile history:', error.message);
    entry.expires = Date.now() + failMs;
    return null;
  });
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
  return entry.value;
}

function within(promise, ms) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(resolve, ms, null); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// Games that ended before playTimeSince never change, so their total is kept
// for a day. Without playTimeSince every saved game counts.
const PLAY_TIME = { ttlMs: 24 * 60 * MINUTE, failMs: 60 * MINUTE, maxTimeMS: 5000 };
function playTime(user, id) {
  const since = user.playTimeSince ? new Date(user.playTimeSince) : null;
  const key = `profilePlayTime:${id}:${since ? since.getTime() : 'all:' + user.totalGamesPlayed}`;
  return remember(key, PLAY_TIME, async () => {
    const [row] = await Game.aggregate([
      { $match: { 'players.accountId': id, ...(since ? { endedAt: { $lt: since } } : {}) } },
      { $group: { _id: null, seconds: { $sum: { $max: [0, '$totalDuration'] } } } },
    ]).option({ maxTimeMS: PLAY_TIME.maxTimeMS });
    return row?.seconds ?? 0;
  });
}

// Only ranked games, through the { gameType, players.accountId } index, with
// rounds dropped right after the fetch. 1v1 counters can land before the game
// document; totalGamesPlayed changes after it is saved, so even a racing
// lookup gets a new key.
const STREAKS = { ttlMs: 60 * MINUTE, failMs: 10 * MINUTE, maxTimeMS: 3000 };
function streaks(user, id) {
  const version = [user.totalGamesPlayed, user.duels_wins, user.duels_losses, user.duels_tied,
    user.team2v2_wins, user.team2v2_losses, user.team2v2_tied];
  return remember(`profileStreaks:${id}:${version.join(':')}`, STREAKS, async () => {
    const [{ solo, team }] = await Game.aggregate([
      { $match: { gameType: { $in: ['ranked_duel', '2v2'] }, 'players.accountId': id } },
      { $project: {
        gameType: 1, endedAt: 1, createdAt: 1, result: 1, winLossAdjusted: 1, eloRefunded: 1,
        refundOffenderTeam: 1, 'players.accountId': 1, 'players.team': 1,
      } },
      { $facet: { solo: streakStages(id, false), team: streakStages(id, true) } },
    ]).option({ maxTimeMS: STREAKS.maxTimeMS });
    return { solo: solo[0] ?? empty, team: team[0] ?? empty };
  });
}

// No rounds or player identifiers are returned or cached. A stat that is not
// ready within WAIT_MS is null for this response.
export async function profileHistory(user) {
  const id = String(user._id);
  const [time, streak] = await Promise.all([
    within(playTime(user, id), WAIT_MS),
    within(streaks(user, id), WAIT_MS),
  ]);
  return {
    playTimeSeconds: time == null ? null : time + (user.playTimeMs ?? 0) / 1000,
    winStreak: streak?.solo ?? null,
    winStreak2v2: streak?.team ?? null,
  };
}
