import { fitBanner, sendDelivery } from './bannerDelivery';
import { AUCTION_MAX_AGE_MS, usdCpm } from './adRevenue';
import { sweepVideoUnits } from './playwire';
import { traceOutbid } from './outbidDiagnostics';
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

// APS uses "2" with an empty impression ID for no bid. It can repeat across auctions.
const emptyAps = bid => bid?.amznbid === '2' && bid.amzniid === '' && !bid.hasBid;

// PageOS has finished header bidding at pw-ad-loaded. Google hasn't bid yet.
// Reject ambiguous prices instead of treating them as zero.
export function headerPrice(ramp, id, started, report) {
  const reject = reason => { report?.(reason); };
  const bids = window.__pwpbjs__?.getHighestCpmBids?.(id);
  if (!Array.isArray(bids)) return reject('prebidMissing');
  if (!Array.isArray(ramp.settings.amazonSlots)) return reject('amazonMissing');
  const now = Date.now();
  let best = 0;
  for (const bid of bids) {
    const price = usdCpm(bid);
    if (!bid?.currency) return reject('currencyMissing');
    if (bid.currency !== 'USD') return reject('nonUsd');
    if (!price) return reject('invalidPrice');
    if (bid.adUnitCode !== id) return reject('wrongUnit');
    if (!(bid.requestTimestamp >= Math.max(started, now - AUCTION_MAX_AGE_MS))) {
      return reject(bid.requestTimestamp == null ? 'timestampMissing' : 'stalePrebid');
    }
    if (!(bid.requestTimestamp <= now)) return reject('futurePrebid');
    best = Math.max(best, price);
  }
  const amazon = amazonQuote(ramp, id);
  if (emptyAps(amazon)) {
    report?.(best ? 'emptyApsWithPrebid' : 'emptyApsOnly');
    return best || undefined;
  }
  if (amazon?.amzniid || amazon?.amznbid) {
    const price = Number(amazon.amznbid);
    if (!amazon.hasBid || !Number.isFinite(price) || price <= 0) return reject('opaqueAmazon');
    best = Math.max(best, price);
  }
  return best || reject('noPrice');
}

// PageOS defers both the initial auction and its own automatic refreshes.
// Release each losing auction once, without requesting a manual refresh.
export function startDirect({ container, host, ramp, size, eligible, makeUnit, normal,
  modes = campaignModes, send = sendDelivery, rotation, diagnose = traceOutbid }) {
  let dispose;
  function cycle() {
    let done = false, released = false, unit, pubads, deadline, sampling, started, round, creative, lastAmazon;
    let phase = 'initial', stage = 'modeFailed';
    const trace = reason => {
      try { diagnose(size, phase, reason); } catch {}
    };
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
      if (!released) trace('bypass');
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
      const report = mode === 'outbid' ? trace : () => {};
      const valid = () => current() && !released && auction === round && auction === currentRound() && refreshes === unit?.refreshes;
      const fail = (reason = 'handoffFailed') => {
        if (!valid()) return;
        report(reason);
        mode === 'outbid' ? release() : fallback();
      };
      clearTimeout(deadline);
      deadline = setTimeout(() => fail('decisionTimeout'), DECISION_MS);
      report('submitted');
      const ad = await send('direct', { mode, size, bid });
      if (!valid()) return;
      if (!ad?.token || !ad.image || !ad.destination) return fail('noOffer');
      report('offered');
      if (!eligible() || document.hidden) return fail();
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
      report('displayed');
      const token = ad.token;
      clearTimeout(deadline);
      deadline = setTimeout(retry, 30000);
      document.addEventListener('visibilitychange', reset);
      const start = performance.now();
      let last = start;
      sampling = setInterval(async () => {
        const now = performance.now();
        if (!valid()) return clearCreative();
        if (!eligible() || now - start > 10000) return fail('notViewable');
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
        if (!view?.ok) return fail('viewRejected');
        report('counted');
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
        trace('roundMissing');
        released = false;
        return release();
      }
      if (round === auction) return trace('duplicate');
      if (round != null) phase = 'refresh';
      clearCreative();
      reset();
      round = auction;
      released = false;
      const since = Math.max(started, unit.lastRenderedTime || 0);
      started = Date.now() + 1; // Exclude bids stamped in the just-completed auction.
      const skip = reason => {
        trace(reason);
        release();
      };
      try {
        // Amazon may leave the prior quote attached after a no-bid.
        const amazon = amazonQuote(ramp, unit.id);
        const quote = amazon?.amzniid || (amazon?.amznbid && amazon);
        const stale = quote && quote === lastAmazon;
        lastAmazon = quote;
        if (stale && !emptyAps(amazon)) return skip('staleAmazon');
        if (stale) trace('repeatedEmptyAps');
        if (!detail.hbFilled) return skip(detail.hbFilled == null ? 'flagMissing' : 'noHeaderFill');
        if (document.hidden) return skip('hidden');
        if (!eligible()) return skip('ineligible');
        if (ramp.settings.roadblockActive) return skip('roadblock');
        let blocked = 'clockRunning';
        const remaining = rotation?.remaining?.(unit, (reason, ...details) => {
          blocked = reason;
          details.forEach(trace);
        });
        if (remaining > DECISION_MS + HANDOFF_MS) return skip(blocked);
        const bid = headerPrice(ramp, unit.id, since, trace);
        if (!bid) return release();
        show('outbid', bid).catch(() => { if (auction === round && auction === currentRound() && !released) skip('offerFailed'); });
      } catch { skip('readFailed'); }
    }
    async function run() {
      deadline = setTimeout(() => { trace('modeTimeout'); fallback(); }, 250);
      const available = await modes();
      if (!current()) return;
      if (!available) trace('modeFailed');
      const mode = available?.[size];
      const deferred = mode === 'outbid';
      if (deferred) {
        trace('selected');
        if (document.hidden) trace('hidden');
        else if (ramp.settings?.roadblockActive) trace('roadblock');
      }
      if ((!deferred && (mode !== 'sweep' || !eligible())) || document.hidden || ramp.settings?.roadblockActive) return fallback();
      if (deferred && (!ramp.requestAd || !ramp.renderDeferredAd || !ramp.addUnits)) {
        trace('sdkMissing');
        return fallback();
      }
      clearTimeout(deadline);
      stage = deferred ? 'spaFailed' : null;
      deadline = setTimeout(() => {
        if (deferred) trace(unit ? 'eventTimeout' : 'setupTimeout');
        fallback();
      }, 6000);
      // Use the SPA lifecycle to retire the previous layout. spaAds with a
      // nonempty list would immediately display the unit before requestAd.
      await ramp.spaAds({ ads: [], countPageview: false });
      if (!current()) return;
      sweepVideoUnits();
      if (!deferred) return show('sweep');
      stage = 'addUnitsFailed';
      const spec = makeUnit();
      await ramp.addUnits([spec]);
      if (!current()) return;
      unit = Object.values(ramp.settings.slots).find(u => u.type === spec.type && container.contains(u.element));
      if (!unit || ramp.settings.slots[unit.id] !== unit) {
        trace('unitMissing');
        return fallback();
      }
      stage = 'requestFailed';
      pubads = window.googletag.pubads();
      pubads.addEventListener('slotRequested', requested);
      window.addEventListener('pw-ad-loaded', loaded);
      started = Date.now();
      trace('requested');
      ramp.requestAd(unit.type);
      sweepVideoUnits();
    }
    run().catch(() => {
      if (!done && stage) trace(stage);
      fallback();
    });
  }
  cycle();
  return () => dispose();
}
