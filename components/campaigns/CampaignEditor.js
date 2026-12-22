import { useEffect, useRef, useState } from 'react';
import NextImage from 'next/image';
import { LuArrowUpRight, LuCheck, LuCopy, LuImagePlus, LuLink2, LuX } from 'react-icons/lu';
import { sizes, dateKey, daysBetween, offsetDay, summary, isHostedUrl, otherWideSize } from '@/shared/campaigns';
import { automaticDelivery, deliveryLabels } from '@/shared/bannerDelivery';
import { demo, number, usd } from './CampaignStats';
import s from './campaigns.module.css';

const Image = NextImage.default || NextImage;

export function Dialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className={s.dialog} ref={ref} aria-label={title} onCancel={close}>
    <div className={s.line}><h2>{title}</h2><button className={s.icon} aria-label="Close" onClick={close}><LuX /></button></div>
    {children}
  </dialog>;
}

function HostedPreview({ image, destination, size }) {
  const [width, height] = size.split('x').map(Number);
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  if (error) return <p className={s.full + ' ' + s.error} role="alert">{error}</p>;
  if (!show) return <div className={s.full + ' ' + s.line}>
    <small>Preview requests the image from the advertiser.</small>
    <button type="button" className={s.secondary} onClick={() => setShow(true)}>Preview</button>
  </div>;
  return <a className={s.full} target="_top" href={destination} rel="sponsored noreferrer">
    <Image unoptimized loading="eager" src={image} width={width} height={height} alt="Banner preview" referrerPolicy="no-referrer"
      style={{ maxWidth: '100%', height: 'auto', border: 0 }}
      ref={img => {
        // Site error tracking can stop resource errors before onError fires.
        img?.decode?.().catch(() => { if (img.isConnected) setError('Could not load the hosted banner.'); });
      }}
      onLoad={({ currentTarget: img }) => {
        if (img.naturalWidth !== width || img.naturalHeight !== height) setError(`The hosted banner must be ${width} × ${height}.`);
      }} />
  </a>;
}

export function Editor({ campaign, close, submit }) {
  const start = dateKey(Date.now());
  const [hosted, setHosted] = useState(() => !campaign?.image?.startsWith('data:'));
  const [urls, setUrls] = useState(() => isHostedUrl(campaign?.image) ? { [campaign.size]: campaign.image } : {});
  const [uploads, setUploads] = useState(() => campaign?.image?.startsWith('data:') ? { [campaign.size]: campaign.image } : {});
  const [input, setInput] = useState(() => {
    const defaults = { name: '', client: '', size: sizes[0], start, end: offsetDay(start, 29), cap: '', cpm: '', destination: '', delivery: 'manual' };
    return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, campaign?.[key] ?? value]));
  });
  const field = key => ({ value: input[key], onChange: e => setInput({ ...input, [key]: e.target.value }) });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [regions, setRegions] = useState(() => campaign?.allowedCountries?.join(', ') || '');
  const automatic = automaticDelivery(input.delivery);
  const recorded = !!campaign?.days.length;
  const manualHistory = recorded && campaign.delivery === 'manual';
  const needs728 = recorded && campaign.size !== '728x90';
  const fixedSize = ['measure', 'backfill'].includes(input.delivery);
  const size = fixedSize ? '728x90' : input.size;
  const otherSize = otherWideSize(size);
  const [scaleWide, setScaleWide] = useState(campaign?.scaleWide === true);
  const image = (hosted ? urls : uploads)[size] || '';
  const needsDestination = automatic || (hosted && !!image);
  const duration = daysBetween(input.start, input.end) + 1;
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try { await submit({
      ...input, size, image, cap: Number(input.cap), cpm: Number(input.cpm),
      scaleWide: !!otherSize && scaleWide,
      allowedCountries: automatic ? regions.trim().toUpperCase().split(/[,\s]+/).filter(Boolean) : undefined,
      allAges: automatic && event.currentTarget.elements.allAges.checked
    }); }
    catch (err) { setError(err.message); setBusy(false); }
  }
  function upload(event) {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    if (file.size > 1000000) return setError('Choose an image under 1 MB.');
    const reader = new FileReader();
    reader.onload = () => { setUploads(prev => ({ ...prev, [size]: reader.result })); setError(''); };
    reader.readAsDataURL(file);
  }
  return <Dialog title={campaign ? 'Edit campaign' : 'New campaign'} close={close}>
    <form onSubmit={save}>
      <div className={s.grid}>
        <label>Campaign name<input autoFocus required maxLength="100" placeholder="e.g. Summer launch" {...field('name')} /></label>
        <label>Client<input required maxLength="100" placeholder="Company name" {...field('client')} /></label>
        <label>Start date<input required type="date" {...field('start')} /></label>
        <label>End date<input required type="date" min={input.start} max={input.start ? offsetDay(input.start, 365) : undefined} {...field('end')} /></label>
        <label>Impression goal<input required type="number" min="1" max="10000000000" placeholder="5000000" {...field('cap')} /></label>
        <label>CPM (USD)<input required type="number" min="0.01" step="0.01" max="100000" disabled={recorded} placeholder="1.50" {...field('cpm')} /></label>
        <div className={s.estimate + ' ' + s.full}>
          <div>Budget <b>{usd(input.cap * input.cpm / 1000)}</b></div>
          <div>{duration > 0 && `${duration} days · ${number(Math.round(input.cap / duration))} views/day`}</div>
        </div>
        <label>Delivery<select value={input.delivery} disabled={manualHistory}
          onChange={e => { setError(''); setInput({ ...input, delivery: e.target.value }); }}>
          <option value="manual" disabled={recorded && !manualHistory}>Manual reporting</option>
          <option value="measure" disabled={needs728}>Measure only</option>
          {Object.entries(deliveryLabels).map(([mode, label]) => <option key={mode} value={mode} disabled={needs728 && mode === 'backfill'}>{label}</option>)}
        </select></label>
        <label>Banner size<select value={size} onChange={field('size').onChange} disabled={fixedSize || (recorded && !manualHistory)}>{sizes.map(size => <option key={size} value={size}>{size.replace('x', ' × ')}</option>)}</select></label>
        {automatic && otherSize && <label className={s.full + ' ' + s.approval}>
          <input type="checkbox" name="scaleWide" checked={scaleWide} onChange={e => setScaleWide(e.target.checked)} />
          Also scale to fit {otherSize.replace('x', ' × ')} slots
        </label>}
        {recorded && <small className={s.full}>{manualHistory
          ? 'Campaigns with manual totals must stay in Manual reporting.'
          : 'Changing delivery keeps past stats, CPM and banner size.'}</small>}
        {input.delivery === 'measure' && <p className={s.full}>Measure available 728 × 90 inventory without showing an ad or charging the client.</p>}
        <div className={s.full + ' ' + s.tabs} role="group" aria-label="Banner source">
          <button type="button" aria-pressed={hosted} onClick={() => { setHosted(true); setError(''); }}>Hosted URL</button>
          <button type="button" aria-pressed={!hosted} onClick={() => { setHosted(false); setError(''); }}>Upload</button>
        </div>
        {hosted ? <label className={s.full}>Hosted image URL {!automatic && <small>Optional</small>}
          <input type="url" required={automatic} placeholder="https://" value={image} onChange={e => setUrls({ ...urls, [size]: e.target.value })} />
        </label> : image ? <div className={s.full + ' ' + s.line}>
          <div role="img" aria-label="Banner preview" className={s.thumb} style={{ backgroundImage: `url("${image}")` }} />
          <button type="button" className={s.secondary} onClick={() => setUploads({ ...uploads, [size]: '' })}>Remove</button>
        </div> : <label className={s.upload + ' ' + s.full}><LuImagePlus />Upload banner
          <small>{automatic ? 'Required' : 'Optional'} · {size} · PNG, JPEG or WebP</small>
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={upload} />
        </label>}
        {(input.delivery !== 'measure' || needsDestination) && <label className={s.full}>Destination {!needsDestination && <small>Optional</small>}
          <input required={needsDestination} type="url" placeholder="https://" {...field('destination')} /></label>}
        {hosted && isHostedUrl(image) && isHostedUrl(input.destination) &&
          <HostedPreview key={size + ' ' + image + ' ' + input.destination} size={size} image={image} destination={input.destination} />}
        {automatic && <>
          <label className={s.full}>Approved countries
            <input required value={regions} onChange={e => setRegions(e.target.value)} placeholder="Two-letter codes, separated by commas" />
            <small>Use * only for worldwide approval. Country lists exclude unknown locations.</small>
          </label>
          <label className={s.full + ' ' + s.approval}><input type="checkbox" required name="allAges" />
            Approved for a general audience in the selected countries.</label>
          <small className={s.full}>Saves paused. {input.delivery === 'sweep'
            ? 'Replaces Playwire on matching game and home banners after play starts. Pacing and limits still apply.'
            : input.delivery === 'outbid'
              ? (size === '728x90' || (otherSize && scaleWide) ? 'Fills empty game slots first. ' : '') +
                'Beats lower Playwire bids only when behind today’s pace (UTC). Google’s final price is hidden, so revenue can fall.'
              : 'Activate after review to serve only on empty Playwire slots.'}</small>
        </>}
      </div>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}>
        <button type="button" onClick={close} className={s.secondary}>Cancel</button>
        <button disabled={busy || (automatic && !image)} className={s.primary}>{automatic ? 'Save paused' : campaign ? 'Save changes' : 'Create campaign'}</button>
      </div>
    </form>
  </Dialog>;
}

export function Share({ c, close, act }) {
  const url = c.reportKey ? location.origin + '/campaign-report#' + c.reportKey : '';
  const [copied, setCopied] = useState(false);
  const link = useRef(null);
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); }
    catch { link.current.select(); }
  }
  return <Dialog title="Share report" close={close}>
    <h3>{c.name}</h3>
    <p>Anyone with the link can view this campaign’s stats. They cannot make changes or see other campaigns.</p>
    {demo && <p className={s.note}>Local preview only. This link works on this Mac and contains simulated data.</p>}
    {url ? <>
      <div className={s.line}><input ref={link} readOnly value={url} aria-label="Client report link" onFocus={e => e.target.select()} />
        <button className={s.primary} onClick={copy}>{copied ? <LuCheck /> : <LuCopy />}{copied ? 'Copied' : 'Copy link'}</button>
      </div>
      <div className={s.line}>
        <button className={s.danger} onClick={() => { setCopied(false); act('revoke'); }}>Revoke link</button>
        <a href={url} target="_blank" rel="noreferrer">Open report <LuArrowUpRight /></a>
      </div>
    </> : <div className={s.actions}><button className={s.primary} onClick={() => act('share')}><LuLink2 />Create link</button></div>}
  </Dialog>;
}

export function RecordDay({ c, close, submit }) {
  const today = dateKey(Date.now());
  const last = c.end < today ? c.end : today;
  const [date, setDate] = useState(last);
  const [error, setError] = useState('');
  const day = c.days.find(row => row.date === date);
  async function save(e) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    try { await submit({ date, impressions: Number(values.get('impressions')), clicks: Number(values.get('clicks')) }); }
    catch (err) { setError(err.message); }
  }
  return <Dialog title="Update daily stats" close={close}>
    <p>Enter totals for one day. Saving replaces that day’s figures in the client report.</p>
    <form onSubmit={save}>
      <label>Date (UTC)<input type="date" min={c.start} max={last} value={date} onChange={e => setDate(e.target.value)} required /></label>
      <div key={date} className={s.grid}>
        <label>Impressions<input type="number" name="impressions" min="0" max={c.cap} required defaultValue={day?.impressions} /></label>
        <label>Clicks<input type="number" name="clicks" min="0" required defaultValue={day?.clicks} /></label>
      </div>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}><button className={s.primary}>Save totals</button></div>
    </form>
  </Dialog>;
}

export function BannerTest({ c, close, act }) {
  const ref = useRef(null);
  const [token, setToken] = useState(null);
  const [status, setStatus] = useState('Ready');
  const stats = summary(c);
  const room = Math.max(0, stats.target - stats.impressions);
  const canShow = room > 0 && stats.status === 'Active';
  useEffect(() => {
    if (!token || status !== 'Showing') return;
    let timer, visible = false;
    const check = () => {
      clearTimeout(timer);
      if (visible && !document.hidden) timer = setTimeout(async () => {
        if (await act('impression', { token })) setStatus('View counted');
      }, 1000);
    };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.intersectionRatio >= 0.5; check(); }, { threshold: 0.5 });
    observer.observe(ref.current);
    document.addEventListener('visibilitychange', check);
    return () => { clearTimeout(timer); observer.disconnect(); document.removeEventListener('visibilitychange', check); };
  }, [act, status, token]);

  const [width, height] = c.size.split('x');
  return <Dialog title="Test delivery" close={close}>
    <p>{stats.status === 'Active' ? `${number(room)} impressions available today.` : `Campaign is ${stats.status.toLowerCase()}.`} This test updates simulated stats only.</p>
    <button className={s.banner} ref={ref} disabled={status !== 'View counted'}
      style={{ width: Number(width), aspectRatio: width + '/' + height, backgroundImage: c.image ? `url("${c.image}")` : undefined }}
      onClick={async () => { if (await act('click', { token })) setStatus('Click counted'); }}>
      {!c.image && 'WorldGuessr · ' + c.size}
    </button>
    <p role="status">{status === 'Showing' ? 'Keep half the banner visible for one second.' : status === 'View counted' ? 'View counted. Click the banner to test.' : status}</p>
    <div className={s.actions}>
      <button className={s.secondary} disabled={!canShow || status === 'Showing'} onClick={async () => {
        if (await act('fill')) setStatus('Daily target reached');
      }}>Fill to target</button>
      <button className={s.primary} disabled={!canShow || status === 'Showing'} onClick={async () => {
        const data = await act('show');
        if (data) { setToken(data.token); setStatus('Showing'); }
      }}>Test impression</button>
    </div>
  </Dialog>;
}
