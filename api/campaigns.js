import { randomBytes } from 'node:crypto';
import countries from 'i18n-iso-countries';
import User from '../models/User.js';
import Campaign from '../models/Campaign.js';
import { sizes, dateKey, daysBetween, offsetDay, isHostedUrl, otherWideSize } from '../shared/campaigns.js';
import { validComparison } from '../shared/campaignProfit.js';
import { automaticDelivery, canBackfill } from '../shared/bannerDelivery.js';
import { BannerInventory } from '../models/BannerInventory.js';
import { bidderSamples } from '../serverUtils/bannerBids.js';

function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && dateKey(date) === date;
}

export function validateCampaign(input, days) {
  const { name, client, size, start, end, cap, cpm, destination, image } = input;
  if (![name, client].every(s => typeof s === 'string' && s.trim() && s.length <= 100)) return 'Enter a campaign name and client.';
  if (!sizes.includes(size)) return 'Choose a banner size.';
  if (input.scaleWide !== undefined && (typeof input.scaleWide !== 'boolean' || (input.scaleWide && !otherWideSize(size)))) {
    return 'Scaling is available only for 728 × 90 and 320 × 50 banners.';
  }
  if (!validDate(start) || !validDate(end) || start > end || daysBetween(start, end) > 365) return 'Choose a date range of up to 366 days.';
  if (!Number.isInteger(cap) || cap < 1 || cap > 1e10) return 'Enter a positive whole impression goal up to 10 billion.';
  if (!Number.isFinite(cpm) || cpm <= 0 || cpm > 100000 || Number(cpm.toFixed(2)) !== cpm) return 'Enter a positive CPM with up to two decimals.';
  if (destination && (typeof destination !== 'string' || destination.length > 2048 || !URL.canParse(destination)
      || new URL(destination).protocol !== 'https:')) return 'Enter an HTTPS destination.';
  // Never fetch an advertiser's tracker on save. Check the dimensions on load.
  if (isHostedUrl(image)) {
    if (!isHostedUrl(destination)) return 'Enter an HTTPS destination for the hosted banner.';
  } else if (image && (typeof image !== 'string' || image.length > 1400000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/i.test(image))) return 'Enter an HTTPS image URL or upload a PNG, JPEG or WebP up to 1 MB.';
  if (input.delivery === 'measure' && size !== '728x90') return 'Measurement requires 728 × 90.';
  if (input.delivery != null && !['manual', 'measure'].includes(input.delivery) && !automaticDelivery(input.delivery)) return 'Choose a delivery mode.';
  if (automaticDelivery(input.delivery)) {
    if (input.delivery === 'backfill' && !canBackfill(input)) return 'Confirm audience approval and provide a 728 × 90 banner and HTTPS link.';
    if (input.allAges !== true || !image || !destination) return 'Confirm audience approval and provide a banner and HTTPS link.';
    const codes = input.allowedCountries;
    if (!Array.isArray(codes) || !codes.length || codes.length > 250 || !(codes.length === 1 && codes[0] === '*')
        && !codes.every(code => typeof code === 'string' && /^[A-Z]{2}$/.test(code) && countries.isValid(code))) {
      return 'Enter two-letter country codes or * for worldwide delivery.';
    }
  }
  if (days.some(d => d.date < start || d.date > end) || days.reduce((n, d) => n + d.impressions, 0) > cap) {
    return 'Keep recorded days and impressions within the new limits.';
  }
}

// Client reports never include a management ID, destination URL, upload or share key.
export function reportData(c) {
  const { name, client, size, start, end, cap, cpm, paused, days, updatedAt } = c;
  const report = { name, client, size, start, end, cap, cpm, paused, days, updatedAt };
  if (c.scaleWide && automaticDelivery(c.delivery)) report.scaleWide = true;
  // Status needs this mode. The other modes stay private.
  if (c.delivery === 'measure') report.delivery = 'measure';
  return report;
}

export default async function handler(req, res) {
  res.set('Cache-Control', 'private, no-store');
  const fail = (status, message) => res.status(status).json({ message });
  if (req.method !== 'POST') return fail(405, 'POST required.');
  const { action, secret, key, id, input, row } = req.body || {};
  if (action === 'report') {
    if (typeof key !== 'string' || !/^[\w-]{32}$/.test(key)) return fail(404, 'Report unavailable.');
    const c = await Campaign.findOne({ reportKey: key }).select('-image -comparison').lean();
    return c ? res.json(reportData(c)) : fail(404, 'Report unavailable.');
  }
  if (!secret || typeof secret !== 'string' || !await User.exists({ secret, admin: true })) {
    return fail(403, 'Sign in with a WorldGuessr admin account to manage campaigns.');
  }
  if (action === 'list') return res.json(await Campaign.find().select('-image -destination -reportKey -days.countries -inventoryBaseline').sort({ createdAt: -1 }).lean());
  if (action === 'bidders') return res.json(await bidderSamples());
  if (action === 'inventory') {
    const today = dateKey(Date.now());
    const days = await BannerInventory.find({ _id: { $gte: offsetDay(today, -30), $lte: today } }).sort({ _id: 1 }).lean();
    return res.json(days);
  }

  const creating = action === 'create';
  if (!creating && (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id))) return fail(404, 'Campaign not found.');
  const c = creating ? new Campaign() : await Campaign.findById(id);
  if (!c) return fail(404, 'Campaign not found.');
  if (action === 'get') return res.json(c);
  if (!creating && req.body.version !== c.__v) return fail(409, 'Campaign changed. Reload before editing.');

  if (creating || action === 'edit') {
    const error = validateCampaign(input || {}, c.days);
    if (error) return fail(400, error);
    const delivery = input.delivery || 'manual';
    const switching = c.delivery !== delivery;
    if (c.days.length && switching && (c.delivery === 'manual' || delivery === 'manual')) {
      return fail(400, 'Manual totals and tracked impressions must stay in separate campaigns.');
    }
    if (c.days.length && c.delivery !== 'manual' && c.size !== input.size) return fail(400, 'Banner size is fixed after the first impression.');
    if (c.days.length && c.cpm !== input.cpm) return fail(400, 'CPM is fixed after the first impression.');
    if (input.image && input.image.startsWith('data:') && (input.image !== c.image || input.size !== c.size)) {
      try {
        const { default: sharp } = await import('sharp');
        const meta = await sharp(Buffer.from(input.image.split(',')[1], 'base64')).metadata();
        if (!['png', 'jpeg', 'webp'].includes(meta.format) || `${meta.width}x${meta.height}` !== input.size) {
          return fail(400, 'The image dimensions must match the placement.');
        }
      } catch { return fail(400, 'Unable to read this banner image.'); }
    }
    const { name, client, size, start, end, cap, cpm, destination, image } = input;
    // Live counters change independently of the editor version. Recheck the
    // cap and reporting window atomically, including a concurrent first view.
    if (!creating && automaticDelivery(c.delivery)) {
      c.$where = !c.days.length ? { 'days.0': { $exists: false } } : {
        $expr: { $lte: [{ $sum: '$days.impressions' }, cap] },
        $nor: [{ 'days.date': { $lt: start } }, { 'days.date': { $gt: end } }]
      };
    }
    // Freeze the previous cost assumption once. Subsequent views count actual
    // blank slots, so changing modes cannot reprice earlier impressions.
    if (switching && c.days.length && c.backfillImpressions == null && automaticDelivery(c.delivery)) {
      const impressions = c.days.reduce((n, day) => n + day.impressions, 0);
      const percent = c.delivery === 'backfill' ? 100 : c.comparison?.backfill ?? 0;
      c.backfillImpressions = Math.round(impressions * percent / 100);
      c.$where.$expr = { $eq: [{ $sum: '$days.impressions' }, impressions] };
    }
    const automatic = automaticDelivery(delivery);
    if (switching && automaticDelivery(c.delivery)) c.holds = [];
    if (automatic) c.paused = true;
    if (automatic) c.allowedCountries = [...new Set(input.allowedCountries)];
    else if (delivery === 'manual') c.allowedCountries = undefined;
    if (c.size !== size) c.comparison = undefined;
    if (input.scaleWide !== undefined || c.size !== size) c.scaleWide = input.scaleWide === true;
    c.delivery = delivery;
    c.allAges = automatic;
    c.set({ name: name.trim(), client: client.trim(), size, start, end, cap, cpm, destination, image });
  } else if (action === 'compare') {
    if (!validComparison(input, c.size)) return fail(400, 'Check the comparison inputs and banner size.');
    c.comparison = { backfill: input.backfill, netRpm: input.netRpm, sample: input.sample };
  } else if (action === 'pause' || action === 'resume') {
    c.paused = action === 'pause';
  } else if (action === 'share') {
    c.reportKey = randomBytes(24).toString('base64url');
  } else if (action === 'revoke') {
    c.reportKey = undefined;
  } else if (action === 'record') {
    if (c.delivery !== 'manual') return fail(400, 'Automatic campaigns cannot accept manual totals.');
    const { date, impressions, clicks } = row || {};
    if (!validDate(date) || date < c.start || date > c.end || date > dateKey(Date.now())
        || !Number.isSafeInteger(impressions) || !Number.isSafeInteger(clicks) || clicks < 0 || clicks > impressions) {
      return fail(400, 'Check the date, impressions and clicks.');
    }
    const rest = c.days.filter(d => d.date !== date);
    if (rest.reduce((n, d) => n + d.impressions, impressions) > c.cap) return fail(400, 'These impressions exceed the campaign goal.');
    c.days = impressions ? [...rest, { date, impressions, clicks }] : rest;
  } else return fail(400, 'Unknown action.');

  try {
    await c.save();
    return res.json(c);
  } catch (error) {
    if (error.name === 'VersionError' || error.name === 'DocumentNotFoundError') return fail(409, 'Campaign changed. Reload before editing.');
    throw error;
  }
}
