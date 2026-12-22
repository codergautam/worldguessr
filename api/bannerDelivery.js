import { randomUUID } from 'node:crypto';
import ratelimit from '../components/utils/ratelimitMiddleware.js';
import Campaign from '../models/Campaign.js';
import { BannerInventory, BannerTicket } from '../models/BannerInventory.js';
import { dateKey, summary } from '../shared/campaigns.js';
import { countryCode } from '../shared/bannerDelivery.js';

const origins = ['https://www.worldguessr.com', 'https://worldguessr.com'];
const active = (date, country) => ({
  delivery: 'backfill', allAges: true, paused: false, size: '728x90',
  allowedCountries: { $in: ['*', country] },
  start: { $lte: date }, end: { $gte: date }
});

async function reserve(date, now, token, country) {
  const campaigns = await Campaign.find(active(date, country)).select('start end cap cpm destination days.date days.impressions days.clicks __v').lean();
  const live = { $filter: { input: { $ifNull: ['$holds', []] }, as: 'hold', cond: { $gt: ['$$hold.expires', now] } } };
  const expires = new Date(+now + 15000);
  // Give every under-paced campaign a chance. The database checks the cap again
  // together with in-flight reservations so parallel tabs cannot oversell it.
  const start = Math.floor(Math.random() * campaigns.length);
  for (let i = 0; i < campaigns.length; i++) {
    const c = campaigns[(start + i) % campaigns.length];
    const { impressions, target } = summary(c, date);
    if (impressions >= target || !/^https:\/\//i.test(c.destination)) continue;
    const ad = await Campaign.findOneAndUpdate({
      ...active(date, country), _id: c._id, __v: c.__v, image: { $type: 'string', $ne: '' },
      $expr: { $lt: [{ $add: [{ $sum: '$days.impressions' }, { $size: live }] }, target] }
    }, [{ $set: { holds: { $concatArrays: [live, [{ token, expires }]] } } }],
    { projection: { image: 1, destination: 1, client: 1, __v: 1 }, timestamps: false }).lean();
    if (ad) return ad;
  }
}

async function countView(ticket, now) {
  const { date, campaign, version, _id: token, country } = ticket;
  const row = { date, impressions: 1, clicks: 0, countries: { [country]: { impressions: 1, clicks: 0 } } };
  const location = '$$day.countries.' + country;
  const increment = { $mergeObjects: ['$$day', {
    impressions: { $add: ['$$day.impressions', 1] },
    countries: { $mergeObjects: ['$$day.countries', { [country]: {
      impressions: { $add: [{ $ifNull: [location + '.impressions', 0] }, 1] },
      clicks: { $ifNull: [location + '.clicks', 0] }
    } }] }
  }] };
  const result = await Campaign.updateOne({
    ...active(date, country), _id: campaign, __v: version,
    holds: { $elemMatch: { token, expires: { $gt: now } } },
    $expr: { $lt: [{ $sum: '$days.impressions' }, '$cap'] }
  }, [{ $set: {
    holds: { $filter: { input: '$holds', as: 'hold', cond: { $ne: ['$$hold.token', token] } } },
    days: { $cond: [
      { $in: [date, '$days.date'] },
      { $map: { input: '$days', as: 'day', in: { $cond: [{ $eq: ['$$day.date', date] }, increment, '$$day'] } } },
      { $concatArrays: ['$days', [row]] }
    ] }
  } }]);
  return result.modifiedCount === 1;
}

export async function delivery(req, res) {
  res.set('Cache-Control', 'private, no-store');
  const { action, token, candidate } = req.body || {};
  const now = new Date();
  const date = dateKey(now);
  const noAd = () => res.json({ ok: false });
  const count = (country, fields) => {
    const inc = { ...fields };
    for (const [key, n] of Object.entries(fields)) inc['countries.' + country + '.' + key] = n;
    return BannerInventory.updateOne({ _id: date }, { $inc: inc }, { upsert: true });
  };
  if (req.method !== 'POST') return res.sendStatus(405);
  if (action === 'blank') {
    if (typeof candidate !== 'boolean') return res.sendStatus(400);
    const country = countryCode(req.headers?.['cf-ipcountry']);
    await count(country, { blanks: 1, candidates: Number(candidate), viewable: 0, offered: 0, impressions: 0 });
    if (!candidate) return noAd();
    const key = randomUUID();
    await BannerTicket.create({ _id: key, state: 'blank', date, country, nextAt: new Date(+now + 1000), expires: new Date(+now + 25000) });
    return res.json({ token: key });
  }
  const state = { offer: 'blank', view: 'offered', click: 'viewed' }[action];
  if (!['offer', 'view', 'click'].includes(action) || typeof token !== 'string' || token.length !== 36) return res.sendStatus(400);
  const ticket = await BannerTicket.findOneAndUpdate({
    _id: token, state, date, nextAt: { $lte: now }, expires: { $gt: now }
  }, { $set: { state: 'claimed' } }).lean();
  if (!ticket || !ticket.country) return noAd();
  if (action === 'offer') {
    await count(ticket.country, { viewable: 1 });
    const ad = await reserve(date, now, token, ticket.country);
    if (!ad) return noAd();
    await BannerTicket.updateOne({ _id: token }, { $set: {
      state: 'offered', campaign: ad._id, version: ad.__v, nextAt: new Date(Date.now() + 1000)
    } });
    await count(ticket.country, { offered: 1 });
    return res.json({ image: ad.image, destination: ad.destination, client: ad.client });
  }
  if (action === 'view') {
    if (!await countView(ticket, now)) return noAd();
    await BannerTicket.updateOne({ _id: token }, { $set: { state: 'viewed', expires: new Date(+now + 30000) } });
    await count(ticket.country, { impressions: 1 });
    return res.json({ ok: true });
  }
  const result = await Campaign.updateOne({ _id: ticket.campaign, 'days.date': date }, { $inc: {
    'days.$.clicks': 1, ['days.$.countries.' + ticket.country + '.clicks']: 1
  } });
  return res.json({ ok: result.modifiedCount === 1 });
}

export default ratelimit((req, res) => {
  if (!origins.includes(req.headers.origin)) return res.sendStatus(403);
  return delivery(req, res);
}, 240, 60000);
