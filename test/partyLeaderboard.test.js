import { afterEach, expect, it, vi } from 'vitest';
import User from '../models/User.js';
import handler from '../api/leaderboard.js';

afterEach(() => vi.restoreAllMocks());

it('uses the same 2v2 ranks for tied rows and the viewer, respecting the active filter', async () => {
  const active = ['A', 'B', 'C'].map((username, i) => ({
    username, elo2v2: i < 2 ? 1500 : 1400, lastRanked2v2At: new Date(),
  }));
  const all = [{ username: 'Inactive', elo2v2: 1600 }, ...active];
  const outside = { username: 'Outside', elo2v2: 1200, lastRanked2v2At: new Date() };
  vi.spyOn(User, 'find').mockImplementation(query => ({
    sort() { return this; }, limit() { return this; }, lean() { return this; },
    maxTimeMS: async () => query.lastRanked2v2At ? active : all,
  }));
  vi.spyOn(User, 'findOne').mockImplementation(({ username }) => ({
    collation() { return this; }, maxTimeMS: async () => [...all, outside].find(row => row.username === username),
  }));
  const count = vi.spyOn(User, 'countDocuments').mockImplementation(query => ({
    maxTimeMS: async () => (query.lastRanked2v2At ? active : all).filter(row => row.elo2v2 > query.elo2v2.$gt).length,
  }));
  const board = (username, includeInactive = 'false') => handler({
    method: 'GET', query: { mode: 'elo2v2', username, includeInactive },
  }, { status() { return this; }, json: data => data });
  const tied = await board('B');
  expect(tied.leaderboard.map(row => row.rank)).toEqual([1, 1, 3]);
  expect(tied.myRank).toBe(1);
  expect(await board('Inactive')).toMatchObject({ myRankHidden: true, myRank: 1 });
  count.mockClear();
  const included = await board('Inactive', 'true');
  expect(included.myRank).toBe(1);
  expect(included.leaderboard.map(row => row.rank)).toEqual([1, 2, 2, 4]);
  active[1].elo2v2 = 1300;
  expect(await board('B')).toMatchObject({ myRank: 1, myElo: 1500 });
  expect(count).not.toHaveBeenCalled();
  expect(await board('Outside')).toMatchObject({ myRank: 4, myElo: 1200 });
  expect(await board('Outside', 'true')).toMatchObject({ myRank: 5 });
});
