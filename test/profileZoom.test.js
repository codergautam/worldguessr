import { expect, it } from 'vitest';
import { zoomFrame } from '../shared/profile/zoom.js';
import { valueAxis } from '../shared/profile/series.js';

const history = [20, 50, 10, 30, 40].map((y, x) => ({ x, y }));
const view = points => ({ points, axis: valueAxis(points, false, 'en') });

it('zooms around the latest date and clips the line between samples', () => {
    const all = view(history);
    const recent = view(history.slice(3));
    const mid = zoomFrame(history, all, recent, .5, false, 'en');
    expect(mid.points[0]).toMatchObject({ x: 2, y: 10 });
    expect(mid.points.at(-1)).toBe(history.at(-1));
    const reverse = zoomFrame(history, mid, all, .5, false, 'en');
    expect(reverse.points[0].x).toBeCloseTo(4 - Math.sqrt(8));
    expect(reverse.points[0].y).toBeCloseTo(50 - 40 * (reverse.points[0].x - 1));
    expect(zoomFrame(history, mid, all, 1, false, 'en')).toBe(all);
});

it('pans between custom dates without dropping intermediate peaks', () => {
    const mid = zoomFrame(history, view(history.slice(0, 2)), view(history.slice(3)), .5, false, 'en');
    expect(mid.points.map(p => p.x)).toEqual([1.5, 2, 2.5]);
    expect(mid.axis.low).toBeLessThanOrEqual(10);
    expect(mid.axis.high).toBeGreaterThanOrEqual(30);
});

it('keeps a short XP range legible while zooming in from years of steady gains', () => {
    const xp = [0, 9990, 10000].map(x => ({ x, y: x }));
    const mid = zoomFrame(xp, view(xp), view(xp.slice(1)), .5, false, 'en');
    expect(mid.axis.high).toBe(10000);
    expect(mid.axis.low).toBeCloseTo(mid.points[0].y);
});
