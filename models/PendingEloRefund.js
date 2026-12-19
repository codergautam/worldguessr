import mongoose from 'mongoose';

// Freeze the selection before claiming games. In particular, a temporary
// ban's reports are already closed by the time a retry runs.
const schema = new mongoose.Schema({
  bannedAccountId: { type: String, required: true },
  bannedUsername: String,
  moderationLogId: mongoose.Schema.Types.ObjectId,
  reportedGameIds: { type: [String], default: null }, // null for a permanent ban
  gameIds: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
});

export default mongoose.models.PendingEloRefund || mongoose.model('PendingEloRefund', schema);
