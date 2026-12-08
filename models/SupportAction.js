import mongoose from 'mongoose';

// Audit trail of every call the support agent makes (api/support/*). One row
// per call, reads included, so a wrong answer or a wrong change can always be
// traced back to the email that caused it. Never deleted.
const supportActionSchema = new mongoose.Schema({
  tool: { type: String, required: true },
  accountId: { type: String, default: null },
  // Who asked, as the agent saw it in the email's From header.
  requesterEmail: { type: String, default: null },
  // Short, non-secret summary of the inputs and the outcome.
  detail: { type: mongoose.Schema.Types.Mixed, default: null },
  // 'agent' for the support key, or the staff username for approvals.
  actor: { type: String, default: 'agent' },
  createdAt: { type: Date, default: Date.now },
});

supportActionSchema.index({ createdAt: -1 });
supportActionSchema.index({ accountId: 1, createdAt: -1 });

export default mongoose.models.SupportAction ||
  mongoose.model('SupportAction', supportActionSchema);
