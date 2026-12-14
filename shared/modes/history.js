import { finishTime, MODE_LABEL_KEYS, regionLabel } from './client.js';
import { partyQuizLabels } from './party.js';

// Races have no scored rounds to replay. Show the whole result on the card.
export function raceHistory(game, t, countryName) {
  const { race, finalRank } = game.userStats;
  if (!race) return null;
  const { mode, region, rounds } = game.settings;
  const stats = [
    race.elapsedMs != null
      ? [t('time'), finishTime(race.elapsedMs)]
      : [t('result'), t(race.left ? 'quizPartyLeft' : 'quizPartyTimesUp')],
  ];
  const details = [
    [t('gameMode'), t(MODE_LABEL_KEYS[mode])],
    [t('quizRegion'), regionLabel(mode, region, { t, countryName })],
  ];
  if (game.multiplayer) {
    if (finalRank) stats.push([t('rank'), `#${finalRank} / ${game.multiplayer.playerCount}`]);
    details.push([partyQuizLabels(t, mode, region).label, `${race.count} / ${rounds}`]);
  } else {
    stats.push([t('quizRaceTierFirst'), `${race.first} / ${rounds}`]);
  }
  return { stats, details };
}
