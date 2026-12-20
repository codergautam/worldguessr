// A finished singleplayer quiz run, shared by web (components/quiz/runStore.js)
// and mobile: whether a total beats the stored best, and the storeGame body.

import { quizOf } from './client.js';

export const QUIZ_RANK_LIMIT = 50;

// Only send the board and value for a guest preview. The full run stays on
// the device until the player chooses to sign in and submit it.
export function quizPreview({ mode, region, rounds, race }) {
  return {
    mode, region, islands: race?.islands ?? false,
    value: race ? race.elapsedMs : rounds.reduce((sum, r) => sum + r.points, 0),
  };
}

// A race's record is its time in ms, so lower wins; a score's record is higher.
export function isBetter(mode, total, had) {
  return quizOf(mode)?.race ? !(had > 0 && total >= had) : total > had;
}

// Where a best is kept. A race's World board with the small nations is a
// longer board (195 countries against 155), so it has its own best: the kit
// names the board in its readBest and saveBest calls ("islands"). A mode with
// its own regions (States) keeps one per region: the kit names the country.
export function bestId(mode, board) {
  return board === 'islands' || (board && quizOf(mode)?.regions?.includes(board)) ? `${mode}_${board}` : mode;
}

// Every board a mode keeps a best for (readBest takes the board, not the
// id): a mode's own regions, a race's world board with and without the
// small nations, else the one best (undefined).
export function bestBoards(mode) {
  const q = quizOf(mode);
  if (q?.regions) return [...q.regions];
  return q?.race ? [undefined, 'islands'] : [undefined];
}

// Every best a mode keeps (for a store that loads them all at once).
export function bestIds(mode) {
  return bestBoards(mode).map((board) => bestId(mode, board));
}

// The board whose best the hub shows beside a mode: a mode's own region
// (States: the chosen country); a race's world board, with or without the
// small nations; null for a race on a continent (such a run sets no best,
// so none shows); undefined for a score mode (one best).
export function hubBoard(mode, region, islands) {
  const q = quizOf(mode);
  if (q?.regions) return region;
  if (!q?.race) return undefined;
  return region !== 'all' ? null : islands ? 'islands' : undefined;
}

// `history`: the run's round records (lat/long, guessLat/guessLong, points,
// timeTaken, xpEarned, and the quiz fields from quizRoundFields). The caller
// adds the session secret.
export function runBody({ spec, region, history, race }) {
  return {
    official: true,
    location: 'all',
    mode: spec.id,
    region: spec.supportsRegion ? region : undefined,
    ...(race && { race }),
    rounds: history.map((h) => ({
      lat: h.guessLat, long: h.guessLong, actualLat: h.lat, actualLong: h.long, panoId: null,
      usedHint: !!h.usedHint, maxDist: 20000, roundTime: h.timeTaken, xp: h.xpEarned, points: h.points,
      country: h.country, mode: h.mode, lang: h.lang, text: h.text, choices: h.choices, label: h.label, image: h.image, choice: h.choice,
    })),
  };
}
