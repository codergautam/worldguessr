import mongoose from 'mongoose';

// Mod pay settings, one document. Created automatically the first time mod pay
// runs with TREMENDOUS_API_KEY set; edited from the admin page.
const modPaySettingsSchema = new mongoose.Schema({
  key: { type: String, required: true, default: 'modpay' },
  // Monday 00:00 UTC of the first paid week.
  startWeek: { type: Date, required: true },
  // Weekly pots over time. A week uses the last entry whose `from` is on or
  // before its start, so a change never touches a week already running.
  pots: [{
    _id: false,
    from: { type: Date, required: true },
    dashboardCents: { type: Number, required: true },
    appealsCents: { type: Number, required: true },
  }],
  // Tremendous campaign that lists the payout options mods can pick from.
  campaignId: { type: String, default: '' },
  // Shared secret the Discord bot sends with appeal credits (x-mod-pay-key).
  // The bot reads it from here through its read-only DB access; it is never
  // shown in any UI or API response.
  botKey: { type: String, required: true },
});

modPaySettingsSchema.index({ key: 1 }, { unique: true });

const ModPaySettings = mongoose.models.ModPaySettings || mongoose.model('ModPaySettings', modPaySettingsSchema);

export default ModPaySettings;
