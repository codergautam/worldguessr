import { daysBetween, offsetDay, dateKey, summary } from './campaigns.js';

export const deliveryLabels = { backfill: 'Unfilled only', sweep: 'Full sweep', outbid: 'Outbid Playwire' };
export const automaticDelivery = mode => typeof mode === 'string' && Object.hasOwn(deliveryLabels, mode);

export function dailyPacing(c, stats, today = dateKey(Date.now())) {
  // Shared reports omit the serving mode. Only tracked campaigns have country counts or scaling.
  const trackedReport = !c.delivery && (c.scaleWide || c.days.some(day => day.countries));
  if (!automaticDelivery(c.delivery) && !trackedReport) return null;
  const active = stats.status === 'Active';
  // Delivery enforces a cumulative impression target. Unused impressions carry forward.
  const previous = stats.impressions - (stats.days.find(day => day.date === today)?.impressions || 0);
  return {
    cap: active ? Math.max(0, stats.target - previous) * c.cpm / 1000 : stats.budget / stats.duration,
    reached: active && stats.impressions >= stats.target
  };
}

// Only general-audience banners can use this placement. Restricted campaigns
// remain measurement-only until there's verified age and territory eligibility.
export function canBackfill(c) {
  return c.delivery === 'backfill' && c.allAges === true && c.size === '728x90'
    && !!c.image && !!c.destination && /^https:\/\//i.test(c.destination);
}

export const blankReasons = {
  eligible: 'Eligible', outsideGame: 'Queue or onboarding', auction: 'Auction or slot changed',
  notEmpty: 'Playwire no longer empty', refreshRule: 'Playwire refresh rule', roadblock: 'Playwire roadblock',
  unknownHouse: 'House ad settings unavailable', house: 'House ad configured', iframe: 'Iframe present', creative: 'Other ad content'
};

export const inventoryFields = ['blanks', 'candidates', 'viewable', 'offered', 'impressions'];

// Keep the sitewide counters intact when a campaign starts measuring partway through a UTC day.
export function inventorySince(rows, baseline) {
  if (!baseline) return rows;
  const subtract = (current, previous, keys) => Object.fromEntries(keys.map(key =>
    [key, Math.max(0, (current?.[key] || 0) - (previous?.[key] || 0))]));
  return rows.filter(row => row._id >= baseline._id).map(row => row._id !== baseline._id ? row : {
    _id: row._id,
    ...subtract(row, baseline, inventoryFields),
    reasons: subtract(row.reasons, baseline.reasons, Object.keys(blankReasons)),
    rotation: subtract(row.rotation, baseline.rotation, ['blanks', 'viewable', 'recovered']),
    countries: Object.fromEntries(Object.entries(row.countries || {}).map(([code, counts]) =>
      [code, subtract(counts, baseline.countries?.[code], inventoryFields)]))
  });
}

export function inventorySummary(rows, today = dateKey(Date.now())) {
  const first = rows[0]?._id;
  const days = first ? Math.max(0, Math.min(7, daysBetween(first, today) - 1)) : 0;
  const start = offsetDay(today, -days);
  const count = rows.reduce((n, r) => n + (r._id >= start && r._id < today ? r.viewable : 0), 0);
  return { days, average: days ? Math.round(count / days) : null, month: days ? Math.round(count * 30 / days) : null };
}

// Inventory arrives in UTC date order. Like delivery, carry unmet goals forward,
// but never use an earlier day's excess slots to meet a later day's target.
export function inventoryRevenue(campaign, rows, today = dateKey(Date.now())) {
  let start, views = 0, todayViews = 0;
  for (const row of rows) {
    if (row._id < campaign.start || row._id > campaign.end || row._id > today) continue;
    start ||= row._id;
    const { target, impressions } = summary(campaign, row._id);
    const added = Math.min(row.viewable || 0, Math.max(0, target - impressions - views));
    views += added;
    if (row._id === today) todayViews = added;
  }
  return { start, today: todayViews * campaign.cpm / 1000, total: views * campaign.cpm / 1000 };
}

const regions = typeof Intl.DisplayNames === 'function' && new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
export function countryCode(value) {
  const code = typeof value === 'string' ? value.toUpperCase() : '';
  return /^[A-Z]{2}$/.test(code) && regions && regions.of(code) ? code : 'ZZ';
}
export const countryName = code => code === 'ZZ' ? 'Unknown' : (regions && regions.of(code)) || code;

// Before country tracking, only daily totals were stored. Keep that remainder
// in Unknown, including on the day tracking first started.
function split(row, fields) {
  const countries = { ...row.countries };
  const known = Object.entries(countries).filter(([code]) => code !== 'ZZ');
  const unknown = {};
  for (const key of fields) {
    unknown[key] = (row[key] || 0) - known.reduce((n, [, value]) => n + (value[key] || 0), 0);
  }
  if (Object.values(unknown).some(Boolean)) countries.ZZ = unknown;
  return countries;
}

export function countryTotals(rows, fields) {
  const totals = {};
  for (const row of rows) {
    for (const [code, counts] of Object.entries(split(row, fields))) {
      const total = totals[code] ||= {};
      for (const key of fields) total[key] = (total[key] || 0) + (counts[key] || 0);
    }
  }
  return totals;
}

export function countryRows(rows, code, fields) {
  if (!code) return rows;
  return rows.map(row => {
    const values = split(row, fields)[code];
    return { ...row, ...Object.fromEntries(fields.map(key => [key, values?.[key] || 0])) };
  });
}
