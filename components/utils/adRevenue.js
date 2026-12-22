// Estimated Playwire ad revenue into GA4, aggregated.
//
// RAMP has no per-impression revenue callback. What the page can see:
//   - Google Publisher Tag `slotRenderEnded`: one per filled impression.
//   - Prebid (`window.__pwpbjs__`) `bidWon`: the winning header bid's cpm, when
//     a Prebid bid wins the slot. Prebid ties an adUnitCode to a GPT slot by
//     its element id OR its ad unit path, and which one RAMP uses is not
//     known, so a render is matched by both.
// When Google's own demand wins, no bidWon fires and Google's price is not
// visible; it had to beat the best Prebid bid of that auction, so that bid
// is the (floor) estimate.
//
// Per rendered impression, USD = cpm / 1000 * REVENUE_SCALE, where cpm is:
//   (a) the matched Prebid bidWon for that unit           -> prebid_value
//   (b) else the highest Prebid bid of the unit's latest
//       auction (Google won)                              -> estimated_value
//   (c) else 0 (still counted as an impression)
// Per-country calibration happens in reporting, never on the client.
//
// Aggregated, never one event per impression (~59M impressions a month):
// flushed ~60s after the first unsent impression and on tab hide / pagehide
// as one `ad_revenue_estimate` event per slot and creative size seen since
// the last flush (`ad_placement`: the slot's selectorId such as pw-game-ad
// or pw-home-ad; `ad_size`: the rendered size such as 320x50), so revenue
// can be compared per slot and size. Not `ad_impression`: GA4 only processes
// that for app streams or linked AdSense / Ad Manager accounts.
//
// Started only from loadRampScript() (utils/playwire.js) before RAMP loads, so
// it is a no-op on every build that never loads RAMP. It only LISTENS: no
// slot, refresh, passive-mode or pageview call, and every vendor touch is in
// a try/catch so ad code can never break the game.
import sendEvent from './sendEvent';
import getPlatform from './getPlatform';
import { sendDelivery } from './bannerDelivery';

// Multiplier for every estimate (reporting calibration lever).
export const REVENUE_SCALE = 1.0;

const FLUSH_MS = 60 * 1000;
// How long a render waits for its bidWon (Prebid fires it when the creative
// inside the rendered slot calls renderAd, so it usually comes AFTER
// slotRenderEnded), and how long an early bidWon waits for its render. Slot
// refresh is 30s, so a window this size cannot reach the next render.
export const MATCH_MS = 10 * 1000;
// A Prebid bid older than this is not "the auction for this render".
export const AUCTION_MAX_AGE_MS = 60 * 1000;
// GPT / Prebid wait: every 2s for up to 10 minutes. RAMP may load them only
// at the first slot declare, and a new player spends minutes in onboarding,
// which has no slot. A property check, stopped as soon as both are found.
const READY_TRIES = 300;
const READY_RETRY_MS = 2000;

// A bid's cpm in USD, or 0. Prebid converts cpm to the ad server currency
// when its currency module runs; a bid in any other currency is skipped
// rather than summed as dollars.
export function usdCpm(bid) {
  const cpm = Number(bid && bid.cpm);
  if (!Number.isFinite(cpm) || cpm <= 0) return 0;
  if (bid.currency && bid.currency !== 'USD') return 0;
  return cpm;
}

// The highest cpm of the most recent auction among `bids` (one ad unit's
// bids), counting only bids that came after `since` (the unit's previous
// render) and are under AUCTION_MAX_AGE_MS old. 0 when there is none.
// `since` matters: a refresh whose own auction drew no bids must not fall
// back to the previous auction, whose winner was already counted.
export function latestAuctionCpm(bids, now, since = 0) {
  if (!Array.isArray(bids)) return 0;
  const stamp = (b) => Number(b.responseTimestamp || b.requestTimestamp || 0);
  let auctionId = null;
  let latest = -Infinity;
  for (const b of bids) {
    if (!b || !b.auctionId) continue;
    const at = stamp(b);
    if (at <= since || now - at > AUCTION_MAX_AGE_MS) continue;
    if (at >= latest) { latest = at; auctionId = b.auctionId; }
  }
  if (auctionId === null) return 0;
  let best = 0;
  for (const b of bids) {
    if (b && b.auctionId === auctionId) best = Math.max(best, usdCpm(b));
  }
  return best;
}

const round6 = (v) => Math.round(v * 1e6) / 1e6;

// The aggregation, without any browser API (test/adRevenue.test.js).
// send(params) receives the ad_revenue_estimate params.
export function createRevenueTracker({ send, onSample, now = () => Date.now(), scale = REVENUE_SCALE }) {
  let pending = []; // rendered, waiting up to MATCH_MS for a late bidWon
  let earlyWins = []; // bidWon that came before its render
  let totals = new Map(); // "placement|size" -> { placement, size, impressions, prebid, estimated }

  const settle = (imp) => {
    const key = `${imp.placement}|${imp.size}`;
    let g = totals.get(key);
    if (!g) {
      g = { placement: imp.placement, size: imp.size, impressions: 0, prebid: 0, estimated: 0 };
      totals.set(key, g);
    }
    g.impressions += 1;
    if (imp.wonCpm !== null) g.prebid += (imp.wonCpm / 1000) * scale;
    else if (imp.floorCpm > 0) g.estimated += (imp.floorCpm / 1000) * scale;
    if (imp.sampleSize) onSample?.({ size: imp.sampleSize, filled: true, bidder: imp.bidder, cpm: imp.wonCpm });
  };

  return {
    // A filled impression of the slot Prebid may call any of `codes` (its
    // element id and ad unit path; one code is fine); floorCpm = the best
    // Prebid bid of its latest auction (0 when none); placement and size
    // label the event it is reported in.
    render(codes, floorCpm, { placement = 'unknown', size = 'unknown', sampleSize } = {}) {
      const t = now();
      const units = Array.isArray(codes) ? codes : [codes];
      earlyWins = earlyWins.filter((w) => t - w.at <= MATCH_MS);
      const i = earlyWins.findIndex((w) => units.includes(w.unit));
      const win = i >= 0 ? earlyWins.splice(i, 1)[0] : null;
      pending.push({ units, at: t, floorCpm: floorCpm > 0 ? floorCpm : 0, wonCpm: win?.cpm ?? null,
        bidder: win?.bidder, placement, size, sampleSize });
    },
    // A Prebid win of adUnitCode `unit` at `cpm` (USD): goes to the newest
    // unmatched render with that code inside MATCH_MS, else waits for its
    // render.
    bidWon(unit, cpm, bidder) {
      const t = now();
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i];
        if (p.units.includes(unit) && p.wonCpm === null && t - p.at <= MATCH_MS) {
          p.wonCpm = cpm;
          p.bidder = bidder;
          return;
        }
      }
      // GPT can be blocked even while Prebid keeps reporting wins.
      earlyWins = earlyWins.filter((w) => t - w.at <= MATCH_MS);
      earlyWins.push({ unit, cpm, bidder, at: t });
    },
    // Settle every render older than MATCH_MS (all of them when `all`) and
    // send one event per placement and size that settled. Returns how many renders are still
    // waiting, so the caller knows whether to flush again later.
    flush(all) {
      const t = now();
      const waiting = [];
      for (const p of pending) {
        if (all || t - p.at >= MATCH_MS) settle(p);
        else waiting.push(p);
      }
      pending = waiting;
      for (const g of totals.values()) {
        const value = round6(g.prebid + g.estimated);
        send({
          ad_revenue: value,
          value,
          currency: 'USD',
          impressions: g.impressions,
          prebid_value: round6(g.prebid),
          estimated_value: round6(g.estimated),
          ad_platform: 'playwire',
          ad_placement: g.placement,
          ad_size: g.size,
        });
      }
      totals = new Map();
      return pending.length;
    },
  };
}

// The slot a rendered GPT element sits in: the nearest ancestor (or itself)
// carrying bannerAdPlaywire.js's per-declare id `<selectorId>-<n>`.
export function placementOf(el) {
  for (let node = el; node && node.id !== undefined; node = node.parentElement) {
    const m = /^(pw-[a-z0-9-]+?)-\d+$/.exec(node.id || '');
    if (m) return m[1];
  }
  return 'unknown';
}

// GPT's rendered size ([w, h]) as "WxH".
export function sizeLabel(size) {
  return Array.isArray(size) && size.length === 2 ? `${size[0]}x${size[1]}` : 'unknown';
}

function bidsForUnit(pbjs, unit) {
  if (!pbjs) return [];
  if (typeof pbjs.getBidResponsesForAdUnitCode === 'function') {
    return pbjs.getBidResponsesForAdUnitCode(unit)?.bids || [];
  }
  if (typeof pbjs.getBidResponses === 'function') {
    return pbjs.getBidResponses()?.[unit]?.bids || [];
  }
  return [];
}

// Run fn once check() is true: now, or polled (READY_TRIES x READY_RETRY_MS;
// GPT and Prebid are loaded by RAMP and may not exist yet at its boot).
function whenReady(check, fn, tries = READY_TRIES) {
  try {
    if (check()) { fn(); return; }
  } catch (e) {
    return;
  }
  if (tries > 0) setTimeout(() => whenReady(check, fn, tries - 1), READY_RETRY_MS);
}

let started = false;

// Sample resolved WorldGuessr slots uniformly, including no-fills. Use the
// requested size even if GPT returned a smaller creative or no creative.
function sampledSize(event, id) {
  if (typeof event.isEmpty !== 'boolean' || Math.random() >= 0.01) return;
  try {
    if (window.top !== window.self || getPlatform() !== 'worldguessr') return;
    const el = document.getElementById(id);
    if (!['pw-home-ad', 'pw-game-ad'].includes(placementOf(el))) return;
    return { 728: '728x90', 320: '320x50', 300: '300x250' }[el.closest('.playwire-ad-slot')?.dataset.width];
  } catch { return; }
}

export function startAdRevenueTracking() {
  if (started || typeof window === 'undefined' || typeof document === 'undefined') return;
  started = true;
  try {
    const onSample = data => sendDelivery('bidSample', data).catch(() => {});
    const tracker = createRevenueTracker({ onSample, send: (params) => sendEvent('ad_revenue_estimate', params) });
    let timer = null;
    const flush = (all) => {
      try {
        if (timer) { clearTimeout(timer); timer = null; }
        if (tracker.flush(all) > 0) arm();
      } catch (e) { /* analytics only */ }
    };
    // One timer at most, and only while something is unsent: an idle tab
    // runs no periodic work.
    const arm = () => {
      if (!timer) timer = setTimeout(() => { timer = null; flush(false); }, FLUSH_MS);
    };

    // Capture listeners on window: they run before gtag.js's own hide
    // listeners (visibilitychange on document, pagehide on window, both
    // without capture), so this last event is queued before gtag sends its
    // batch as the tab closes.
    window.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush(true);
    }, true);
    window.addEventListener('pagehide', () => flush(true), true);

    // Prebid can appear and announce a win between polls. Check at GPT
    // startup and render too, without registering duplicate listeners.
    let prebidQueued = false;
    const listenForWins = () => {
      if (prebidQueued) return;
      try {
        const pb = window.__pwpbjs__;
        if (!pb?.que) return;
        pb.que.push(() => {
          try {
            pb.onEvent('bidWon', (bid) => {
              try {
                const cpm = usdCpm(bid);
                if (bid?.adUnitCode && cpm > 0) tracker.bidWon(bid.adUnitCode, cpm, bid.bidderCode || bid.bidder);
              } catch (e) { /* analytics only */ }
            });
          } catch (e) { /* analytics only */ }
        });
        prebidQueued = true;
      } catch (e) { /* analytics only */ }
    };
    whenReady(() => prebidQueued || window.__pwpbjs__?.que, listenForWins);

    // Each remount gets a new element ID but can reuse the same Prebid path.
    const lastRenderAt = new Map();
    const onRender = (event) => {
      try {
        if (!event?.slot) return;
        listenForWins();
        const id = event.slot.getSlotElementId();
        let path = null;
        try { path = event.slot.getAdUnitPath(); } catch (e) { /* id only */ }
        const codes = path && path !== id ? [id, path] : [id];
        const t = Date.now();
        // Every declaration has a fresh id. Older renders can no longer
        // exclude any bid that latestAuctionCpm would accept.
        for (const [code, at] of lastRenderAt) {
          if (t - at > AUCTION_MAX_AGE_MS) lastRenderAt.delete(code);
        }
        let floorCpm = 0;
        for (const code of codes) {
          const since = lastRenderAt.get(code) || 0;
          // An empty slot or a match on the other code also spends this auction.
          lastRenderAt.set(code, t);
          if (event.isEmpty || floorCpm > 0) continue;
          try {
            floorCpm = latestAuctionCpm(bidsForUnit(window.__pwpbjs__, code), t, since);
          } catch (e) { /* no bids for this code */ }
        }
        const sampleSize = sampledSize(event, id);
        if (event.isEmpty) {
          if (sampleSize) onSample({ size: sampleSize, filled: false });
          return;
        }
        let placement = 'unknown';
        try { placement = placementOf(document.getElementById(id)); } catch (e) { /* label only */ }
        tracker.render(codes, floorCpm, { placement, size: sizeLabel(event.size), sampleSize });
        arm();
      } catch (e) { /* analytics only */ }
    };

    // GPT drains its command queue before the first request. Keep any commands
    // already queued by the host, and also handle a vendor replacing the stub.
    const gpt = window.googletag ||= {};
    const commands = gpt.cmd ||= [];
    let listening = false;
    const listen = () => {
      if (listening) return;
      listenForWins();
      try {
        window.googletag.pubads().addEventListener('slotRenderEnded', onRender);
        listening = true;
      } catch (e) { /* analytics only */ }
    };
    commands.push(listen);
    whenReady(() => listening || (window.googletag?.cmd && window.googletag.cmd !== commands), () => {
      if (!listening) window.googletag.cmd.push(listen);
    });
  } catch (e) { /* analytics only: never break RAMP's queue */ }
}
