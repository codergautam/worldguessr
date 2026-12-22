import mongoose from 'mongoose';

const sample = new mongoose.Schema({
  placement: String, size: String, requests: Number, fills: Number, blanks: Number,
  bidders: [{ _id: false, name: String, wins: Number, priced: Number, cpmSum: Number }]
}, { _id: false });

const schema = new mongoose.Schema({
  name: String,
  client: String,
  size: String,
  scaleWide: Boolean,
  start: String,
  end: String,
  cap: Number,
  cpm: Number,
  image: String,
  destination: String,
  delivery: { type: String, default: 'manual' },
  backfillImpressions: Number,
  opportunity: { bids: Number, sweeps: Number, cpmSum: Number },
  allAges: Boolean,
  allowedCountries: { type: [String], default: undefined },
  holds: { type: [{ _id: false, token: String, expires: Date }], select: false, default: undefined },
  paused: { type: Boolean, default: false },
  inventoryBaseline: mongoose.Schema.Types.Mixed,
  reportKey: { type: String, unique: true, sparse: true },
  comparison: new mongoose.Schema({ backfill: Number, netRpm: Number, sample }, { _id: false }),
  days: [{ _id: false, date: String, impressions: Number, clicks: Number, countries: mongoose.Schema.Types.Mixed }]
}, { timestamps: true, optimisticConcurrency: true });

export default mongoose.models.Campaign || mongoose.model('Campaign', schema);
