import { randomUUID } from 'node:crypto';
import { dateKey, offsetDay, summary } from '../../shared/campaigns.js';

// Test traffic is available only on the isolated loopback server.
export function createSimulator() {
  const placements = new Map();
  return (campaign, action, id, today = dateKey(Date.now())) => {
    const stats = summary(campaign, today);
    const room = stats.target - stats.impressions;
    if (stats.status !== 'Active' && !(stats.status === 'Completed' && action === 'click')) return null;
    if (action === 'show' && room > 0) {
      const token = randomUUID();
      placements.set(token, { campaign: campaign.id, date: today, viewed: false });
      return token;
    }
    const p = placements.get(id);
    if (action === 'fill' && room > 0) {
      add(campaign, today, room, Math.round(room * 0.002));
      return true;
    }
    if (!p || p.campaign !== campaign.id || p.date !== today) return null;
    if (action === 'impression' && !p.viewed && room > 0) {
      p.viewed = true;
      add(campaign, today, 1, 0);
      return true;
    }
    if (action === 'click' && p.viewed && campaign.days.some(d => d.date === today && d.impressions > d.clicks)) {
      placements.delete(id);
      add(campaign, today, 0, 1);
      return true;
    }
    return null;
  };
}

function add(c, date, views, clicks) {
  const day = c.days.find(row => row.date === date);
  if (day) {
    day.impressions += views;
    day.clicks += clicks;
  } else c.days.push({ date, impressions: views, clicks });
}

export function examples(today) {
  const make = (name, client, size, cpm, cap, start, duration, days, paused = false) => ({
    name, client, size, cpm, cap, start, end: offsetDay(start, duration - 1), paused,
    days: days.map((d, i) => ({ ...d, date: offsetDay(start, i) }))
  });
  const traffic = counts => counts.map((impressions, i) => ({ impressions, clicks: Math.round(impressions * (0.0025 + (i % 4) * 0.0006)) }));
  const week = traffic([154200, 171800, 163500, 136000, 196500, 175000, 88200]);
  return [
    make('Winter city guide', 'Atlas Travel', '300x250', 2.25, 600000, offsetDay(today, 5), 14, []),
    make('Nordic road trips', 'Northline', '320x50', 1.8, 900000, offsetDay(today, -13), 24,
      traffic([30500, 42000, 35000, 28500, 49300, 26000, 37900, 47800, 29500, 47600]), true),
    make('Weekend escapes', 'Waypoint', '300x250', 2.5, 2000000, offsetDay(today, -13), 22,
      traffic([62200, 93100, 77200, 92800, 69200, 102800, 83200, 51600, 91200, 65700, 108500, 82300, 97200, 53100])),
    make('In-game banner', 'WorldGuessr', '728x90', 1.5, 5000000, offsetDay(today, 1 - week.length), 30, week)
  ];
}
