// A singleplayer quiz run's keeping: the best total per mode (this device)
// and the storeGame save for signed-in players. QuizGame and QuizFind both
// finish runs through here.

import gameStorage from '../utils/localStorage';
import { isBetter, runBody } from '../../shared/modes/run.js';

const bestKey = (mode) => `wg_quiz_best_${mode}`;

export function readBest(mode) {
  const v = parseInt(gameStorage.getItem(bestKey(mode)) || '0', 10);
  return Number.isFinite(v) ? v : 0;
}

export function saveBest(mode, total) {
  if (!isBetter(mode, total, readBest(mode))) return;
  try { gameStorage.setItem(bestKey(mode), String(total)); } catch {}
}

export function postRun({ session, spec, region, history }) {
  if (!session?.token?.secret || !history.length || typeof window === 'undefined' || !window.cConfig?.apiUrl) return;
  fetch(window.cConfig.apiUrl + '/api/storeGame', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: session.token.secret, ...runBody({ spec, region, history }) }),
  }).catch((e) => console.error(e));
}
