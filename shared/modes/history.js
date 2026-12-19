import { finishTime, MODE_LABEL_KEYS, quizOf, regionLabel } from './client.js';
import { partyQuizLabels, partyQuizOf } from './party.js';

// labelKey holds the i18n key (NOT a t() call) so the label is resolved at
// render time and updates on language switch — never call t() at module scope.
export const GAME_TYPES = {
  singleplayer: { labelKey: 'singleplayer', icon: '👤', color: '#4CAF50' },
  quiz: { labelKey: 'quizModes', icon: '🌍', color: '#26A69A' },
  ranked_duel: { labelKey: 'rankedDuel', icon: '⚔️', color: '#FF5722' },
  '2v2': { labelKey: 'twovtwo', icon: '🛡️', color: '#e91e63' },
  unranked_multiplayer: { labelKey: 'multiplayer', icon: '👥', color: '#2196F3' },
  private_multiplayer: { labelKey: 'privateGame', icon: '🔒', color: '#9C27B0' },
  daily_challenge: { labelKey: 'dailyChallenge', icon: '📅', color: '#FFC107' },
};

export function historyType(game) {
  return game.gameType === 'singleplayer' && quizOf(game.settings?.mode) ? 'quiz' : game.gameType;
}

export function historyFilters(counts) {
  return [
    { value: '', labelKey: 'historyAllGames', count: Object.values(counts).reduce((sum, n) => sum + n, 0) },
    ...Object.entries(GAME_TYPES).map(([value, { labelKey }]) => ({ value, labelKey, count: counts[value] || 0 })),
  ];
}

function historyMode(game) {
  if (game.gameType !== 'private_multiplayer') return null;
  const spec = partyQuizOf(game.settings?.mode);
  return spec?.enabled && spec.input === 'map' ? spec : null;
}

export function canOpenHistory(game) {
  return !game.userStats?.race || opensAsQuiz(game);
}

// A History row whose details open on the quiz globe (savedPartyQuiz).
export function opensAsQuiz(game) {
  return !!historyMode(game) || (game.gameType === 'singleplayer' && !!game.userStats?.race && !!quizOf(game.settings?.mode)?.race);
}

// A solo race, including older summaries without finds, uses the same
// renderer as a party's, as a board of one.
function savedSoloRace(game) {
  if (game.gameType !== 'singleplayer') return null;
  const { gameId, currentUserId, settings, players } = game;
  const me = players?.find(p => p.race);
  if (!me || !quizOf(settings?.mode)?.race) return null;
  const { mode, region, islands, raceOrder } = settings;
  const { count, tiers, findMs } = me.race;
  const order = raceOrder?.length === count && tiers?.length === count && findMs?.length === count ? raceOrder : [];
  return {
    gameData: {
      gameId, runId: gameId, mode, region: region || 'all', islands, state: 'end', history: true, solo: true,
      rounds: settings.rounds, players: [{ id: me.playerId, username: me.username, score: 0 }],
      race: { order, standings: [{ ...me.race, id: me.playerId, username: me.username, rank: 1 }] },
    },
    seat: currentUserId, blocked: true, timeOffset: 0,
  };
}

// Recreate only the final snapshot for the quiz renderer. Saved guesses
// and players both use account ids, falling back to socket ids for guests.
export function savedPartyQuiz(game) {
  const solo = savedSoloRace(game);
  if (solo) return solo;
  const spec = historyMode(game);
  if (!spec) return null;
  const { gameId, currentUserId, settings, players, rounds } = game;
  const { mode, region, islands, raceOrder } = settings;
  const gameData = {
    gameId, runId: gameId, mode, region: region || 'all', islands, state: 'end', history: true,
    rounds: settings.rounds, players: players.map(p => ({ id: p.playerId, username: p.username, score: p.totalPoints })),
  };
  if (spec.race) {
    if (!players.some(p => p.race)) return null;
    gameData.race = {
      order: raceOrder?.length === settings.rounds ? raceOrder : [],
      standings: players.filter(p => p.race).map(p => ({
        ...p.race, id: p.playerId, username: p.username, rank: p.finalRank || null,
      })),
    };
  } else {
    if (!rounds.length) return null;
    gameData.curRound = gameData.rounds = rounds.length;
    gameData.locations = rounds.map(r => r.location);
    gameData.roundHistory = rounds.map(({ location, allGuesses }, i) => ({
      round: i + 1, location,
      players: Object.fromEntries(allGuesses.map(p => [p.playerId, {
        username: p.username, lat: p.guessLat, long: p.guessLong, points: p.points,
      }])),
    }));
  }
  return { gameData, seat: currentUserId, blocked: true, timeOffset: 0 };
}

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
