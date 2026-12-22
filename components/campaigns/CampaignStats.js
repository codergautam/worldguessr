import { useState } from 'react';
import Head from 'next/head';
import NextImage from 'next/image';
import { LuCalendarDays, LuChevronDown, LuEye, LuGlobe, LuMousePointerClick, LuPercent, LuWallet } from 'react-icons/lu';
import { Chart, CategoryScale, LinearScale, PointElement, LineElement, BarElement, BarController, Tooltip } from 'chart.js';
import { Line } from 'react-chartjs-2';
import config from '@/clientConfig';
import { dailyReport, dateKey, offsetDay, summary, totals } from '@/shared/campaigns';
import { countryName, countryRows, countryTotals, dailyPacing } from '@/shared/bannerDelivery';
import s from './campaigns.module.css';

const Image = NextImage.default || NextImage;
Chart.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, BarController, Tooltip);
export const demo = process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_CAMPAIGN_DEMO === 'true';
export const number = n => n.toLocaleString('en-US');
export const usd = n => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: Math.abs(n) < 1 ? 5 : 2 });
export const percent = new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
export const dateLabel = (date, year = false) => new Date(date).toLocaleDateString('en-US', {
  month: 'short', day: 'numeric', year: year ? 'numeric' : undefined, timeZone: 'UTC'
});

export async function request(action, args = {}) {
  const url = demo ? 'http://127.0.0.1:4317' : config().apiUrl;
  const secret = action === 'report' || demo ? undefined : localStorage.getItem('wg_secret');
  const res = await fetch(url + '/api/campaigns', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, referrerPolicy: 'no-referrer',
    body: JSON.stringify({ ...args, action, secret })
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.message || 'Unable to load the campaign.'), { status: res.status });
  return data;
}

export function Shell({ report = false, children }) {
  const title = report ? 'Campaign report' : 'Ad manager';
  return <div className={s.page} data-no-click-sfx="">
    <Head>
      <title>{title + ' - WorldGuessr'}</title>
      <meta name="robots" content="noindex,nofollow" />
      <meta name="referrer" content="no-referrer" />
    </Head>
    <header className={s.header}>
      <div className={s.wrap}>
        <div className={s.brand}><Image unoptimized src="/icon.png" alt="" width={30} height={30} />WorldGuessr</div>
        <div className={s.product}>{title}</div>
        {demo && <div className={s.local}>Local preview · Simulated data</div>}
      </div>
    </header>
    <main className={s.wrap}>{children}</main>
  </div>;
}

export function Status({ c, stats, compact = false }) {
  const pacing = dailyPacing(c, stats);
  if (!pacing?.reached) return <span className={s.badge} data-state={stats.status}>{stats.status}</span>;
  const label = usd(pacing.cap) + ' daily cap reached';
  if (compact) return <span className={s.badge} data-state="Capped" title={label}>Capped</span>;
  return <span className={s.capped} role="status">
    <span className={s.badge} data-state="Capped">{label}</span>
    <small>Delivery resumes at 00:00 UTC</small>
  </span>;
}

export function Delivery({ c, stats }) {
  return <div className={s.delivery}>
    <div>{number(stats.impressions)} <span> / {number(c.cap)}</span></div>
    <progress max={c.cap} value={stats.impressions} aria-label="Impression goal" />
  </div>;
}

const metrics = [
  ['impressions', 'Impressions', LuEye, number, '#3455d5'],
  ['clicks', 'Clicks', LuMousePointerClick, number, '#2381ad'],
  ['ctr', 'Click-through rate', LuPercent, percent, '#8056d6'],
  ['spend', 'Total spend', LuWallet, usd, '#ca7821']
];

function Sparkline({ values, color }) {
  const high = Math.max(...values), low = Math.min(...values);
  const points = values.map((v, i) => [i * 110 / (values.length - 1), 34 - 28 * (v - low) / (high - low || 1)]);
  const path = points.reduce((d, [x, y], i) => {
    if (!i) return `M0 ${y}`;
    const [px, py] = points[i - 1];
    const half = (px + x) / 2;
    return d + ` C${half} ${py} ${half} ${y} ${x} ${y}`;
  }, '');
  return <svg className={s.spark} viewBox="0 0 112 43" aria-hidden="true">
    <defs><linearGradient id={'area' + color.slice(1)} x1="0" x2="0" y1="0" y2="1">
      <stop stopColor={color} stopOpacity=".18" /><stop offset="1" stopColor={color} stopOpacity="0" />
    </linearGradient></defs>
    <path d={path + ' V43 H0Z'} fill={`url(#area${color.slice(1)})`} />
    <path d={path} fill="none" stroke={color} strokeWidth="2" />
  </svg>;
}

export function Metrics({ rows, selected, onSelect }) {
  const stats = totals(rows);
  const today = dateKey(Date.now());
  const recent = onSelect ? [] : Array.from({ length: 14 }, (_, i) => {
    const day = offsetDay(today, i - 13);
    return totals(rows.filter(r => r.date === day));
  });
  return <div className={s.metrics}>
    {metrics.map(([key, label, Icon, format, color]) => {
      const contents = <>
        <span className={s.label}><Icon color={color} />{label}</span>
        <strong>{!stats.impressions && key === 'ctr' ? '—' : format(stats[key])}</strong>
      </>;
      return onSelect
        ? <button key={key} aria-pressed={selected === key} onClick={() => onSelect(key)}>{contents}</button>
        : <div key={key} title="All-time total with the last 14 days of activity">{contents}
            {rows.length > 1 && format(stats[key]).length <= 9 && <Sparkline values={recent.map(day => day[key])} color={color} />}
          </div>;
    })}
  </div>;
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const moneyTick = value => '$' + (value >= 1 ? compact.format(value) : Number(value.toPrecision(2)));
const spendColor = '#d86a16';
const fields = ['impressions', 'clicks'];

export function CountryFilter({ countries, value, change }) {
  return <label className={s.select}><LuGlobe />
    <select aria-label="Filter by country" value={value} onChange={e => change(e.target.value)}>
      <option value="">All countries</option>
      {Object.keys(countries).sort((a, b) => countryName(a).localeCompare(countryName(b))).map(code =>
        <option key={code} value={code}>{countryName(code)}</option>)}
    </select><LuChevronDown />
  </label>;
}

export function CampaignStats({ c }) {
  const stats = summary(c);
  const { budget, spend } = stats;
  const pacing = dailyPacing(c, stats);
  const [country, setCountry] = useState('');
  const countries = countryTotals(c.days, fields);
  const byCountry = c.days.some(day => day.countries);
  const selected = country && countries[country] ? country : '';
  const filtered = { ...c, days: countryRows(c.days, selected, fields) };
  const days = selected ? summary(filtered).days : stats.days;
  const [metric, setMetric] = useState('impressions');
  const [range, setRange] = useState(0);
  const [, label, , format, color] = metrics.find(([key]) => key === metric);
  const rows = dailyReport(filtered, range);
  const breakdown = countryTotals(c.days.filter(day => !range || day.date >= rows[0]?.date), fields);
  const dailyLabel = 'Daily ' + (metric === 'ctr' ? 'CTR' : metric === 'spend' ? 'spend' : label.toLowerCase());
  const barColor = metric === 'spend' ? '#526bcb' : color;
  const ticks = { font: { family: 'Lexend, sans-serif', size: 11 }, color: '#667289', padding: 6 };
  const options = {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { intersect: false, mode: 'index' },
    plugins: { legend: { display: false }, tooltip: {
      padding: 12, bodySpacing: 6, backgroundColor: '#182137', boxPadding: 5,
      itemSort: (a, b) => a.datasetIndex - b.datasetIndex,
      callbacks: {
        title: points => dateLabel(rows[points[0].dataIndex].date, true) + ' UTC',
        label: point => {
          if (point.dataset.type === 'line') return 'Total spend   ' + usd(point.raw);
          const missingRate = metric === 'ctr' && !rows[point.dataIndex].impressions;
          return dailyLabel + '   ' + (missingRate ? '—' : format(point.raw));
        },
        afterLabel: point => point.dataset.type === 'bar' && metric !== 'spend'
          ? 'Daily spend   ' + usd(rows[point.dataIndex].spend) : ''
      }
    } },
    scales: {
      x: { offset: true, grid: { display: false }, ticks: { ...ticks, maxTicksLimit: 12, maxRotation: 0 } },
      y: { beginAtZero: true, border: { display: false }, grid: { color: '#eef0f2' },
        ticks: { ...ticks, maxTicksLimit: 5, precision: ['clicks', 'impressions'].includes(metric) ? 0 : undefined,
          callback: metric === 'ctr' ? percent : metric === 'spend' ? moneyTick : compact.format } },
      spend: { position: 'right', beginAtZero: true, border: { display: false }, grid: { display: false },
        ticks: { ...ticks, color: '#a85412', maxTicksLimit: 5, callback: moneyTick } }
    }
  };
  return <>
    {days.length > 0 ? <section className={s.box}>
      <Metrics rows={days} selected={metric} onSelect={setMetric} />
      <div className={s.pad}>
        <div className={s.line + ' ' + s.chartHeader}>
          <h2 className={s.legend}>
            <span style={{ '--series': barColor }}>{dailyLabel}</span>
            <span style={{ '--series': spendColor }}>Total spend</span>
          </h2>
          <div className={s.filters}>
          {byCountry && <CountryFilter countries={countries} value={selected} change={setCountry} />}
          <label className={s.select}><LuCalendarDays />
            <select aria-label="Chart period" value={range} onChange={e => setRange(Number(e.target.value))}>
              <option value="0">Full campaign</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option>
            </select><LuChevronDown />
          </label>
          </div>
        </div>
        <div className={s.plot}>
          <Line options={options} aria-label={dailyLabel + ' and cumulative spend by day in UTC'} data={{
            labels: rows.map(r => dateLabel(r.date)), datasets: [{
              type: 'bar', label: dailyLabel, data: rows.map(r => r[metric]), yAxisID: 'y', order: 1,
              backgroundColor: barColor + 'b8', hoverBackgroundColor: barColor, borderRadius: 5,
              maxBarThickness: 52, barPercentage: .84, categoryPercentage: .8
            }, {
              type: 'line', label: 'Total spend', data: rows.map(r => r.totalSpend), yAxisID: 'spend',
              borderColor: spendColor, backgroundColor: spendColor, borderWidth: 2.5,
              pointRadius: rows.length > 31 ? 0 : 4, pointBorderWidth: 2, pointBorderColor: '#fff', pointHoverRadius: 6
            }]
          }} />
        </div>
      </div>
    </section> : <Metrics rows={days} />}
    <div className={s.summary}>
      <section className={s.box + ' ' + s.pad}>
        <h2>{selected ? 'Campaign delivery' : 'Delivery'}</h2>
        <dl>
          <dt>Impressions</dt><dd>{(stats.impressions / c.cap * 100).toFixed(1)}%</dd>
          <dt className={s.full}><Delivery c={c} stats={stats} /></dt>
          <dt>Budget</dt><dd>{usd(budget)}</dd>
          {pacing && <><dt>Daily cap</dt><dd>{usd(pacing.cap)}</dd></>}
          <dt>Remaining</dt><dd>{usd(Math.max(0, budget - spend))}</dd>
          <dt>CPM</dt><dd>{usd(c.cpm)}</dd>
          <dt>Banner size</dt><dd>{c.size.replace('x', ' × ')}</dd>
        </dl>
      </section>
      <section className={s.box}>
        <h2 className={s.pad}>Daily breakdown <small>{selected && countryName(selected) + ' · '}UTC</small></h2>
        {days.length ? <div className={s.scroll}><table>
          <thead><tr><th>Date</th><th>Impressions</th><th>Clicks</th><th>CTR</th><th>Daily spend</th><th>Total spend</th></tr></thead>
          <tbody>{rows.slice().reverse().map(r => <tr key={r.date}>
            <td>{dateLabel(r.date)}</td><td>{number(r.impressions)}</td><td>{number(r.clicks)}</td>
            <td>{r.impressions ? percent(r.ctr) : '—'}</td><td>{usd(r.spend)}</td><td>{usd(r.totalSpend)}</td>
          </tr>)}</tbody>
        </table></div> : <p className={s.empty}>Daily stats will appear after the first impression.</p>}
      </section>
    </div>
    {byCountry && <section className={s.box + ' ' + s.geography}>
      <h2 className={s.pad}>By country <small>All countries · {range ? 'Last ' + range + ' days' : 'Full campaign'}</small></h2>
      <div className={s.scroll}><table>
        <thead><tr><th>Country</th><th>Impressions</th><th>Clicks</th><th>CTR</th><th>Spend</th></tr></thead>
        <tbody>{Object.entries(breakdown).sort(([, a], [, b]) => b.impressions - a.impressions).map(([code, row]) =>
          <tr key={code}><td><button className={s.profitLink} aria-pressed={selected === code}
            onClick={() => setCountry(selected === code ? '' : code)}>{countryName(code)}</button></td>
            <td>{number(row.impressions)}</td><td>{number(row.clicks)}</td>
            <td>{row.impressions ? percent(row.clicks / row.impressions) : '—'}</td>
            <td>{usd(row.impressions * c.cpm / 1000)}</td></tr>)}</tbody>
      </table></div>
    </section>}
  </>;
}
