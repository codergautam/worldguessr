import mongoose from 'mongoose';

const inventory = new mongoose.Schema({
  _id: String, blanks: Number, candidates: Number, viewable: Number, offered: Number, impressions: Number,
  countries: mongoose.Schema.Types.Mixed,
  reasons: mongoose.Schema.Types.Mixed,
  rotation: mongoose.Schema.Types.Mixed
}, { versionKey: false });

const ticket = new mongoose.Schema({
  _id: String, date: String, country: String, state: String, retained: Boolean, nextAt: Date, slotSize: String,
  delivery: String, size: String, direct: Boolean,
  expires: { type: Date, expires: 0 }, campaign: mongoose.Schema.Types.ObjectId, version: Number
}, { versionKey: false });

const networkDay = new mongoose.Schema({
  _id: String, offers: Number, expires: { type: Date, expires: 0 }
}, { versionKey: false });

export const BannerInventory = mongoose.models.BannerInventory || mongoose.model('BannerInventory', inventory);
export const BannerTicket = mongoose.models.BannerTicket || mongoose.model('BannerTicket', ticket);
export const BannerNetworkDay = mongoose.models.BannerNetworkDay || mongoose.model('BannerNetworkDay', networkDay);
