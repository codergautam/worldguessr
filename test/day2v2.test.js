import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import User from '../models/User.js';
import Game from '../models/Game.js';
import handler from '../api/leaderboard.js';
import { tally2v2 } from '../serverUtils/day2v2.js';

// winners/losers: [id, rating change, refund?]
const game = (winners, losers, extra = {}) => ({
  players: [...winners.map(p => [...p, 'a']), ...losers.map(p => [...p, 'b'])]
    .map(p => ({ accountId: p[0], team: p.at(-1), elo: { change: p[1], ...(p.length > 3 && { refund: p[2] }) } })),
  result: { winningTeam: 'a', isDraw: false },
  ...extra,
});
const games = [
  game([['u1', 20], ['u2', 10]], [['u3', -15], ['u4', -15]]),
  game([['u1', 20], ['u2', 10]], [['u3', -15], ['u5', -15]]),
  game([['u3', 50], ['u4', 10]], [['u1', -10], ['u2', -10]]),
];

const users = [
  { _id: 'u1', username: 'One', countryCode: 'US' }, { _id: 'u2', username: 'Two', countryCode: 'US' },
  { _id: 'u3', username: 'Three', countryCode: 'FR' }, { _id: 'u4', username: 'Four', countryCode: 'US' },
];
const query = (value) => ({
  select() { return this; }, lean() { return this; }, collation() { return this; }, maxTimeMS: async () => value,
});
let clock = Date.now();
beforeEach(() => {
  clock += 60 * 60 * 1000; // past the board cache
  vi.spyOn(Date, 'now').mockReturnValue(clock);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(Game, 'aggregate').mockImplementation(() => ({ option: async () => games }));
  vi.spyOn(User, 'find').mockImplementation(() => query(users)); // u5 is banned
  vi.spyOn(User, 'findOne').mockImplementation(({ username }) => query(users.find(u => u.username === username) || null));
});
afterEach(() => vi.restoreAllMocks());
const board = (q) => handler({ method: 'GET', query: { pastDay: 'true', ...q } }, { status() { return this; }, json: data => data });

it('counts a refunded game the way the refund left it', () => {
  const refunded = game([['cheat', 20], ['mate', 20]], [['x', -15, 15], ['y', -15, 15]], { eloRefunded: true, refundOffenderTeam: 'a' });
  const { gains, duos } = tally2v2([refunded]);
  expect(gains.get('x')).toBe(0);
  expect(duos).toEqual([{ a: 'cheat', b: 'mate', wins: 1, losses: 0, ties: 0 }]);
});

it('ignores unrated games for ratings, and reads only the last 24 hours', async () => {
  expect(tally2v2([game([['x', null], ['y', null]], [['z', null], [null, null]])]).gains.size).toBe(0);
  await board({ mode: 'duos' });
  expect(Game.aggregate.mock.calls[0][0][0].$match).toEqual({ gameType: '2v2', createdAt: { $gte: new Date(clock - 24 * 60 * 60 * 1000) } });
});

it('ranks players by rating gained, without those who lost rating', async () => {
  const data = await board({ mode: 'elo2v2', username: 'Two' });
  expect(data.leaderboard.map(r => [r.rank, r.username, r.elo])).toEqual([[1, 'One', 30], [2, 'Three', 20], [3, 'Two', 10]]);
  expect(data).toMatchObject({ myRank: 3, myElo: 10, myCountryCode: 'US' });
  expect(data.leaderboard[0]).not.toHaveProperty('id');
  expect((await board({ mode: 'elo2v2', username: 'Four' })).myRank).toBeNull();
  expect((await board({ mode: 'elo2v2', country: 'FR' })).leaderboard).toMatchObject([{ rank: 1, username: 'Three' }]);
});

it('ranks duos by wins that day, hides banned players, and shows the viewer their partner', async () => {
  const data = await board({ mode: 'duos', username: 'Two' });
  expect(data.leaderboard.map(r => [r.rank, r.players.map(p => p.username).join('+'), r.wins, r.losses]))
    .toEqual([[1, 'One+Two', 2, 1], [2, 'Three+Four', 1, 1]]);
  expect(data).toMatchObject({ myDuoCount: 1, myDuos: [{ rank: 1, wins: 2, losses: 1, partner: { username: 'One' } }] });
  expect((await board({ mode: 'duos', country: 'US' })).leaderboard).toHaveLength(1);
});

it('shares one read between requests, and tries again after a failed one', async () => {
  await Promise.all([board({ mode: 'duos' }), board({ mode: 'elo2v2' })]);
  expect(Game.aggregate).toHaveBeenCalledTimes(1);
  clock += 60 * 60 * 1000; Date.now.mockReturnValue(clock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Game.aggregate.mockImplementationOnce(() => ({ option: async () => { throw new Error('timeout'); } }));
  expect((await board({ mode: 'duos' })).message).toBe('An error occurred');
  expect((await board({ mode: 'duos' })).leaderboard).toHaveLength(2);
});
