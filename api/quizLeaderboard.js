import ratelimiter from '../components/utils/ratelimitMiddleware.js';
import User from '../models/User.js';
import { cachedTopTen, quizBoard } from '../serverUtils/quizLeaderboard.js';

async function leaderboard(req, res) {
  const { secret, mode, region, islands } = req.body || {};
  if (req.method !== 'POST' || (secret !== undefined && (typeof secret !== 'string' || !secret))) return res.status(401).json({});
  const board = quizBoard(mode, region, islands);
  if (!board) return res.status(400).json({});
  const user = secret ? await User.exists({ secret }) : null;
  if (secret && !user) return res.status(401).json({});
  const top = await cachedTopTen(board, mode);
  return res.status(200).json({ rows: top.map(({ account, username, value, countryCode }) => ({
    username, value, me: !!user && account.equals(user._id), ...(countryCode && { countryCode }),
  })) });
}

export default ratelimiter(leaderboard, 30, 10000);
