import mongoose from 'mongoose';

// One judged ban-appeal ticket, pushed by the Discord bot once it has decided
// the outcome and who did the work. Write-once: a ticket is never re-judged.
const appealTicketSchema = new mongoose.Schema({
  ticketId: { type: String, required: true }, // Discord channel id
  wgUsername: { type: String },
  outcome: { type: String, enum: ['accepted', 'denied', 'unresolved', 'not_appeal', 'no_staff'], required: true },
  note: { type: String, default: '' }, // the judge's reasoning, admin view only
  judgedAt: { type: Date },
  // The week a ticket pays into is decided by WHEN WE RECEIVED IT, so a late
  // push can never land in a week that is already final.
  receivedAt: { type: Date, required: true },
  credits: [{
    _id: false,
    discordId: { type: String, required: true },
    discordUsername: { type: String },
    // Share of this ticket in sixths (1 person = 6, 2 = 3 each, 3 = 2 each),
    // so every split adds up to exactly one ticket with integer math.
    sixths: { type: Number, required: true },
  }],
});

appealTicketSchema.index({ ticketId: 1 }, { unique: true });
appealTicketSchema.index({ receivedAt: 1 });

const AppealTicket = mongoose.models.AppealTicket || mongoose.model('AppealTicket', appealTicketSchema);

export default AppealTicket;
