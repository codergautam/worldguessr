import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../serverUtils/userEloCaches.js', () => ({ clearUserEloCaches: vi.fn(async () => {}) }));

import User from '../models/User.js';
import { setElo2v2 } from '../api/eloRank.js';
import { RATING_FLOOR } from '../components/utils/eloSystem.js';

afterEach(() => vi.restoreAllMocks());

// The ws process computes a 2v2 result from an in-memory rating that can be
// stale. Writing an absolute value would replace the stored rating with it.
it('applies a 2v2 result as a delta on the stored rating, seeding only when there is none', async () => {
  const updateOne = vi.spyOn(User, 'updateOne').mockResolvedValue({});
  await setElo2v2('acc', -12, 1100);

  const [filter, pipeline] = updateOne.mock.calls[0];
  expect(filter).toEqual({ _id: 'acc' });
  const set = pipeline[0].$set;
  expect(set.elo2v2).toEqual({ $max: [RATING_FLOOR, { $add: [{ $ifNull: ['$elo2v2', 1100] }, -12] }] });
  expect(set.ratedGames2v2).toEqual({ $add: [{ $ifNull: ['$ratedGames2v2', 0] }, 1] });
  expect(set.lastRanked2v2At).toBe('$$NOW');
});
