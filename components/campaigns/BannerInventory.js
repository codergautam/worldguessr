import { useEffect, useRef, useState } from 'react';
import { bindBackfill, sendDelivery } from '@/components/utils/bannerDelivery';
import { blankReasons, countryRows, countryTotals, countryName, inventoryFields as fields, inventorySummary, inventoryRevenue, inventorySince } from '@/shared/bannerDelivery';
import { dateKey, daysBetween, offsetDay } from '@/shared/campaigns';
import { CountryFilter, dateLabel, demo, number, request, usd } from './CampaignStats';
import { Dialog } from './CampaignEditor';
import s from './campaigns.module.css';

// The local preview substitutes only the GPT events. Selection, visibility,
// reservations and reporting use the same path as the in-game banner.
function TestSlot({ refresh }) {
  const container = useRef(null);
  const host = useRef(null);
  const stop = useRef(null);
  const [status, setStatus] = useState('Ready');
  const [country, setCountry] = useState('CA');
  useEffect(() => () => stop.current?.(), []);
  function run(filled) {
    stop.current?.();
    const handlers = {};
    const pubads = {
      addEventListener(name, fn) { handlers[name] = fn; },
      removeEventListener(name) { delete handlers[name]; }
    };
    const slot = { getSlotElementId: () => 'preview' };
    const unit = { slot, element: container.current, refreshes: 0, imps: 0, isEmpty: !filled, rules: { refresh: { blankAdSetting: 'next' } } };
    const ramp = { settings: { slots: { preview: unit } }, configurations: { houseAds: {} } };
    const send = async (action, body) => {
      const data = await sendDelivery(action, { ...body, demoCountry: country });
      if (handlers.slotRequested) {
        if (action === 'offer') setStatus(data?.image ? 'Checking viewability' : 'No campaign due');
        if (action === 'view') setStatus(data?.ok ? 'Impression counted' : 'Expired');
        if (action === 'click') setStatus('Click counted');
        refresh();
      }
      return data;
    };
    stop.current = bindBackfill(container.current, host.current, pubads, ramp, send);
    setStatus(filled ? 'Playwire filled' : 'Checking blank');
    handlers.slotRequested({ slot });
    handlers.slotRenderEnded({ slot, isEmpty: !filled });
  }
  return <>
    <div className={s.line}>
      <div className={s.actions}>
        <label className={s.select}>
          <select aria-label="Simulated country" value={country} onChange={e => setCountry(e.target.value)}>
            {['US', 'CA', 'GB', 'DE', 'BR', 'AU', 'IN', 'ZZ'].map(code =>
              <option value={code} key={code}>{countryName(code)}</option>)}
          </select>
        </label>
        <button className={s.secondary} onClick={() => run(true)}>Simulate fill</button>
        <button className={s.primary} onClick={() => run(false)}>Simulate blank</button>
      </div>
      <small role="status">{status}</small>
    </div>
    <div className={s.preview}>
      <div ref={container} data-backfill="yes">{status === 'Playwire filled' ? 'Playwire' : ''}</div>
      <div ref={host} />
    </div>
  </>;
}

function useInventory(campaign) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const refresh = () => setTick(n => n + 1);
  useEffect(() => {
    let alive = true;
    request('inventory').then(data => { if (alive) { setSnapshot({ data, updated: new Date() }); setError(''); } })
      .catch(err => { if (alive) setError(err.message); });
    const update = () => { if (!document.hidden) refresh(); };
    const timer = setInterval(update, 30000);
    document.addEventListener('visibilitychange', update);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [tick]);
  const data = snapshot && inventorySince(snapshot.data, campaign?.inventoryBaseline);
  return { data, updated: snapshot?.updated, error, refresh };
}

export function LiveInventory({ campaign }) {
  const { data, updated, error, refresh } = useInventory(campaign);
  const today = dateKey(updated || Date.now());
  const row = data?.find(r => r._id === today);
  const rotation = row?.rotation;
  const revenue = inventoryRevenue(campaign, data || [], today);
  const start = campaign.inventoryBaseline;
  const reasons = Object.entries(blankReasons).filter(([key]) => key !== 'eligible' && row?.reasons?.[key])
    .map(([key, label]) => [label, row.reasons[key]]).sort((a, b) => b[1] - a[1]);
  const excluded = (row?.blanks || 0) - (row?.candidates || 0);
  const unknown = excluded - reasons.reduce((sum, [, count]) => sum + count, 0);
  if (unknown > 0) reasons.push(['Reason unavailable', unknown]);
  return <section className={s.liveInventory} aria-label="Sitewide inventory">
    <div className={s.line}>
      <h2>Sitewide inventory today</h2>
      <button className={s.secondary} onClick={refresh}>Refresh</button>
    </div>
    {error && <p role="alert" className={s.error}>{error} Trying again…</p>}
    <div className={s.metrics}>
      <div><span className={s.label}>Viewable slots</span><strong>{data ? number(row?.viewable || 0) : '—'}</strong></div>
      <div><span className={s.label}>Potential revenue</span><strong>{data ? usd(revenue.today) : '—'}</strong></div>
    </div>
    <details>
      <summary>Inventory details</summary>
      <p>728 × 90 · {start?._id === today && 'Since ' + start.asOf.slice(11, 19) + ' UTC · '}
        {updated && 'Updated ' + updated.toISOString().slice(11, 19) + ' UTC · '}Every 30s</p>
      <p>{revenue.start && revenue.start < today && <b>{usd(revenue.total)} potential since {dateLabel(revenue.start)}. </b>}
        Estimated at {usd(campaign.cpm)} CPM, capped by pacing and before audience filters.</p>
      <div className={s.line}><span>Blanks</span><b>{data ? number(row?.blanks || 0) : '—'}</b></div>
      <div className={s.line}><span>Eligible</span><b>{data ? number(row?.candidates || 0) : '—'}</b></div>
      {rotation?.blanks > 0 && <p>
        <b>30s refresh check</b> · {number(rotation.viewable || 0)} of {number(rotation.blanks)} blanks were viewable
        {' '}({((rotation.viewable || 0) * 100 / rotation.blanks).toFixed(1)}%). Includes <b>{number(rotation.recovered || 0)}</b> where the previous ad had been visible for 30 seconds.
      </p>}
      {excluded > 0 && <details>
        <summary>Why {number(excluded)} blanks were excluded</summary>
        {reasons.map(([label, count]) => <div className={s.line} key={label}><span>{label}</span><b>{number(count)}</b></div>)}
      </details>}
    </details>
    <h2>Campaign results</h2>
  </section>;
}

export default function BannerInventory({ close, campaign }) {
  const { data, error, refresh } = useInventory(campaign);
  const [country, setCountry] = useState('');
  const countries = countryTotals(data || [], fields);
  const rows = countryRows(data || [], country, fields);
  const { average, month, days } = inventorySummary(rows);
  const today = dateKey(Date.now());
  const dates = rows?.length ? Array.from({ length: Math.min(31, daysBetween(rows[0]._id, today) + 1) }, (_, i) => offsetDay(today, -i)) : [];
  const goal = campaign && Math.ceil(campaign.cap / (daysBetween(campaign.start, campaign.end) + 1));
  return <Dialog title="Unfilled inventory" close={close}>
    <div className={s.line}><p>In-game · 728 × 90 · {campaign?.inventoryBaseline && 'Since ' + dateLabel(campaign.inventoryBaseline._id) + ' ' + campaign.inventoryBaseline.asOf.slice(11, 19) + ' '}UTC</p>
      <div className={s.filters}>
      <CountryFilter countries={countries} value={country} change={setCountry} />
      <button className={s.secondary} onClick={refresh}>Refresh</button>
      </div>
    </div>
    {error && <p role="alert" className={s.error}>{error}</p>}
    <div className={s.inventory}>
      <div><small>Viewable today</small><strong>{data ? number(rows.find(r => r._id === today)?.viewable || 0) : '—'}</strong></div>
      <div><small>Daily average</small><strong>{days ? number(average) : '—'}</strong></div>
      <div><small>30-day estimate</small><strong>{days ? number(month) : '—'}</strong></div>
    </div>
    <p>{days ? 'Based on ' + days + ' complete UTC days.' : 'Estimates start after a full UTC day.'} Counts blank slots at least 50% visible for one second, before audience restrictions and competing campaigns.</p>
    {goal && <p className={s.note}>{campaign.name} needs {number(goal)} impressions per day. {campaign.delivery === 'measure' && 'Measurement only. No ads will run for this campaign.'}</p>}
    {dates.length > 0 && <div className={s.scroll}><table>
      <thead><tr><th>Date</th><th>Blanks</th><th>Eligible</th><th>Viewable</th><th>Offered</th><th>Counted</th></tr></thead>
      <tbody>{dates.map(date => {
        const row = rows.find(r => r._id === date);
        return <tr key={date}><td>{dateLabel(date)}</td>{fields.map(key =>
          <td key={key}>{number(row?.[key] || 0)}</td>)}</tr>;
      })}</tbody>
    </table></div>}
    {Object.keys(countries).length > 0 && <details>
      <summary>By country · {dates.length} {dates.length === 1 ? 'day' : 'days'}</summary>
      <div className={s.scroll}><table>
        <thead><tr><th>Country</th><th>Blanks</th><th>Eligible</th><th>Viewable</th><th>Offered</th><th>Counted</th></tr></thead>
        <tbody>{Object.entries(countries).sort(([, a], [, b]) => b.viewable - a.viewable).map(([code, row]) =>
          <tr key={code}><td>{countryName(code)}</td>{fields.map(key => <td key={key}>{number(row[key])}</td>)}</tr>)}</tbody>
      </table></div>
    </details>}
    {demo && <TestSlot refresh={refresh} />}
  </Dialog>;
}
