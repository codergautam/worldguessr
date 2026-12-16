import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from '@/components/useTranslations';
import { loadProgression, cachedProgression } from './utils/progressionCache';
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

// The /api/userProgression payload for a profile: null while loading or on failure.
export function useProgression(session, isPublic, username) {
    const accountId = session?.token?.accountId;
    const cacheKey = isPublic ? `public_${username}` : `private_${accountId}`;
    const [state, setState] = useState(null);

    useEffect(() => {
        const id = isPublic ? username : accountId;
        const request = id && loadProgression(cacheKey, isPublic ? { username } : { userId: accountId });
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
    const data = cachedProgression(cacheKey);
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

// A rounded label above the highest point of a rating line, with a dot on the point.
const peakFlag = {
    id: 'peakFlag',
    afterDatasetsDraw(chart, _args, options) {
        if (!options.label) return;
        const points = chart.getDatasetMeta(0).data;
        const values = chart.data.datasets[0].data;
        if (points.length < 3) return;
        let best = 0;
        values.forEach((value, index) => { if (value.y > values[best].y) best = index; });
        const { x, y } = points[best];
        const { ctx, chartArea } = chart;
        const text = `${options.label} ${options.format(values[best].y)}`;

        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(7, 26, 22, .9)';
        ctx.stroke();

        ctx.font = `600 12px ${LEXEND}`;
        const width = ctx.measureText(text).width + 18;
        const height = 22;
        const left = Math.min(Math.max(x - width / 2, chartArea.left), chartArea.right - width);
        const top = Math.max(2, y - 12 - height);
        ctx.beginPath();
        ctx.roundRect(left, top, width, height, height / 2);
        ctx.fillStyle = 'rgba(7, 26, 22, .92)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 255, 255, .25)';
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, left + width / 2, top + height / 2 + .5);
        ctx.restore();
    }
};

// A graph dropdown. Each group is one choice (what to plot, or over what time);
// a narrow graph puts both groups in one dropdown.
function ChartDropdown({ label, groups }) {
    return (
        <details className="chart-filter" onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.open = false; }}>
            <summary>{label}</summary>
            <div className="chart-menu">
                {groups.map(({ value, options, onChange }, index) => (
                    <div key={index} role="listbox" className="chart-menu-group">
                        {Object.entries(options).map(([key, text]) => (
                            <button type="button" key={key} role="option" aria-selected={value === key}
                                onClick={e => {
                                    onChange(key);
                                    e.currentTarget.closest('details').open = false;
                                }}>{text}</button>
                        ))}
                    </div>
                ))}
            </div>
        </details>
    );
}

// The change beside a point's value: green when it went the good way, red when
// it did not. A rank's change is places climbed, so it reads as an arrow.
function changeLabel(gain, rank, lang) {
    if (!gain) return null;
    const amount = Math.abs(gain).toLocaleString(lang);
    if (rank) return { text: (gain > 0 ? '▲ ' : '▼ ') + amount, good: gain > 0 };
    return { text: (gain > 0 ? '+' : '−') + amount, good: gain > 0 };
}

export default function XPGraph({ session, mode = 'xp', isPublic = false, username = null, team = false }) {
    const { t: text, lang } = useTranslation('common');
    const { data, loading } = useProgression(session, isPublic, username);
    const [rank, setRank] = useState(false);
    const [period, setPeriod] = useState('alltime');
    const [start, setStart] = useState('');
    const [end, setEnd] = useState('');
    const controls = useRef(null);
    useEffect(() => {
        // Safari does not always focus a tapped button. Blur alone can close
        // a menu before its option receives the click. Opening one dropdown
        // closes the other.
        function dismiss(event) {
            for (const menu of controls.current?.querySelectorAll('details[open]') || []) {
                if (!menu.contains(event.target)) menu.open = false;
            }
        }
        document.addEventListener('pointerdown', dismiss);
        document.addEventListener('focusin', dismiss);
        return () => {
            document.removeEventListener('pointerdown', dismiss);
            document.removeEventListener('focusin', dismiss);
        };
    }, []);
    const periods = { alltime: text('chartAllTime'), '7days': '7D', '30days': '30D', custom: text('chartCustom') };
    const metric = { value: rank ? 'rank' : 'value', options: { value: text(mode), rank: text('rank') }, onChange: key => setRank(key === 'rank') };
    const range = { value: period, options: periods, onChange: setPeriod };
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
    const peak = mode === 'elo' && !rank;

    // chart.js colours whole tooltip lines only, so the tooltip is its own
    // element: the date, then the value with its change on the same line.
    const showTip = ({ chart, tooltip }) => {
        const holder = chart.canvas.parentNode;
        let tip = holder.querySelector('.chart-tip');
        if (!tip) {
            tip = document.createElement('div');
            tip.className = 'chart-tip';
            holder.appendChild(tip);
        }
        const point = tooltip.dataPoints?.[0];
        if (tooltip.opacity === 0 || !point) {
            tip.style.opacity = 0;
            return;
        }
        const date = document.createElement('div');
        date.textContent = new Date(point.raw.x).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' });
        const value = document.createElement('strong');
        value.textContent = format(point.raw.y) + (rank ? '' : ' ' + text(mode));
        const change = changeLabel(point.raw.gain, rank, lang);
        if (change) {
            const span = document.createElement('span');
            span.textContent = change.text;
            span.style.color = change.good ? '#4ade80' : '#ff6b6b';
            value.appendChild(span);
        }
        tip.replaceChildren(date, value);
        // A tip that was hidden appears where the pointer is; a shown one glides
        // from point to point while the pointer drags along the line.
        const appearing = tip.style.opacity !== '1';
        tip.classList.toggle('chart-tip--appear', appearing);
        // Centred over the point, but kept inside the plot at its edges.
        const half = tip.offsetWidth / 2 + 4;
        tip.style.left = `${Math.min(Math.max(tooltip.caretX, half), holder.clientWidth - half)}px`;
        tip.style.top = `${tooltip.caretY}px`;
        if (appearing) tip.getBoundingClientRect();
        tip.classList.remove('chart-tip--appear');
        tip.style.opacity = 1;
    };

    const options = {
        responsive: true,
        maintainAspectRatio: false,
        // No drawing animation, but the hovered point grows in.
        animation: { duration: 0 },
        transitions: { active: { animation: { duration: 160 } } },
        // Room above the plot for the peak label.
        layout: { padding: { right: 6, top: peak ? 36 : 6 } },
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        plugins: {
            legend: { display: false },
            peakFlag: { label: peak ? text('eloBest') : null, format: value => value.toLocaleString(lang) },
            tooltip: { enabled: false, external: showTip },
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
                <div ref={controls} className="chart-controls">
                    <div className="chart-controls-split">
                        <ChartDropdown label={metric.options[metric.value]} groups={[metric]} />
                        <ChartDropdown label={periods[period]} groups={[range]} />
                    </div>
                    <div className="chart-controls-combined">
                        <ChartDropdown label={periods[period]} groups={[metric, range]} />
                    </div>
                </div>
            </header>
            {period === 'custom' && (
                <div className="chart-dates">
                    <input aria-label={text('chartStartDate')} type="date" max={end} value={start} onChange={e => setStart(e.target.value)} />
                    <span>–</span>
                    <input aria-label={text('chartEndDate')} type="date" min={start} value={end} onChange={e => setEnd(e.target.value)} />
                </div>
            )}
            <div className="player-plot" key={[team, rank, period, start, end, loading].join('-')}>
                {canPlot ? <Line data={series} options={options} plugins={[peakFlag]} aria-label={title} /> : (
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
