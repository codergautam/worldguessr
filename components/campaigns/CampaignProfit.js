import { useState } from 'react';
import { LuChartNoAxesCombined, LuLockKeyhole, LuPercent, LuWallet, LuArrowDownRight } from 'react-icons/lu';
import { estimateProfit, validComparison } from '@/shared/campaignProfit';
import { demo, number, percent, usd, request } from './CampaignStats';
import s from './campaigns.module.css';

// Illustrative reference traffic, confined to the local manager.
export function comparisonFor(c, impressions) {
  if (c.backfillImpressions != null) return { ...c.comparison, backfill: impressions ? 100 * c.backfillImpressions / impressions : 0 };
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

export default function CampaignProfit({ c, stats, live, saved }) {
  const initial = comparisonFor(c, stats.impressions);
  const fixed = c.delivery === 'backfill' || c.backfillImpressions != null || (!stats.impressions && c.delivery !== 'manual');
  const [backfill, setBackfill] = useState(initial.backfill);
  const [net, setNet] = useState(initial.netRpm ?? '');
  const sample = live || initial.sample;
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const input = { backfill: fixed ? initial.backfill : Number(backfill), netRpm: net === '' ? null : Number(net), sample: initial.sample };
  const valid = backfill !== '' && validComparison(input, c.size);
  const result = estimateProfit(stats, valid ? input : {}, c, live);
  const { reserved, unpriced, tracked, priced, resolved, sampleRpm } = result;
  const partial = result.cost == null && tracked;
  const { profit, margin, cost } = partial || result;
  const { bids = 0, sweeps = 0 } = c.opportunity || {};
  const winners = [...(sample?.bidders || [])].sort((a, b) => b.wins - a.wins);
  const missing = (sample?.fills || 0) - winners.reduce((n, b) => n + b.wins, 0);
  if (missing) winners.push({ name: 'Unattributed', wins: missing, priced: 0 });
  const cards = [
    ['Direct revenue', usd(stats.spend), LuWallet, number(stats.impressions) + ' impressions'],
    ['Est. opportunity cost', money(cost), LuArrowDownRight, result.cost == null ? number(unpriced) + ' awaiting a rate' : number(reserved) + ' reserved'],
    ['Est. profit', money(profit), LuChartNoAxesCombined, partial ? 'On ' + number(tracked.impressions) + ' priced views' : 'After displaced revenue'],
    ['Est. margin', rate(margin), LuPercent, partial ? 'Priced views only' : 'Of direct revenue']
  ];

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
        {!fixed && <label>Direct impressions on blanks
          <div><input aria-label="Backfill percentage" type="number" min="0" max="100" step="any" required
            value={backfill} onChange={e => setBackfill(e.target.value)} /><span>%</span></div>
        </label>}
        <p>{number(stats.impressions - reserved)} on unfilled slots at zero cost.</p>
        {bids > 0 && <p>{number(bids)} priced at the highest visible bid.</p>}
        {sweeps > 0 && <p>{number(sweeps)} priced at the rate saved at delivery.</p>}
        <label>Playwire rate per 1,000 requests <small>Optional override</small>
          <div><span>$</span><input type="number" aria-label="Net Playwire revenue per 1,000 requests" min="0" max="100000" step="any"
            placeholder={result.rpm == null ? 'Automatic' : result.rpm.toFixed(3) + (live && sampleRpm != null ? ' automatic' : ' saved sample')}
            value={net} onChange={e => setNet(e.target.value)} /></div>
        </label>
        {unpriced > 0 && <p>{result.cost == null ? 'Waiting for bids to price' : 'Using this rate for'} {number(unpriced)} unpriced {unpriced === 1 ? 'impression' : 'impressions'}.</p>}
        {unpriced > 0 && tracked && !partial && <p>Before adding those estimates, {number(tracked.impressions)} views account for {money(tracked.cost)} in estimated cost and {money(tracked.profit)} in estimated profit.</p>}
        <p>{net === '' && result.rpm != null ? 'Using estimated bidder prices before payout adjustments.'
          : 'Rate changes leave previously priced impressions unchanged.'}</p>
        <div className={s.line}>
          <button className={s.primary} disabled={busy || !valid}>Save assumptions</button>
          <span role="status">{message}</span>
        </div>
      </form>
      <section className={s.box}>
        <div className={s.pad}>
          <div className={s.line}><h2>Playwire bidders</h2><small>{live ? 'Sitewide · Last 24 hours' : sample ? 'Saved sample' : 'Automatic'}</small></div>
          {sample && <p>{sample.size.replace('x', ' × ')} · {number(sample.requests)} sampled requests · {number(sample.blanks)} unfilled{!live && ' · ' + number(sample.requests - resolved) + ' unresolved'}</p>}
        </div>
        {sample?.fills ? <>
          <div className={s.bidTable}><table>
            <thead><tr><th>Bidder</th><th>Wins</th><th>Win share</th><th>Avg. CPM</th></tr></thead>
            <tbody>{winners.map((b, i) => <tr key={i}>
              <td>{b.name}</td><td>{number(b.wins)}</td>
              <td><div><progress max={sample.fills} value={b.wins} aria-label={b.name + ' share of fills'} />{percent(b.wins / sample.fills)}</div></td>
              <td>{b.priced ? rpm(b.cpmSum / b.priced) : '—'}</td>
            </tr>)}</tbody>
          </table></div>
          <p className={s.pad}>{number(priced)} of {number(sample.fills)} wins priced. {sampleRpm == null
            ? 'Automatic estimates need 20 prices covering at least half of wins.'
            : rpm(sampleRpm) + ' estimated per 1,000 requests.'} {live && priced < sample.fills && sampleRpm != null && 'Hidden prices use the visible average.'}</p>
        </> : <p className={s.empty}>Bidders appear automatically as Playwire fills banners of this size.</p>}
      </section>
    </div>
    <p className={s.formula}>Estimated profit subtracts displaced Playwire revenue from direct revenue. Google’s final bids are hidden. Other operating costs are excluded.</p>
  </>;
}
