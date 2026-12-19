import Game from '../models/Game.js';
import User from '../models/User.js';
import { MODES, isQuizMode } from '../shared/modes/catalog.js';
// THE one live-cosmetics join, shared with api/gameDetails.js and
// api/mod/gameDetails.js. It used to live here privately, which is precisely
// why the two DETAIL endpoints never got it: this list glowed, opening a row
// from it did not, and nothing anywhere said the two were the same fact. The
// whole rationale (current identity here, frozen match cosmetics in details,
// ObjectId.isValid filtering, and fail-open behaviour) lives in
// serverUtils/userCosmetics.js.
import { cosmeticsForGames, cosmeticsReader } from '../serverUtils/userCosmetics.js';

// Solo quizzes keep their stored gameType for replay, but have their own History filter.
const quizModes = Object.keys(MODES).filter(isQuizMode);

function historyFilter(gameType) {
  if (gameType === 'quiz') return { gameType: 'singleplayer', 'settings.mode': { $in: quizModes } };
  if (gameType === 'singleplayer') return { gameType, 'settings.mode': { $nin: quizModes } };
  return gameType ? { gameType } : {};
}

export default async function handler(req, res) {
  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ message: 'Method not allowed' });
  }

  const { secret, targetUserId, player, gameType, page = 1, limit = 10 } = req.body;

  // Validate secret
  if (!secret || typeof secret !== 'string') {
    return res.status(400).json({ message: 'Invalid secret' });
  }

  if (gameType && gameType !== 'quiz' && !Game.schema.path('gameType').enumValues.includes(gameType)) {
    return res.status(400).json({ message: 'Invalid game type' });
  }

  try {
    // Verify requesting user exists
    const requestingUser = await User.findOne({ secret });
    if (!requestingUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    // If targetUserId is provided, verify the requester is staff
    let user;
    if (targetUserId) {
      if (!requestingUser.staff) {
        return res.status(403).json({ message: 'Unauthorized' });
      }
      user = await User.findById(targetUserId);
      if (!user) {
        return res.status(404).json({ message: 'Target user not found' });
      }
    } else {
      user = requestingUser;
    }

    // Calculate pagination
    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(50, Math.max(1, parseInt(limit))); // Max 50 games per page
    const skip = (pageNum - 1) * limitNum;

    const filter = { 'players.accountId': user._id.toString() };
    // Pre-2.6 clients omit gameType and open every result as Street View.
    // Quiz-aware clients send '' for All games, including party quizzes.
    if (gameType === undefined) filter['settings.mode'] = { $nin: quizModes };
    const name = typeof player === 'string' ? player.trim().slice(0, 64) : '';
    if (name) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Match the name and the non-owner account on the same roster entry.
      filter.players = {
        $elemMatch: {
          accountId: { $ne: user._id.toString() },
          username: new RegExp([...name].length >= 3 ? escaped : '^' + escaped + '$', 'i')
        }
      };
    }

    // Count across the username search so switching types keeps the other counts visible.
    const [games, counts] = await Promise.all([
      Game.find({ ...filter, ...historyFilter(gameType) }, { 'settings.raceOrder': 0, 'players.race.findMs': 0 })
        .sort({ endedAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Game.aggregate([
        { $match: filter },
        { $group: {
          _id: { $cond: [
            { $and: [{ $eq: ['$gameType', 'singleplayer'] }, { $in: ['$settings.mode', quizModes] }] },
            'quiz', '$gameType'
          ] },
          count: { $sum: 1 }
        } }
      ])
    ]);
    const typeCounts = Object.fromEntries(counts.map(({ _id, count }) => [_id, count]));
    const totalGames = gameType ? typeCounts[gameType] || 0 : counts.reduce((sum, row) => sum + row.count, 0);

    // Calculate pagination info
    const totalPages = Math.ceil(totalGames / limitNum);
    const hasNextPage = pageNum < totalPages;
    const hasPrevPage = pageNum > 1;

    // One lookup for the whole page, before the synchronous format pass below.
    const cosmeticsOf = cosmeticsReader(await cosmeticsForGames(games));
    const glowOf = (accountId) => cosmeticsOf(accountId).nameGlow;

    // Format games for frontend
    const formattedGames = games.map(game => {
      // Find the user's player data  
      const userPlayer = game.players.find(player => player.accountId === user._id.toString());
      
      // For ranked duels, find opponent data
      let opponentPlayer = null;
      if (game.gameType === 'ranked_duel') {
        opponentPlayer = game.players.find(player =>
          player.accountId !== user._id.toString()
        );
      }

      // Team games (matchmade 2v2 + party team mode): split the roster into
      // the user's teammates and the opposing team for the history card.
      // Same accountId-null convention as opponent below (bots/guests get no
      // profile link).
      let teammates = null;
      let teamOpponents = null;
      if ((game.gameType === '2v2' || game.settings?.teamGame) && userPlayer?.team) {
        const rosterEntry = (p) => ({
          username: p.username,
          accountId: p.accountId || null,
          countryCode: p.countryCode ?? null,
          nameGlow: glowOf(p.accountId)
        });
        teammates = game.players
          .filter(p => p.team === userPlayer.team && p.accountId !== user._id.toString())
          .map(rosterEntry);
        teamOpponents = game.players
          .filter(p => p.team && p.team !== userPlayer.team)
          .map(rosterEntry);
      }

      return {
        gameId: game.gameId,
        gameType: game.gameType,
        startedAt: game.startedAt,
        endedAt: game.endedAt,
        totalDuration: game.totalDuration,
        
        // User's performance
        userStats: {
          totalPoints: userPlayer?.totalPoints || 0,
          totalXp: userPlayer?.totalXp || 0,
          averageTimePerRound: userPlayer?.averageTimePerRound || 0,
          finalRank: userPlayer?.finalRank ?? 1,
          // A solo race with saved finds can be replayed; the finds themselves stay out of the list.
          ...(userPlayer?.race && { race: (({ tiers, findMs, ...race }) => (tiers ? { ...race, replay: true } : race))(userPlayer.race) }),
          elo: userPlayer?.elo || null,
          team: userPlayer?.team || null
        },

        // Game settings
        settings: {
          location: game.settings?.location || 'all',
          // settings.rounds is stamped as completed-round count at save time,
          // so 0 is a real value (forfeit before round 1) — ?? not ||.
          rounds: game.settings?.rounds ?? 5,
          maxDist: game.settings?.maxDist || 20000,
          timePerRound: game.settings?.timePerRound,
          official: game.settings?.official ?? true,
          countryGuesser: game.settings?.countryGuesser || false,
          countryGuessrSubMode: game.settings?.countryGuessrSubMode || null,
          teamGame: game.settings?.teamGame || false,
          teamScoring: game.settings?.teamScoring || null,
          // Quiz mode (shared/modes/catalog.js); docs saved before the field
          // existed are Street View games.
          mode: game.settings?.mode ?? 'classic',
          ...(userPlayer?.race && { islands: game.settings.islands }),
          region: game.settings?.region ?? null
        },

        // Game result
        result: {
          // maxPossiblePoints is required in the model and stamped from
          // roundHistory.length at every save site, so 0 is a real value
          // (zero-round forfeit). || fabricated "0 / 25,000" rows in the
          // history list; the computed fallback is legacy-doc insurance only.
          maxPossiblePoints: game.result?.maxPossiblePoints ?? (game.settings?.rounds ?? 5) * (game.settings?.countryGuesser ? 1000 : 5000),
          winner: game.result?.winner,
          winningTeam: game.result?.winningTeam || null,
          isDraw: game.result?.isDraw || false
        },
        
        // Multiplayer info (if applicable)
        multiplayer: (game.gameType !== 'singleplayer' && game.gameType !== 'daily_challenge') ? {
          isPublic: game.multiplayer?.isPublic || false,
          playerCount: game.players?.length || 1,
          gameCode: game.multiplayer?.gameCode
        } : null,
        
        // Opponent info (for ranked duels). accountId is null for bot
        // opponents — clients use it to skip the profile link (bots have no
        // profile page).
        opponent: opponentPlayer ? {
          username: opponentPlayer.username,
          accountId: opponentPlayer.accountId || null,
          countryCode: opponentPlayer.countryCode ?? null,
          nameGlow: glowOf(opponentPlayer.accountId),
          totalPoints: opponentPlayer.totalPoints || 0,
          finalRank: opponentPlayer.finalRank || 2,
          elo: opponentPlayer.elo || null
        } : null,

        // Team rosters (2v2 / party team games), null elsewhere
        teammates,
        opponents: teamOpponents,

        // Round count for display
        roundsPlayed: userPlayer?.race?.count ?? game.rounds?.length ?? 0
      };
    });

    return res.status(200).json({
      games: formattedGames,
      typeCounts,
      pagination: {
        currentPage: pageNum,
        totalPages,
        totalGames,
        hasNextPage,
        hasPrevPage,
        limit: limitNum
      }
    });

  } catch (error) {
    console.error('Game history error:', error);
    return res.status(500).json({ 
      message: 'An error occurred while fetching game history',
      error: error.message 
    });
  }
}
