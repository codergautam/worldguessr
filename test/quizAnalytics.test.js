import { describe, expect, it, vi } from 'vitest';
import { QUIZ_IDS } from '../shared/modes/client.js';
import { partyQuizOf } from '../shared/modes/party.js';
import { soloQuizAnalytics, partyQuizAnalytics } from '../shared/modes/quizAnalytics.js';

describe.each(QUIZ_IDS)('%s quiz analytics', mode => {
  const board = { mode, region: mode === 'states' ? 'US' : 'all', islands: false };
  it('counts one solo start and finish per run, including a resumed replay', () => {
    const send = vi.fn();
    const track = soloQuizAnalytics(send, board);
    track.finish();
    track.start();
    track.start();
    track.finish();
    track.finish();
    track.replay();
    track.replay();
    track.finish();
    expect(send.mock.calls.map(([name]) => name)).toEqual(['quiz_start', 'quiz_finish', 'quiz_start', 'quiz_replay', 'quiz_finish']);
    expect(send.mock.calls[0][1]).toMatchObject({ quiz_mode: mode, quiz_type: 'solo', quiz_region: board.region });
  });

  it('deduplicates party snapshots, review and reconnects, and counts a new run in the same room', () => {
    const send = vi.fn();
    const update = partyQuizAnalytics(send);
    const race = partyQuizOf(mode).race ? { runId: 'one', order: ['a', 'b'], progress: { me: 0 } } : null;
    const room = { ...board, gameId: 'private', runId: 'one', myId: 'me', state: 'guess', race };
    update({ ...room, state: 'getready' });
    update({ ...room, state: 'end' });
    expect(send).not.toHaveBeenCalled();
    update(room);
    update({ ...room, state: 'getready' });
    update(room);
    if (race) {
      update({ ...room, race: { ...race, progress: { other: 2, me: 1 } } });
      expect(send).toHaveBeenCalledTimes(1);
      update({ ...room, race: { ...race, progress: { me: 2 } } });
    }
    update({ ...room, state: 'end' });
    update({ ...room, state: 'end' });
    update({ ...room, runId: 'two', race: race && { ...race, runId: 'two' } });
    expect(send.mock.calls.map(([name]) => name)).toEqual(['quiz_start', 'quiz_finish', 'quiz_start', 'quiz_replay']);
    expect(send.mock.calls[0][1]).toMatchObject({ quiz_mode: mode, quiz_type: 'party', quiz_region: board.region });
    expect(JSON.stringify(send.mock.calls)).not.toContain('private');
  });
});

it('does not credit a race timeout, missing board, or spectator as a completion', () => {
  const send = vi.fn();
  const update = partyQuizAnalytics(send);
  const room = { mode: 'countries', state: 'guess', myId: 'me', runId: 'one' };
  update(room);
  const race = { runId: 'one', order: ['a', 'b'], progress: { other: 2 } };
  update({ ...room, race });
  expect(send).not.toHaveBeenCalled();
  update({ ...room, race: { ...race, progress: { me: 1 } } });
  update({ ...room, state: 'end', race: { ...race, standings: [{ id: 'me', elapsedMs: null }] } });
  expect(send.mock.calls.map(([name]) => name)).toEqual(['quiz_start']);
});
