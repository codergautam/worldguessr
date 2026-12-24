import User, { USERNAME_COLLATION } from '../../models/User.js';
import Game from '../../models/Game.js';
import Report from '../../models/Report.js';
import { evidenceForReport } from '../../serverUtils/reportEvidence.js';
import { requireSupportKey, str, logSupportAction } from '../../serverUtils/support/auth.js';
import { loadOwnedAccount } from '../../serverUtils/support/loadOwnedAccount.js';

/**
 * POST /api/support/fileReport  (header x-support-key)
 * Body: { accountId (the reporter), rawHeaders, reportedUsername,
 *         reason: 'cheating' | 'inappropriate_username' | 'other', description }
 *
 * Turns an emailed report into a normal moderation-queue report. The reporter
 * must own the account the email was SIGNED by (loadOwnedAccount), and the
 * two players must share a multiplayer game in the last 30 days, exactly as if
 * the report had been filed from that game's history.
 *  - Cheating / other (chat abuse): only when there is exactly ONE such game.
 *    With several, 409 multipleSharedGames: the player must pick the match
 *    with the in-game report button.
 *  - Inappropriate username: pinned to the latest shared game.
 * Answers 404 noSharedGame when there is none, so the agent can say so
 * instead of inventing a game.
 */
const REPORTABLE = ['ranked_duel', 'unranked_multiplayer', 'private_multiplayer', '2v2'];
const REASONS = ['cheating', 'inappropriate_username', 'other'];
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const body = req.body || {};
  const reason = str(body.reason, 40);
  const reportedUsername = str(body.reportedUsername, 64);
  const description = str(body.description, 480);
  if (!REASONS.includes(reason)) return res.status(400).json({ error: 'Invalid reason' });
  if (!reportedUsername || !description) return res.status(400).json({ error: 'reportedUsername and description are required' });

  const owned = await loadOwnedAccount(body, '_id username email banned');
  if (owned.error) {
    await logSupportAction({ tool: 'fileReport', accountId: req.body?.accountId || null, detail: { refused: owned.error } });
    return res.status(owned.status).json({ error: owned.error, message: owned.message });
  }
  const { user: reporter, requesterEmail } = owned;
  if (reporter.banned) return res.status(403).json({ error: 'reporterBanned' });

  const reported = await User.find({ username: reportedUsername }).collation(USERNAME_COLLATION)
    .select('_id username').limit(2).lean();
  if (reported.length !== 1) return res.status(404).json({ error: reported.length ? 'ambiguousUsername' : 'reportedUserNotFound' });
  const target = reported[0];
  const reporterId = String(reporter._id);
  const targetId = String(target._id);
  if (reporterId === targetId) return res.status(400).json({ error: 'Cannot report yourself' });

  const recentGame = { createdAt: { $gte: new Date(Date.now() - WINDOW_MS) } };
  const games = await Game.find({
    gameType: { $in: REPORTABLE },
    ...(reason === 'inappropriate_username'
      ? { $or: [recentGame, { players: { $elemMatch: { accountId: targetId, username: target.username } } }] }
      : recentGame),
    'players.accountId': { $all: [reporterId, targetId] },
  }).sort({ createdAt: -1 }).limit(2).select('gameId gameType players.accountId players.team').lean();
  if (!games.length) return res.status(404).json({ error: 'noSharedGame' });
  // Cheating and chat abuse are judged on the evidence in one specific match,
  // so a guess would hand moderators the wrong game. Only a username report,
  // where the game does not matter, may be pinned to the latest one.
  if (reason !== 'inappropriate_username' && games.length > 1) return res.status(409).json({ error: 'multipleSharedGames' });
  const game = games[0];

  // Same cap as in-game reports (api/submitReport.js): 5 an hour per reporter.
  const recent = await Report.countDocuments({ 'reportedBy.accountId': reporterId, createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) } });
  if (recent >= 5) return res.status(429).json({ error: 'tooManyReports' });

  const dup = await Report.findOne({ 'reportedBy.accountId': reporterId, 'reportedUser.accountId': targetId, gameId: game.gameId }).lean();
  if (dup) return res.status(409).json({ error: 'alreadyReported', reportId: String(dup._id) });

  const teamOf = (id) => game.players.find((p) => p.accountId === id)?.team;
  const relationship = game.gameType === '2v2' && teamOf(reporterId) != null && teamOf(reporterId) === teamOf(targetId)
    ? 'teammate' : 'opponent';

  const report = await Report.create({
    reportedBy: { accountId: reporterId, username: reporter.username || 'unknown' },
    reportedUser: { accountId: targetId, username: target.username },
    reason,
    description: `[via support email] ${description}`.slice(0, 500),
    gameId: game.gameId,
    gameType: game.gameType,
    relationship,
    evidence: await evidenceForReport(reason, String(targetId), { reporterId: String(reporterId), gameId: game.gameId }),
  });

  await logSupportAction({
    tool: 'fileReport', accountId: reporterId, requesterEmail,
    detail: { reportId: String(report._id), reportedAccountId: targetId, gameId: game.gameId, reason },
  });
  return res.status(200).json({ success: true, reportId: String(report._id), gameId: game.gameId, gameType: game.gameType });
}
