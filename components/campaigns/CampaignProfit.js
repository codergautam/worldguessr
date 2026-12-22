import { useState } from 'react';
import { LuChartNoAxesCombined, LuLockKeyhole, LuPercent, LuUpload, LuWallet, LuArrowDownRight } from 'react-icons/lu';
import { estimateProfit, validComparison } from '@/shared/campaignProfit';
import { demo, number, percent, usd, request } from './CampaignStats';
import s from './campaigns.module.css';

// Illustrative reference traffic, confined to the local manager.
export function comparisonFor(c, impressions) {
  if (c.backfillImpressions != null) return { ...c.comparison, backfill: 100 * c.backfillImpressions / impressions };
  if (c.delivery === 'backfill') return { ...c.comparison, backfill: 100 };
  if (c.comparison) return c.comparison;
  if (!demo) return { backfill: 0 };
  const scale = { '728x90': 1, '320x50': .48, '300x250': 1.35 }[c.size];
  const bids = [['Google', 36400, 1.68], ['Amazon', 22800, 1.24], ['Index Exchange', 13600, 1.15],
    ['PubMatic', 8100, .98], ['Criteo', 3100, .76]];
  return {
    backfill: c.size === '728x90' ? 30 : 0,
    sample: {
      size: c.size, placement: c.size === '300x250' ? 'home' : 'game', requests: 100000, fills: 84000, blanks: 16000,
      bidders: bids.map(([name, wins, price]) => ({ name, wins, priced: wins, cpmSum: price * scale * wins }))
    }
  };
}

const money = n => n == null ? '—' : usd(n);
const rate = n => n == null ? '—' : percent(n);
const rpm = n => n == null ? '—' : '$' + n.toFixed(3);

export default function CampaignProfit({ c, stats, saved }) {
  const initial = comparisonFor(c, stats.impressions);
  const fixed = c.delivery === 'backfill' || c.backfillImpressions != null;
  const [backfill, setBackfill] = useState(initial.backfill);
  const [net, setNet] = useState(initial.netRpm ?? '');
  const [sample, setSample] = useState(initial.sample);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const input = { backfill: fixed ? initial.backfill : Number(backfill), netRpm: net === '' ? null : Number(net), sample };
  const valid = backfill !== '' && validComparison(input, c.size);
  const result = estimateProfit(stats, valid ? input : {});
  const { reserved, profit, margin, cost, priced, resolved, sampleRpm } = result;
  const winners = [...(sample?.bidders || [])].sort((a, b) => b.wins - a.wins);
  const missing = (sample?.fills || 0) - winners.reduce((n, b) => n + b.wins, 0);
  if (missing) winners.push({ name: 'Unattributed', wins: missing, priced: 0 });
  const cards = [
    ['Direct revenue', usd(stats.spend), LuWallet, number(stats.impressions) + ' impressions'],
    ['Opportunity cost', money(cost), LuArrowDownRight, number(reserved) + ' reserved'],
    ['Est. profit', money(profit), LuChartNoAxesCombined, 'After displaced revenue'],
    ['Est. margin', rate(margin), LuPercent, 'Of direct revenue']
  ];

  async function importSample(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 1000000) throw Error();
      const data = JSON.parse(await file.text());
      const rows = (Array.isArray(data) ? data : [data]).filter(row => row?.size === c.size);
      if (rows.length !== 1 || !validComparison({ backfill: 0, sample: rows[0] }, c.size)) throw Error();
      setSample(rows[0]);
      setMessage('Sample loaded. Save to keep it.');
    } catch { setMessage('Choose a JSON file with one valid ' + c.size + ' traffic sample.'); }
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      saved(await request('compare', { id: c._id, version: c.__v, input }));
      setMessage('Saved');
    } catch (err) { setMessage(err.message); }
    finally { setBusy(false); }
  }

  return <>
    <div className={s.metrics + ' ' + s.profitCards}>
      {cards.map(([label, value, Icon, caption], i) => <div key={label}>
        <span className={s.label}><Icon />{label}</span>
        <strong data-loss={i >= 2 && profit < 0}>{value}</strong>
        <small>{caption}</small>
      </div>)}
    </div>
    <div className={s.comparison}>
      <form className={s.box + ' ' + s.pad} onSubmit={save} onChange={() => setMessage('')}>
        <div className={s.line}><h2>Cost assumptions</h2><small><LuLockKeyhole /> Private</small></div>
        <label>Direct impressions on blanks
          <div><input aria-label="Backfill percentage" type="number" min="0" max="100" step="any" required disabled={fixed}
            value={fixed ? Number(initial.backfill.toFixed(2)) : backfill} onChange={e => setBackfill(e.target.value)} /><span>%</span></div>
        </label>
        <p>{number(stats.impressions - reserved)} impressions at zero opportunity cost.</p>
        <label>Net Playwire revenue per 1,000 requests
          <div><span>$</span><input type="number" aria-label="Net Playwire revenue per 1,000 requests" min="0" max="100000" step="any"
            placeholder={sampleRpm == null ? 'Enter rate' : sampleRpm.toFixed(3) + ' estimated'}
            value={net} onChange={e => setNet(e.target.value)} /></div>
        </label>
        <p>{net !== '' ? 'Using your net rate for reserved placements.' : sampleRpm == null
          ? 'Enter a net rate or import a fully priced sample.' : 'Using estimated bidder prices before payout adjustments.'}</p>
        <div className={s.line}>
          <button className={s.primary} disabled={busy || !valid}>Save assumptions</button>
          <span role="status">{message}</span>
        </div>
      </form>
      <section className={s.box}>
        <div className={s.pad}>
          <div className={s.line}>
            <h2>Playwire bidders</h2>
            <label className={s.import}><LuUpload />Import sample<input type="file" accept="application/json,.json" onChange={importSample} /></label>
          </div>
          {sample && <p>{sample.placement === 'game' ? 'In-game' : 'Home'} · {sample.size.replace('x', ' × ')} · {number(sample.requests)} requests · {number(sample.blanks)} unfilled · {number(sample.requests - resolved)} unresolved</p>}
        </div>
        {sample ? <>
          <div className={s.bidTable}><table>
            <thead><tr><th>Bidder</th><th>Wins</th><th>Win share</th><th>Avg. CPM</th></tr></thead>
            <tbody>{winners.map((b, i) => <tr key={i}>
              <td>{b.name}</td><td>{number(b.wins)}</td>
              <td><div><progress max={sample.fills} value={b.wins} aria-label={b.name + ' share of fills'} />{percent(b.wins / sample.fills)}</div></td>
              <td>{b.priced ? rpm(b.cpmSum / b.priced) : '—'}</td>
            </tr>)}</tbody>
          </table></div>
          <p className={s.pad}>{number(priced)} of {number(sample.fills)} wins priced · {rpm(sampleRpm)} per 1,000 resolved requests</p>
        </> : <p className={s.empty}>Import a matching JSON sample from the fill tracker to compare bidders.</p>}
      </section>
    </div>
    <p className={s.formula}>Estimated profit subtracts displaced Playwire revenue from direct revenue. Other operating costs are excluded.</p>
  </>;
}
