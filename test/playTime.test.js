import { expect, it, vi } from 'vitest';
import { formatPlayTime, visibleStreak } from '../shared/profile/series.js';
import { recordVisibility, closePlayTime, drainPlayTime } from '../ws/playTime.js';
import User from '../models/User.js';

vi.mock('../models/User.js', () => ({ default: { updateOne: vi.fn(async () => ({})) } }));

it('hides zero streaks and keeps a previous best', () => {
  expect(visibleStreak(null)).toBeNull();
  expect(visibleStreak({ current: 0, best: 0 })).toBeNull();
  expect(visibleStreak({ current: 0, best: 4 }).best).toBe(4);
  expect(visibleStreak({ current: 3, best: 4 }).current).toBe(3);
});

it('formats recorded seconds without rounding up or inventing missing time', () => {
  const t = key => ({ profileHour: 'h', profileMinute: 'm' })[key];
  expect([null, 0, 59, 60, 3600, 3725, 163680].map(s => formatPlayTime(s, t)))
    .toEqual(['—', '0m', '<1m', '1m', '1h', '1h 2m', '45h 28m']);
});

it('credits only visible intervals, ignoring guests, repeats and stale connections', async () => {
  const socket = {};
  const report = (visible, at) => recordVisibility(socket, 'account', visible, at);
  await recordVisibility(socket, null, true, 500);
  await report(true, 1000);
  await report(true, 1000);
  await report(false, 6000);
  await report(true, 100000);
  await report(true, 130000);
  await report(true, 200000);
  await closePlayTime(socket, 205000);
  await closePlayTime(socket, 205000);
  expect(User.updateOne).toHaveBeenCalledTimes(1);
  const [filter, update] = User.updateOne.mock.calls[0];
  expect(filter).toEqual({ _id: 'account' });
  expect(update[0].$set.playTimeSince.$ifNull[1]).toEqual(new Date(1000));
  expect(update[0].$set.playTimeMs.$add[1].$min[0]).toBe(40000);
});

it('persists a minute before disconnect, then credits only the final partial interval', async () => {
  User.updateOne.mockClear();
  const socket = {};
  for (const at of [0, 30000, 60000, 65000]) {
    await recordVisibility(socket, 'user', true, at);
  }
  expect(User.updateOne).toHaveBeenCalledTimes(1);
  await closePlayTime(socket, 68000);
  expect(User.updateOne.mock.calls.map(([, update]) => update[0].$set.playTimeMs.$add[1].$min[0]))
    .toEqual([60000, 8000]);
});

it('keeps unsaved visible time across a takeover and ignores the old socket closing', async () => {
  User.updateOne.mockClear();
  const old = {}, next = {};
  await recordVisibility(old, 'takeover', true, 10000);
  await recordVisibility(old, 'takeover', false, 25000);
  await recordVisibility(next, 'takeover', true, 30000);
  await closePlayTime(next, 40000);
  await closePlayTime(old, 45000);
  expect(User.updateOne).toHaveBeenCalledTimes(1);
  const update = User.updateOne.mock.calls[0][1][0].$set;
  expect(update.playTimeSince.$ifNull[1]).toEqual(new Date(10000));
  expect(update.playTimeMs.$add[1].$min[0]).toBe(25000);
});

it('waits for the in-flight minute before saving a disconnect', async () => {
  User.updateOne.mockClear();
  let release;
  User.updateOne.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const socket = {};
  recordVisibility(socket, 'closing', true, 0);
  recordVisibility(socket, 'closing', true, 30000);
  const minute = recordVisibility(socket, 'closing', true, 60000);
  const end = closePlayTime(socket, 61000);
  const concurrent = User.updateOne.mock.calls.length;
  release();
  await Promise.all([minute, end]);
  expect(concurrent).toBe(1);
  expect(User.updateOne.mock.calls.map(([, update]) => update[0].$set.playTimeMs.$add[1].$min[0]))
    .toEqual([60000, 1000]);
});

it('saves partial visible sessions on shutdown without adding hidden time', async () => {
  User.updateOne.mockClear();
  const a = {}, b = {};
  recordVisibility(a, 'visible', true, 0);
  recordVisibility(b, 'hidden', true, 0);
  recordVisibility(b, 'hidden', false, 10000);
  await drainPlayTime(20000);
  await closePlayTime(a, 25000);
  await closePlayTime(b, 25000);
  expect(User.updateOne.mock.calls.map(([, update]) => update[0].$set.playTimeMs.$add[1].$min[0]))
    .toEqual([20000, 10000]);
});

it('keeps a single writer through repeated reconnects while disconnects are saving', async () => {
  User.updateOne.mockClear();
  const releases = [];
  const delay = () => new Promise(resolve => releases.push(resolve));
  User.updateOne.mockImplementationOnce(delay).mockImplementationOnce(delay);
  const visit = start => {
    const socket = {};
    recordVisibility(socket, 'rapid', true, start);
    return closePlayTime(socket, start + 1000);
  };
  const first = visit(0);
  const second = visit(2000);
  releases[0]();
  await first;
  const third = visit(4000);
  const concurrent = User.updateOne.mock.calls.length;
  releases[1]();
  await Promise.all([second, third]);
  expect(concurrent).toBe(2);
  expect(User.updateOne).toHaveBeenCalledTimes(3);
});
