// pages/api/setName.js
import User from "../models/User.js";
import { validateUsernameFormat, isUsernameTaken } from "../serverUtils/usernameRules.js";
import { Webhook } from "discord-webhook-node";
import { USERNAME_CHANGE_COOLDOWN } from "./publicAccount.js";
import Map from "../models/Map.js";
import { syncedClearCache } from "../serverUtils/cacheBus.js";
import { syncForumUser } from "../serverUtils/syncForumUser.js";
import UserStatsService from "../components/utils/userStatsService.js";
import ModerationLog from "../models/ModerationLog.js";
import Report from "../models/Report.js";
import NameChangeRequest from "../models/NameChangeRequest.js";
import { sanitizeAcquisition } from "../components/utils/attribution.js";

export default async function handler(req, res) {
  // Only allow POST requests
  if (req.method !== "POST") {
    return res.status(405).json({ message: "Method not allowed" });
  }

  // Extract the token and username from the request body
  const { token, username } = req.body;
  if (typeof token !== "string" || typeof username !== "string") {
    return res.status(400).json({ message: "Invalid input" });
  }
  if (!token || !username) {
    return res.status(400).json({ message: "Missing token or username" });
  }

  // Ensure username meets criteria (one chain shared with submitNameChange,
  // checkUsername and emailVerify: serverUtils/usernameRules.js)
  const invalid = validateUsernameFormat(username);
  if (invalid) {
    return res.status(400).json({ message: invalid.message });
  }
  // Make sure the username is unique (case-insensitive)
  // Uses collation index for fast O(log n) lookup instead of slow regex scan
  if (await isUsernameTaken(username)) {
    // The client's own retry: retryFetch re-sends to the fallback host when
    // the first request takes over 4s, and that first request already saved
    // this exact name. Answer success instead of "taken" (which pushed the
    // player into an unwanted rename). Never renamed = this was its first
    // name, which the client's one sign_up depends on.
    // (lastNameChange defaults to the epoch: a Date object, so test its time.)
    const self = await User.findOne({ secret: token }).select("username lastNameChange pendingNameChange").lean();
    if (self && self.username === username && !self.pendingNameChange) {
      const renamedAt = self.lastNameChange ? new Date(self.lastNameChange).getTime() : 0;
      return res.status(200).json({ success: true, firstUsername: !(renamedAt > 0) });
    }
    return res
      .status(400)
      .json({ message: "Username already taken, please select a new one" });
  }

  try {
    // Find user by the provided token
    const user = await User.findOne({ secret: token });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Check if user is banned (permanent or active temp ban)
    if (user.banned) {
      const isActiveBan = user.banType === 'permanent' ||
        (user.banType === 'temporary' && user.banExpiresAt && new Date(user.banExpiresAt) > new Date());
      if (isActiveBan) {
        return res.status(403).json({ message: "Banned users cannot change their username" });
      }
    }

    // If user has a forced name change, submit for moderator review instead of direct change
    if (user.pendingNameChange) {
      // Check if user already has a pending request
      const existingRequest = await NameChangeRequest.findOne({
        'user.accountId': user._id.toString(),
        status: 'pending'
      });

      if (existingRequest) {
        // Update the existing request with the new name
        await NameChangeRequest.findByIdAndUpdate(existingRequest._id, {
          requestedUsername: username,
          updatedAt: new Date()
        });

        return res.status(200).json({
          success: true,
          pendingReview: true,
          message: 'Your name change request has been updated. Please wait for moderator review.',
          requestId: existingRequest._id
        });
      }

      // Create new name change request
      const nameRequest = await NameChangeRequest.create({
        user: {
          accountId: user._id.toString(),
          currentUsername: user.username
        },
        requestedUsername: username,
        reason: user.pendingNameChangeReason || 'Forced name change',
        status: 'pending'
      });

      return res.status(200).json({
        success: true,
        pendingReview: true,
        message: 'Your name change request has been submitted. Please wait for moderator review.',
        requestId: nameRequest._id
      });
    }

    if (user.username) {
      // this means this is a name change, not a first time name set
      // check if the user has waited long enough since the last name change
      if (
        user.lastNameChange &&
        Date.now() - user.lastNameChange < USERNAME_CHANGE_COOLDOWN
      ) {
        return res
          .status(400)
          .json({ message: "You must wait 30 days between name changes" });
      }
      user.lastNameChange = Date.now();

      // update users map with new username
      const userMaps = await Map.find({ created_by: user._id });
      for (const map of userMaps) {
        map.map_creator_name = username;
        await map.save();
      }

      syncedClearCache(`publicData_${user._id.toString()}`);
      syncedClearCache(`userAuth_${user.secret}`);
    }

    // Update the user's username
    const isFirstTimeSettingUsername = !user.username;
    const oldUsername = user.username; // Store old name before changing
    user.username = username;
    // A Google / Apple account is complete with its first name: keep its
    // first-touch campaign record (components/utils/attribution.js), only
    // if the account has none yet. Renames never write it.
    if (isFirstTimeSettingUsername && !user.acquisition) {
      const acquisition = sanitizeAcquisition(req.body.acquisition);
      if (acquisition) user.acquisition = acquisition;
    }
    await user.save();

    // Push the new name to the forum instantly (fire-and-forget)
    syncForumUser(user);

    // Log name change to ModerationLog for audit trail (only for name changes, not first time)
    if (!isFirstTimeSettingUsername && oldUsername) {
      try {
        await ModerationLog.create({
          targetUser: {
            accountId: user._id.toString(),
            username: username // New username
          },
          moderator: {
            accountId: user._id.toString(), // Self-initiated
            username: username
          },
          actionType: 'name_change_manual',
          reason: 'User-initiated name change',
          nameChange: {
            oldName: oldUsername,
            newName: username
          },
          notes: 'Voluntary name change (no approval required)'
        });
      } catch (logError) {
        // Don't fail the name change if logging fails
        console.error('Error logging name change to ModerationLog:', logError);
      }

      // Update pending reports against this user to use the new username
      try {
        await Report.updateMany(
          {
            'reportedUser.accountId': user._id.toString(),
            status: 'pending'
          },
          {
            'reportedUser.username': username
          }
        );
      } catch (reportError) {
        // Don't fail the name change if report update fails
        console.error('Error updating pending reports with new username:', reportError);
      }
    }

    // Create initial UserStats entry for new users
    if (isFirstTimeSettingUsername) {
      try {
        await UserStatsService.recordGameStats(user._id, null, { triggerEvent: 'account_created' });
      } catch (error) {
        console.error('Error creating initial user stats:', error);
      }
    }

    // try {
    //   if(process.env.DISCORD_WEBHOOK) {
    //     const hook = new Webhook(process.env.DISCORD_WEBHOOK);
    //     hook.setUsername("WorldGuessr");
    //     hook.send(`🎉 **${username}** has joined WorldGuessr!`);
    //   }
    // } catch (error) {
    //   console.error('Discord webhook failed', error);
    // }

    // firstUsername: the client's sign_up rule (components/auth/signInEvent.js)
    // counts an account once, on its first name, never on a rename.
    res.status(200).json({ success: true, firstUsername: isFirstTimeSettingUsername });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Server error", error: error.message, success: false });
  }
}
