import { createGzip } from 'zlib';
import Game from '../../models/Game.js';
import DailyChallengeScore from '../../models/DailyChallengeScore.js';
import Report from '../../models/Report.js';
import NameChangeRequest from '../../models/NameChangeRequest.js';
import UserStats from '../../models/UserStats.js';
import Map from '../../models/Map.js';
import StampLedger from '../../models/StampLedger.js';
import SupportAction from '../../models/SupportAction.js';
import { requireSupportKey, maskEmail, logSupportAction } from '../../serverUtils/support/auth.js';
import { loadOwnedAccount } from '../../serverUtils/support/loadOwnedAccount.js';
import { sendSupportMail } from '../../serverUtils/support/mail.js';


/**
 * POST /api/support/exportData  (header x-support-key)
 * Body: { accountId, rawHeaders }
 *
 * A data access request (GDPR art. 15). Builds a gzipped JSON export of the
 * player's own data and MAILS IT DIRECTLY to the address on the account; the
 * agent only gets back where it went. Only when the email was signed by that
 * address (loadOwnedAccount).
 *
 * Covers the collections serverUtils/purgeUserCascade.js deletes or
 * anonymizes. Other players appear only by username: their account ids and
 * guesses are left out. Games are read one at a time through a cursor, so a
 * player with tens of thousands of games does not load them all at once.
 * Exports over the mail limit answer 413 exportTooLarge and are done by hand.
 */

// Everything on the User row except credentials, internal moderation text and
// the friend lists (other players' account ids).
const USER_OMIT = '-secret -banReason -pendingNameChangeReason -friends -sentReq -receivedReq -__v';
// SES refuses messages over 10 MB and base64 adds a third.
const MAX_ATTACHMENT_BYTES = 7 * 1024 * 1024;
// One export per account per day: each one is a full scan of the player's games.
const DAY_MS = 24 * 60 * 60 * 1000;

function ownGame(game, id) {
  return {
    gameId: game.gameId,
    gameType: game.gameType,
    startedAt: game.startedAt,
    endedAt: game.endedAt || null,
    settings: game.settings || null,
    players: (game.players || []).map((p) => (p.accountId === id
      ? { you: true, username: p.username, totalPoints: p.totalPoints, finalRank: p.finalRank, team: p.team ?? null, elo: p.elo || null }
      : { username: p.username, totalPoints: p.totalPoints, finalRank: p.finalRank, team: p.team ?? null })),
    rounds: (game.rounds || []).map((r) => ({
      roundNumber: r.roundNumber,
      location: r.location ? { lat: r.location.lat, long: r.location.long, country: r.location.country || null } : null,
      yourGuess: (r.playerGuesses || []).filter((g) => g.accountId === id).map((g) => ({
        guessLat: g.guessLat, guessLong: g.guessLong, points: g.points, timeTaken: g.timeTaken, guessedAt: g.guessedAt,
      }))[0] || null,
    })),
  };
}

/**
 * Streams the export into gzip one game at a time, so memory holds one game
 * plus the compressed output. Stops early (tooLarge) once the compressed size
 * passes the mail limit. Resolves to { buffer, games } or { tooLarge, bytes }.
 */
async function buildExport(user) {
  const id = String(user._id);
  const gz = createGzip();
  const chunks = [];
  let bytes = 0;
  gz.on('data', (c) => { chunks.push(c); bytes += c.length; });
  const ended = new Promise((resolve, reject) => { gz.on('end', resolve); gz.on('error', reject); });
  const write = (s) => new Promise((resolve) => (gz.write(s) ? resolve() : gz.once('drain', resolve)));

  await write(`{"exportedAt":${JSON.stringify(new Date().toISOString())},"account":${JSON.stringify(user)},"games":[`);
  const cursor = Game.find({ 'players.accountId': id }).sort({ createdAt: -1 })
    .select('gameId gameType startedAt endedAt settings players rounds').lean().cursor();
  let games = 0;
  for await (const g of cursor) {
    await write((games ? ',' : '') + JSON.stringify(ownGame(g, id)));
    games += 1;
    if (bytes > MAX_ATTACHMENT_BYTES) {
      await cursor.close();
      gz.destroy();
      return { tooLarge: true, bytes };
    }
  }

  const [daily, reports, names, stats, maps, stamps] = await Promise.all([
    DailyChallengeScore.find({ userId: user._id }).select('-__v').lean(),
    Report.find({ 'reportedBy.accountId': id }).select('reportedUser.username reason description gameId status createdAt').lean(),
    NameChangeRequest.find({ 'user.accountId': id }).select('requestedUsername status createdAt reviewedAt').lean(),
    UserStats.find({ userId: id }).select('-__v -_id').lean(),
    Map.find({ created_by: id }).select('name slug created_at').lean(),
    StampLedger.find({ userId: user._id }).select('delta reason createdAt balanceAfter').lean(),
  ]);
  const rest = {
    dailyChallengeScores: daily,
    reportsYouMade: reports,
    nameChangeRequests: names,
    statsHistory: stats,
    mapsYouCreated: maps,
    stampHistory: stamps,
  };
  await write(`],${JSON.stringify(rest).slice(1)}`);
  gz.end();
  await ended;
  if (bytes > MAX_ATTACHMENT_BYTES) return { tooLarge: true, bytes };
  return { buffer: Buffer.concat(chunks), games };
}

export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const owned = await loadOwnedAccount(req.body, USER_OMIT);
  if (owned.error) {
    await logSupportAction({ tool: 'exportData', accountId: req.body?.accountId || null, detail: { refused: owned.error } });
    return res.status(owned.status).json({ error: owned.error, message: owned.message });
  }
  const { user, requesterEmail } = owned;
  const id = String(user._id);
  // One sent export per account per day, read from the audit log so it holds
  // across restarts and API processes.
  const sentToday = await SupportAction.findOne({
    tool: 'exportData', accountId: id, 'detail.sent': true, createdAt: { $gte: new Date(Date.now() - DAY_MS) },
  }).select('_id').lean();
  if (sentToday) return res.status(429).json({ error: 'exportAlreadySentToday' });

  // flattenMaps: hearted_maps and rated_clues are Maps, which JSON.stringify
  // would otherwise write as {}.
  const built = await buildExport(user.toObject({ flattenMaps: true }));
  if (built.tooLarge) {
    await logSupportAction({ tool: 'exportData', accountId: id, requesterEmail, detail: { bytes: built.bytes, tooLarge: true } });
    return res.status(413).json({ error: 'exportTooLarge' });
  }
  const gz = built.buffer;
  const sent = await sendSupportMail({
    to: user.email,
    subject: 'Your WorldGuessr data',
    text: [
      `Hi${user.username ? ` ${user.username}` : ''},`,
      '',
      'Attached is a copy of the data we hold for your WorldGuessr account, as you asked.',
      'It is a compressed JSON file. Most systems open .gz files with a double click.',
      '',
      'If you have questions, reply to this email.',
      '',
      'The WorldGuessr Support Team',
    ].join('\n'),
    attachments: [{ filename: `worldguessr-data-${user.username || 'account'}.json.gz`, content: gz, contentType: 'application/gzip' }],
  });

  await logSupportAction({ tool: 'exportData', accountId: id, requesterEmail, detail: { bytes: gz.length, games: built.games, sent: sent.ok } });
  if (!sent.ok) {
    return res.status(502).json({ error: 'mailFailed' });
  }
  return res.status(200).json({ success: true, sentTo: maskEmail(user.email), bytes: gz.length, games: built.games });
}
