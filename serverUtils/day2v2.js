import Game from '../models/Game.js';
import { duoResults } from './duos.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What a set of saved 2v2 games did to each player's 2v2 rating and each duo's
 * record. Refunded games count the way the refund left them: the lost rating
 * is back, and the loss or tie against the banned team is gone.
 *
 * @returns {{ gains: Map<string, number>, duos: Array<{a: string, b: string, wins: number, losses: number, ties: number}> }}
 */
export function tally2v2(games) {
  const gains = new Map();
  const duos = new Map();
  for (const game of games) {
    for (const { accountId, elo } of game.players) {
      // An unrated game has no change.
      if (!accountId || typeof elo?.change !== 'number') continue;
      gains.set(accountId, (gains.get(accountId) || 0) + elo.change + (elo.refund || 0));
    }
    for (const { a, b, team, outcome } of duoResults(game.players, game.result || {})) {
      if (game.eloRefunded && game.refundOffenderTeam && team !== game.refundOffenderTeam && outcome !== 'win') continue;
      const key = `${a}_${b}`;
      if (!duos.has(key)) duos.set(key, { a, b, wins: 0, losses: 0, ties: 0 });
      duos.get(key)[{ win: 'wins', loss: 'losses', tie: 'ties' }[outcome]]++;
    }
  }
  return { gains, duos: [...duos.values()] };
}

/** The last 24 hours of 2v2, read through the { gameType, createdAt } index. */
export async function read2v2Day() {
  const games = await Game.aggregate([
    { $match: { gameType: '2v2', createdAt: { $gte: new Date(Date.now() - DAY_MS) } } },
    { $project: {
      _id: 0, 'players.accountId': 1, 'players.team': 1, 'players.elo': 1,
      'result.winningTeam': 1, 'result.isDraw': 1, eloRefunded: 1, refundOffenderTeam: 1,
    } },
  ]).option({ maxTimeMS: 5000 });
  return tally2v2(games);
}
