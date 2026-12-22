import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createRevenueTracker,
  latestAuctionCpm,
  placementOf,
  sizeLabel,
  usdCpm,
  REVENUE_SCALE,
  MATCH_MS,
  AUCTION_MAX_AGE_MS,
} from '../components/utils/adRevenue.js';

function tracker({ scale } = {}) {
  let t = 1_000_000;
  const sent = [];
  const tr = createRevenueTracker({ send: (p) => sent.push(p), now: () => t, scale });
  return { tr, sent, advance: (ms) => { t += ms; } };
}

describe('createRevenueTracker', () => {
  it('a Prebid win after its render is valued at the winning cpm', () => {
    const { tr, sent, advance } = tracker();
    tr.render('standard_iab_cntr1', 1.0);
    advance(300);
    tr.bidWon('standard_iab_cntr1', 2.5);
    tr.flush(true);
    expect(sent).toEqual([{
      ad_revenue: 0.0025, value: 0.0025, currency: 'USD', impressions: 1,
      prebid_value: 0.0025, estimated_value: 0, ad_platform: 'playwire',
      ad_placement: 'unknown', ad_size: 'unknown',
    }]);
  });

  it('sends one event per placement and size, each with its own totals', () => {
    const { tr, sent } = tracker();
    tr.render('a', 2, { placement: 'pw-game-ad', size: '728x90' });
    tr.render('b', 1, { placement: 'pw-game-ad', size: '320x50' });
    tr.render('c', 1, { placement: 'pw-game-ad', size: '320x50' });
    tr.render('d', 3, { placement: 'pw-home-ad', size: '320x50' });
    tr.flush(true);
    expect(sent).toHaveLength(3);
    expect(sent).toEqual(expect.arrayContaining([
      expect.objectContaining({ ad_placement: 'pw-game-ad', ad_size: '728x90', impressions: 1, value: 0.002 }),
      expect.objectContaining({ ad_placement: 'pw-game-ad', ad_size: '320x50', impressions: 2, value: 0.002 }),
      expect.objectContaining({ ad_placement: 'pw-home-ad', ad_size: '320x50', impressions: 1, value: 0.003 }),
    ]));
    tr.flush(true);
    expect(sent).toHaveLength(3);
  });

  it('a Prebid win that arrives before its render still matches', () => {
    const { tr, sent, advance } = tracker();
    tr.bidWon('standard_iab_head2', 4);
    advance(200);
    tr.render('standard_iab_head2', 1);
    tr.flush(true);
    expect(sent[0].prebid_value).toBe(0.004);
    expect(sent[0].estimated_value).toBe(0);
  });

  it('Google won (no bidWon): the best Prebid bid of the auction is the estimate', () => {
    const { tr, sent, advance } = tracker();
    tr.render('standard_iab_cntr1', 1.2);
    advance(MATCH_MS);
    tr.flush(false);
    expect(sent[0]).toMatchObject({ impressions: 1, prebid_value: 0, estimated_value: 0.0012, value: 0.0012 });
  });

  it('no bids at all: the impression counts at 0', () => {
    const { tr, sent } = tracker();
    tr.render('standard_iab_head1', 0);
    tr.flush(true);
    expect(sent[0]).toMatchObject({ impressions: 1, value: 0, ad_revenue: 0, prebid_value: 0, estimated_value: 0 });
  });

  it('a win for another unit never matches', () => {
    const { tr, sent } = tracker();
    tr.render('standard_iab_cntr1', 0.5);
    tr.bidWon('standard_iab_head2', 9);
    tr.flush(true);
    expect(sent[0]).toMatchObject({ impressions: 1, prebid_value: 0, estimated_value: 0.0005 });
  });

  it('a render known by element id and ad unit path matches a win under either', () => {
    const { tr, sent, advance } = tracker();
    tr.bidWon('/22/wg_head', 4);
    advance(100);
    tr.render(['standard_iab_head2', '/22/wg_head'], 0);
    tr.render(['standard_iab_cntr1', '/22/wg_cntr'], 0);
    tr.bidWon('standard_iab_cntr1', 2);
    tr.flush(true);
    expect(sent[0]).toMatchObject({ impressions: 2, prebid_value: 0.006, estimated_value: 0 });
  });

  it('one win is used by one render only', () => {
    const { tr, sent, advance } = tracker();
    tr.render('u', 0);
    advance(100);
    tr.render('u', 0);
    tr.bidWon('u', 3);
    tr.flush(true);
    expect(sent[0]).toMatchObject({ impressions: 2, prebid_value: 0.003, estimated_value: 0 });
  });

  it('a win older than the match window is dropped, not counted', () => {
    const { tr, sent, advance } = tracker();
    tr.bidWon('u', 5);
    advance(MATCH_MS + 1);
    tr.render('u', 0);
    tr.flush(true);
    expect(sent[0]).toMatchObject({ impressions: 1, prebid_value: 0, value: 0 });
  });

  it('a timed flush waits for a recent render to settle; a hide flush does not', () => {
    const { tr, sent, advance } = tracker();
    tr.render('u', 1);
    expect(tr.flush(false)).toBe(1);
    expect(sent).toHaveLength(0);
    advance(500);
    tr.bidWon('u', 2);
    expect(tr.flush(true)).toBe(0);
    expect(sent[0]).toMatchObject({ impressions: 1, prebid_value: 0.002 });
  });

  it('aggregates many impressions into one event and resets after it', () => {
    const { tr, sent, advance } = tracker();
    for (let i = 0; i < 50; i++) { tr.render('u', 2); advance(10); }
    tr.flush(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ impressions: 50, estimated_value: 0.1, value: 0.1 });
    tr.flush(true);
    expect(sent).toHaveLength(1);
  });

  it('applies the scale', () => {
    expect(REVENUE_SCALE).toBe(1);
    const { tr, sent } = tracker({ scale: 0.5 });
    tr.render('u', 2);
    tr.flush(true);
    expect(sent[0].value).toBe(0.001);
  });
});

describe('latestAuctionCpm', () => {
  const now = 5_000_000;
  it('takes the highest cpm of the most recent auction only', () => {
    const bids = [
      { auctionId: 'old', cpm: 9, responseTimestamp: now - 40_000 },
      { auctionId: 'new', cpm: 1.1, responseTimestamp: now - 2_000 },
      { auctionId: 'new', cpm: 1.7, responseTimestamp: now - 1_900 },
    ];
    expect(latestAuctionCpm(bids, now)).toBe(1.7);
  });

  it('never reaches back past the unit\'s previous render', () => {
    const bids = [{ auctionId: 'prev', cpm: 2, responseTimestamp: now - 30_000 }];
    expect(latestAuctionCpm(bids, now, now - 29_000)).toBe(0);
    expect(latestAuctionCpm(bids, now, 0)).toBe(2);
    const both = [...bids, { auctionId: 'cur', cpm: 0.4, responseTimestamp: now - 1_000 }];
    expect(latestAuctionCpm(both, now, now - 29_000)).toBe(0.4);
  });

  it('ignores stale auctions, bad cpms and other currencies', () => {
    expect(latestAuctionCpm([{ auctionId: 'a', cpm: 3, responseTimestamp: now - AUCTION_MAX_AGE_MS - 1 }], now)).toBe(0);
    expect(latestAuctionCpm([{ auctionId: 'a', cpm: 'x', responseTimestamp: now }], now)).toBe(0);
    expect(latestAuctionCpm([{ auctionId: 'a', cpm: 300, currency: 'JPY', responseTimestamp: now }], now)).toBe(0);
    expect(latestAuctionCpm([{ cpm: 2, responseTimestamp: now }], now)).toBe(0);
    expect(latestAuctionCpm(undefined, now)).toBe(0);
    expect(latestAuctionCpm([null], now)).toBe(0);
  });

  it('usdCpm accepts USD or unlabelled bids only', () => {
    expect(usdCpm({ cpm: 2 })).toBe(2);
    expect(usdCpm({ cpm: 2, currency: 'USD' })).toBe(2);
    expect(usdCpm({ cpm: 2, currency: 'EUR' })).toBe(0);
    expect(usdCpm({ cpm: -1 })).toBe(0);
    expect(usdCpm({ cpm: Infinity })).toBe(0);
    expect(usdCpm(null)).toBe(0);
  });
});

// startAdRevenueTracking against fake GPT / Prebid / gtag.
function fakePage({ withGpt = true, withPrebid = true, bids = {} } = {}) {
  const docListeners = {};
  const winListeners = {};
  const winCapture = {};
  const handlers = {};
  const gtag = vi.fn();
  const win = {
    gtag,
    location: { hostname: 'www.worldguessr.com', search: '' },
    addEventListener: (t, fn, capture) => { winListeners[t] = fn; winCapture[t] = capture === true; },
  };
  win.self = win;
  win.top = win;
  const addGpt = () => {
    const queued = win.googletag?.cmd || [];
    win.googletag = {
      cmd: { push: (fn) => fn() },
      pubads: () => ({ addEventListener: (t, fn) => { handlers[t] = fn; } }),
    };
    for (const fn of queued) fn();
  };
  const addPrebid = () => {
    win.__pwpbjs__ = {
      que: { push: (fn) => fn() },
      onEvent: (t, fn) => { handlers[t] = fn; },
      getBidResponsesForAdUnitCode: (unit) => ({ bids: bids[unit] || [] }),
    };
  };
  if (withGpt) addGpt();
  if (withPrebid) addPrebid();
  globalThis.window = win;
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (t, fn) => { docListeners[t] = fn; },
  };
  // visibilitychange is fired at document and bubbles; the tracker listens
  // on window in the capture phase.
  const hide = () => { globalThis.document.visibilityState = 'hidden'; winListeners.visibilitychange(); };
  const events = () => gtag.mock.calls.filter((c) => c[0] === 'event' && c[1] === 'ad_revenue_estimate').map((c) => c[2]);
  return { win, handlers, winListeners, winCapture, docListeners, hide, events, addGpt, addPrebid };
}

async function start() {
  vi.resetModules();
  const mod = await import('../components/utils/adRevenue.js');
  mod.startAdRevenueTracking();
  return mod;
}

// path: the GPT ad unit path; left out, the slot has no getAdUnitPath.
const slot = (id, path) => ({ getSlotElementId: () => id, ...(path ? { getAdUnitPath: () => path } : {}) });

describe('startAdRevenueTracking', () => {
  afterEach(() => {
    vi.useRealTimers();
    delete globalThis.window;
    delete globalThis.document;
  });

  it('samples requested sizes, blanks, matched wins and hidden prices without sending ad or player IDs', async () => {
    const page = fakePage();
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      document.getElementById = () => ({ id: 'pw-game-ad-3', closest: () => ({ dataset: { width: '728' } }) });
      await start();
      page.handlers.slotRenderEnded({ slot: slot('empty'), isEmpty: true });
      page.handlers.bidWon({ adUnitCode: 'early', cpm: 1, bidderCode: 'A', user: 'ignore' });
      for (const id of ['early', 'late', 'hidden']) {
        page.handlers.slotRenderEnded({ slot: slot(id), isEmpty: false, size: [320, 50] });
      }
      page.handlers.bidWon({ adUnitCode: 'late', cpm: 2, bidderCode: 'B' });
      random.mockReturnValue(0.5);
      page.handlers.slotRenderEnded({ slot: slot('unsampled'), isEmpty: true });
      page.hide();
      const fields = { action: 'bidSample', size: '728x90', supportsHosted: true, supportsScaling: true };
      expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([
        { ...fields, filled: false }, { ...fields, filled: true, bidder: 'A', cpm: 1 },
        { ...fields, filled: true, bidder: 'B', cpm: 2 }, { ...fields, filled: true, cpm: null }
      ]);
      expect(page.events()).toMatchObject([{ impressions: 3 }]);
    } finally {
      fetch.mockRestore();
      random.mockRestore();
    }
  });

  it('counts filled renders, values Prebid wins and Google wins, sends one event on hide', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const page = fakePage({
      bids: {
        standard_iab_cntr1: [{ auctionId: 'a1', cpm: 1.5, responseTimestamp: now }],
        standard_iab_head2: [{ auctionId: 'a2', cpm: 0.8, responseTimestamp: now }, { auctionId: 'a2', cpm: 0.6, responseTimestamp: now }],
      },
    });
    await start();
    page.handlers.slotRenderEnded({ isEmpty: false, slot: slot('standard_iab_cntr1') });
    page.handlers.bidWon({ adUnitCode: 'standard_iab_cntr1', cpm: 1.5, currency: 'USD' });
    page.handlers.slotRenderEnded({ isEmpty: false, slot: slot('standard_iab_head2') }); // Google won
    page.handlers.slotRenderEnded({ isEmpty: true, slot: slot('standard_iab_head1') }); // unfilled
    expect(page.events()).toHaveLength(0);
    page.hide();
    expect(page.events()).toEqual([expect.objectContaining({
      ad_revenue: 0.0023, value: 0.0023, currency: 'USD', impressions: 2,
      prebid_value: 0.0015, estimated_value: 0.0008, ad_platform: 'playwire', platform: 'worldguessr',
    })]);
  });

  it('labels each event with the Playwire slot and the rendered size', async () => {
    vi.useFakeTimers();
    const page = fakePage();
    await start();
    const slotDiv = { id: 'pw-game-ad-7', parentElement: null };
    const gptDiv = { id: 'gpt_unit_head1_0', parentElement: { id: '', parentElement: slotDiv } };
    document.getElementById = (id) => (id === 'gpt_unit_head1_0' ? gptDiv : null);
    page.handlers.slotRenderEnded({ isEmpty: false, size: [320, 50], slot: slot('gpt_unit_head1_0') });
    page.handlers.slotRenderEnded({ isEmpty: false, size: [728, 90], slot: slot('elsewhere') });
    page.hide();
    expect(page.events()).toEqual(expect.arrayContaining([
      expect.objectContaining({ ad_placement: 'pw-game-ad', ad_size: '320x50', impressions: 1 }),
      expect.objectContaining({ ad_placement: 'unknown', ad_size: '728x90', impressions: 1 }),
    ]));
    expect(page.events()).toHaveLength(2);
  });

  it('captures the first render even when a queued slot fires during RAMP startup', async () => {
    vi.useFakeTimers();
    const page = fakePage({ withGpt: false });
    vi.resetModules();
    const { rampQue, loadRampScript } = await import('../components/utils/playwire');
    document.getElementById = () => null;
    document.createElement = () => ({});
    document.head = { appendChild: () => setTimeout(() => {
      for (const fn of window.ramp.que) fn();
    }, 0) };
    rampQue(() => {
      page.addGpt();
      page.handlers.slotRenderEnded?.({ slot: slot('first') });
    });
    loadRampScript();
    vi.advanceTimersByTime(1);
    page.hide();
    expect(page.events()).toEqual([expect.objectContaining({ impressions: 1 })]);
  });

  it('counts a fast first render before the first readiness poll', async () => {
    vi.useFakeTimers();
    const page = fakePage({ withGpt: false });
    await start();
    vi.advanceTimersByTime(100);
    page.addGpt();
    vi.advanceTimersByTime(500);
    page.handlers.slotRenderEnded?.({ slot: slot('first') });
    page.hide();
    expect(page.events()).toEqual([expect.objectContaining({ impressions: 1 })]);
  });

  it('matches a fast win when Prebid becomes available just before the first render', async () => {
    vi.useFakeTimers();
    const page = fakePage({ withPrebid: false });
    await start();
    page.addPrebid();
    page.handlers.slotRenderEnded({ slot: slot('first') });
    page.handlers.bidWon?.({ adUnitCode: 'first', cpm: 2 });
    page.hide();
    expect(page.events()).toEqual([expect.objectContaining({ impressions: 1, prebid_value: 0.002 })]);
  });

  it('keeps the host GPT queue and attaches only once when the queue is drained', async () => {
    vi.useFakeTimers();
    const page = fakePage({ withGpt: false });
    const host = vi.fn();
    const cmd = [host];
    page.win.googletag = { cmd };
    await start();
    expect(page.win.googletag.cmd).toBe(cmd);
    const register = vi.fn();
    page.win.googletag = { cmd: { push: (fn) => fn() }, pubads: () => ({ addEventListener: register }) };
    for (const fn of cmd) fn();
    vi.advanceTimersByTime(2500);
    expect(host).toHaveBeenCalledOnce();
    expect(register).toHaveBeenCalledExactlyOnceWith('slotRenderEnded', expect.any(Function));
  });

  it.each([false, true])('spends a path auction across remounts (empty=%s) and accepts a fresh bid', async (isEmpty) => {
    vi.useFakeTimers();
    const bids = { '/unit': [{ auctionId: 'old', cpm: 2, responseTimestamp: Date.now() - 100 }] };
    const page = fakePage({ bids });
    await start();
    page.handlers.slotRenderEnded({ slot: slot('first', '/unit'), isEmpty });
    if (!isEmpty) page.handlers.bidWon({ adUnitCode: '/unit', cpm: 2 });
    vi.advanceTimersByTime(30_000);
    page.handlers.slotRenderEnded({ slot: slot('second', '/unit') });
    vi.advanceTimersByTime(1000);
    bids['/unit'].push({ auctionId: 'fresh', cpm: 1, responseTimestamp: Date.now() });
    page.handlers.slotRenderEnded({ slot: slot('third', '/unit') });
    page.hide();
    expect(page.events()).toEqual([expect.objectContaining({
      impressions: isEmpty ? 2 : 3, prebid_value: isEmpty ? 0 : 0.002, estimated_value: 0.001,
    })]);
  });

  it('a refresh whose own auction drew no bids does not reuse the last winner', async () => {
    vi.useFakeTimers();
    const bids = { standard_iab_cntr1: [] };
    const page = fakePage({ bids });
    await start();
    // Render 1: Prebid wins at 3.
    bids.standard_iab_cntr1.push({ auctionId: 'a1', cpm: 3, responseTimestamp: Date.now() - 500, status: 'rendered' });
    page.handlers.slotRenderEnded({ isEmpty: false, slot: slot('standard_iab_cntr1') });
    page.handlers.bidWon({ adUnitCode: 'standard_iab_cntr1', cpm: 3 });
    // Render 2, 30s later: Google fills, no new bids.
    vi.advanceTimersByTime(30_000);
    page.handlers.slotRenderEnded({ isEmpty: false, slot: slot('standard_iab_cntr1') });
    page.hide();
    expect(page.events()).toEqual([expect.objectContaining({ impressions: 2, prebid_value: 0.003, estimated_value: 0, value: 0.003 })]);
  });

  it('an unfilled render spends its auction too', async () => {
    vi.useFakeTimers();
    const bids = { u: [{ auctionId: 'a1', cpm: 1, responseTimestamp: Date.now() }] };
    const page = fakePage({ bids });
    await start();
    vi.advanceTimersByTime(1_000);
    page.handlers.slotRenderEnded({ isEmpty: true, slot: slot('u') });
    vi.advanceTimersByTime(30_000);
    page.handlers.slotRenderEnded({ isEmpty: false, slot: slot('u') });
    page.hide();
    expect(page.events()).toEqual([expect.objectContaining({ impressions: 1, value: 0 })]);
  });

  it('flushes on its own about a minute after an impression, and only then', async () => {
    vi.useFakeTimers();
    const page = fakePage();
    await start();
    page.handlers.slotRenderEnded({ isEmpty: false, slot: slot('standard_iab_cntr1') });
    vi.advanceTimersByTime(59_000);
    expect(page.events()).toHaveLength(0);
    vi.advanceTimersByTime(2_000);
    expect(page.events()).toEqual([expect.objectContaining({ impressions: 1, value: 0 })]);
    // Nothing new: no further events, no timer left running.
    vi.advanceTimersByTime(10 * 60_000);
    expect(page.events()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('matches Prebid codes that are ad unit paths, not element ids', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const page = fakePage({
      bids: {
        '/22/wg_cntr': [{ auctionId: 'a1', cpm: 1.5, responseTimestamp: now }],
        '/22/wg_head': [{ auctionId: 'a2', cpm: 0.8, responseTimestamp: now }],
      },
    });
    await start();
    page.handlers.slotRenderEnded({ isEmpty: false, slot: slot('standard_iab_cntr1', '/22/wg_cntr') });
    page.handlers.bidWon({ adUnitCode: '/22/wg_cntr', cpm: 1.5 });
    page.handlers.slotRenderEnded({ isEmpty: false, slot: slot('standard_iab_head2', '/22/wg_head') }); // Google won
    page.hide();
    expect(page.events()).toEqual([expect.objectContaining({ impressions: 2, prebid_value: 0.0015, estimated_value: 0.0008 })]);
  });

  it('listens for hide in the capture phase on window, before gtag flushes', async () => {
    const page = fakePage();
    await start();
    expect(page.winCapture).toEqual({ visibilitychange: true, pagehide: true });
    expect(page.docListeners).toEqual({});
  });

  it('pagehide flushes too', async () => {
    vi.useFakeTimers();
    const page = fakePage();
    await start();
    page.handlers.slotRenderEnded({ isEmpty: false, slot: slot('x') });
    page.winListeners.pagehide();
    expect(page.events()).toHaveLength(1);
  });

  it('is a quiet no-op when GPT and Prebid never appear', async () => {
    vi.useFakeTimers();
    const page = fakePage({ withGpt: false, withPrebid: false });
    await start();
    vi.advanceTimersByTime(11 * 60_000);
    page.hide();
    expect(page.events()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('picks up GPT and Prebid that load after RAMP boots', async () => {
    vi.useFakeTimers();
    const page = fakePage({ withGpt: false, withPrebid: false });
    await start();
    // A new player in onboarding: no slot, so RAMP has not loaded them yet.
    vi.advanceTimersByTime(4 * 60_000);
    page.addGpt();
    page.addPrebid();
    vi.advanceTimersByTime(2_000);
    expect(typeof page.handlers.slotRenderEnded).toBe('function');
    expect(typeof page.handlers.bidWon).toBe('function');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a throwing vendor API never escapes', async () => {
    vi.useFakeTimers();
    const page = fakePage();
    page.win.googletag.pubads = () => { throw new Error('gpt broke'); };
    page.win.__pwpbjs__.onEvent = () => { throw new Error('prebid broke'); };
    await expect(start()).resolves.toBeTruthy();
    expect(() => page.hide()).not.toThrow();
  });
});

describe('placementOf / sizeLabel', () => {
  const node = (id, parentElement = null) => ({ id, parentElement });
  it('finds the per-declare slot id on the element or an ancestor', () => {
    expect(placementOf(node('pw-game-ad-12'))).toBe('pw-game-ad');
    const slot = node('pw-home-ad-3');
    expect(placementOf(node('google_ads_iframe_x__container__', node('', slot)))).toBe('pw-home-ad');
  });
  it('is unknown outside a Playwire slot', () => {
    expect(placementOf(node('div-gpt-ad-1', node('main')))).toBe('unknown');
    expect(placementOf(null)).toBe('unknown');
  });
  it('labels GPT sizes', () => {
    expect(sizeLabel([320, 50])).toBe('320x50');
    expect(sizeLabel('fluid')).toBe('unknown');
    expect(sizeLabel(undefined)).toBe('unknown');
  });
});
