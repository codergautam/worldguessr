import { partyQuizOf } from './party.js';

// One start per player per run, independent of sign-in and Game History.
// Keep the payload explicit: a party snapshot also contains names and IDs.
function quizRun(send, { mode, region, islands }, type) {
  const params = { quiz_mode: mode, quiz_type: type, quiz_region: region || 'all', quiz_islands: islands ? 'yes' : 'no' };
  let startedAt;
  let finished = false;
  return {
    start(replay = false) {
      if (startedAt != null && (!finished || !replay)) return;
      startedAt = Date.now();
      finished = false;
      send('quiz_start', params);
      if (replay) send('quiz_replay', params);
    },
    finish() {
      if (startedAt == null || finished) return;
      finished = true;
      send('quiz_finish', { ...params, quiz_duration_s: Math.max(0, Math.round((Date.now() - startedAt) / 1000)) });
    },
  };
}

export function soloQuizAnalytics(send, board) {
  const run = quizRun(send, board, 'solo');
  return { start: () => run.start(), replay: () => run.start(true), finish: run.finish };
}

// Keep this at the client level: a rejoin can remount the party screen.
export function partyQuizAnalytics(send) {
  let last;
  return (game) => {
    if (!game?.runId || !game.myId) return;
    const spec = partyQuizOf(game.mode);
    if (!spec) return;
    const { runId, gameId, mode, race, myId, state } = game;
    if (spec.race && (race?.runId !== runId || !race.order?.length || race.progress?.[myId] == null)) return;
    if (last?.runId !== runId) {
      if (state !== 'guess' || race?.standings) return;
      const replay = !!gameId && last?.gameId === gameId && last.mode === mode;
      last = { runId, gameId, mode, run: quizRun(send, game, 'party') };
      last.run.start(replay);
    }
    const finished = spec.race
      ? race.progress[myId] === race.order.length || race.standings?.some(row => row.id === myId && row.elapsedMs != null)
      : state === 'end';
    if (finished) last.run.finish();
  };
}
