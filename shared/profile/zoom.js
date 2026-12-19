import { profileHistory, profileRange, valueAxis } from './series.js';

// Keep real samples fixed in time. Only the two intersections with the
// viewport edges are interpolated, and they are never interactive.
function clip(history, start, end) {
    const points = [];
    const edge = (a, b, x) => ({ x, y: a.y + (b.y - a.y) * ((x - a.x) / (b.x - a.x)), edge: true });
    for (let i = 0; i < history.length; i++) {
        const p = history[i];
        if (p.x < start) continue;
        const prev = history[i - 1];
        if (prev?.x < start && p.x > start) points.push(edge(prev, p, start));
        if (p.x > end) {
            if (prev.x < end) points.push(edge(prev, p, end));
            break;
        }
        points.push(p);
    }
    return points;
}

export function zoomFrame(history, from, to, t, rank, lang) {
    if (t >= 1) return to;
    const mix = (a, b) => a + (b - a) * t;
    const last = view => view.points[view.points.length - 1].x;
    const span = view => last(view) - view.points[0].x;
    // Geometric scale keeps a multi-year to weekly zoom at a steady speed.
    const width = span(from) * (span(to) / span(from)) ** t;
    const end = mix(last(from), last(to));
    const points = clip(history, end - width, end);
    // Scale around the last result as well. A linear value range would
    // flatten a week of XP until the very end of a multi-year zoom.
    const height = view => view.axis.high - view.axis.low;
    const lastValue = view => view.points[view.points.length - 1].y;
    const fraction = view => (lastValue(view) - view.axis.low) / height(view);
    const size = height(from) * (height(to) / height(from)) ** t;
    let low = mix(lastValue(from), lastValue(to)) - size * mix(fraction(from), fraction(to));
    let high = low + size;
    for (const p of points) {
        low = Math.min(low, p.y);
        high = Math.max(high, p.y);
    }
    low = Math.max(rank ? 1 : 0, low);
    const { ticks } = valueAxis([{ y: low }, { y: high }], rank, lang);
    return { points, axis: { low, high, ticks: ticks.filter(tick => tick.value >= low && tick.value <= high) }, moving: true };
}

// Web and Expo use different React installations. Bind to the renderer's hooks.
export function createProfileZoom({ useMemo, useState, useEffect, useRef }) {
    return function useProfileZoom(rows, { mode, rank, ratingScaleV2, period, start, end }, lang) {
        const history = useMemo(() => profileHistory(rows || [], { mode, rank, ratingScaleV2 }), [rows, mode, rank, ratingScaleV2]);
        const target = useMemo(() => {
            const points = profileRange(history, period, start, end);
            return { history, points, axis: valueAxis(points, rank, lang) };
        }, [history, period, start, end, rank, lang]);
        const [frame, setFrame] = useState(target);
        const current = useRef(target);
        useEffect(() => {
            const from = current.current;
            const valid = ({ points }) => points.length > 1 && points[0].x < points[points.length - 1].x;
            const show = next => {
                current.current = next;
                setFrame(next);
            };
            if (from.history !== history || !valid(from) || !valid(target) ||
                (from.points[0].x === target.points[0].x && from.points[from.points.length - 1].x === target.points[target.points.length - 1].x)) {
                show(target);
                return;
            }
            const began = performance.now();
            let id;
            function step() {
                const t = Math.min(1, (performance.now() - began) / 600);
                const eased = t * t * (3 - 2 * t);
                const next = zoomFrame(history, from, target, eased, rank, lang);
                show(next === target ? target : { ...next, history });
                if (t < 1) id = requestAnimationFrame(step);
            }
            id = requestAnimationFrame(step);
            return () => cancelAnimationFrame(id);
        }, [target, history, rank, lang]);
        return frame.history === history ? frame : target;
    };
}
