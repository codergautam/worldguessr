import mongoose from 'mongoose';

// Passkeys, security keys and authenticator apps that unlock the mod
// dashboard, on top of the normal account login. Optional: a mod with none
// only needs the login. Lost every one? Delete that mod's ModPasskey and
// ModSession rows by hand, and /mod opens with just the login again.
const modPasskeySchema = new mongoose.Schema({
  userId: { type: String, required: true },
  type: { type: String, enum: ['passkey', 'app'], default: 'passkey' },
  // 0 for the first one, then 1, 2... Unique per user, so two first-time
  // setups racing each other cannot both succeed.
  slot: { type: Number, required: true },
  credentialId: { type: String, required: true }, // 'app:<userId>' for an app, so one app per user
  publicKey: { type: String }, // passkey only, base64url
  totpSecret: { type: String }, // app only
  // Passkey: its signature counter. App: the last 30-second step used, so a
  // code works once.
  counter: { type: Number, default: 0 },
  // App only: wrong codes in the current window.
  tries: { type: Number, default: 0 },
  triesResetAt: { type: Date, default: () => new Date(0) },
  transports: { type: [String], default: [] },
  createdAt: { type: Date, default: Date.now },
});
modPasskeySchema.index({ userId: 1, slot: 1 }, { unique: true });
modPasskeySchema.index({ credentialId: 1 }, { unique: true });

// One setup or unlock in progress, for one user and one step. For an app,
// challenge is the secret waiting for its first code.
const modChallengeSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  type: { type: String, enum: ['register', 'login', 'app'], required: true },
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
