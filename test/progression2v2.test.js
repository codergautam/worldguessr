import { describe, it, expect, vi, beforeEach } from 'vitest';

const created = [];
let rows = [];
const findArgs = [];

vi.mock('../models/UserStats.js', () => ({
  default: {
    create: vi.fn(async (doc) => { created.push(doc); return doc; }),
    find: vi.fn((query) => {
      findArgs.push(query);
      const chain = {
        sort: () => chain,
        limit: () => chain,
        select: () => chain,
        lean: async () => rows,
      };
      return chain;
    }),
  },
}));
vi.mock('../models/User.js', () => ({
  default: {
    findOne: vi.fn(async () => ({ _id: 'u1', totalXp: 500, elo: 900 })),
    countDocuments: vi.fn(async () => 0),
  },
}));
vi.mock('../serverUtils/eloRankQuery.js', () => ({
  computeEloRank: vi.fn(async () => 40),
  computeElo2v2Rank: vi.fn(async () => 7),
}));

const { default: UserStatsService } = await import('../components/utils/userStatsService.js');

beforeEach(() => {
  created.length = 0;
  findArgs.length = 0;
  rows = [];
});

describe('2v2 rating history', () => {
  it('stores the 2v2 rating and rank on a rated 2v2 snapshot', async () => {
    await UserStatsService.recordGameStats('u1', '2v2_g1', { newElo2v2: 962 });
    expect(created[0]).toMatchObject({ elo: 900, elo2v2: 962, elo2v2Rank: 7 });
  });

  it('leaves the 2v2 fields off every other snapshot', async () => {
    await UserStatsService.recordGameStats('u1', '2v2_g2', { newElo2v2: null });
    await UserStatsService.recordGameStats('u1', 'duel_g3', { newElo: 910 });
    for (const doc of created) {
      expect(doc).not.toHaveProperty('elo2v2');
      expect(doc).not.toHaveProperty('elo2v2Rank');
    }
  });

  it('returns rated 2v2 rows oldest first with the change per game', async () => {
    // The query returns newest first.
    rows = [
      { timestamp: new Date('2026-12-03'), elo2v2: 962, elo2v2Rank: 300 },
      { timestamp: new Date('2026-12-02'), elo2v2: 949, elo2v2Rank: 340 },
      { timestamp: new Date('2026-12-01'), elo2v2: 958, elo2v2Rank: 320 },
    ];
    const history = await UserStatsService.get2v2Progression('u1');
    expect(findArgs[0]).toEqual({ userId: 'u1', elo2v2: { $type: 'number' } });
    expect(history.map(p => [p.elo, p.eloRank, p.eloChange])).toEqual([
      [958, 320, 0],
      [949, 340, -9],
      [962, 300, 13],
    ]);
  });
});
