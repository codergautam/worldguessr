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

// One indexed history read for all three stats. No rounds or player
// identifiers are returned or cached.
export async function profileHistory(user) {
  const id = String(user._id);
  const query = Game.aggregate([
    { $match: { 'players.accountId': id } },
    { $facet: {
      time: [
        ...(user.playTimeSince ? [{ $match: { endedAt: { $lt: user.playTimeSince } } }] : []),
        { $group: { _id: null, seconds: { $sum: { $max: [0, '$totalDuration'] } } } },
      ],
      solo: streakStages(id, false),
      team: streakStages(id, true),
    } },
  ]).option({ maxTimeMS: 1000 });

  // 1v1 counters can land before the game document. totalGamesPlayed
  // changes after it is saved, so even a racing lookup gets a new key.
  const version = [user.playTimeSince?.getTime(), user.totalGamesPlayed, user.duels_wins, user.duels_losses, user.duels_tied,
    user.team2v2_wins, user.team2v2_losses, user.team2v2_tied];
  if (query.cache) query.cache(120, `profileHistory:${id}:${version.join(':')}`);
  const [{ time, solo, team }] = await query;
  return {
    playTimeSeconds: (time[0]?.seconds ?? 0) + (user.playTimeMs ?? 0) / 1000,
    winStreak: solo[0] ?? empty,
    winStreak2v2: team[0] ?? empty,
  };
}
