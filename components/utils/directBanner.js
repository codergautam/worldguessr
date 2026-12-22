import { fitBanner, sendDelivery } from './bannerDelivery';
import { usdCpm } from './adRevenue';
import { sweepVideoUnits } from './playwire';
import { isHostedUrl } from '../../shared/campaigns';

// Share one lookup across mounts. A slow or unavailable API must never block RAMP.
let lookup, expires = 0;
export function campaignModes() {
  if (Date.now() >= expires) {
    expires = Date.now() + 30000;
    lookup = sendDelivery('modes').catch(() => null);
  }
  return lookup;
}

// PageOS has finished header bidding at pw-ad-loaded. Google hasn't bid yet.
// Reject ambiguous prices instead of treating them as zero.
export function headerPrice(ramp, id, started) {
  const bids = window.__pwpbjs__?.getHighestCpmBids?.(id);
  if (!Array.isArray(bids) || !Array.isArray(ramp.settings.amazonSlots)) return;
  let best = 0;
  for (const bid of bids) {
    const price = usdCpm(bid);
    if (!price || bid.currency !== 'USD' || bid.adUnitCode !== id
        || !(bid.requestTimestamp >= started && bid.requestTimestamp <= Date.now())) return;
    best = Math.max(best, price);
  }
  const amazon = ramp.settings.amazonSlots.find(slot => slot.slotID === id)?.bidResponse;
  if (amazon?.amzniid || amazon?.amznbid) {
    const price = Number(amazon.amznbid);
    if (!amazon.hasBid || !Number.isFinite(price) || price <= 0) return;
    best = Math.max(best, price);
  }
  return best || undefined;
}

// Only compete on a fresh declaration. Once RAMP renders, it owns that slot
// and every refresh. Never replace a paid iframe or request a manual refresh.
export function startDirect({ container, host, ramp, size, eligible, makeUnit, normal,
  modes = campaignModes, send = sendDelivery }) {
  let dispose;
  function cycle() {
    let done = false, released = false, unit, pubads, deadline, sampling, started;
    const current = () => !done && container.isConnected && (!unit ||
      (ramp.settings.slots[unit.id] === unit && container.contains(unit.element)));
    const occupied = () => container.querySelector('iframe, img, video, canvas, object, embed, a[href]');
    function clearCreative() {
      clearTimeout(deadline);
      clearInterval(sampling);
      host.replaceChildren();
      document.removeEventListener('visibilitychange', reset);
    }
    function cleanup() {
      done = true;
      clearCreative();
      window.removeEventListener('pw-ad-loaded', loaded);
      pubads?.removeEventListener?.('slotRequested', requested);
    }
    dispose = cleanup;
    function fallback() {
      if (done || released) return;
      if (unit && (unit.gamSkipped || occupied())) {
        released = true;
        clearCreative();
        return;
      }
      cleanup();
      if (container.isConnected) normal();
    }
    function release() {
      if (done || released) return;
      clearCreative();
      released = true;
      // PageOS keeps this unit deferred on automatic refresh, too.
      render();
    }
    function requested({ slot }) {
      if (slot !== unit.slot || released) return;
      // The SDK can bypass deferred rendering. Never declare over its ad.
      released = true;
      clearCreative();
    }
    function render() {
      if (!current()) return;
      try { ramp.renderDeferredAd(unit.id); }
      catch { released = false; fallback(); }
    }
    const retry = () => { cleanup(); cycle(); };
    let visibleSince;
    function reset() { visibleSince = undefined; }
    async function show(mode, bid) {
      const fail = mode === 'outbid' ? release : fallback;
      clearTimeout(deadline);
      deadline = setTimeout(fail, 1200);
      const ad = await send('direct', { mode, size, bid });
      if (!current() || released) return;
      if (!ad?.token || !ad.image || !ad.destination || !eligible() || document.hidden) return fail();
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = ad.image;
      await img.decode();
      if (!current() || released) return;
      if (document.hidden || !eligible() || img.naturalWidth + 'x' + img.naturalHeight !== (ad.creativeSize || size) || occupied()) return fail();
      const link = document.createElement('a');
      const fitted = fitBanner(link, img, size, ad.creativeSize);
      if (!fitted) return fail();
      link.target = isHostedUrl(ad.image) ? '_top' : '_blank';
      link.rel = 'sponsored noopener noreferrer';
      link.style.display = img.style.display = 'block';
      img.alt = 'Advertisement · ' + ad.client;
      link.append(img);
      host.append(link);
      const token = ad.token;
      clearTimeout(deadline);
      deadline = setTimeout(retry, 30000);
      document.addEventListener('visibilitychange', reset);
      const start = performance.now();
      let last = start;
      sampling = setInterval(async () => {
        const now = performance.now();
        if (!current() || !eligible() || now - start > 10000) return fail();
        const { left, top, width, height } = img.getBoundingClientRect();
        if (document.hidden || now - last > 500 || width < fitted.width - 1 || height < fitted.height - 1
            || img.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false
            || ![.25, .75].every(x => [.25, .75].every(y =>
              host.parentElement.contains(document.elementFromPoint(left + width * x, top + height * y))))) reset();
        else visibleSince ??= now;
        last = now;
        if (!(now - visibleSince >= 1000)) return;
        clearInterval(sampling);
        const view = await send('view', { token }).catch(() => null);
        if (!current() || released) return;
        if (!view?.ok) return fail();
        link.href = ad.destination;
        link.style.pointerEvents = 'auto';
        link.onclick = () => send('click', { token }).catch(() => {});
        link.onauxclick = e => { if (e.button === 1) link.onclick(); };
      }, 200);
    }
    function loaded({ detail }) {
      if (detail?.slot !== unit.id || !current()) return;
      if (released) return render();
      if (!started || !detail.hbFilled || document.hidden || !eligible() || ramp.settings.roadblockActive) return release();
      try {
        const bid = headerPrice(ramp, unit.id, started);
        started = null;
        if (!bid) return release();
        show('outbid', bid).catch(release);
      } catch { release(); }
    }
    async function run() {
      deadline = setTimeout(fallback, 250);
      const mode = (await modes())?.[size];
      if (!current()) return;
      if (!eligible() || document.hidden || !['outbid', 'sweep'].includes(mode) || ramp.settings?.roadblockActive) return fallback();
      const deferred = mode === 'outbid';
      if (deferred && (!ramp.requestAd || !ramp.renderDeferredAd || !ramp.addUnits)) return fallback();
      clearTimeout(deadline);
      deadline = setTimeout(fallback, 6000);
      // Use the SPA lifecycle to retire the previous layout. spaAds with a
      // nonempty list would immediately display the unit before requestAd.
      await ramp.spaAds({ ads: [], countPageview: false });
      if (!current()) return;
      sweepVideoUnits();
      if (!deferred) return show('sweep');
      const spec = makeUnit();
      await ramp.addUnits([spec]);
      if (!current()) return;
      unit = Object.values(ramp.settings.slots).find(u => u.type === spec.type && container.contains(u.element));
      if (!unit || ramp.settings.slots[unit.id] !== unit) return fallback();
      pubads = window.googletag.pubads();
      pubads.addEventListener('slotRequested', requested);
      window.addEventListener('pw-ad-loaded', loaded);
      started = Date.now();
      ramp.requestAd(unit.type);
      sweepVideoUnits();
    }
    run().catch(fallback);
  }
  cycle();
  return () => dispose();
}
