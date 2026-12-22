import { daysBetween, offsetDay, dateKey } from './campaigns.js';

// Only general-audience banners can use this placement. Restricted campaigns
// remain measurement-only until there's verified age and territory eligibility.
export function canBackfill(c) {
  return c.delivery === 'backfill' && c.allAges === true && c.size === '728x90'
    && !!c.image && !!c.destination && /^https:\/\//i.test(c.destination);
}

export function inventorySummary(rows, today = dateKey(Date.now())) {
  const first = rows[0]?._id;
  const days = first ? Math.max(0, Math.min(7, daysBetween(first, today) - 1)) : 0;
  const start = offsetDay(today, -days);
  const count = rows.reduce((n, r) => n + (r._id >= start && r._id < today ? r.viewable : 0), 0);
  return { days, average: days ? Math.round(count / days) : null, month: days ? Math.round(count * 30 / days) : null };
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
