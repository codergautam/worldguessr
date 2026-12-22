export const sizes = ['728x90', '300x250', '320x50'];
export const otherWideSize = size => size === '728x90' ? '320x50' : size === '320x50' ? '728x90' : null;
export function isHostedUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\/[^\s"'<>\\]+$/i.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch { return false; }
}

export const dateKey = time => new Date(time).toISOString().slice(0, 10);
export const offsetDay = (date, days) => dateKey(Date.parse(date) + days * 86400000);
export const daysBetween = (start, end) => (Date.parse(end) - Date.parse(start)) / 86400000;

export function totals(rows) {
  const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
  const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
  const spend = rows.reduce((sum, row) => sum + row.spend, 0);
  return { impressions, clicks, spend, ctr: impressions ? clicks / impressions : 0 };
}

function dayStats({ date, impressions, clicks }, cpm) {
  return { date, impressions, clicks, spend: impressions * cpm / 1000 };
}

export function dailyReport(c, range, today = dateKey(Date.now())) {
  const recorded = new Map(c.days.map(row => [row.date, row]));
  const rows = [];
  let totalSpend = 0;
  for (let date = c.start; date <= today && date <= c.end; date = offsetDay(date, 1)) {
    const row = dayStats(recorded.get(date) || { date, impressions: 0, clicks: 0 }, c.cpm);
    totalSpend += row.spend;
    rows.push({ ...row, ctr: row.impressions ? row.clicks / row.impressions : 0, totalSpend });
  }
  // Keep spend from the start of the campaign even when showing just the last week.
  return range ? rows.slice(-range) : rows;
}

export function summary(c, today = dateKey(Date.now())) {
  const duration = daysBetween(c.start, c.end) + 1;
  const elapsed = Math.max(0, Math.min(duration, daysBetween(c.start, today) + 1));
  const target = Math.floor(c.cap * elapsed / duration);
  const days = c.days.map(row => dayStats(row, c.cpm)).sort((a, b) => a.date.localeCompare(b.date));
  const stats = totals(days);
  const status = stats.impressions >= c.cap ? 'Completed' : today > c.end ? 'Ended'
    : c.paused ? 'Paused' : today < c.start ? 'Scheduled' : c.delivery === 'measure' ? 'Measuring' : 'Active';
  return { days, ...stats, status, target, duration, budget: c.cap * c.cpm / 1000 };
}
