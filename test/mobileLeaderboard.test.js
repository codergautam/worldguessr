import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';

// Run the screen's request callback with controlled response ordering.
const screen = readFileSync(new URL('../mobile/app/(tabs)/leaderboard.tsx', import.meta.url), 'utf8');
const callback = screen.match(/const fetchLeaderboard = useCallback\((async \(\) => \{[\s\S]*?\n  \}), \[/)[1];
const request = new Function('api', 'mode', 'requestId', 'setData', 'setError', 'setLoading', 'setRefreshing', `
  const session = null, timePeriod = 'allTime', showInactive = false;
  const request = { mode }, requestKey = mode, responses = { current: new Map() };
  return (${callback})();
`);

it('keeps the latest board when an earlier request finishes or fails late', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const latest = Promise.withResolvers();
  const api = { leaderboard: vi.fn().mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise).mockReturnValueOnce(latest.promise) };
  const id = { current: 0 };
  const data = vi.fn(), error = vi.fn(), loading = vi.fn(), refreshing = vi.fn();
  const load = mode => request(api, mode, id, data, error, loading, refreshing);
  const old = load('elo');
  const stale = load('xp');
  const current = load('elo2v2');
  second.reject(new Error('old board'));
  await stale;
  expect(error).not.toHaveBeenCalledWith(true);
  expect(loading).not.toHaveBeenCalled();
  expect(refreshing).not.toHaveBeenCalled();
  latest.resolve('2v2');
  await current;
  first.resolve('1v1');
  await old;
  expect(data).toHaveBeenCalledExactlyOnceWith('2v2');
  expect(loading).toHaveBeenCalledExactlyOnceWith(false);
  expect(refreshing).toHaveBeenCalledExactlyOnceWith(false);
});
