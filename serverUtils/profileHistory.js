import Game from '../models/Game.js';
import ModerationLog from '../models/ModerationLog.js';
import User from '../models/User.js';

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

// A refund marks the whole game. Only opponents have their loss or draw
// reversed, so a player whose own games were refunded still has streak breaks.
function rankedResults(id) {
  const team = { $eq: ['$gameType', '2v2'] };
  const playerTeam = teamForAccount(id);
  const won = { $cond: [team,
    { $and: [{ $in: [playerTeam, ['a', 'b']] }, { $eq: [playerTeam, '$result.winningTeam'] }] },
    { $eq: ['$result.winner', id] },
  ] };
  const result = { $project: { gameType: 1, endedAt: 1, outcome: '$won' } };
  const side = { $cond: [team, { $map: {
    input: { $filter: { input: '$players', cond: { $eq: ['$$this.team', '$playerTeam'] } } },
    in: '$$this.accountId',
  } }, [id]] };
  // The deletion cascade clears accountId but preserves the team. A guest
  // must never be treated as a deleted player.
  const deletedTeams = { $map: {
    input: { $filter: { input: '$players', cond: { $and: [
      { $not: ['$$this.accountId'] }, { $eq: ['$$this.username', '[Deleted User]'] },
    ] } } },
    in: '$$this.team',
  } };
  return [
    { $project: {
      gameType: 1, refundOffenderTeam: 1, refundBatchId: 1, eloRefundedAt: 1,
      'players.accountId': 1, 'players.team': 1, 'players.username': 1, winLossAdjustedBy: 1,
      playerTeam: { $cond: [team, playerTeam, null] },
      endedAt: { $ifNull: ['$endedAt', '$createdAt'] },
      won: { $and: [{ $not: ['$result.isDraw'] }, won] },
      refunded: { $or: ['$winLossAdjusted', '$eloRefunded'] },
    } },
    { $facet: {
      kept: [
        { $match: { $or: [
          { refunded: false }, { won: true },
          { refundOffenderTeam: { $in: ['a', 'b'] }, $expr: { $eq: ['$playerTeam', '$refundOffenderTeam'] } },
        ] } },
        result,
      ],
      // A receipt is written with the counter reversal even when no ELO was lost.
      batched: [
        { $match: { gameType: 'ranked_duel', refunded: true, won: false, refundBatchId: { $ne: null } } },
        { $lookup: {
          from: User.collection.name, as: 'account',
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', { $toObjectId: id }] } } },
            { $project: { batches: { $map: {
              input: { $objectToArray: { $ifNull: ['$refundReceipts', {}] } }, in: '$$this.k',
            } } } },
          ],
        } },
        { $unwind: '$account' },
        { $match: { $expr: { $not: [{ $in: [{ $toString: '$refundBatchId' }, '$account.batches'] }] } } },
        result,
      ],
      // Legacy refunds ran before the moderation log was saved. Match the
      // closest action across both sides, not every player banned that hour.
      legacy: [
        { $match: {
          refunded: true, won: false, refundOffenderTeam: null, refundBatchId: null, eloRefundedAt: { $type: 'date' },
        } },
        { $lookup: {
          from: ModerationLog.collection.name, localField: 'players.accountId', foreignField: 'targetUser.accountId', as: 'actions',
          let: { at: '$eloRefundedAt', ended: '$endedAt', backfill: { $and: [team, { $not: ['$winLossAdjustedBy'] }] } },
          pipeline: [
            { $match: {
              actionType: { $in: ['ban_permanent', 'ban_temporary', 'user_deleted'] },
              $expr: { $or: [
                { $and: [
                  { $gte: ['$createdAt', '$$at'] }, { $lte: ['$createdAt', { $add: ['$$at', 60 * MINUTE] }] },
                  { $ne: ['$eloRefund.gamesMarkedRefunded', 0] },
                ] },
                // The 2v2 backfill covered earlier permanent bans, including
                // bans that hadn't refunded any duels at the time.
                { $and: [
                  '$$backfill', { $eq: ['$actionType', 'ban_permanent'] },
                  { $gte: ['$createdAt', '$$ended'] }, { $lt: ['$createdAt', '$$at'] },
                ] },
              ] },
            } },
            { $project: { account: '$targetUser.accountId', gap: { $abs: { $subtract: ['$createdAt', '$$at'] } } } },
            { $sort: { gap: 1, _id: 1 } },
            { $limit: 1 },
          ],
        } },
        { $project: {
          gameType: 1, endedAt: 1,
          outcome: { $switch: {
            branches: [
              { case: { $gt: [{ $size: '$actions' }, 0] },
                then: { $cond: [{ $in: [{ $first: '$actions.account' }, side] }, 'legacy', null] } },
              { case: { $not: [team] }, then: null },
              { case: { $setEquals: [deletedTeams, ['$playerTeam']] }, then: 'legacy' },
              { case: { $setEquals: [deletedTeams, ['a', 'b']] }, then: 'unknown' },
            ],
            default: null,
          } },
        } },
        { $match: { outcome: { $ne: null } } },
      ],
    } },
    { $project: { games: { $concatArrays: ['$kept', '$batched', '$legacy'] } } },
    { $unwind: '$games' },
    { $sort: { 'games.endedAt': 1, 'games._id': 1 } },
    { $group: { _id: '$games.gameType', outcomes: { $push: '$games.outcome' } } },
  ];
}

// Booleans are definite results. Legacy losses are inferred from the audit
// log. When both teams have deletions, count an unknown loss only if the
// saved record requires every candidate. Never assign losses by position.
function winStreak(outcomes = [], wins, losses, ties) {
  const checkRecord = !ties && wins === outcomes.filter(v => v === true).length;
  const skipLegacy = checkRecord && losses === outcomes.filter(v => v === false).length;
  const includeUnknown = checkRecord && losses === outcomes.length - wins;
  let current = 0, best = 0;
  for (const outcome of outcomes) {
    if (outcome === 'legacy' && skipLegacy) continue;
    if (outcome === 'unknown' && !includeUnknown) continue;
    current = outcome === true ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return { current, best };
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
    const rows = await Game.aggregate([
      { $match: { gameType: { $in: ['ranked_duel', '2v2'] }, 'players.accountId': id } },
      ...rankedResults(id),
    ]).option({ maxTimeMS: STREAKS.maxTimeMS });
    const solo = rows.find(row => row._id === 'ranked_duel')?.outcomes;
    const team = rows.find(row => row._id === '2v2')?.outcomes;
    return {
      solo: winStreak(solo, user.duels_wins, user.duels_losses, user.duels_tied),
      team: winStreak(team, user.team2v2_wins, user.team2v2_losses, user.team2v2_tied),
    };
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
