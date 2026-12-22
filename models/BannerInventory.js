import mongoose from 'mongoose';

const inventory = new mongoose.Schema({
  _id: String, blanks: Number, candidates: Number, viewable: Number, offered: Number, impressions: Number,
  countries: mongoose.Schema.Types.Mixed
}, { versionKey: false });

const ticket = new mongoose.Schema({
  _id: String, date: String, country: String, state: String, nextAt: Date,
  expires: { type: Date, expires: 0 }, campaign: mongoose.Schema.Types.ObjectId, version: Number
}, { versionKey: false });

export const BannerInventory = mongoose.models.BannerInventory || mongoose.model('BannerInventory', inventory);
export const BannerTicket = mongoose.models.BannerTicket || mongoose.model('BannerTicket', ticket);
