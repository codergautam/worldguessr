import haversineDistance from '../components/utils/haversineDistance.js';
import { CUTS, isPinpoint, loadCheatScore } from './cheatScore.js';

// The AI score saved on a cheating report when it is filed, so the mod queue can
// show the clear cases first. It only orders the queue: it never bans anyone and
// never closes a report.

// Queue order, strongest first. Players with no score count as normal.
export const TIER = { obvious: 2, likely: 1, normal: 0, weak: -1 };

export function tierOf(chance) {
  if (chance == null) return TIER.normal;
  if (chance >= CUTS.obvious) return TIER.obvious;
  if (chance >= CUTS.likely) return TIER.likely;
  return chance <= CUTS.unlikely ? TIER.weak : TIER.normal;
}

// Null without the model. Throws when a read fails.
export async function loadEvidence(accountId, options) {
  const score = await loadCheatScore(accountId, options);
  return score && { ...score, tier: tierOf(score.chance) };
}

// For filing a report: undefined (no evidence saved) when it does not apply or
// the read fails, because a report must never be lost over its queue position.
export async function evidenceForReport(reason, accountId, filing) {
  if (reason !== 'cheating') return undefined;
  try {
    return await loadEvidence(accountId, { filing }) ?? undefined;
  } catch (error) {
    console.error('[reportEvidence] failed:', error?.message || error);
    return undefined;
  }
}

// How the reported player did in one reported game, for picking which game a
// moderator should open first. `rank` is higher for more rounds of 4,900+, and
// counts a short game for less: 5 of 5 beats 1 of 1.
export function gameFacts(game, accountId) {
  const guesses = (game?.rounds || [])
    .map(round => ({ ...(round.playerGuesses || []).find(g => g.accountId === accountId), location: round.location }))
    .filter(g => g.accountId);
  if (!guesses.length) return null;
  const high = guesses.filter(g => g.points >= 4900).length;
  const times = guesses.map(g => g.timeTaken).sort((a, b) => a - b);
  const meters = (g) => (g.guessLat == null || g.guessLong == null ? null
    : haversineDistance(g.location.lat, g.location.long, g.guessLat, g.guessLong) * 1000);
  return {
    rounds: guesses.length,
    pinpoint: guesses.filter(g => isPinpoint(meters(g), g.timeTaken)).length,
    high,
    average: Math.round(guesses.reduce((sum, g) => sum + g.points, 0) / guesses.length),
    time: Math.round(times[Math.floor((times.length - 1) / 2)]), // median seconds
    rank: high / (guesses.length + 2)
  };
}

// Most fast pinpoint guesses first, then the most revealing game, better scores, faster guesses. Reports
// with no game to judge keep their order at the end.
export function byRevealing(a, b) {
  const [x, y] = [a.gameFacts, b.gameFacts];
  if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
  return y.pinpoint - x.pinpoint || y.rank - x.rank || y.average - x.average || x.time - y.time;
}
