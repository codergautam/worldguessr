import Game from '../models/Game.js';
import haversineDistance from '../components/utils/haversineDistance.js';

// How strong the game evidence behind a cheating report is, so the mod queue
// can show the clear cases first. It only orders the queue: it never bans
// anyone and never closes a report.
//
// Calibrated 2026-12-23 on ~2,500 cheating rulings from the 90 days before. In
// the newest 40% of them mods banned 96% of `obvious`, 81% of `likely` and 11%
// of `weak`. That is agreement with mods, not proof, and the cuts were picked
// with those rulings in view, so recheck them against later ones.
export const EVIDENCE = {
  windowDays: 30,
  maxGames: 40,
  highPoints: 4900,
  nearKm: 1,
  minRounds: 10,
  weakMinRounds: 30,
  obvious: { high: 0.4, near: 0.1 },
  likely: { high: 0.25, near: 0.05 },
  weakHigh: 0.05
};

// Queue order, strongest first. Reports with no tier sort between likely and weak.
export const TIER = { obvious: 2, likely: 1, normal: 0, weak: -1 };

// Pure: the account's rounds over a list of saved games.
export function scoreEvidence(games, accountId) {
  let rounds = 0;
  let high = 0;
  let near = 0;
  for (const game of games) {
    for (const round of game.rounds || []) {
      const guess = (round.playerGuesses || []).find(g => g.accountId === accountId);
      if (!guess) continue;
      rounds++;
      if (guess.points >= EVIDENCE.highPoints) high++;
      if (guess.guessLat != null && guess.guessLong != null
        && haversineDistance(round.location.lat, round.location.long, guess.guessLat, guess.guessLong) < EVIDENCE.nearKm) near++;
    }
  }
  return { rounds, high, near, tier: tierOf({ rounds, high, near }) };
}

function tierOf({ rounds, high, near }) {
  if (rounds < EVIDENCE.minRounds) return TIER.normal;
  const highRate = high / rounds;
  const nearRate = near / rounds;
  if (highRate >= EVIDENCE.obvious.high || nearRate >= EVIDENCE.obvious.near) return TIER.obvious;
  if (highRate >= EVIDENCE.likely.high || nearRate >= EVIDENCE.likely.near) return TIER.likely;
  if (rounds >= EVIDENCE.weakMinRounds && highRate < EVIDENCE.weakHigh && near === 0) return TIER.weak;
  return TIER.normal;
}

// The account's ranked and 2v2 games up to `at`. Throws when the read fails.
export async function loadEvidence(accountId, at = new Date()) {
  const games = await Game.find({
    'players.accountId': accountId,
    gameType: { $in: ['ranked_duel', '2v2'] },
    createdAt: { $gte: new Date(at.getTime() - EVIDENCE.windowDays * 24 * 60 * 60 * 1000), $lte: at }
  })
    .select('rounds.location.lat rounds.location.long rounds.playerGuesses.accountId rounds.playerGuesses.guessLat rounds.playerGuesses.guessLong rounds.playerGuesses.points')
    .sort({ createdAt: -1 })
    .limit(EVIDENCE.maxGames)
    .maxTimeMS(3000)
    .lean();
  return scoreEvidence(games, accountId);
}

// For filing a report: undefined (no evidence saved) when it does not apply or
// the read fails, because a report must never be lost over its queue position.
export async function evidenceForReport(reason, accountId) {
  if (reason !== 'cheating') return undefined;
  try {
    return await loadEvidence(accountId);
  } catch (error) {
    console.error('[reportEvidence] failed:', error?.message || error);
    return undefined;
  }
}
