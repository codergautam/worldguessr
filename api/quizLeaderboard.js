import ratelimiter from '../components/utils/ratelimitMiddleware.js';
import User from '../models/User.js';
import { cachedTopRows, previewRank, quizBoard } from '../serverUtils/quizLeaderboard.js';

async function leaderboard(req, res) {
  const { secret, mode, region, islands, value } = req.body || {};
  if (req.method !== 'POST' || (secret !== undefined && (typeof secret !== 'string' || !secret))) return res.status(401).json({});
  const board = quizBoard(mode, region, islands);
  if (!board || (value !== undefined && (!Number.isSafeInteger(value) || value < 0))) return res.status(400).json({});
  const user = secret ? await User.exists({ secret }) : null;
  if (secret && !user) return res.status(401).json({});
  const top = await cachedTopRows(board, mode);
  if (value !== undefined) return res.status(200).json({ rank: previewRank(top, mode, value) });
  return res.status(200).json({ rows: top.map(({ account, username, value, countryCode }) => ({
    username, value, me: !!user && account.equals(user._id), ...(countryCode && { countryCode }),
  })) });
}

export default ratelimiter(leaderboard, 30, 10000);
