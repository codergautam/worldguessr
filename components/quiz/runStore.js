// A singleplayer quiz run's keeping: the best total per mode (this device;
// a race also names its board, see bestId) and the storeGame save for
// signed-in players. QuizGame and QuizFind both finish runs through here.

import gameStorage from '../utils/localStorage';
import { bestId, isBetter, quizPreview, runBody } from '../../shared/modes/run.js';

const bestKey = (mode, board) => `wg_quiz_best_${bestId(mode, board)}`;

export function readBest(mode, board) {
  const v = parseInt(gameStorage.getItem(bestKey(mode, board)) || '0', 10);
  return Number.isFinite(v) ? v : 0;
}

export function saveBest(mode, total, board) {
  if (!isBetter(mode, total, readBest(mode, board))) return;
  try { gameStorage.setItem(bestKey(mode, board), String(total)); } catch {}
}

function sendRun(path, body) {
  if (typeof window === 'undefined' || !window.cConfig?.apiUrl) return;
  return fetch(window.cConfig.apiUrl + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(res => res.ok ? res.json() : null).catch(() => null);
}

export function previewRun(run) {
  if (!run.history.length && !run.race) return;
  return sendRun('/api/quizLeaderboard', quizPreview(runBody(run)));
}

export function postRun({ session, ...run }) {
  if (!session?.token?.secret || (!run.history.length && !run.race)) return;
  return sendRun('/api/storeGame', { secret: session.token.secret, ...runBody(run) });
}
