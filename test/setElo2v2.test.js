import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../serverUtils/userEloCaches.js', () => ({ clearUserEloCaches: vi.fn(async () => {}) }));

import User from '../models/User.js';
import { setElo2v2 } from '../api/eloRank.js';
import { RATING_FLOOR } from '../components/utils/eloSystem.js';

afterEach(() => vi.restoreAllMocks());

const storedBefore = (doc) => vi.spyOn(User, 'findOneAndUpdate').mockReturnValue({ lean: async () => doc });

// The ws process computes a 2v2 result from an in-memory rating that can be
// stale. Writing an absolute value would replace the stored rating with it.
it('applies a 2v2 result as a delta on the stored rating, seeding only when there is none', async () => {
  const update = storedBefore({ elo2v2: 1100, ratedGames2v2: 3 });
  await setElo2v2('acc', -12, 1100);

  const [filter, pipeline, options] = update.mock.calls[0];
  expect(filter).toEqual({ _id: 'acc' });
  const set = pipeline[0].$set;
  expect(set.elo2v2).toEqual({ $max: [RATING_FLOOR, { $add: [{ $ifNull: ['$elo2v2', 1100] }, -12] }] });
  expect(set.ratedGames2v2).toEqual({ $add: [{ $ifNull: ['$ratedGames2v2', 0] }, 1] });
  expect(set.lastRanked2v2At).toBe('$$NOW');
  expect(options).toMatchObject({ new: false });
});

// Callers show the stored rating the write moved between, not their own copy.
it('returns the stored rating before and after the write', async () => {
  storedBefore({ elo2v2: 1240, ratedGames2v2: 7 });
  expect(await setElo2v2('acc', -12, 1100)).toEqual({ oldElo: 1240, newElo: 1228, ratedGames: 8 });

  storedBefore({ elo2v2: null });
  expect(await setElo2v2('acc', 20, 1100)).toEqual({ oldElo: 1100, newElo: 1120, ratedGames: 1 });

  storedBefore({ elo2v2: RATING_FLOOR + 5, ratedGames2v2: 2 });
  expect(await setElo2v2('acc', -40, 1100)).toEqual({ oldElo: RATING_FLOOR + 5, newElo: RATING_FLOOR, ratedGames: 3 });

  storedBefore(null);
  expect(await setElo2v2('acc', 20, 1100)).toBeNull();
});
