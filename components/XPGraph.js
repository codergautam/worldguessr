import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from '@/components/useTranslations';
import config from '@/clientConfig';
import { FaChartLine } from 'react-icons/fa6';
import { profileSeries, dateAxis, valueAxis } from '../shared/profile/series';
import {
    Chart as ChartJS,
    LinearScale,
    PointElement,
    LineElement,
    Tooltip,
    Filler,
} from 'chart.js';
import { Line } from 'react-chartjs-2';

ChartJS.register(
    LinearScale,
    PointElement,
    LineElement,
    Tooltip,
    Filler,
);

// Cache for user progression data to avoid refetching on tab switches
const progressionCache = new Map();
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

// NO MIGRATION MARKER LIVES HERE ANY MORE.
//
// This file used to carry a hand-rolled chart.js plugin that drew a dashed gold
// rule with a labelled chip at the Season 1 migration. It existed for exactly
// one reason: the migration granted up to ~2.35M XP as a single UserStats row,
// so totalXp leapt in one vertical step and the chart had to explain itself.
//
// That XP grant was cut before it shipped (see scripts/grantSeason1Compensation.js),
// so there is no step left to explain. Ratings never needed one either:
// api/userProgression.js converts pre-migration rating points onto the v2 scale
// at READ time, so the elo curve crosses the migration with no seam at all.
//
// If a marker is ever wanted again, it needs a reason of its own. Do not
// re-add this one on the assumption that the migration is still visible here.

// One request per profile, kept for a few minutes so reopening the tab does not refetch.
function loadProgression(cacheKey, isPublic, username, accountId) {
    const apiUrl = window.cConfig?.apiUrl || config()?.apiUrl;
    const id = isPublic ? username : accountId;
    if (!id || !apiUrl) return null;

    const now = Date.now();
    for (const [key, entry] of progressionCache) {
        if (now - entry.timestamp >= CACHE_DURATION) progressionCache.delete(key);
    }
    const cached = progressionCache.get(cacheKey);
    if (cached) return cached.request;

    const request = fetch(apiUrl + '/api/userProgression', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(isPublic ? { username } : { userId: accountId }),
    }).then(async (response) => {
        if (response.ok) return response.json();
        console.error('Failed to fetch user progression', response.status, await response.text());
        throw new Error('userProgression failed');
    });
    const entry = { request, timestamp: now };
    progressionCache.set(cacheKey, entry);
    request.then(data => { entry.data = data; }, () => {
        if (progressionCache.get(cacheKey) === entry) progressionCache.delete(cacheKey);
    });
    return request;
}

// The /api/userProgression payload for a profile: null while loading or on failure.
function useProgression(session, isPublic, username) {
    const accountId = session?.token?.accountId;
    const cacheKey = isPublic ? `public_${username}` : `private_${accountId}`;
    const [state, setState] = useState(null);

    useEffect(() => {
        const request = loadProgression(cacheKey, isPublic, username, accountId);
        if (!request) {
            setState({ cacheKey, data: null });
            return;
        }
        let current = true;
        request.then(data => {
            if (current) setState({ cacheKey, data });
        }, error => {
            console.error('Error fetching user progression:', error);
            if (current) setState({ cacheKey, data: null });
        });
        return () => { current = false; };
    }, [accountId, username, isPublic, cacheKey]);

    // A cached tab can paint the graph immediately, without mounting a
    // loading card for one frame. Never reuse a previous player's data.
    if (state?.cacheKey === cacheKey) return { data: state.data, loading: false };
    const cached = progressionCache.get(cacheKey);
    const data = cached && Date.now() - cached.timestamp < CACHE_DURATION ? cached.data : null;
    return { data, loading: !data };
}

const LEXEND = 'Lexend, sans-serif';

function areaFill({ chart }) {
    const { ctx, chartArea } = chart;
    if (!chartArea) return 'transparent';
    const fill = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    fill.addColorStop(0, 'rgba(119, 244, 165, .55)');
    fill.addColorStop(1, 'rgba(119, 244, 165, .035)');
    return fill;
}

export default function XPGraph({ session, mode = 'xp', isPublic = false, username = null, team = false }) {
    const { t: text, lang } = useTranslation('common');
    const { data, loading } = useProgression(session, isPublic, username);
    const [rank, setRank] = useState(false);
    const [period, setPeriod] = useState('alltime');
    const [start, setStart] = useState('');
    const [end, setEnd] = useState('');
    const filter = useRef(null);
    useEffect(() => {
        // Safari does not always focus a tapped button. Blur alone can close
        // the menu before its option receives the click.
        function dismiss(event) {
            const menu = filter.current;
            if (menu?.open && !menu.contains(event.target)) menu.open = false;
        }
        document.addEventListener('pointerdown', dismiss);
        document.addEventListener('focusin', dismiss);
        return () => {
            document.removeEventListener('pointerdown', dismiss);
            document.removeEventListener('focusin', dismiss);
        };
    }, []);
    const periods = { alltime: text('chartAllTime'), '7days': '7D', '30days': '30D', custom: text('chartCustom') };
    const title = mode === 'xp' ? text(rank ? 'rankOverTime' : 'xpOverTime') : text(rank ? 'eloRankOverTime' : 'eloOverTime');
    const rows = team ? data?.progression2v2 : data?.progression;
    const points = useMemo(() => profileSeries(rows || [], {
        mode, rank, period, start, end, ratingScaleV2: team || data?.ratingScaleV2,
    }), [rows, mode, rank, period, start, end, team, data?.ratingScaleV2]);

    const canPlot = points.length > 1 && points[0].x !== points[points.length - 1].x;
    const latest = points[points.length - 1];
    const series = useMemo(() => ({
        datasets: [{
            label: title,
            data: points,
            parsing: false,
            borderColor: '#fff',
            borderWidth: 2.5,
            borderJoinStyle: 'round',
            backgroundColor: areaFill,
            fill: 'start',
            pointRadius: context => context.dataIndex === points.length - 1 ? 4 : context.dataIndex === 0 ? 3 : 0,
            pointBackgroundColor: '#fff',
            pointBorderWidth: 0,
            pointHoverRadius: 5,
            clip: 6,
        }],
    }), [points, title]);

    const { low, high, ticks } = useMemo(() => valueAxis(points, rank, lang), [points, rank, lang]);
    const dates = useMemo(() => canPlot ? dateAxis(points[0].x, latest.x, lang) : [], [points, canPlot, latest, lang]);
    const format = value => (rank ? '#' : '') + value.toLocaleString(lang);
    const options = {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        layout: { padding: { right: 6, top: 6 } },
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        plugins: {
            legend: { display: false },
            tooltip: {
                displayColors: false,
                backgroundColor: 'rgba(7, 26, 22, .96)',
                titleFont: { family: LEXEND },
                bodyFont: { family: LEXEND },
                callbacks: {
                    title: items => new Date(items[0].parsed.x).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }),
                    label: ({ raw }) => {
                        const change = raw.gain ? ' (' + (raw.gain > 0 ? '+' : '') + raw.gain.toLocaleString(lang) + ')' : '';
                        return format(raw.y) + (rank ? '' : ' ' + text(mode)) + change;
                    },
                },
            },
        },
        scales: {
            x: {
                type: 'linear',
                min: points[0]?.x,
                max: latest?.x,
                border: { display: false },
                grid: { display: false },
                afterBuildTicks(scale) {
                    const labels = scale.width < 235 && dates.length === 3 ? [dates[0], dates[2]] : dates;
                    scale.ticks = labels.map(({ value }) => ({ value }));
                },
                ticks: {
                    autoSkip: false, maxRotation: 0, align: 'inner',
                    callback: value => dates.find(tick => tick.value === value)?.label,
                    font: { family: LEXEND, size: ctx => Math.max(11, Math.min(16, ctx.chart.width / 32)) },
                    color: 'rgba(255,255,255,.78)',
                },
            },
            y: {
                min: low, max: high, reverse: rank,
                border: { display: false },
                grid: { color: 'rgba(255,255,255,.07)', drawTicks: false },
                afterBuildTicks(scale) {
                    scale.ticks = ticks.map(({ value }) => ({ value }));
                    if (rank) scale.ticks.reverse();
                },
                ticks: {
                    autoSkip: false, padding: 8,
                    color: '#f1f7f4', font: { family: LEXEND, size: ctx => Math.max(12, Math.min(19, ctx.chart.width / 30, ctx.chart.height / 11)), weight: 600 },
                    callback: value => ticks.find(tick => tick.value === value)?.label,
                },
            },
        },
    };

    return (
        <section className="player-chart">
            <header>
                <h3>{title}</h3>
                <details ref={filter} className="chart-filter"
                    onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.open = false; }}>
                    <summary>{periods[period]}</summary>
                    <div className="chart-menu">
                        <div>
                            {[false, true].map(value => (
                                <button type="button" key={String(value)} aria-pressed={rank === value}
                                    onClick={() => setRank(value)}>{text(value ? 'rank' : mode)}</button>
                            ))}
                        </div>
                        {Object.entries(periods).map(([key, label]) => (
                            <button type="button" key={key} aria-pressed={period === key}
                                onClick={e => {
                                    setPeriod(key);
                                    e.currentTarget.closest('details').open = false;
                                }}>{label}</button>
                        ))}
                    </div>
                </details>
            </header>
            {period === 'custom' && (
                <div className="chart-dates">
                    <input aria-label={text('chartStartDate')} type="date" max={end} value={start} onChange={e => setStart(e.target.value)} />
                    <span>–</span>
                    <input aria-label={text('chartEndDate')} type="date" min={start} value={end} onChange={e => setEnd(e.target.value)} />
                </div>
            )}
            <div className="player-plot" key={[team, rank, period, start, end, loading].join('-')}>
                {canPlot ? <Line data={series} options={options} aria-label={title} /> : (
                    <div role="status" className="chart-empty">
                        <FaChartLine aria-hidden="true" />
                        {latest ? (
                            <>
                                <strong>{format(latest.y)}{!rank && ' ' + text(mode)}</strong>
                                <time>{new Date(latest.x).toLocaleDateString(lang, { dateStyle: 'medium' })}</time>
                            </>
                        ) : <strong>{loading ? text('loadingGameHistory') : text('noStatsAvailable')}</strong>}
                        {!loading && !latest && !isPublic && period === 'alltime' && (
                            <p>{text('playGamesToSeeProgression')}</p>
                        )}
                    </div>
                )}
            </div>
        </section>
    );
}
