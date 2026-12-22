import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { LuArrowLeft, LuArrowUpRight, LuChartColumn, LuChevronRight, LuLink2, LuPause, LuPencil, LuPlay, LuPlus, LuSearch, LuShare2 } from 'react-icons/lu';
import { summary, dateKey } from '@/shared/campaigns';
import { automaticDelivery, deliveryLabels } from '@/shared/bannerDelivery';
import { CampaignStats, Shell, Metrics, Status, Delivery, request, demo, dateLabel, number, usd, percent } from '@/components/campaigns/CampaignStats';
import { Editor, Share, RecordDay, BannerTest } from '@/components/campaigns/CampaignEditor';
import CampaignProfit, { comparisonFor } from '@/components/campaigns/CampaignProfit';
import BannerInventory, { LiveInventory } from '@/components/campaigns/BannerInventory';
import { estimateProfit } from '@/shared/campaignProfit';
import s from '@/components/campaigns/campaigns.module.css';

function CampaignList({ items, samples, create, open, share, inventory }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const rows = items.map(c => {
    const stats = summary(c);
    return { c, stats, profit: estimateProfit(stats, comparisonFor(c, stats.impressions), c, samples[c.size]).profit };
  });
  const clients = new Set(items.map(c => c.client)).size;
  const matches = rows.filter(({ c, stats }) => (stats.status === filter || filter === 'All')
    && (c.name + ' ' + c.client).toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <div className={s.heading}>
      <div><h1>Campaigns</h1><p>{rows.filter(r => r.stats.status === 'Active').length} active · {clients} {clients === 1 ? 'client' : 'clients'}</p></div>
      <div className={s.actions}>
        <button className={s.secondary} onClick={inventory}>Unfilled inventory</button>
        <button className={s.primary} onClick={create}><LuPlus />New campaign</button>
      </div>
    </div>
    <Metrics rows={rows.flatMap(row => row.stats.days)} />
    <section className={s.box}>
      <div className={s.toolbar}>
        <div className={s.tabs}>
          {['All', 'Active', 'Measuring', 'Scheduled', 'Paused', 'Completed', 'Ended'].map(status => {
            const count = status === 'All' ? items.length : rows.filter(r => r.stats.status === status).length;
            return count || filter === status ? <button key={status} aria-pressed={status === filter} onClick={() => setFilter(status)}>
              {status}<span>{count}</span>
            </button> : null;
          })}
        </div>
        <label className={s.search}><LuSearch /><input type="search" aria-label="Search campaigns" placeholder="Search campaigns" value={search} onChange={e => setSearch(e.target.value)} /></label>
      </div>
      <div className={s.table}>
        <table>
          <thead><tr><th>Campaign</th><th>Status</th><th>Dates</th><th>Impressions</th><th>Clicks</th><th>CTR</th><th>Revenue</th><th>Est. profit</th><th>Report</th></tr></thead>
          <tbody>{matches.map(({ c, stats, profit }) => <tr key={c._id} onClick={() => open(c)}>
            <td><button className={s.name} onClick={e => { e.stopPropagation(); open(c); }}>
              <span className={s.avatar} aria-hidden="true" data-tint={(c.client.charCodeAt(0) + c.client.length) % 5}>
                {c.client.replace(/([a-z])([A-Z])/g, '$1 $2').split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}
              </span>
              <span>{c.name}<small>{c.client}</small></span>
            </button></td>
            <td><Status c={c} stats={stats} compact /></td>
            <td>{dateLabel(c.start)} – {dateLabel(c.end)}<small>{c.size.replace('x', ' × ')} · {usd(c.cpm)} CPM</small></td>
            <td><Delivery c={c} stats={stats} /></td>
            <td>{number(stats.clicks)}</td><td>{stats.impressions ? percent(stats.ctr) : '—'}</td>
            <td>{usd(stats.spend)}<small>of {usd(stats.budget)}</small></td>
            <td><button className={s.profitLink} data-loss={profit < 0} aria-label={'Profit and bidders for ' + c.name}
              onClick={e => { e.stopPropagation(); open(c, true); }}>
              {profit == null ? 'Estimate' : usd(profit)}
            </button></td>
            <td><button className={s.icon} aria-label={'Share report for ' + c.name} title="Share report"
              onClick={e => { e.stopPropagation(); share(c); }}><LuLink2 /></button><LuChevronRight /></td>
          </tr>)}</tbody>
        </table>
      </div>
      {!matches.length && <p className={s.empty}>{items.length ? 'No campaigns match this search.' : 'Create your first campaign to start tracking results.'}</p>}
    </section>
  </>;
}

export default function Campaigns() {
  const router = useRouter();
  const id = router.query.id;
  const [items, setItems] = useState(null);
  const [campaign, setCampaign] = useState(null);
  const [samples, setSamples] = useState({});
  const [modal, setModal] = useState('');
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!router.isReady) return;
    let alive = true;
    setError('');
    setModal('');
    request(id ? 'get' : 'list', { id }).then(data => {
      if (alive) id ? setCampaign(data) : setItems(data);
    }).catch(err => { if (alive) setError(err.message); });
    return () => { alive = false; };
  }, [id, router.isReady, refresh]);

  const close = () => { setModal(''); setError(''); };
  const open = (c, profit) => router.push('/campaigns?id=' + c._id + (profit ? '&view=profit' : ''));
  const showProfit = router.query.view === 'profit';
  useEffect(() => {
    if (!router.isReady || demo) return;
    let active = true;
    const load = () => request('bidders').then(data => {
      if (active) setSamples(data);
    }).catch(() => {});
    if (!id || showProfit) load();
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (!id || showProfit) load();
      if (id) request('get', { id }).then(data => {
        if (active) setCampaign(current => current?._id === id && current.__v === data.__v ? data : current);
      }).catch(() => {});
    }, 60000);
    return () => { active = false; clearInterval(timer); };
  }, [router.isReady, id, showProfit]);
  const share = async c => {
    try { setCampaign(await request('get', { id: c._id })); setModal('share'); }
    catch (err) { setError(err.message); }
  };
  async function act(action, args = {}) {
    setError('');
    try {
      const data = await request(action, { id: campaign?._id, version: campaign?.__v, ...args });
      if (action !== 'show') setCampaign(data);
      return data;
    } catch (err) {
      setError(err.message);
      setModal('');
    }
  }
  const detail = id && campaign?._id === id;
  const stats = detail && summary(campaign);
  return <Shell>
    {error && <p role="alert" className={s.error}>{error} <button onClick={() => setRefresh(refresh + 1)}>Retry</button></p>}
    {!id && items ? <CampaignList items={items} samples={samples} create={() => setModal('create')} open={open} share={share} inventory={() => setModal('inventory')} />
      : detail ? <>
        <button className={s.back} onClick={() => { setItems(null); router.push('/campaigns'); }}><LuArrowLeft />All campaigns</button>
        <div className={s.heading}>
          <div>
            <h1>{campaign.name}</h1>
            <p>{campaign.client} · {dateLabel(campaign.start, true)} – {dateLabel(campaign.end, true)}</p>
          </div>
          <div className={s.actions}>
            <button className={s.secondary} onClick={() => setModal('edit')}><LuPencil />Edit</button>
            <button className={s.primary} onClick={() => setModal('share')}><LuShare2 />Share report</button>
          </div>
        </div>
        <div className={s.tools}>
          <Status c={campaign} stats={stats} />
          {!['Completed', 'Ended'].includes(stats.status) && <button onClick={() => act(campaign.paused ? 'resume' : 'pause')}>
            {campaign.paused ? <><LuPlay />{automaticDelivery(campaign.delivery) ? 'Activate' : 'Resume'}</> : <><LuPause />Pause</>}
          </button>}
          {automaticDelivery(campaign.delivery) && <small>{deliveryLabels[campaign.delivery]} · {campaign.allowedCountries?.includes('*') ? 'Worldwide' : campaign.allowedCountries?.join(', ')}</small>}
          {campaign.size === '728x90' && <button onClick={() => setModal('inventory')}>Unfilled inventory</button>}
          {campaign.delivery === 'manual' && campaign.start <= dateKey(Date.now()) && <button onClick={() => setModal('record')}><LuChartColumn />Update stats</button>}
          {demo && campaign.delivery === 'manual' && <button onClick={() => setModal('test')}><LuArrowUpRight />Test delivery</button>}
        </div>
        <div className={s.views}>
          <button aria-pressed={!showProfit} onClick={() => open(campaign)}>Performance</button>
          <button aria-pressed={showProfit} onClick={() => open(campaign, true)}>Profit &amp; bidders</button>
        </div>
        {showProfit ? <CampaignProfit key={campaign._id + campaign.size + campaign.delivery} c={campaign} stats={stats} live={samples[campaign.size]} saved={setCampaign} />
          : <>
            {campaign.delivery === 'measure' && campaign.size === '728x90' && <LiveInventory campaign={campaign} />}
            <CampaignStats c={campaign} />
          </>}
      </> : !error && <p className={s.empty}>Loading campaigns…</p>}
    {(modal === 'create' || modal === 'edit') && <Editor close={close} campaign={modal === 'edit' ? campaign : null}
      submit={async input => {
        const c = await request(modal, { id, input, version: campaign?.__v });
        close();
        setItems(null);
        setCampaign(c);
        if (!id) open(c);
      }} />}
    {modal === 'share' && <Share c={campaign} close={close} act={act} />}
    {modal === 'inventory' && <BannerInventory campaign={detail ? campaign : null} close={() => { close(); setRefresh(refresh + 1); }} />}
    {modal === 'test' && <BannerTest c={campaign} close={close} act={act} />}
    {modal === 'record' && <RecordDay c={campaign} close={close} submit={async row => {
      setCampaign(await request('record', { id, version: campaign.__v, row }));
      close();
    }} />}
  </Shell>;
}
