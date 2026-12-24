import mongoose from 'mongoose';

// Passkeys and security keys that unlock the mod dashboard, on top of the
// normal account login. Lost every key? Delete that mod's ModPasskey and
// ModSession rows by hand, and the next visit to /mod sets up a new one.
const modPasskeySchema = new mongoose.Schema({
  userId: { type: String, required: true },
  // 0 for the first key, then 1, 2... Unique per user, so two first-time
  // setups racing each other cannot both succeed.
  slot: { type: Number, required: true },
  credentialId: { type: String, required: true },
  publicKey: { type: String, required: true }, // base64url
  counter: { type: Number, default: 0 },
  transports: { type: [String], default: [] },
  createdAt: { type: Date, default: Date.now },
});
modPasskeySchema.index({ userId: 1, slot: 1 }, { unique: true });
modPasskeySchema.index({ credentialId: 1 }, { unique: true });

// One WebAuthn challenge: used once, by the user and for the step it was made for.
const modChallengeSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  type: { type: String, enum: ['register', 'login'], required: true },
  challenge: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

// An unlocked dashboard. Only the token's hash is stored.
const modSessionSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

export const ModPasskey = mongoose.models.ModPasskey || mongoose.model('ModPasskey', modPasskeySchema);
export const ModChallenge = mongoose.models.ModChallenge || mongoose.model('ModChallenge', modChallengeSchema);
export const ModSession = mongoose.models.ModSession || mongoose.model('ModSession', modSessionSchema);
