import { createHash, randomUUID } from 'node:crypto';
import { isIPv6, SocketAddress } from 'node:net';
import { clientIp, createIpLimiter } from '../serverUtils/ipThrottle.js';
import { cachedSample, recordBidSample } from '../serverUtils/bannerBids.js';
import Campaign from '../models/Campaign.js';
import { BannerInventory, BannerNetworkDay, BannerTicket } from '../models/BannerInventory.js';
import { dateKey, sizes, summary, otherWideSize } from '../shared/campaigns.js';
import { playwireRates } from '../shared/campaignProfit.js';
import { countryCode, blankReasons, deliveryLabels } from '../shared/bannerDelivery.js';
import { recordOutbid } from './outbidDiagnostics.js';

const origins = ['https://www.worldguessr.com', 'https://worldguessr.com'];
const active = (date, country, delivery = 'backfill', size = '728x90', alternate) => ({
  delivery, allAges: true, paused: false,
  ...(alternate ? { $or: [{ size }, { size: alternate, scaleWide: true }] } : { size }),
  allowedCountries: { $in: ['*', country] },
  start: { $lte: date }, end: { $gte: date }
});

// Ads one network can be served per UTC day, which bounds what a script can bill.
// Schools share an address, so this must stay well above one player's day.
export const NETWORK_DAILY_ADS = 200;
const HOLD_MS = 15000;
const limited = createIpLimiter({ max: 240, windowMs: 60000 });

// One IPv6 customer controls at least a /64, so count that as a single network.
export function network(req) {
  const address = clientIp(req);
  if (!isIPv6(address)) return address;
  const ip = new SocketAddress({ address, family: 'ipv6' }).address;
  if (ip.startsWith('::ffff:') && ip.includes('.')) return ip.slice(7);
  const [head, tail] = ip.split('::').map(part => part.split(':').filter(Boolean));
  const zeros = tail ? Array(Math.max(0, 8 - head.length - tail.length)).fill('0') : [];
  return [...head, ...zeros, ...(tail || [])].slice(0, 4).join(':');
}

// Share the quota across API restarts without storing raw network addresses.
// A capped increment leaves the document unchanged once all offers are used.
async function claimAd(date, key) {
  const _id = createHash('sha256').update(date + '|' + key).digest('hex');
  const expires = new Date(Date.parse(date) + 86400000);
  const result = await BannerNetworkDay.updateOne({ _id }, [{ $set: {
    offers: { $min: [NETWORK_DAILY_ADS, { $add: [{ $ifNull: ['$offers', 0] }, 1] }] }, expires
  } }], { upsert: true });
  if (!result.upsertedCount && !result.modifiedCount) return null;
  return () => BannerNetworkDay.updateOne({ _id }, { $inc: { offers: -1 } });
}

function reservation(campaign, date, now, outbid) {
  const { impressions, target } = summary(campaign, date);
  let limit = target;
  if (campaign.delivery !== 'sweep') {
    // Spread today's allocation, including carryover, across the UTC day.
    // Let blanks go first, with time for one expired hold and a retry before midnight.
    const previous = impressions - (campaign.days.find(day => day.date === date)?.impressions || 0);
    const elapsed = +now - Date.parse(date) + (outbid ? 0 : 2 * HOLD_MS);
    limit = Math.min(target, previous + Math.ceil((target - previous) * elapsed / 86400000));
  }
  const held = campaign.holds?.filter(hold => hold.expires > now).length || 0;
  if (impressions + held < limit) return { campaign, target: limit };
}

async function reserve(campaigns, date, now, token, country) {
  const live = { $filter: { input: { $ifNull: ['$holds', []] }, as: 'hold', cond: { $gt: ['$$hold.expires', now] } } };
  const expires = new Date(+now + HOLD_MS);
  // Give every under-paced campaign a chance. The database checks the cap again
  // together with in-flight reservations so parallel tabs cannot oversell it.
  const start = campaigns.every(({ campaign }) => campaign.delivery === 'outbid') ? 0 : Math.floor(Math.random() * campaigns.length);
  for (let i = 0; i < campaigns.length; i++) {
    const { campaign: c, target } = campaigns[(start + i) % campaigns.length];
    if (!/^https:\/\//i.test(c.destination)) continue;
    const ad = await Campaign.findOneAndUpdate({
      ...active(date, country, c.delivery, c.size), _id: c._id, __v: c.__v,
      $expr: { $lt: [{ $add: [{ $sum: '$days.impressions' }, { $size: live }] }, target] }
    }, [{ $set: { holds: { $concatArrays: [live, [{ token, expires }]] } } }],
    { projection: { image: 1, destination: 1, client: 1, delivery: 1, size: 1, __v: 1,
      ...(c.delivery === 'sweep' && { comparison: 1 }) }, timestamps: false }).lean();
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
  // Seed legacy views once, using the same rounding as a first mode switch.
  const previous = { $sum: '$days.impressions' };
  const legacyBlanks = ticket.delivery === 'backfill' ? previous : { $floor: { $add: [0.5,
    { $divide: [{ $multiply: [previous, { $ifNull: ['$comparison.backfill', 0] }] }, 100] }
  ] } };
  const source = ticket.delivery === 'outbid' ? 'opportunity.bids' : 'opportunity.sweeps';
  const add = (key, n) => ({ $add: [{ $ifNull: ['$' + key, 0] }, n] });
  const result = await Campaign.updateOne({
    ...active(date, country, ticket.delivery, ticket.size), _id: campaign, __v: version,
    holds: { $elemMatch: { token, expires: { $gt: now } } },
    $expr: { $lt: [{ $sum: '$days.impressions' }, '$cap'] }
  }, [{ $set: {
    holds: { $filter: { input: '$holds', as: 'hold', cond: { $ne: ['$$hold.token', token] } } },
    backfillImpressions: { $add: [{ $ifNull: ['$backfillImpressions', legacyBlanks] }, ticket.direct ? 0 : 1] },
    ...(ticket.direct && ticket.opportunityCpm != null && {
      [source]: add(source, 1),
      'opportunity.cpmSum': add('opportunity.cpmSum', ticket.opportunityCpm)
    }),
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
  const { action, token, candidate, reason, retained } = req.body || {};
  const now = new Date();
  const date = dateKey(now);
  const noAd = () => res.json({ ok: false });
  const count = (country, fields, slotSize) => {
    const inc = { ...fields };
    for (const [key, n] of Object.entries(fields)) inc['countries.' + country + '.' + key] = n;
    // Keep the existing UTC date range and measurement baselines exclusive to 728 × 90.
    const _id = slotSize === '320x50' ? '320x50:' + date : date;
    return BannerInventory.updateOne({ _id }, { $inc: inc }, { upsert: true });
  };
  if (req.method !== 'POST') return res.sendStatus(405);
  if (action === 'bidSample') return res.json({ ok: await recordBidSample(req.body, network(req)) });
  const country = countryCode(req.headers?.['cf-ipcountry']);
  // Older tabs don't check hosted image dimensions before clearing a retained ad.
  // The version check in reserve binds the offer to this same creative.
  const image = req.body?.supportsHosted === true ? /^(?:data:image\/|https:\/\/)/i : /^data:image\//i;
  const scaling = req.body?.supportsScaling === true;
  const candidates = (country, mode, size) => Campaign.find({ ...active(date, country, mode, size, scaling && otherWideSize(size)), image })
    .select('delivery size scaleWide start end cap cpm destination days.date days.impressions days.clicks holds.expires __v').lean();
  if (action === 'modes') {
    // A hint for new slots only. Recheck eligibility at reservation and view.
    const modes = {};
    const deliveries = scaling ? Object.keys(deliveryLabels) : ['sweep', 'outbid'];
    for (const c of await candidates(country, { $in: deliveries }, { $in: sizes })) {
      const { impressions, target } = summary(c, date);
      if (impressions >= target) continue;
      const other = scaling && c.scaleWide && otherWideSize(c.size);
      for (const size of other ? [c.size, other] : [c.size]) {
        if (c.delivery === 'backfill') {
          if (size === '320x50' && other) modes[size] ??= 'backfill';
        } else if (modes[size] !== 'sweep') modes[size] = c.delivery;
      }
    }
    // Warm the price cache before a sweep reservation, without waiting for it.
    const sweep = Object.keys(modes).find(size => modes[size] === 'sweep');
    if (sweep) cachedSample(sweep);
    return res.json(modes);
  }
  const offer = async (list, key, region, direct, slotSize) => {
    if (!list.length) return noAd();
    const outbid = direct && req.body.mode === 'outbid';
    const choices = list.map(c => reservation(c, date, now, outbid)).filter(Boolean);
    if (!choices.length) {
      if (outbid) recordOutbid(slotSize, 'onPace');
      return noAd();
    }
    const release = await claimAd(date, network(req));
    if (!release) {
      if (outbid) recordOutbid(slotSize, 'networkCap');
      return noAd();
    }
    let ad;
    try {
      ad = await reserve(choices, date, now, key, region);
    } finally {
      if (!ad) await release();
    }
    if (!ad) {
      if (outbid) recordOutbid(slotSize, 'reservationFailed');
      return noAd();
    }
    const fields = { state: 'offered', campaign: ad._id, version: ad.__v, delivery: ad.delivery, size: ad.size, slotSize,
      nextAt: new Date(Date.now() + 1000) };
    if (direct) {
      const comparison = ad.size === slotSize ? ad.comparison : { netRpm: ad.comparison?.netRpm };
      const opportunityCpm = ad.delivery === 'outbid' ? req.body.bid : playwireRates(comparison, cachedSample(slotSize)).rpm;
      await BannerTicket.create({ ...fields, direct: true, opportunityCpm, _id: key, date, country: region, expires: new Date(+now + HOLD_MS) });
    } else {
      await BannerTicket.updateOne({ _id: key }, { $set: fields });
      await count(region, { offered: 1 }, slotSize);
    }
    if (direct && ad.delivery === 'outbid') recordOutbid(slotSize, 'issued');
    return res.json({ image: ad.image, destination: ad.destination, client: ad.client, ...(direct && { token: key }),
      ...(ad.size !== slotSize && { creativeSize: ad.size }) });
  };
  if (action === 'direct') {
    const { size, mode, bid } = req.body;
    if (!sizes.includes(size) || !['sweep', 'outbid'].includes(mode)) return res.sendStatus(400);
    if (mode === 'outbid' && (!Number.isFinite(bid) || bid <= 0)) return noAd();
    let list = await candidates(country, mode, size);
    if (mode === 'outbid') {
      const matched = list.length;
      list = list.filter(c => c.cpm > bid).sort((a, b) => b.cpm - a.cpm);
      recordOutbid(size, !matched ? 'noCampaign' : list.length ? 'priceWon' : 'priceLost');
    }
    return offer(list, randomUUID(), country, true, size);
  }
  if (action === 'blank') {
    const { size = '728x90' } = req.body;
    if (typeof candidate !== 'boolean' || (size !== '728x90' && !(scaling && size === '320x50'))) return res.sendStatus(400);
    const fields = { blanks: 1, candidates: Number(candidate), viewable: 0, offered: 0, impressions: 0 };
    // Older tabs have no retained flag. Keep the comparison on the same
    // population for both blanks and viewable opportunities.
    const rotation = typeof retained === 'boolean';
    if (rotation) fields['rotation.blanks'] = 1;
    if (typeof reason === 'string' && Object.hasOwn(blankReasons, reason) && candidate === (reason === 'eligible')) {
      fields['reasons.' + reason] = 1;
    }
    await count(country, fields, size);
    if (!candidate) return noAd();
    const key = randomUUID();
    await BannerTicket.create({ _id: key, state: 'blank', date, country, slotSize: size, retained: rotation ? retained : undefined,
      nextAt: new Date(+now + 1000), expires: new Date(+now + 25000) });
    return res.json({ token: key });
  }
  const state = { offer: 'blank', view: 'offered', click: 'viewed' }[action];
  if (!['offer', 'view', 'click'].includes(action) || typeof token !== 'string' || token.length !== 36) return res.sendStatus(400);
  const ticket = await BannerTicket.findOneAndUpdate({
    _id: token, state, date, nextAt: { $lte: now }, expires: { $gt: now }
  }, { $set: { state: 'claimed' } }).lean();
  if (!ticket || !ticket.country) return noAd();
  if (action === 'offer') {
    const fields = { viewable: 1 };
    if (typeof ticket.retained === 'boolean') fields['rotation.viewable'] = 1;
    if (ticket.retained) fields['rotation.recovered'] = 1;
    const size = ticket.slotSize || '728x90';
    await count(ticket.country, fields, size);
    const list = await candidates(ticket.country, { $in: Object.keys(deliveryLabels) }, size);
    // Small in-game blanks are new inventory. Existing campaigns must opt in.
    return offer(size === '320x50' ? list.filter(c => c.scaleWide) : list, token, ticket.country, false, size);
  }
  if (action === 'view') {
    if (!await countView(ticket, now)) return noAd();
    await BannerTicket.updateOne({ _id: token }, { $set: { state: 'viewed', expires: new Date(+now + 30000) } });
    if (!ticket.direct) await count(ticket.country, { impressions: 1 }, ticket.slotSize);
    else if (ticket.delivery === 'outbid') recordOutbid(ticket.slotSize, 'counted');
    return res.json({ ok: true });
  }
  const result = await Campaign.updateOne({ _id: ticket.campaign, 'days.date': date }, { $inc: {
    'days.$.clicks': 1, ['days.$.countries.' + ticket.country + '.clicks']: 1
  } });
  return res.json({ ok: result.modifiedCount === 1 });
}

export default function handler(req, res) {
  if (limited(network(req))) return res.status(429).send('Too Many Requests');
  if (!origins.includes(req.headers.origin)) return res.sendStatus(403);
  return delivery(req, res);
}
