import UserStats from '../../models/UserStats.js';
import User from '../../models/User.js';
import { STARTING_ELO } from './ratingFlags.js';
import { computeEloRank, computeElo2v2Rank } from '../../serverUtils/eloRankQuery.js';

class UserStatsService {

  /**
   * Record user stats after a game completion
   * @param {string} userId - User's account ID
   * @param {string} gameId - Game ID that triggered this update
   * @param {object} gameData - Additional game context
   */
  static async recordGameStats(userId, gameId, gameData = {}) {
    try {
      // Get user's current stats from User model
      const user = await User.findOne({ _id: userId });
      if (!user) {
        console.warn(`User not found for stats recording: ${userId}`);
        return null;
      }

      // Use provided newElo if available (avoids race condition with setElo)
      const eloToRecord = gameData.newElo ?? user.elo ?? STARTING_ELO;

      // Get current rankings
      const xpRank = await this.calculateXPRank(user.totalXp || 0);
      const eloRankResult = await this.calculateELORank(eloToRecord);
      const eloRank = typeof eloRankResult === 'object' ? eloRankResult.rank : eloRankResult;

      // Record the stats snapshot
      const statsEntry = await UserStats.create({
        userId: user._id,
        timestamp: new Date(),
        totalXp: user.totalXp || 0,
        xpRank: xpRank,
        elo: eloToRecord,
        eloRank: eloRank,
        triggerEvent: gameData?.triggerEvent || 'game_completed',
        gameId: gameId,
        ...(typeof gameData.rated === 'boolean' ? { rated: gameData.rated } : {}),
        ...(Number.isFinite(gameData.newElo2v2) ? {
          elo2v2: gameData.newElo2v2,
          elo2v2Rank: await computeElo2v2Rank(gameData.newElo2v2, { cache: false })
        } : {})
      });

      return statsEntry;
    } catch (error) {
      console.error('Error recording game stats:', error);
      return null;
    }
  }


  /**
   * Calculate user's XP rank among all users
   */
  static async calculateXPRank(userXP) {
    try {
      const higherXPCount = await User.countDocuments({
        totalXp: { $gt: userXP },
        banned: false
      });
      return higherXPCount + 1;
    } catch (error) {
      console.error('Error calculating XP rank:', error);
      return 1;
    }
  }

  /**
   * Calculate user's ELO rank among all users
   */
  static async calculateELORank(userElo) {
    try {
      // Uncached: this value is STAMPED INTO UserStats and drawn on the
      // profile rank graph forever, so it must reflect the rating the game
      // just wrote, not a copy up to 2000s old.
      return await computeEloRank(userElo, { cache: false });
    } catch (error) {
      console.error('Error calculating ELO rank:', error);
      return 1;
    }
  }

  /**
   * Get user's stats progression for charts
   */
  static async getUserProgression(userId, days = null) {
    try {
      // Ensure userId is a string (UserStats stores userId as String, not ObjectId)
      const userIdStr = userId?.toString?.() || userId;

      const query = {
        userId: userIdStr,
        // Refund rows are not 1v1 graph points; 2v2 refunds appear in get2v2Progression.
        triggerEvent: { $nin: ['elo_refund', 'elo2v2_refund'] }
      };

      // Only add timestamp filter if days is specified
      if (days !== null) {
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - days);
        query.timestamp = { $gte: startDate };
      }

      // Count first to avoid querying too many entries
      // Uses compound index: { userId: 1, triggerEvent: 1, timestamp: 1 }
      const count = await UserStats.countDocuments(query);

      let progression;
      if (count > 1000) {
        // Too many entries - aggregate to 1 per day (latest entry for each day)
        const matchStage = { $match: query };

        progression = await UserStats.aggregate([
          matchStage,
          { $sort: { timestamp: -1 } }, // Sort descending to get latest per day
          {
            $group: {
              _id: {
                year: { $year: '$timestamp' },
                month: { $month: '$timestamp' },
                day: { $dayOfMonth: '$timestamp' }
              },
              doc: { $first: '$$ROOT' } // Get latest entry for each day
            }
          },
          { $replaceRoot: { newRoot: '$doc' } },
          { $sort: { timestamp: 1 } } // Sort ascending for frontend
        ]);
      } else {
        progression = await UserStats.find(query).sort({ timestamp: 1 }).lean();
      }

      // Add calculated fields for frontend
      return progression.map((stat, index, arr) => {
        const prevStat = index > 0 ? arr[index - 1] : null;

        return {
          ...stat,
          xpGain: prevStat ? stat.totalXp - prevStat.totalXp : 0,
          eloChange: prevStat ? stat.elo - prevStat.elo : 0,
          rankImprovement: prevStat ? prevStat.xpRank - stat.xpRank : 0 // Positive = better rank
        };
      });
    } catch (error) {
      console.error('Error getting user progression:', error);
      return [];
    }
  }

  /**
   * Ranked 2v2 rating history: one point per rated 2v2, oldest first.
   */
  static async get2v2Progression(userId) {
    try {
      const rows = await UserStats.find({
        userId: userId?.toString?.() || userId,
        elo2v2: { $type: 'number' }
      }).sort({ timestamp: -1 }).limit(1000).select('timestamp elo2v2 elo2v2Rank').lean();

      return rows.reverse().map((row, index, arr) => ({
        timestamp: row.timestamp,
        elo: row.elo2v2,
        eloRank: row.elo2v2Rank,
        eloChange: index > 0 ? row.elo2v2 - arr[index - 1].elo2v2 : 0
      }));
    } catch (error) {
      console.error('Error getting 2v2 progression:', error);
      return [];
    }
  }

  /**
   * Get leaderboard with recent changes
   */
  static async getLeaderboardWithChanges(type = 'xp', limit = 100) {
    try {
      const scoreField = type === 'xp' ? 'totalXp' : 'elo';
      const rankField = type === 'xp' ? 'xpRank' : 'eloRank';

      // Get latest stats for all users
      const pipeline = [
        { $sort: { userId: 1, timestamp: -1 } },
        {
          $group: {
            _id: '$userId',
            latestStats: { $first: '$$ROOT' },
            previousStats: { $nth: ['$$ROOT', 1] } // Second most recent
          }
        },
        { $sort: { [`latestStats.${rankField}`]: 1 } },
        { $limit: limit },
        {
          $project: {
            userId: '$_id',
            currentScore: `$latestStats.${scoreField}`,
            currentRank: `$latestStats.${rankField}`,
            previousRank: `$previousStats.${rankField}`,
            rankChange: {
              $subtract: ['$previousStats.' + rankField, '$latestStats.' + rankField]
            },
            lastUpdated: '$latestStats.timestamp'
          }
        }
      ];

      const leaderboard = await UserStats.aggregate(pipeline);

      // Enrich with user info
      const userIds = leaderboard.map(entry => entry.userId);
      const users = await User.find({
        _id: { $in: userIds }
      }).select('_id username').lean();

      const userMap = new Map(users.map(u => [u._id.toString(), u.username]));

      return leaderboard.map(entry => ({
        ...entry,
        username: userMap.get(entry.userId) || 'Unknown User',
        rankChangeIcon: entry.rankChange > 0 ? '📈' : entry.rankChange < 0 ? '📉' : '➡️'
      }));

    } catch (error) {
      console.error('Error getting leaderboard with changes:', error);
      return [];
    }
  }

  /**
   * Clean up old stats data (keep last 365 days)
   */
  static async cleanupOldStats(daysToKeep = 365) {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);

      const result = await UserStats.deleteMany({
        timestamp: { $lt: cutoffDate }
      });

      console.log(`Cleaned up ${result.deletedCount} old stats entries`);
      return result.deletedCount;
    } catch (error) {
      console.error('Error cleaning up old stats:', error);
      return 0;
    }
  }

  /**
   * Get stats summary for a user
   */
  static async getUserStatsSummary(userId) {
    try {
      // Get latest stats
      const latestStats = await UserStats.findOne({ userId })
        .sort({ timestamp: -1 })
        .lean();

      if (!latestStats) {
        return null;
      }

      // Get stats from 7 days ago for comparison
      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 7);

      const weekAgoStats = await UserStats.findOne({
        userId,
        timestamp: { $lte: weekAgo }
      }).sort({ timestamp: -1 }).lean();

      // Get stats from 30 days ago
      const monthAgo = new Date();
      monthAgo.setDate(monthAgo.getDate() - 30);

      const monthAgoStats = await UserStats.findOne({
        userId,
        timestamp: { $lte: monthAgo }
      }).sort({ timestamp: -1 }).lean();

      return {
        current: latestStats,
        weeklyChange: weekAgoStats ? {
          xp: latestStats.totalXp - weekAgoStats.totalXp,
          elo: latestStats.elo - weekAgoStats.elo,
          xpRank: weekAgoStats.xpRank - latestStats.xpRank,
          eloRank: weekAgoStats.eloRank - latestStats.eloRank
        } : null,
        monthlyChange: monthAgoStats ? {
          xp: latestStats.totalXp - monthAgoStats.totalXp,
          elo: latestStats.elo - monthAgoStats.elo,
          xpRank: monthAgoStats.xpRank - latestStats.xpRank,
          eloRank: monthAgoStats.eloRank - latestStats.eloRank
        } : null
      };
    } catch (error) {
      console.error('Error getting user stats summary:', error);
      return null;
    }
  }
}

export default UserStatsService;