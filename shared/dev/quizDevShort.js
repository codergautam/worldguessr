// Dev tools only: the kit props for a dev setting of solo quiz runs, shared by
// web (components/quiz/KitRounds.js, `?quizShort=`) and the app's quiz page
// (embed/quizEntry.jsx, toggled on app/dev/quiz-ends).
//   '3'                a run of 3 rounds (races: 3 places)
//   'end-mixed'        each run opens on its end screen: some second tries and misses
//   'end-perfect'      ... every answer first try
//   'end-one'          ... one second try
//   'end-zero'         ... every answer missed
//   'end-<x>-nobest'   ... and the result is not a new best
// Callers also stop these runs from saving a best or posting a run.
import { getMode } from '@mapfinder/quiz-kit/core';

// Temporary for playtesting. Set to false to restore normal solo and party lengths.
const TWO_ROUND_QUIZZES = false;
export const QUIZ_TEST_ROUNDS = TWO_ROUND_QUIZZES ? 2 : 0;

export const DEV_QUIZ_SHORT_OPTIONS = ['0', '3', 'end-mixed', 'end-perfect', 'end-one', 'end-zero', 'end-mixed-nobest'];

export function devQuizShortProps(value) {
  const [kind, outcome, best] = String(value || '').split('-');
  if (kind === 'end') {
    // A record a made-up run never beats: a one-minute race, an unreachable score.
    const record = (mode) => (getMode(mode)?.race ? 60000 : Number.MAX_SAFE_INTEGER);
    return { devEnd: outcome || 'mixed', readBest: best === 'nobest' ? record : () => 0 };
  }
  const rounds = Math.max(0, parseInt(value, 10) || 0);
  return rounds ? { devRounds: rounds } : null;
}
