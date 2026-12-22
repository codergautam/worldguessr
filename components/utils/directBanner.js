import { fitBanner, sendDelivery } from './bannerDelivery';
import { AUCTION_MAX_AGE_MS, usdCpm } from './adRevenue';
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

const DECISION_MS = 1200;
const HANDOFF_MS = 2000;
const amazonQuote = (ramp, id) => ramp.settings.amazonSlots?.find(slot => slot.slotID === id)?.bidResponse;

// PageOS has finished header bidding at pw-ad-loaded. Google hasn't bid yet.
// Reject ambiguous prices instead of treating them as zero.
export function headerPrice(ramp, id, started) {
  const bids = window.__pwpbjs__?.getHighestCpmBids?.(id);
  if (!Array.isArray(bids) || !Array.isArray(ramp.settings.amazonSlots)) return;
  const now = Date.now();
  let best = 0;
  for (const bid of bids) {
    const price = usdCpm(bid);
    if (!price || bid.currency !== 'USD' || bid.adUnitCode !== id
        || !(bid.requestTimestamp >= Math.max(started, now - AUCTION_MAX_AGE_MS) && bid.requestTimestamp <= now)) return;
    best = Math.max(best, price);
  }
  const amazon = amazonQuote(ramp, id);
  if (amazon?.amzniid || amazon?.amznbid) {
    const price = Number(amazon.amznbid);
    if (!amazon.hasBid || !Number.isFinite(price) || price <= 0) return;
    best = Math.max(best, price);
  }
  return best || undefined;
}

// PageOS defers both the initial auction and its own automatic refreshes.
// Release each losing auction once, without requesting a manual refresh.
export function startDirect({ container, host, ramp, size, eligible, makeUnit, normal,
  modes = campaignModes, send = sendDelivery, rotation }) {
  let dispose;
  function cycle() {
    let done = false, released = false, unit, pubads, deadline, sampling, started, round, creative, lastAmazon;
    // PageOS replaces this callback even on retries that reuse the refresh count.
    const currentRound = () => unit?.__renderDeferredSlot ?? unit?.refreshes;
    const current = () => !done && container.isConnected && (!unit ||
      (ramp.settings.slots[unit.id] === unit && container.contains(unit.element)));
    const occupied = () => container.querySelector('iframe, img, video, canvas, object, embed, a[href]');
    function clearCreative() {
      clearTimeout(deadline);
      clearInterval(sampling);
      creative?.remove();
      creative = null;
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
      if (slot !== unit.slot) return;
      // The SDK can bypass deferred rendering. Never declare over its ad.
      round = currentRound();
      released = true;
      clearCreative();
    }
    function render() {
      if (!current()) return;
      try { ramp.renderDeferredAd(unit.id); }
      catch { released = false; fallback(); }
    }
    const retry = () => {
      const restart = current();
      cleanup();
      if (restart) cycle();
    };
    let visibleSince;
    function reset() { visibleSince = undefined; }
    async function show(mode, bid) {
      const auction = round, refreshes = unit?.refreshes;
      const valid = () => current() && !released && auction === round && auction === currentRound() && refreshes === unit?.refreshes;
      const fail = () => {
        if (valid()) mode === 'outbid' ? release() : fallback();
      };
      clearTimeout(deadline);
      deadline = setTimeout(fail, DECISION_MS);
      const ad = await send('direct', { mode, size, bid });
      if (!valid()) return;
      if (!ad?.token || !ad.image || !ad.destination || !eligible() || document.hidden) return fail();
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = ad.image;
      await img.decode();
      if (!valid()) return;
      if (document.hidden || !eligible() || img.naturalWidth + 'x' + img.naturalHeight !== (ad.creativeSize || size)) return fail();
      const link = document.createElement('a');
      const fitted = fitBanner(link, img, size, ad.creativeSize);
      if (!fitted) return fail();
      link.target = isHostedUrl(ad.image) ? '_top' : '_blank';
      link.rel = 'sponsored noopener noreferrer';
      link.style.display = img.style.display = 'block';
      img.alt = 'Advertisement · ' + ad.client;
      link.append(img);
      // The SDK's refresh clock can start just before the paid iframe loads.
      // Bound the wait and keep the existing ad in place until the handoff.
      if (unit && rotation?.remaining) {
        const remaining = rotation.remaining(unit);
        if (remaining > HANDOFF_MS) return fail();
        if (remaining) {
          clearTimeout(deadline);
          await new Promise(resolve => setTimeout(resolve, remaining + 50));
          if (!valid()) return;
        }
        if (document.hidden || !eligible() || ramp.settings.roadblockActive || !rotation.take(unit)) return fail();
      }
      if (!valid() || occupied()) return fail();
      creative = link;
      host.append(link);
      const token = ad.token;
      clearTimeout(deadline);
      deadline = setTimeout(retry, 30000);
      document.addEventListener('visibilitychange', reset);
      const start = performance.now();
      let last = start;
      sampling = setInterval(async () => {
        const now = performance.now();
        if (!valid()) return clearCreative();
        if (!eligible() || now - start > 10000) return fail();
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
        if (!valid()) return;
        if (!view?.ok) return fail();
        link.href = ad.destination;
        link.style.pointerEvents = 'auto';
        link.onclick = () => send('click', { token }).catch(() => {});
        link.onauxclick = e => { if (e.button === 1) link.onclick(); };
      }, 200);
    }
    function loaded({ detail }) {
      if (detail?.slot !== unit.id || !current()) return;
      const auction = currentRound();
      if (auction == null) {
        released = false;
        return release();
      }
      if (round === auction) return;
      clearCreative();
      reset();
      round = auction;
      released = false;
      const since = Math.max(started, unit.lastRenderedTime || 0);
      started = Date.now() + 1; // Exclude bids stamped in the just-completed auction.
      try {
        // Amazon may leave the prior quote attached after a no-bid.
        const amazon = amazonQuote(ramp, unit.id);
        const quote = amazon?.amzniid || (amazon?.amznbid && amazon);
        const stale = quote && quote === lastAmazon;
        lastAmazon = quote;
        if (stale || !detail.hbFilled || document.hidden || !eligible() || ramp.settings.roadblockActive
            || rotation?.remaining?.(unit) > DECISION_MS + HANDOFF_MS) return release();
        const bid = headerPrice(ramp, unit.id, since);
        if (!bid) return release();
        show('outbid', bid).catch(() => { if (auction === round && auction === currentRound()) release(); });
      } catch { release(); }
    }
    async function run() {
      deadline = setTimeout(fallback, 250);
      const mode = (await modes())?.[size];
      if (!current()) return;
      const deferred = mode === 'outbid';
      if ((!deferred && (mode !== 'sweep' || !eligible())) || document.hidden || ramp.settings?.roadblockActive) return fallback();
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
