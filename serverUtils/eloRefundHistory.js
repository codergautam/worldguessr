import UserStats from '../models/UserStats.js';

// The list is bounded, but the totals cover every recorded credit.
export async function eloRefundHistory(userId, staff = false) {
  const [history] = await UserStats.aggregate([
    { $match: { userId: userId.toString(), triggerEvent: { $in: ['elo_refund', 'elo2v2_refund'] } } },
    { $sort: { timestamp: -1, _id: -1 } },
    { $facet: {
      recent: [{ $limit: 100 }],
      totals: [{ $group: { _id: '$triggerEvent', amount: { $sum: '$eloRefundDetails.amount' }, count: { $sum: 1 } } }],
    } },
  ]);
  const eloRefunds = history.recent.map(row => {
    const team = row.triggerEvent === 'elo2v2_refund';
    const details = row.eloRefundDetails;
    return {
      id: row._id,
      mode: team ? '2v2' : '1v1',
      amount: details?.amount || 0,
      bannedUsername: details?.bannedUsername || 'Unknown',
      newElo: team ? row.elo2v2 : row.elo,
      ...(staff ? {
        timestamp: row.timestamp,
        bannedUserId: details?.bannedUserId || null,
        moderationLogId: details?.moderationLogId || null,
      } : { date: row.timestamp }),
    };
  });
  const totals = { '1v1': 0, '2v2': 0 };
  let count = 0;
  for (const row of history.totals) {
    totals[row._id === 'elo2v2_refund' ? '2v2' : '1v1'] = row.amount;
    count += row.count;
  }
  return { eloRefunds, totalEloRefunds: count, totalEloRefunded: totals['1v1'] + totals['2v2'], eloRefundTotals: totals };
}
