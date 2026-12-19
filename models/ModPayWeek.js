import mongoose from 'mongoose';

// Frozen result of one pay week (Monday 00:00 UTC to the next Monday).
// Written once by cron after the week's grace period, never edited, so the
// amounts a mod saw can never change under them. `detail` is the full
// calculation for the admin view.
const modPayWeekSchema = new mongoose.Schema({
  weekKey: { type: String, required: true }, // ISO 'YYYY-Www'
  start: { type: Date, required: true },
  end: { type: Date, required: true },
  finalizedAt: { type: Date, required: true },
  pots: {
    dashboardCents: { type: Number, required: true },
    appealsCents: { type: Number, required: true },
  },
  totals: {
    dashboardPoints: { type: Number, required: true },
    appealSixths: { type: Number, required: true },
  },
  rows: [{
    _id: false,
    userId: String,
    username: String,
    dashboardPoints: Number,
    appealSixths: Number,
    dashboardCents: Number,
    appealsCents: Number,
  }],
  detail: { type: mongoose.Schema.Types.Mixed },
});

modPayWeekSchema.index({ weekKey: 1 }, { unique: true });

const ModPayWeek = mongoose.models.ModPayWeek || mongoose.model('ModPayWeek', modPayWeekSchema);

export default ModPayWeek;
