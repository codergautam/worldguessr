import mongoose from 'mongoose';

// A staff member's Discord account, to match appeal credits from the Discord
// bot. Payouts go to the email on their User account. Kept out of User so the
// unique indexes live on a tiny collection.
const modPayProfileSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  // Lowercased Discord username as the mod typed it.
  discordUsername: { type: String },
  // Discord user id, pinned the first time an appeal credit matches the
  // username, so a later Discord rename does not break the link. Cleared when
  // the mod changes the username.
  discordId: { type: String },
  // An admin checked this Discord account really belongs to this mod. Until
  // then the link earns nothing, so a mod cannot claim someone else's
  // appeal credit by typing their name first. Reset on every change.
  discordConfirmed: { type: Boolean, default: false },
  updatedAt: { type: Date, default: Date.now },
});

modPayProfileSchema.index({ userId: 1 }, { unique: true });
// One Discord account can belong to only one mod.
modPayProfileSchema.index({ discordUsername: 1 }, { unique: true, sparse: true });
modPayProfileSchema.index({ discordId: 1 }, { unique: true, sparse: true });

const ModPayProfile = mongoose.models.ModPayProfile || mongoose.model('ModPayProfile', modPayProfileSchema);

export default ModPayProfile;
