import { timeAgo } from '../time/timeAgo.js';

// The date inputs describe local calendar days, including the entire end day.
export function profileSeries(rows, { mode, rank, period, start, end, ratingScaleV2 }, now = Date.now()) {
    const history = profileHistory(rows, { mode, rank, ratingScaleV2 });
    return profileRange(history, period, start, end, now);
}

export function profileRange(history, period, start, end, now = Date.now()) {
    let from = -Infinity;
    let until = Infinity;
    if (period === 'custom') {
        if (start) from = new Date(start + 'T00:00:00').getTime();
        if (end) {
            const last = new Date(end + 'T00:00:00');
            until = last.setDate(last.getDate() + 1);
        }
    } else if (period === '7days' || period === '30days') {
        const first = new Date(now);
        from = first.setDate(first.getDate() - (period === '7days' ? 7 : 30));
    }
    return history.filter(p => p.x >= from && p.x < until);
}

export function profileHistory(rows, { mode, rank, ratingScaleV2 }) {
    const metric = mode === 'xp' ? (rank ? 'xpRank' : 'totalXp') : (rank ? 'eloRank' : 'elo');
    const points = [];
    // A rank's change is the places climbed since the previous ranked row,
    // counted across the whole history so a date filter keeps the first change.
    let previousRank = null;
    for (const row of rows) {
        const x = new Date(row.timestamp).getTime();
        const y = row[metric];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (rank && y < 1) continue;
        // Only the legacy ladder had the 1000 starting-rating rank spike.
        if (metric === 'eloRank' && !ratingScaleV2 && (row.elo ?? 0) < 1000) continue;
        const gain = rank ? (previousRank === null ? 0 : previousRank - y)
            : mode === 'xp' ? row.xpGain : row.eloChange;
        if (rank) previousRank = y;
        points.push({ x, y, gain });
    }
    return points;
}

export function joinedAgo(createdAt, text) {
    return createdAt && Number.isFinite(Date.parse(createdAt)) ? timeAgo(text, createdAt) : '—';
}

// W/L excludes ties. An unplayed record is different from losing every game.
export function visibleStreak(streak) {
    return streak?.current > 0 || streak?.best > 0 ? streak : null;
}

export function formatPlayTime(seconds, text) {
    if (!Number.isFinite(seconds) || seconds < 0) return '—';
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const remaining = minutes % 60;
    if (hours && !remaining) return hours + text('profileHour');
    if (!minutes && seconds > 0) return '<1' + text('profileMinute');
    const prefix = hours ? hours + text('profileHour') + ' ' : '';
    return prefix + remaining + text('profileMinute');
}

export function formatWinRate(wins, losses) {
    const games = wins + losses;
    return games ? Math.round(1000 * wins / games) / 10 + '%' : '—';
}

// The number on the global rank ribbon, without the '#'. Ranks from 100,000 are
// compacted ("123K", "1.2M") so the ribbon keeps a readable size. They round
// down, so the ribbon never shows a better rank than the player's.
export function ribbonRank(rank) {
    if (rank < 100000) return rank.toLocaleString();
    if (rank < 1000000) return Math.floor(rank / 1000).toLocaleString() + 'K';
    return (Math.floor(rank / 100000) / 10).toLocaleString() + 'M';
}

// The web canvas and native SVG use the same domain. Fit a readable number
// of intervals, even when the series is constant or starts at rank one.
export function valueAxis(points, rank, lang) {
    let min = Infinity;
    let max = -Infinity;
    for (const { y } of points) {
        min = Math.min(min, y);
        max = Math.max(max, y);
    }
    const floor = rank ? 1 : 0;
    if (!points.length) min = max = floor;
    const raw = Math.max(1, (max - min) / 5);
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 3, 4, 5, 10].map(n => n * power)
        .find(n => n >= raw && Number.isInteger(n));
    const low = Math.max(floor, Math.floor(min / step) * step - (max - min < 2 ? 1 : 0));
    const high = Math.max(low + 2 * step, max);
    const ticks = [];
    const format = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
    // Some native runtimes ignore Intl compact notation. Only abbreviate
    // when every tick can still be represented exactly.
    const unit = rank ? 1 : step >= 1000000 ? 1000000 : step >= 1000 ? 1000 : 1;
    const suffix = unit === 1000000 ? 'M' : unit === 1000 ? 'K' : '';
    for (let i = 0; i <= Math.floor((high - low) / step); i++) {
        const value = low + i * step;
        const label = unit > 1 && value >= unit
            ? format.format(value / unit) + suffix : format.format(value);
        ticks.push({ value, label: (rank ? '#' : '') + label });
    }
    return { low, high, ticks };
}

export function dateAxis(start, end, lang) {
    const span = end - start;
    const options = span < 86400000
        ? { hour: 'numeric', minute: '2-digit', ...(span < 120000 && { second: '2-digit' }) }
        : span < 90 * 86400000 ? { month: 'short', day: 'numeric' } : { month: 'short', year: 'numeric' };
    const format = new Intl.DateTimeFormat(lang, options);
    let middle = Math.floor((start + end) / 2);
    if (options.year) {
        // Align a month label with that month. Leap days can put the exact
        // halfway instant a few hours before the intended calendar boundary.
        const mid = new Date(middle);
        const before = new Date(mid.getFullYear(), mid.getMonth(), 1).getTime();
        const after = new Date(mid.getFullYear(), mid.getMonth() + 1, 1).getTime();
        middle = middle - before < after - middle ? before : after;
    }
    const dates = [start, middle, end];
    const ticks = dates.map(value => ({ value, label: format.format(value) }));
    if (ticks[0].label === ticks[2].label) return [ticks[1]];
    return ticks[0].label === ticks[1].label || ticks[1].label === ticks[2].label ? [ticks[0], ticks[2]] : ticks;
}
