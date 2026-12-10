import mongoose from 'mongoose';

// A support change that cannot be applied in one call. Applied in
// serverUtils/support/apply.js.
//  - emailChange that is not from a verified owner: a code sent to the
//    account's CURRENT address that comes back applies it. A player who lost
//    that address proves the new inbox instead (signed by it, or a code sent
//    there), then a staff approval.
//  - linkLogin: moving an Apple login between accounts; always staff approval.
// A verified owner's email change applies at once and is recorded here as
// 'applied'. The From line of an email is never proof (it can be forged);
// see serverUtils/support/verifySender.js.
const supportRequestSchema = new mongoose.Schema({
  kind: { type: String, required: true, enum: ['emailChange', 'linkLogin'] },
  accountId: { type: String, required: true },
  // linkLogin: the account the login is taken FROM. accountId receives it.
  fromAccountId: { type: String, default: null },
  // emailChange: the new address (normalized). linkLogin: 'apple'.
  newEmail: { type: String, default: null },
  // canonicalEmail(newEmail): the rate limit key, so Gmail dot/plus spellings count as one inbox.
  newCanonical: { type: String, default: null },
  login: { type: String, default: null, enum: [null, 'apple'] },
  // The account's address when the request was made. Apply refuses if it has
  // changed since, so an old queued request cannot overwrite a newer change.
  emailAtStart: { type: String, default: null },
  // The address before the change, kept so a mistake can be reverted by hand.
  previousEmail: { type: String, default: null },
  requesterEmail: { type: String, default: null },
  // Whether the support email was signed by requesterEmail (verifySender).
  requesterVerified: { type: Boolean, default: false },
  // 'self': a verified email from the account's own address. 'recovery': not.
  mode: { type: String, required: true, enum: ['self', 'recovery'] },
  note: { type: String, default: null, maxlength: 1000 },
  status: {
    type: String,
    required: true,
    // 'applying': claimed by one apply call, so two approvals cannot both run.
    enum: ['code_sent', 'awaiting_approval', 'applying', 'applied', 'rejected', 'expired'],
  },
  // sha256(requestId:code) of the emailed code, never the code.
  codeHash: { type: String, default: null },
  // Where the code went. 'current': the account's own address, so a right
  // code proves the owner and applies the change. 'new': the new address,
  // which proves only that inbox, so staff still approve.
  codeTo: { type: String, default: null, enum: [null, 'current', 'new'] },
  codeAttempts: { type: Number, default: 0 },
  codeExpiresAt: { type: Date, default: null },
  verifiedAt: { type: Date, default: null },
  decidedBy: { type: String, default: null },
  decidedAt: { type: Date, default: null },
  appliedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
});

supportRequestSchema.index({ status: 1, createdAt: 1 });
supportRequestSchema.index({ accountId: 1, createdAt: -1 });
supportRequestSchema.index({ newCanonical: 1, createdAt: -1 });

export default mongoose.models.SupportRequest ||
  mongoose.model('SupportRequest', supportRequestSchema);
