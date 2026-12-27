import User from '../models/User.js';
import UserStats from '../models/UserStats.js';
import Map from '../models/Map.js';
import Game from '../models/Game.js';
import Duo from '../models/Duo.js';
import Report from '../models/Report.js';
import Clue from '../models/Clue.js';
import ModerationLog from '../models/ModerationLog.js';
import NameChangeRequest from '../models/NameChangeRequest.js';
import DailyChallengeScore from '../models/DailyChallengeScore.js';
import DailyLeaderboard from '../models/DailyLeaderboard.js';
import GuestProfile from '../models/GuestProfile.js';
import StampLedger from '../models/StampLedger.js';
import StampQuests from '../models/StampQuests.js';
import ModPayProfile from '../models/ModPayProfile.js';
import ModPayout from '../models/ModPayout.js';
import { ModAuthenticator, ModSession } from '../models/ModAuthenticator.js';
import { addBannedIdentity } from './bannedIdentities.js';
import { refundEloForReportedGames } from './eloRefunds.js';
import { anonymizeForumUser } from './syncForumUser.js';

/**
 * Permanently delete a user and ALL associated data — the single shared cascade
 * behind both the moderator hard-delete (api/mod/deleteUser.js) and the
 * self-service 30-day-grace purge (cron.js).
 *
 * This is the SLOW part of deletion and MUST run OFF the HTTP request path. The
 * old in-request version (mod/deleteUser.js) routinely timed out because the
 * round-anonymize + friend-array $pulls full-scanned the two biggest collections
 * inside the request; the new indexes (see models/Game.js, models/User.js,
 * models/DailyChallengeScore.js) plus running this from the cron process fix that.
 *
 * Design notes:
 *  - Idempotent / resumable: every step tolerates 0 matches and the User row is
 *    deleted LAST, so a crashed/redeployed run can simply be re-run.
 *  - No count pass: the old endpoint's countDocuments duplicated every expensive
 *    scan (≈2× the work) purely to populate a response — dropped here.
 *  - Operates from the passed-in user snapshot, so callers needn't hold a live doc.
 *  - Ban evasion: a PERMANENTLY banned user is blocklisted on the way out (so they
 *    can't re-register); a normal self-service delete is NOT blocklisted, so a
 *    legitimate user can come back later.
 *
 * @param {object} targetUser  A User doc (or lean snapshot) with at least
 *   `_id`, `username`, `banned`, `banType`, `email`, `appleId`, `crazyGamesId`,
 *   `banPublicNote` (the last four only matter for the perm-ban blocklist path).
 * @param {object}  [opts]
 * @param {string}  [opts.reason]        Stored on the ModerationLog audit record.
 * @param {object|null} [opts.moderator] Acting mod (mod path), or null (self-service).
 * @param {boolean} [opts.isSelfService] true for the cron grace purge.
 * @returns {Promise<object>} deletionStats
 */
export async function purgeUserCascade(
  targetUser,
  { reason = 'self_service_deletion', moderator = null, isSelfService = true } = {},
) {
  const accountObjectId = targetUser._id;        // ObjectId — matches existing queries
  const accountId = targetUser._id.toString();   // string — for String-typed refs

  // Scrub their forum identity first (username/email/avatar -> anonNNN, posts
  // kept). Runs before the Mongo cascade while the account context is intact;
  // never throws, and is idempotent if this purge is re-run after a crash.
  await anonymizeForumUser(accountId);

  const deletionStats = {
    userStatsDeleted: 0,
    mapsDeleted: 0,
    cluesDeleted: 0,
    duosDeleted: 0,
    gamesAnonymized: 0,
    gamePlayersAnonymized: 0,
    gameGuessesAnonymized: 0,
    gameWinsScrubbed: 0,
    friendListsCleaned: 0,
    sentRequestsCleaned: 0,
    receivedRequestsCleaned: 0,
    reportsMadeAnonymized: 0,
    reportsAgainstAnonymized: 0,
    reportsResolvedOnDeletion: 0,
    eloRefundedOnDeletion: 0,
    eloRefundOpponentsAffected: 0,
    dailyChallengeScoresDeleted: 0,
    dailyLeaderboardsScrubbed: 0,
    guestProfilesUnclaimed: 0,
    stampLedgerDeleted: 0,
    stampQuestsDeleted: 0,
    userAccountDeleted: 0,
  };

  // 1. UserStats (userId is a String column — match with the string id)
  deletionStats.userStatsDeleted =
    (await UserStats.deleteMany({ userId: accountId })).deletedCount || 0;

  // 2. Maps created by user (created_by is a String column)
  deletionStats.mapsDeleted =
    (await Map.deleteMany({ created_by: accountId })).deletedCount || 0;

  // 2a. Ranked 2v2 duo records naming this account (String ids).
  deletionStats.duosDeleted =
    (await Duo.deleteMany({ $or: [{ a: accountId }, { b: accountId }] })).deletedCount || 0;

  // 2b. Clues created by user — LEAK fix: neither old delete path handled these.
  deletionStats.cluesDeleted =
    (await Clue.deleteMany({ created_by: accountId })).deletedCount || 0;

  // 2c. Close out & compensate OPEN reports filed AGAINST this user — and do it
  //     BEFORE the Game rows are anonymized in step 3 (the refund below reads
  //     players.accountId, which step 3 nulls out). This mirrors a temporary
  //     ban's remedy so a reported cheater can't escape consequences by
  //     self-deleting before a mod gets to the queue: every still-open report is
  //     auto-resolved, the reporters are credited, and ELO lost in the specific
  //     reported ranked games is refunded to the opponents who reported them.
  //     Deliberately NOT a full refund (that's the perm-ban remedy) — only the
  //     reported games, keeping an unreviewed deletion proportionate. For a
  //     genuinely massive offender a mod will still notice within the 30-day grace
  //     and can perma-ban (full refund) first; this is the small-case failsafe.
  //     Idempotent: the atomic status claim + Game.eloRefunded flag make re-runs
  //     no-ops, and the refund game-set is re-derived from the closed reports so
  //     a crash mid-step still completes on the next cron pass.
  const reportResolutionActor = moderator
    ? { accountId: moderator._id?.toString() || 'system', username: moderator.username || 'system' }
    : { accountId: 'system', username: 'self-service' };
  const openReportsAgainst = await Report.find({
    'reportedUser.accountId': accountId,
    status: { $in: ['pending', 'reviewed'] },
  }).select('_id reportedBy.accountId').lean();
  for (const r of openReportsAgainst) {
    const claimed = await Report.findOneAndUpdate(
      { _id: r._id, status: { $in: ['pending', 'reviewed'] } },
      {
        status: 'action_taken',
        actionTaken: 'user_deleted',
        reviewedBy: reportResolutionActor,
        reviewedAt: new Date(),
        moderatorNotes: 'Reported user deleted their account',
      },
      { new: false }, // return original so a concurrent claim by a mod loses the race cleanly
    );
    if (!claimed) continue; // already resolved by a mod or a prior purge run
    deletionStats.reportsResolvedOnDeletion += 1;
    // Credit the reporter — the report was valid (target removed + games refunded).
    if (claimed.reportedBy?.accountId) {
      try {
        await User.findByIdAndUpdate(claimed.reportedBy.accountId, {
          $inc: { 'reporterStats.helpfulReports': 1 },
        });
      } catch (e) {
        console.error('[purgeUserCascade] reporter credit failed (non-critical):', e?.message || e);
      }
    }
  }
  // Refund ELO for the reported ranked games (temp-ban-style). Re-derive the game
  // set from the reports we just closed (actionTaken pins them even though status
  // is now terminal) so a crash between the loop above and here still refunds on
  // the next run; Game.eloRefunded prevents any double refund. Best-effort: a
  // refund failure must never abort the account purge.
  try {
    const reportedGameIds = await Report.find({
      'reportedUser.accountId': accountId,
      actionTaken: 'user_deleted',
      gameId: { $nin: [null, ''] },
    }).distinct('gameId');
    if (reportedGameIds.length > 0) {
      const refund = await refundEloForReportedGames(accountId, targetUser.username, reportedGameIds);
      deletionStats.eloRefundedOnDeletion = refund.totalRefunded || 0;
      deletionStats.eloRefundOpponentsAffected = refund.opponentsAffected || 0;
      deletionStats.eloRefundDetailsOnDeletion = refund;
    }
  } catch (e) {
    console.error('[purgeUserCascade] reported-game ELO refund failed (non-critical):', e?.message || e);
  }

  // 3. Anonymize Games. Scrub username, accountId AND playerId — for singleplayer
  //    + daily games playerId == accountId == user._id (storeGame.js /
  //    dailyGameHistoryWriter.js), a residual identifier the old cascade left
  //    queryable in the largest collection.
  // accountId fields are String columns, and we use the STRING id for both the
  // filter AND the arrayFilters. This matters: Mongoose casts top-level query
  // values to the schema type (ObjectId -> String), but it does NOT cast
  // arrayFilters — an ObjectId there is sent to MongoDB raw, never equals the
  // String-typed accountId, and the $[elem]/$[guess] update silently matches
  // zero array elements (leaving the player un-anonymized). Strings avoid that.
  const playersResult = await Game.updateMany(
    { 'players.accountId': accountId },
    {
      $set: {
        'players.$[elem].username': '[Deleted User]',
        'players.$[elem].accountId': null,
        'players.$[elem].playerId': null,
      },
    },
    { arrayFilters: [{ 'elem.accountId': accountId }] },
  );
  const roundResult = await Game.updateMany(
    { 'rounds.playerGuesses.accountId': accountId },
    {
      $set: {
        'rounds.$[].playerGuesses.$[guess].username': '[Deleted User]',
        'rounds.$[].playerGuesses.$[guess].accountId': null,
        'rounds.$[].playerGuesses.$[guess].playerId': null,
      },
    },
    { arrayFilters: [{ 'guess.accountId': accountId }] },
  );
  // Count BOTH passes — a game can match one but not the other (e.g. a player who
  // joined but never guessed matches `players` only). They overlap heavily, so
  // gamesAnonymized uses max() as the distinct-game estimate (summing would
  // double-count the common games); the per-pass counts are reported too.
  deletionStats.gamePlayersAnonymized = playersResult.modifiedCount || 0;
  deletionStats.gameGuessesAnonymized = roundResult.modifiedCount || 0;
  deletionStats.gamesAnonymized = Math.max(
    deletionStats.gamePlayersAnonymized,
    deletionStats.gameGuessesAnonymized,
  );

  // 3b. result.winner stores the winner's accountId for duels/unranked games and
  //     was never anonymized — scrub it.
  deletionStats.gameWinsScrubbed =
    (await Game.updateMany({ 'result.winner': accountId }, { $set: { 'result.winner': null } }))
      .modifiedCount || 0;

  // 4-6. Remove the user from every OTHER user's friend / request arrays.
  deletionStats.friendListsCleaned =
    (await User.updateMany({ friends: accountObjectId }, { $pull: { friends: accountObjectId } }))
      .modifiedCount || 0;
  deletionStats.sentRequestsCleaned =
    (await User.updateMany({ receivedReq: accountObjectId }, { $pull: { receivedReq: accountObjectId } }))
      .modifiedCount || 0;
  deletionStats.receivedRequestsCleaned =
    (await User.updateMany({ sentReq: accountObjectId }, { $pull: { sentReq: accountObjectId } }))
      .modifiedCount || 0;

  // 6b. Catch any report filed against this user AFTER step 2c's snapshot — the
  //     brief race window during this purge, before the User row is removed in
  //     step 12 (submitReport still resolves the target until then). Resolve them
  //     to a terminal state so the anonymization below resolves essentially all
  //     race-window reports. A report filed in the tiny remaining sub-window
  //     (between here and the step 7-8 anonymization) can still end up pending +
  //     null, but that is harmless: getReports filters null-target reports out of
  //     the actionable queue and counts, and resolveOrphanedReports sweeps them.
  //     These late stragglers don't get step 2c's reporter credit / ELO refund (a
  //     negligible edge) — only closure. Idempotent: nothing is pending on a re-run.
  await Report.updateMany(
    { 'reportedUser.accountId': accountId, status: { $in: ['pending', 'reviewed'] } },
    {
      $set: {
        status: 'action_taken',
        actionTaken: 'user_deleted',
        reviewedBy: reportResolutionActor,
        reviewedAt: new Date(),
        moderatorNotes: 'Reported user deleted their account',
      },
    },
  );

  // 7-8. Anonymize reports made by / against the user.
  deletionStats.reportsMadeAnonymized =
    (await Report.updateMany(
      { 'reportedBy.accountId': accountId },
      { $set: { 'reportedBy.username': '[Deleted User]', 'reportedBy.accountId': null } },
    )).modifiedCount || 0;
  deletionStats.reportsAgainstAnonymized =
    (await Report.updateMany(
      { 'reportedUser.accountId': accountId },
      { $set: { 'reportedUser.username': '[Deleted User]', 'reportedUser.accountId': null } },
    )).modifiedCount || 0;

  // 9a. Delete daily-challenge score records (purges them from every daily
  //     leaderboard they appear on). We do NOT decrement DailyChallengeStats —
  //     it's a denormalized aggregate and the drift from a rare deletion isn't
  //     worth a partial recompute (same stance as the old mod cascade).
  deletionStats.dailyChallengeScoresDeleted =
    (await DailyChallengeScore.deleteMany({ userId: accountObjectId })).deletedCount || 0;

  // 9b. Scrub precomputed daily XP/ELO leaderboards.
  deletionStats.dailyLeaderboardsScrubbed =
    (await DailyLeaderboard.updateMany(
      { 'leaderboard.userId': accountId },
      { $pull: { leaderboard: { userId: accountId } } },
    )).modifiedCount || 0;

  // 9c. Un-claim any GuestProfile this user claimed (TTL handles eventual cleanup).
  deletionStats.guestProfilesUnclaimed =
    (await GuestProfile.updateMany(
      { claimedBy: accountObjectId },
      { $set: { claimedBy: null, claimedAt: null } },
    )).modifiedCount || 0;

  // 9d. Stamps economy: the currency ledger and the per-period quest counters.
  //     Both userId columns are true ObjectId refs (unlike UserStats/Map above),
  //     so these match on the ObjectId, not the string id.
  //
  //     StampLedger's header forbids a TTL index because expiring rows would
  //     destroy the audit trail. That rule is about EXPIRY, not erasure: when
  //     the account itself is gone there is nothing left to audit, and keeping
  //     per-user financial history for a deleted account is exactly what the
  //     30-day-grace deletion promise says we won't do. The balance those rows
  //     describe (User.stamps) dies with the User row in step 12.
  deletionStats.stampLedgerDeleted =
    (await StampLedger.deleteMany({ userId: accountObjectId })).deletedCount || 0;
  deletionStats.stampQuestsDeleted =
    (await StampQuests.deleteMany({ userId: accountObjectId })).deletedCount || 0;

  // 10. Permanent audit record (ModerationLog is never deleted). Best-effort: a
  //     logging failure must not abort the purge. moderator.{accountId,username}
  //     are required:true, so self-service uses a sentinel.
  try {
    await ModerationLog.create({
      targetUser: { accountId, username: targetUser.username || '[unknown]' },
      moderator: moderator
        ? { accountId: moderator._id?.toString() || 'system', username: moderator.username || 'system' }
        : { accountId: 'system', username: 'self-service' },
      actionType: 'user_deleted',
      reason: reason || (isSelfService ? 'self_service_deletion' : 'moderator_deletion'),
      notes: JSON.stringify({
        deletedUserInfo: {
          accountId,
          username: targetUser.username,
          totalXp: targetUser.totalXp,
          elo: targetUser.elo,
          created_at: targetUser.created_at,
        },
        deletionStats,
        isSelfService,
        deletedAt: new Date().toISOString(),
      }),
    });
  } catch (e) {
    console.error('[purgeUserCascade] ModerationLog write failed (non-critical):', e?.message || e);
  }

  // 11. Name change requests.
  await NameChangeRequest.deleteMany({ 'user.accountId': accountId });

  // 11b. Ban-evasion blocklist — ONLY for permanently-banned users, so a normal
  //      self-service delete can still re-register. Never throws.
  if (targetUser.banned && targetUser.banType === 'permanent') {
    await addBannedIdentity({
      user: targetUser,
      type: 'user_deleted',
      reason,
      publicNote: targetUser.banPublicNote || null,
      moderator,
    });
  }

  // 12. Finally, the User row.
  deletionStats.userAccountDeleted =
    (await User.deleteOne({ _id: accountObjectId })).deletedCount || 0;

  // 13. Mod pay, AFTER the User row is gone: cron only creates payouts for
  //     accounts that still exist, so deleting them earlier would let a cron run
  //     (or a failed later step that keeps the User row) recreate them. The
  //     Discord link goes, and so do payouts that were never sent. A payout
  //     that was sent, or may have been (unknown / sending), stays as the record
  //     of real money moved, without the email; its externalId finds it in Tremendous.
  deletionStats.modPayProfileDeleted =
    (await ModPayProfile.deleteMany({ userId: accountId })).deletedCount || 0;
  deletionStats.modPayoutsDeleted =
    (await ModPayout.deleteMany({ userId: accountId, status: { $in: ['pending', 'failed'] } })).deletedCount || 0;
  await ModPayout.updateMany({ userId: accountId }, { $unset: { email: '' } });

  // 14. Mod dashboard credentials and unlocked sessions.
  await ModAuthenticator.deleteMany({ userId: accountId });
  await ModSession.deleteMany({ userId: accountId });

  return deletionStats;
}
