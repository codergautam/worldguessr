import mongoose from 'mongoose';

// One monthly payout to one mod. The amount is fixed at creation (the sum of
// frozen weeks, plus any carry from months under the minimum) and is never
// edited. An admin approves it, which sends a Tremendous reward to the email
// on the mod's account.
//
// status:
//   pending  - waiting for admin approval
//   sending  - claimed by an approval; the Tremendous request is in flight
//   sent     - Tremendous accepted the order. Never sent again (unless it was
//              a sandbox send, or Tremendous later reports it CANCELED/FAILED).
//   failed   - Tremendous clearly refused it (bad email, no funds...). No
//              order exists, so a retry uses a NEW external id (attempt + 1)
//              and the current email.
//   unknown  - we do not know if the order was created (timeout, 5xx). A
//              retry MUST reuse the same external id, amount and email, which
//              Tremendous treats as the same order, so it can never pay twice.
//              Only a returned order (sent, or dead) or an admin who checked
//              Tremendous (markFailed) can leave this state.
const modPayoutSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  username: { type: String },
  month: { type: String, required: true }, // 'YYYY-MM' (UTC), month the weeks start in
  cents: { type: Number, required: true },
  // Part of `cents` carried from earlier months that stayed under the minimum.
  carriedCents: { type: Number, default: 0 },
  weeks: [{ _id: false, weekKey: String, dashboardCents: Number, appealsCents: Number }],
  status: { type: String, enum: ['pending', 'sending', 'sent', 'failed', 'unknown'], default: 'pending' },
  attempt: { type: Number, default: 0 },
  // Snapshot of what was sent on the current attempt, reused on an unknown retry.
  email: { type: String },
  externalId: { type: String },
  campaignId: { type: String },
  approvedBy: { accountId: String, username: String },
  approvedAt: { type: Date },
  sentAt: { type: Date },
  tremendousOrderId: { type: String },
  tremendousStatus: { type: String },
  // Approved while TREMENDOUS_API_KEY=sandbox: nothing was sent, so it can be
  // sent for real once the live key is set.
  sandbox: { type: Boolean },
  error: { type: String },
  createdAt: { type: Date, default: Date.now },
});

modPayoutSchema.index({ userId: 1, month: 1 }, { unique: true });
modPayoutSchema.index({ month: 1 });

const ModPayout = mongoose.models.ModPayout || mongoose.model('ModPayout', modPayoutSchema);

export default ModPayout;
