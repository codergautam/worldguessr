import User, { USERNAME_COLLATION, EMAIL_COLLATION } from '../../models/User.js';
import ModerationLog from '../../models/ModerationLog.js';
import NameChangeRequest from '../../models/NameChangeRequest.js';
import DailyChallengeScore from '../../models/DailyChallengeScore.js';
import { normalizeEmail } from '../../serverUtils/bannedIdentities.js';
import { canonicalEmail } from '../../serverUtils/emailDomains.js';
import { USERNAME_CHANGE_COOLDOWN } from '../publicAccount.js';
import {
  requireSupportKey, str, isObjectId, ownsAccount, requesterOf, maskEmail, logSupportAction,
} from '../../serverUtils/support/auth.js';

/**
 * POST /api/support/lookupAccount  (header x-support-key)
 * Body: exactly one of { username, email, accountId, appleId, crazyGamesId },
 *       plus rawHeaders (the support email's raw header block, for the sender check).
 *
 * Read only. Returns up to 5 matching accounts in the support view: login
 * methods, masked email, whether the requester owns the account, ban state
 * with its PUBLIC note, name-change state, deletion state, stats and the daily
 * streak. With exactly one match it adds the public moderation history, the
 * latest name requests and the last 30 daily scores.
 *
 * Never returned: the raw email, the session secret, internal ban or name
 * reasons, and moderator identities.
 */

// What a player may be told about their moderation history. Internal reasons
// and moderator names are never selected.
const PUBLIC_ACTIONS = [
  'ban_permanent', 'ban_temporary', 'unban', 'force_name_change',
  'undo_force_name_change', 'name_change_approved', 'name_change_rejected',
];

const VIEW_SELECT = [
  'username', 'email', 'appleId', 'crazyGamesId', 'created_at', 'lastLogin',
  'banned', 'banType', 'banExpiresAt', 'banPublicNote',
  'pendingNameChange', 'pendingNameChangePublicNote', 'lastNameChange',
  'scheduledDeletionAt', 'totalXp', 'totalGamesPlayed', 'elo', 'ogAccount', 'stamps',
  'dailyStreak', 'dailyStreakBest', 'lastDailyDate', 'dailyDaysPlayed', 'dailyHistory',
].join(' ');

function supportView(user, requester) {
  const lastNameChange = user.lastNameChange ? new Date(user.lastNameChange) : null;
  const nextNameChangeAt = lastNameChange && lastNameChange.getTime() > 0
    ? new Date(lastNameChange.getTime() + USERNAME_CHANGE_COOLDOWN)
    : null;
  return {
    accountId: String(user._id),
    username: user.username || null,
    createdAt: user.created_at || null,
    lastLogin: user.lastLogin || null,
    loginMethods: {
      email: !!user.email,
      apple: !!user.appleId,
      crazyGames: !!user.crazyGamesId,
    },
    emailMasked: maskEmail(user.email),
    // True only when the support email was SIGNED by this account's address.
    requesterOwnsAccount: !!requester?.verified && ownsAccount(user, requester.email),
    ban: {
      banned: !!user.banned,
      type: user.banType || 'none',
      expiresAt: user.banExpiresAt || null,
      publicNote: user.banPublicNote || null,
    },
    nameChange: {
      pendingForcedChange: !!user.pendingNameChange,
      publicNote: user.pendingNameChangePublicNote || null,
      lastNameChange: nextNameChangeAt ? lastNameChange : null,
      nextChangeAllowedAt: nextNameChangeAt,
    },
    deletion: { scheduledAt: user.scheduledDeletionAt || null },
    stats: {
      totalXp: user.totalXp || 0,
      totalGamesPlayed: user.totalGamesPlayed || 0,
      elo: user.elo ?? null,
      ogAccount: !!user.ogAccount,
      stamps: user.stamps || 0,
    },
    daily: {
      streak: user.dailyStreak || 0,
      best: user.dailyStreakBest || 0,
      lastDate: user.lastDailyDate || null,
      daysPlayed: user.dailyDaysPlayed || 0,
    },
  };
}

async function findAccounts(body, requester) {
  const username = str(body.username, 64);
  const email = normalizeEmail(str(body.email, 320));
  const accountId = str(body.accountId, 24);
  const appleId = str(body.appleId, 200);
  const crazyGamesId = str(body.crazyGamesId, 200);
  const given = [username, email, accountId, appleId, crazyGamesId].filter(Boolean);
  if (given.length !== 1) return { error: 'Give exactly one of username, email, accountId, appleId, crazyGamesId' };

  const q = (filter) => User.find(filter).select(VIEW_SELECT).limit(5).lean();
  if (username) return { users: await q({ username }).collation(USERNAME_COLLATION) };
  // Which account an address belongs to is private: answered only for a
  // sender who proved they own that address ("which account is mine?").
  if (email) {
    if (!requester.verified || canonicalEmail(requester.email) !== canonicalEmail(email)) return { error: 'emailLookupNotAllowed', status: 403 };
    return { users: await q({ email }).collation(EMAIL_COLLATION) };
  }
  if (appleId) return { users: await q({ appleId }) };
  if (crazyGamesId) return { users: await q({ crazyGamesId }) };
  if (!isObjectId(accountId)) return { error: 'Invalid accountId' };
  return { users: await q({ _id: accountId }) };
}

async function details(user) {
  const id = String(user._id);
  const [logs, nameRequests, dailyScores] = await Promise.all([
    ModerationLog.find({ 'targetUser.accountId': id, actionType: { $in: PUBLIC_ACTIONS } })
      .select('actionType createdAt expiresAt durationString notes nameChange')
      .sort({ createdAt: -1 }).limit(20).lean(),
    NameChangeRequest.find({ 'user.accountId': id })
      .select('requestedUsername status rejectionReason createdAt reviewedAt')
      .sort({ createdAt: -1 }).limit(5).lean(),
    DailyChallengeScore.find({ userId: user._id })
      .select('date score disqualified hidden submittedAt')
      .sort({ date: -1 }).limit(30).lean(),
  ]);
  return {
    moderationHistory: logs.map((l) => ({
      action: l.actionType,
      at: l.createdAt,
      expiresAt: l.expiresAt || null,
      duration: l.durationString || null,
      publicNote: l.notes || null,
      nameChange: l.nameChange?.newName ? { from: l.nameChange.oldName, to: l.nameChange.newName } : null,
    })),
    nameRequests: nameRequests.map((r) => ({
      requested: r.requestedUsername,
      status: r.status,
      rejectionReason: r.rejectionReason || null,
      at: r.createdAt,
      reviewedAt: r.reviewedAt || null,
    })),
    dailyScores: dailyScores.map((s) => ({
      date: s.date, score: s.score, disqualified: !!s.disqualified, hidden: !!s.hidden,
    })),
    dailyHistory: (user.dailyHistory || []).map((h) => ({ date: h.date, score: h.score, rank: h.rank ?? null })),
  };
}

export default async function handler(req, res) {
  if (!requireSupportKey(req, res)) return;
  const body = req.body || {};
  const requester = requesterOf(body);

  const found = await findAccounts(body, requester);
  if (found.error) {
    await logSupportAction({ tool: 'lookupAccount', requesterEmail: requester.email, detail: { refused: found.error } });
    return res.status(found.status || 400).json({ error: found.error });
  }

  const accounts = found.users.map((u) => supportView(u, requester));
  if (found.users.length === 1) Object.assign(accounts[0], await details(found.users[0]));

  await logSupportAction({
    tool: 'lookupAccount',
    accountId: accounts.length === 1 ? accounts[0].accountId : null,
    requesterEmail: requester.email,
    detail: { by: ['username', 'email', 'accountId', 'appleId', 'crazyGamesId'].find((k) => body[k]), matches: accounts.length, senderVerified: requester.verified },
  });
  return res.status(200).json({ accounts });
}
