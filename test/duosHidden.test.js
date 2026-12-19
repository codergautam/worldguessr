import { afterEach, expect, it, vi } from 'vitest';
import User from '../models/User.js';
import Duo from '../models/Duo.js';
import handler from '../api/leaderboard.js';

afterEach(() => vi.restoreAllMocks());

const query = (value) => ({
  select() { return this; }, sort() { return this; }, limit() { return this; },
  lean() { return this; }, collation() { return this; },
  maxTimeMS: async () => { if (value instanceof Error) throw value; return value; },
});
const board = () => handler({ method: 'GET', query: { mode: 'duos' } }, { status() { return this; }, json: (data) => data });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
let clock = Date.now();
// Each step passes the board's 60s cache and the hourly unrated refresh.
const later = () => { clock += 2 * 60 * 60 * 1000; vi.spyOn(Date, 'now').mockReturnValue(clock); };

// The duos backfill counted unranked 2v2 games too, so a duo member can have
// no 2v2 rating. Banned ones must still leave the board and its rank counts,
// found in the background so a board request never waits on that read.
it('hides banned duo members who have no 2v2 rating, without making the board wait', async () => {
  const rated = '0000000000000000000000a1';
  const unrated = '0000000000000000000000b0';
  vi.spyOn(Duo, 'distinct').mockImplementation((field) => query(field === 'a' ? [unrated, 'not-an-id'] : [rated]));
  const userFind = vi.spyOn(User, 'find').mockImplementation((filter) => query(
    !filter.$or ? [] : filter.elo2v2 === null ? [{ _id: unrated }] : [{ _id: rated }],
  ));
  const duoFind = vi.spyOn(Duo, 'find').mockImplementation(() => query([]));

  later();
  await board();
  // The first board goes out with the rated list while the unrated read runs.
  expect(duoFind.mock.calls.at(-1)[0]).toMatchObject({ a: { $nin: [rated] } });
  const unratedQuery = userFind.mock.calls.find(([filter]) => filter.elo2v2 === null)[0];
  expect(unratedQuery._id.$in.sort()).toEqual([rated, unrated].sort());

  await flush();
  later();
  await board();
  expect(duoFind.mock.calls.at(-1)[0]).toMatchObject({ a: { $nin: [rated, unrated] }, b: { $nin: [rated, unrated] } });
});

it('keeps serving the board when the unrated read fails', async () => {
  vi.spyOn(Duo, 'distinct').mockImplementation(() => query(new Error('timeout')));
  vi.spyOn(User, 'find').mockImplementation(() => query([]));
  vi.spyOn(Duo, 'find').mockImplementation(() => query([]));
  vi.spyOn(console, 'error').mockImplementation(() => {});

  later();
  expect((await board()).leaderboard).toEqual([]);
  await flush();
  expect(console.error).toHaveBeenCalled();
});
