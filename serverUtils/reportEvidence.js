import { CUTS, loadCheatScore } from './cheatScore.js';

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
