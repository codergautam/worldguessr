import mongoose from 'mongoose';

// Keep existing app enrollments and the unique indexes on their collection.
// Older credentials used non-negative slots. Reserve -1 for new app setups.
const modAuthenticatorSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  type: { type: String, enum: ['app'], required: true },
  slot: { type: Number, required: true },
  credentialId: { type: String, required: true }, // 'app:<userId>' ensures one app per mod
  totpSecret: { type: String, required: true },
  counter: { type: Number, default: 0 }, // Last 30-second step used, so a code works once.
  tries: { type: Number, default: 0 },
  triesResetAt: { type: Date, default: () => new Date(0) },
  createdAt: { type: Date, default: Date.now },
});
modAuthenticatorSchema.index({ userId: 1, slot: 1 }, { unique: true });
modAuthenticatorSchema.index({ credentialId: 1 }, { unique: true });

// The app secret waiting for its first code.
const modChallengeSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  type: { type: String, enum: ['app'], required: true },
  challenge: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

// Only a session issued for the current authenticator can unlock the dashboard.
const modSessionSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  appId: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

export const ModAuthenticator = mongoose.models.ModAuthenticator || mongoose.model('ModAuthenticator', modAuthenticatorSchema, 'modpasskeys');
export const ModChallenge = mongoose.models.ModChallenge || mongoose.model('ModChallenge', modChallengeSchema);
export const ModSession = mongoose.models.ModSession || mongoose.model('ModSession', modSessionSchema);
