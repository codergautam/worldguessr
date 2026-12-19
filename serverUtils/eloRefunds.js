import mongoose from 'mongoose';
import User from '../models/User.js';
import Game from '../models/Game.js';
import { teamForAccount } from './profileHistory.js';
import UserStats from '../models/UserStats.js';
import ModerationLog from '../models/ModerationLog.js';
import PendingEloRefund from '../models/PendingEloRefund.js';
import { getActiveLeagues } from '../components/utils/leagues.js';
import { convertDelta } from '../components/utils/ratingConversion.js';
import { getConversionTable } from './conversionTable.js';
import { MIGRATION_AT } from '../components/utils/ratingFlags.js';
import { clearUserEloCaches } from './userEloCaches.js';
import { computeEloRank, computeElo2v2Rank } from './eloRankQuery.js';
import Duo from '../models/Duo.js';
import { duoResults } from './duos.js';

function lostElo(game, { change, before, after } = {}) {
  if (typeof change !== 'number' || change >= 0) return 0;
  if (game.gameType === '2v2' || !game.createdAt || game.createdAt >= MIGRATION_AT) return -change;

  // A Season 0 loss is worth f(before) - f(after) on the current scale.
  // Never credit the raw delta when either endpoint cannot be reconstructed.
  const table = getConversionTable();
  const end = after ?? (typeof before === 'number' ? before + change : null);
  if (!table || end === null) {
    console.warn('[eloRefunds] cannot convert pre-migration loss on', game._id);
    return 0;
  }
  return Math.abs(convertDelta(end, change, table));
}

function planRefunds(games, bannedAccountId) {
  const opponents = new Map();
  const duos = [];
  for (const game of games) {
    const team = game.gameType === '2v2';
    const draw = game.result?.isDraw;
    const side = game.refundOffenderTeam;
    if (team && !side) throw new Error('Missing offender team for ' + game._id);
    if (team) {
      for (const pair of duoResults(game.players, game.result || {})) {
        if (pair.team !== side && pair.outcome !== 'win') duos.push({ ...pair, gameId: game._id });
      }
    }
    game.players.forEach((player, index) => {
      const id = player.accountId;
      if (!id || id === bannedAccountId || (team && player.team === side)) return;
      const amount = lostElo(game, player.elo || {});
      const loss = player.finalRank === 2 || (draw && !team);
      if (!amount && !loss && !draw) return;

      const entry = opponents.get(id) || { elo: 0, elo2v2: 0, counters: {}, credits: [] };
      opponents.set(id, entry);
      if (amount) {
        const ladder = team ? 'elo2v2' : 'elo';
        entry[ladder] += amount;
        entry.credits.push({ game, index, ladder, amount });
      }
      // A 1v1 draw recorded both a loss and a tie. A team draw recorded only a tie.
      const reverse = key => { entry.counters[key] = (entry.counters[key] || 0) + 1; };
      if (loss && !(team && draw)) reverse(team ? 'team2v2_losses' : 'duels_losses');
      if (draw) reverse(team ? 'team2v2_tied' : 'duels_tied');
    });
  }
  return { opponents, duos };
}

// Standalone MongoDB: the credit, counter changes and receipt must be ONE
// document update. The receipt fixes the post-credit balances and history IDs
// even if the acknowledgement is lost or another match lands before a retry.
async function creditOpponent(batchId, id, entry) {
  const path = 'refundReceipts.' + batchId;
  const changes = {};
  for (const [field, count] of Object.entries(entry.counters)) {
    changes[field] = { $max: [0, { $subtract: ['$' + field, count] }] };
  }
  const receipt = { at: '$$NOW', elo: '$elo', totalXp: '$totalXp' };
  if (entry.elo) {
    const ceiling = Object.values(getActiveLeagues()).at(-1)?.max;
    const old = { $ifNull: ['$elo', 0] };
    const next = { $add: [old, entry.elo] };
    changes.elo = receipt.elo = Number.isFinite(ceiling) ? { $min: [ceiling, next] } : next;
    receipt.amount = { $subtract: [changes.elo, old] };
    receipt.soloId = new mongoose.Types.ObjectId();
  }
  if (entry.elo2v2) {
    changes.elo2v2 = receipt.elo2v2 = { $add: ['$elo2v2', entry.elo2v2] };
    receipt.teamId = new mongoose.Types.ObjectId();
  }
  const updated = await User.findOneAndUpdate(
    { _id: id, [path]: { $exists: false } },
    [{ $set: { ...changes, [path]: receipt } }],
    { new: true, projection: { [path]: 1 } }
  ).lean();
  const user = updated || await User.findById(id).select(path).lean();
  if (!user) return null; // Deleted account.
  const saved = user.refundReceipts?.[batchId];
  if (!saved) throw new Error('Missing refund receipt for ' + id);
  await clearUserEloCaches(id);
  return saved;
}

async function recordHistory(batch, userId, receipt, team, amount) {
  const latest = await UserStats.findOne({ userId }).sort({ timestamp: -1 }).select('xpRank eloRank').lean();
  const row = {
    userId, timestamp: receipt.at, totalXp: receipt.totalXp || 0, xpRank: latest?.xpRank || 1,
    elo: receipt.elo, eloRank: team ? latest?.eloRank || 1 : await computeEloRank(receipt.elo, { cache: false }),
    triggerEvent: team ? 'elo2v2_refund' : 'elo_refund',
    eloRefundDetails: {
      amount, bannedUserId: batch.bannedAccountId, bannedUsername: batch.bannedUsername,
      moderationLogId: batch.moderationLogId?.toString() || null,
    },
  };
  if (team) {
    row.elo2v2 = receipt.elo2v2;
    row.elo2v2Rank = await computeElo2v2Rank(receipt.elo2v2, { cache: false });
  }
  await UserStats.updateOne({ _id: team ? receipt.teamId : receipt.soloId }, { $setOnInsert: row }, { upsert: true });
}

async function processRefundGames(batch) {
  const { _id, bannedAccountId, reportedGameIds } = batch;
  let { gameIds } = batch;
  if (!gameIds) {
    const candidates = await Game.find({
      ...(reportedGameIds && { gameId: { $in: reportedGameIds } }),
      gameType: { $in: ['ranked_duel', '2v2'] },
      'players.accountId': bannedAccountId,
      eloRefunded: { $ne: true },
      refundBatchId: { $exists: false },
    }).distinct('_id');
    // Two workers may start together. Both must use the first saved selection.
    const saved = await PendingEloRefund.findOneAndUpdate(
      { _id }, [{ $set: { gameIds: { $ifNull: ['$gameIds', candidates] } } }], { new: true }
    ).lean();
    gameIds = saved?.gameIds || []; // Already completed by the other worker.
  }
  // Competing bans (including one against the teammate) cannot take over a
  // claimed game. An old completed game with no batch ID is never reopened.
  await Game.updateMany(
    { _id: { $in: gameIds }, eloRefunded: { $ne: true }, refundBatchId: { $exists: false } },
    [{ $set: {
      refundBatchId: _id,
      refundOffenderTeam: { $cond: [{ $eq: ['$gameType', '2v2'] }, teamForAccount(bannedAccountId), '$$REMOVE'] },
    } }]
  );
  const games = await Game.find({ _id: { $in: gameIds }, refundBatchId: _id })
    .select('gameType createdAt players.accountId players.team players.finalRank players.elo result +refundOffenderTeam')
    .sort({ _id: 1 }).lean();
  const { opponents, duos } = planRefunds(games, bannedAccountId);
  const refundDetails = {}, refundDetails2v2 = {}, reversed = {};
  const creditedGames = new Map();

  // Bound concurrency for permanent bans with thousands of opponents.
  const entries = [...opponents];
  let failure;
  for (let i = 0; i < entries.length; i += 25) {
    const results = await Promise.allSettled(entries.slice(i, i + 25).map(async ([id, entry]) => {
      const receipt = await creditOpponent(_id, id, entry);
      if (!receipt) return;
      const remaining = { elo: receipt.amount || 0, elo2v2: Number.isFinite(receipt.elo2v2) ? entry.elo2v2 : 0 };
      if (remaining.elo > 0) {
        refundDetails[id] = remaining.elo;
        await recordHistory(batch, id, receipt, false, remaining.elo);
      }
      if (remaining.elo2v2 > 0) {
        refundDetails2v2[id] = remaining.elo2v2;
        await recordHistory(batch, id, receipt, true, remaining.elo2v2);
      }
      for (const [key, count] of Object.entries(entry.counters)) reversed[key] = (reversed[key] || 0) + count;
      for (const { game, index, ladder, amount } of entry.credits) {
        const paid = Math.min(amount, remaining[ladder]);
        if (paid <= 0) continue;
        remaining[ladder] -= paid;
        if (!creditedGames.has(game)) creditedGames.set(game, {});
        creditedGames.get(game)[`players.${index}.elo.refund`] = paid;
      }
    }));
    failure ??= results.find(result => result.status === 'rejected');
  }
  if (failure) throw failure.reason;

  for (const { a, b, outcome, gameId } of duos) {
    const field = outcome === 'tie' ? 'ties' : 'losses';
    await Duo.updateOne({ a, b, refundedGames: { $ne: gameId } }, [{ $set: {
      [field]: { $max: [0, { $subtract: ['$' + field, 1] }] },
      refundedGames: { $concatArrays: [{ $ifNull: ['$refundedGames', []] }, [gameId]] },
    } }]);
  }

  if (games.length) {
    await Game.bulkWrite(games.map(game => ({ updateOne: {
      filter: { _id: game._id, refundBatchId: _id, eloRefunded: { $ne: true } },
      update: { $set: {
        eloRefunded: true, eloRefundedAt: new Date(), winLossAdjusted: true, winLossAdjustedBy: 'live',
        ...creditedGames.get(game),
      } },
    } })));
  }

  const total = details => Object.values(details).reduce((sum, amount) => sum + amount, 0);
  return {
    totalRefunded: total(refundDetails) + total(refundDetails2v2),
    opponentsAffected: new Set([...Object.keys(refundDetails), ...Object.keys(refundDetails2v2)]).size,
    gamesProcessed: creditedGames.size,
    gamesMarkedRefunded: games.length,
    lossesReversed: reversed.duels_losses || 0,
    tiesReversed: reversed.duels_tied || 0,
    team2v2LossesReversed: reversed.team2v2_losses || 0,
    team2v2TiesReversed: reversed.team2v2_tied || 0,
    refundDetails, refundDetails2v2,
  };
}

async function finishRefund(batch) {
  try {
    const summary = await processRefundGames(batch);
    if (batch.moderationLogId) {
      await ModerationLog.updateOne(
        { _id: batch.moderationLogId, 'eloRefund.pending': true },
        { $set: { eloRefund: summary } }
      );
    }
    await PendingEloRefund.deleteOne({ _id: batch._id });
    return summary;
  } catch (error) {
    console.error('[eloRefunds] pending retry', batch._id, error);
    return { pending: true };
  }
}

export async function retryPendingRefunds(bannedAccountId) {
  const batches = await PendingEloRefund.find(bannedAccountId ? { bannedAccountId } : {}).lean();
  for (const batch of batches) await finishRefund(batch);
}

async function refund(bannedUserId, bannedUsername, moderationLogId, reportedGameIds) {
  const bannedAccountId = bannedUserId.toString();
  // A repeated request can finish an earlier claim before picking up new games.
  // Its original selection and moderation log stay attached to that claim.
  await retryPendingRefunds(bannedAccountId);
  const batch = await PendingEloRefund.create({ bannedAccountId, bannedUsername, moderationLogId, reportedGameIds });
  return finishRefund(batch);
}

export function refundEloToOpponents(bannedUserId, bannedUsername, moderationLogId = null) {
  return refund(bannedUserId, bannedUsername, moderationLogId, null);
}

export function refundEloForReportedGames(bannedUserId, bannedUsername, reportedGameIds, moderationLogId = null) {
  return refund(bannedUserId, bannedUsername, moderationLogId, reportedGameIds || []);
}
