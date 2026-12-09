// A finished singleplayer quiz run, shared by web (components/quiz/runStore.js)
// and mobile: whether a total beats the stored best, and the storeGame body.

import { quizOf } from './client.js';

// A race's record is its time in ms, so lower wins; a score's record is higher.
export function isBetter(mode, total, had) {
  return quizOf(mode)?.race ? !(had > 0 && total >= had) : total > had;
}

// Where a best is kept. A race's World board with the island nations is a
// longer board (195 countries against 161), so it has its own best: the kit
// names the board in its readBest and saveBest calls ("islands").
export function bestId(mode, board) {
  return board === 'islands' ? `${mode}_islands` : mode;
}

// `history`: the run's round records (lat/long, guessLat/guessLong, points,
// timeTaken, xpEarned, and the quiz fields from quizRoundFields). The caller
// adds the session secret.
export function runBody({ spec, region, history }) {
  return {
    official: true,
    location: 'all',
    mode: spec.id,
    region: spec.supportsRegion ? region : undefined,
    rounds: history.map((h) => ({
      lat: h.guessLat, long: h.guessLong, actualLat: h.lat, actualLong: h.long, panoId: null,
      usedHint: !!h.usedHint, maxDist: 20000, roundTime: h.timeTaken, xp: h.xpEarned, points: h.points,
      country: h.country, mode: h.mode, lang: h.lang, text: h.text, choices: h.choices, label: h.label, image: h.image, choice: h.choice,
    })),
  };
}
