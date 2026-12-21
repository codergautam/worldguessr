import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The history reads go through a mocked Game model: these tests pin how often
// the database is asked, not what MongoDB computes (profileHistory.test.js).
const aggregate = vi.fn();
vi.mock('../models/Game.js', () => ({ default: { aggregate: (...args) => aggregate(...args) } }));
const { profileHistory } = await import('../serverUtils/profileHistory.js');

const isStreakRead = pipeline => !!pipeline[0].$match.gameType;
const streakRows = [{ _id: 'ranked_duel', outcomes: [true, true, true, false, true, true] }];

// answer(pipeline) returns the rows, or a promise of them.
function serve(answer) {
  aggregate.mockImplementation(pipeline => ({
    option: () => Promise.resolve().then(() => answer(pipeline)),
  }));
}

let n = 0;
function user(extra = {}) {
  n += 1;
  return {
    _id: 'u' + n + '_' + Math.random().toString(36).slice(2), totalGamesPlayed: 10,
    duels_wins: 1, duels_losses: 1, duels_tied: 0, playTimeMs: 4000, ...extra,
  };
}

beforeEach(() => {
  aggregate.mockReset();
  serve(pipeline => (isStreakRead(pipeline) ? streakRows : [{ seconds: 6 }]));
});
afterEach(() => vi.useRealTimers());

describe('profileHistory database reads', () => {
  it('reads ranked games only, without rounds, and bounds both reads', async () => {
    const u = user({ playTimeSince: new Date(5000) });
    expect(await profileHistory(u)).toEqual({
      playTimeSeconds: 10, winStreak: { current: 2, best: 3 }, winStreak2v2: { current: 0, best: 0 },
    });
    const [time, streak] = [aggregate.mock.calls.find(c => !isStreakRead(c[0]))[0],
      aggregate.mock.calls.find(c => isStreakRead(c[0]))[0]];
    expect(time[0].$match).toEqual({ 'players.accountId': u._id, endedAt: { $lt: new Date(5000) } });
    expect(streak[0].$match).toEqual({ gameType: { $in: ['ranked_duel', '2v2'] }, 'players.accountId': u._id });
    expect(streak[1].$project).toBeDefined();
    expect(streak[1].$project.rounds).toBeUndefined();
  });

  it('serves repeat loads from the cache', async () => {
    const u = user();
    await profileHistory(u);
    expect(aggregate).toHaveBeenCalledTimes(2);
    expect(await profileHistory({ ...u })).toMatchObject({ playTimeSeconds: 10 });
    expect(aggregate).toHaveBeenCalledTimes(2);
  });

  it('shares one read between concurrent loads', async () => {
    const u = user();
    await Promise.all([profileHistory(u), profileHistory(u), profileHistory(u)]);
    expect(aggregate).toHaveBeenCalledTimes(2);
  });

  it('keeps the play time baseline across games once playTimeSince is set, but refreshes streaks', async () => {
    const u = user({ playTimeSince: new Date(5000) });
    await profileHistory(u);
    await profileHistory({ ...u, totalGamesPlayed: 11, playTimeMs: 9000 });
    expect(aggregate.mock.calls.filter(c => !isStreakRead(c[0]))).toHaveLength(1);
    expect(aggregate.mock.calls.filter(c => isStreakRead(c[0]))).toHaveLength(2);
    // The live part of play time still comes from the account itself.
    expect((await profileHistory({ ...u, totalGamesPlayed: 11, playTimeMs: 9000 })).playTimeSeconds).toBe(15);
  });

  it('remembers a failed read as null and retries only after the negative TTL', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    serve(pipeline => {
      if (isStreakRead(pipeline)) throw new Error('operation exceeded time limit');
      return [{ seconds: 6 }];
    });
    const u = user();
    expect(await profileHistory(u)).toEqual({ playTimeSeconds: 10, winStreak: null, winStreak2v2: null });
    await profileHistory(u);
    expect(aggregate.mock.calls.filter(c => isStreakRead(c[0]))).toHaveLength(1);

    serve(pipeline => (isStreakRead(pipeline) ? streakRows : [{ seconds: 6 }]));
    vi.advanceTimersByTime(9 * 60 * 1000);
    expect((await profileHistory(u)).winStreak).toBeNull();
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect((await profileHistory(u)).winStreak).toEqual({ current: 2, best: 3 });
    expect(aggregate.mock.calls.filter(c => isStreakRead(c[0]))).toHaveLength(2);
    error.mockRestore();
  });

  it('answers a slow read with null within a second and caches it when it lands', async () => {
    vi.useFakeTimers();
    let finish;
    serve(pipeline => (isStreakRead(pipeline) ? streakRows : new Promise(resolve => { finish = resolve; })));
    const u = user();
    const pending = profileHistory(u);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toMatchObject({ playTimeSeconds: null, winStreak: { current: 2, best: 3 } });

    finish([{ seconds: 600 }]);
    await vi.advanceTimersByTimeAsync(0);
    expect((await profileHistory(u)).playTimeSeconds).toBe(604);
    expect(aggregate).toHaveBeenCalledTimes(2);
  });
});
