import { afterEach, describe, expect, it, vi } from 'vitest';

const updates = [];
const statsRows = [];
const ratings = { v1: 1088, v2: 891 };
vi.mock('../models/User.js', () => ({
  default: {
    findOneAndUpdate: vi.fn((filter, update) => ({ lean: async () => {
      const changes = update[0].$set;
      updates.push({ filter, changes });
      const elo2v2 = ratings[filter._id] + changes.elo2v2.$add[1];
      return { refundReceipts: { batch: { elo: 1000, totalXp: 50, elo2v2, teamId: filter._id } } };
    } })),
  },
}));
vi.mock('../models/UserStats.js', () => ({
  default: {
    findOne: () => ({ sort: () => ({ select: () => ({ lean: async () => ({ xpRank: 30, eloRank: 40 }) }) }) }),
    updateOne: vi.fn(async (filter, update) => { statsRows.push(update.$setOnInsert); }),
  },
}));
vi.mock('../serverUtils/eloRankQuery.js', () => ({
  computeEloRank: async () => 40,
  computeElo2v2Rank: async () => 9,
}));
vi.mock('../serverUtils/userEloCaches.js', () => ({ clearUserEloCaches: async () => {} }));

const savedGame = {
  _id: 'g1',
  refundOffenderTeam: 'a',
  gameType: '2v2',
  createdAt: new Date('2026-12-14T00:00:00Z'),
  result: { isDraw: false },
  players: [
    { accountId: 'cheater', team: 'a', finalRank: 1, elo: { before: 1200, after: 1210, change: 10 } },
    { accountId: 'mate', team: 'a', finalRank: 1, elo: { before: 1000, after: 1010, change: 10 } },
    { accountId: 'v1', team: 'b', finalRank: 2, elo: { before: 1100, after: 1088, change: -12 } },
    { accountId: 'v2', team: 'b', finalRank: 2, elo: { before: 900, after: 891, change: -9 } },
  ],
};
vi.mock('../models/Game.js', () => ({
  default: {
    find: () => ({
      distinct: async () => ['g1'],
      select: () => ({ sort: () => ({ lean: async () => [savedGame] }) }),
    }),
    updateMany: vi.fn(),
    bulkWrite: vi.fn(),
  },
}));

vi.mock('../models/PendingEloRefund.js', () => ({
  default: {
    find: () => ({ lean: async () => [] }),
    create: async data => ({ _id: 'batch', ...data }),
    findOneAndUpdate: () => ({ lean: async () => ({ gameIds: ['g1'] }) }),
    deleteOne: vi.fn(),
  },
}));

const { refundEloToOpponents } = await import('../serverUtils/eloRefunds.js');

afterEach(() => { updates.length = 0; statsRows.length = 0; });

describe('ranked 2v2 ban refunds', () => {
  it('credits lost elo2v2 back to the opposing team only', async () => {
    const res = await refundEloToOpponents('cheater', 'Cheater');
    expect(res.refundDetails2v2).toEqual({ v1: 12, v2: 9 });
    expect(res.refundDetails).toEqual({});

    expect(res).toMatchObject({ totalRefunded: 21, opponentsAffected: 2, gamesProcessed: 1 });
    expect(updates.map((u) => [u.filter._id, u.changes.elo2v2.$add[1]])).toEqual([['v1', 12], ['v2', 9]]);
    expect(updates.some((u) => u.filter._id === 'mate')).toBe(false);
    // The 1v1 rating is never touched by a 2v2 refund.
    expect(updates.some((u) => 'elo' in u.changes)).toBe(false);
  });

  it('records each 2v2 refund as its own point on the 2v2 graph', async () => {
    await refundEloToOpponents('cheater', 'Cheater');
    expect(statsRows.map((r) => [r.userId, r.triggerEvent, r.elo2v2, r.elo2v2Rank, r.eloRefundDetails.amount, r.elo, r.eloRank]))
      .toEqual([['v1', 'elo2v2_refund', 1100, 9, 12, 1000, 40], ['v2', 'elo2v2_refund', 900, 9, 9, 1000, 40]]);
  });
});
