import { expect, it } from 'vitest';
import { dateAxis, valueAxis, formatWinRate, joinedAgo, profileSeries, ribbonRank } from '../shared/profile/series.js';

it('shows win rate alongside the W/L bar including an unplayed state', () => {
    expect(formatWinRate(25, 15)).toBe('62.5%');
    expect(formatWinRate(0, 0)).toBe('—');
    expect(formatWinRate(0, 1)).toBe('0%');
    expect(formatWinRate(1, 0)).toBe('100%');
    expect(formatWinRate(2, 1)).toBe('66.7%');
});

it('compacts giant ribbon ranks, rounding down so a rank never looks better', () => {
    expect(ribbonRank(1213)).toBe((1213).toLocaleString());
    expect(ribbonRank(99999)).toBe((99999).toLocaleString());
    expect(ribbonRank(100000)).toBe('100K');
    expect(ribbonRank(999999)).toBe('999K');
    expect(ribbonRank(1049999)).toBe('1M');
    expect(ribbonRank(1250000)).toBe((1.2).toLocaleString() + 'M');
});

it('includes the entire last local day and excludes missing values', () => {
    const rows = [
        { timestamp: '2026-12-15T00:00:00', totalXp: 0 },
        { timestamp: '2026-12-15T12:00:00', totalXp: null },
        { timestamp: '2026-12-15T23:59:59', totalXp: 20 },
        { timestamp: '2026-12-16T00:00:00', totalXp: 40 },
    ];
    const data = profileSeries(rows, { mode: 'xp', period: 'custom', start: '2026-12-15', end: '2026-12-15' });
    expect(data.map(p => p.y)).toEqual([0, 20]);
});

it('keeps genuine low-rating ranks on the new scale and never plots rank zero', () => {
    const rows = [0, 50].map(eloRank => ({ timestamp: '2026-12-15', elo: 500, eloRank }));
    const options = { mode: 'elo', rank: true, period: 'alltime' };
    expect(profileSeries(rows, options)).toEqual([]);
    expect(profileSeries(rows, { ...options, ratingScaleV2: true }).map(p => p.y)).toEqual([50]);
});

it('does not fabricate a join date', () => {
    expect(joinedAgo(undefined, key => key)).toBe('—');
    expect(joinedAgo('invalid', key => key)).toBe('—');
});

it('uses the same sparse XP ticks on web and native, including plain zero', () => {
    const { low, high, ticks } = valueAxis([{ y: 0 }, { y: 128450 }], false, 'en');
    expect([low, high]).toEqual([0, 128450]);
    expect(ticks.map(t => t.label)).toEqual(['0', '30K', '60K', '90K', '120K']);
});

it('keeps chart domains finite and labels distinct for flat and close records', () => {
    for (const rank of [true, false]) {
        for (const values of [[1, 1], [500, 500], [1250, 1251], [1999990, 2000005], [1, 350000]]) {
            const { low, high, ticks } = valueAxis(values.map(y => ({ y })), rank, 'en');
            expect(low).toBeGreaterThanOrEqual(rank ? 1 : 0);
            expect(low).toBeLessThanOrEqual(values[0]);
            expect(high).toBeGreaterThan(low);
            expect(high).toBeGreaterThanOrEqual(values[1]);
            expect(ticks.length).toBeLessThanOrEqual(6);
            expect(new Set(ticks.map(tick => tick.label)).size).toBe(ticks.length);
        }
    }
});

it('labels both ends of long histories and avoids duplicate subsecond timestamps', () => {
    const start = new Date(2023, 5, 1).getTime();
    const end = new Date(2025, 5, 1).getTime();
    expect(dateAxis(start, end, 'en').map(tick => tick.label)).toEqual(['Jun 2023', 'Jun 2024', 'Jun 2025']);
    expect(dateAxis(start, start + 250, 'en')).toHaveLength(1);
});

it('gives a rank its own places climbed, including the first point after a date filter', () => {
    const rows = [
        { timestamp: '2026-12-01T12:00:00', elo: 1200, eloRank: 120, rankImprovement: 99 },
        { timestamp: '2026-12-15T12:00:00', elo: 1210, eloRank: 117, rankImprovement: 99 },
        { timestamp: '2026-12-16T12:00:00', elo: 1190, eloRank: 125, rankImprovement: 99 },
    ];
    const options = { mode: 'elo', rank: true, period: 'alltime', ratingScaleV2: true };
    expect(profileSeries(rows, options).map(p => p.gain)).toEqual([0, 3, -8]);
    const filtered = profileSeries(rows, { ...options, period: 'custom', start: '2026-12-15', end: '2026-12-16' });
    expect(filtered.map(p => p.gain)).toEqual([3, -8]);
});
