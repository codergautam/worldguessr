import { useEffect, useRef, useState } from 'react';
import { bindBackfill, sendDelivery } from '@/components/utils/bannerDelivery';
import { countryRows, countryTotals, countryName, inventorySummary } from '@/shared/bannerDelivery';
import { dateKey, daysBetween, offsetDay } from '@/shared/campaigns';
import { CountryFilter, dateLabel, demo, number, request } from './CampaignStats';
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

const fields = ['blanks', 'candidates', 'viewable', 'offered', 'impressions'];

export default function BannerInventory({ close, campaign }) {
  const [data, setRows] = useState(null);
  const [country, setCountry] = useState('');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const refresh = () => setTick(n => n + 1);
  useEffect(() => {
    let alive = true;
    request('inventory').then(data => { if (alive) { setRows(data); setError(''); } })
      .catch(err => { if (alive) setError(err.message); });
    return () => { alive = false; };
  }, [tick]);
  const countries = countryTotals(data || [], fields);
  const rows = countryRows(data || [], country, fields);
  const { average, month, days } = inventorySummary(rows);
  const today = dateKey(Date.now());
  const dates = rows?.length ? Array.from({ length: Math.min(31, daysBetween(rows[0]._id, today) + 1) }, (_, i) => offsetDay(today, -i)) : [];
  const goal = campaign && Math.ceil(campaign.cap / (daysBetween(campaign.start, campaign.end) + 1));
  return <Dialog title="Unfilled inventory" close={close}>
    <div className={s.line}><p>In-game · 728 × 90 · UTC</p>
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
