import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateCampaign } from '../api/campaigns.js';
import { headerPrice, startDirect } from '../components/utils/directBanner.js';
import { bindBackfill } from '../components/utils/bannerDelivery.js';
import { delivery } from '../api/bannerDelivery.js';
import Campaign from '../models/Campaign.js';
import { BannerInventory, BannerNetworkDay, BannerTicket } from '../models/BannerInventory.js';
import { dateKey } from '../shared/campaigns.js';

const today = dateKey(Date.now());
const ad = { name: 'One', client: 'Example', start: today, end: today, cpm: 1.5, cap: 10, days: [],
  allowedCountries: ['CA'], allAges: true, destination: 'https://example.org', image: 'data:image/png;base64,YQ==',
  delivery: 'outbid', size: '320x50', _id: 'one', __v: 1 };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('direct campaign delivery', () => {
  it('offers only the two wide sizes to compatible clients when scaling is enabled', async () => {
    const wide = { ...ad, scaleWide: true };
    expect(validateCampaign(wide, [])).toBeUndefined();
    for (const patch of [{ scaleWide: 'true' }, { size: '300x250' }]) {
      expect(validateCampaign({ ...wide, ...patch }, [])).toBeTruthy();
    }
    const list = [wide];
    vi.spyOn(Campaign, 'find').mockReturnValue({ select: () => ({ lean: async () => list }) });
    const modes = supportsScaling => delivery({ method: 'POST', headers: {}, body: { action: 'modes', supportsScaling } },
      { set() {}, json: data => data });
    expect(await modes(false)).toEqual({ '320x50': 'outbid' });
    expect(await modes(true)).toEqual({ '320x50': 'outbid', '728x90': 'outbid' });
    list.push({ ...ad, delivery: 'sweep', size: '728x90' });
    expect(await modes(true)).toEqual({ '320x50': 'outbid', '728x90': 'sweep' });
    list.splice(0, 1);
    expect(await modes(true)).toEqual({ '728x90': 'sweep' });
  });

  it.each(['sweep', 'outbid'])('checks approval and creative for %s', delivery => {
    for (const size of ['728x90', '320x50', '300x250']) {
      const input = { ...ad, delivery, size };
      expect(validateCampaign(input, [])).toBeUndefined();
      const hosted = { ...input, image: 'https://example.org/tag?cid=123' };
      expect(validateCampaign(hosted, [])).toBeUndefined();
      for (const invalid of [{ allAges: false }, { image: 'http://example.org/tag' }, { allowedCountries: [] }, { destination: '' }]) {
        expect(validateCampaign({ ...input, ...invalid }, [])).toBeTruthy();
        expect(validateCampaign({ ...hosted, ...invalid }, [])).toBeTruthy();
      }
    }
  });
  it('uses the server country, size, daily goal and strictly higher CPM before issuing one direct ticket', async () => {
    const find = vi.spyOn(Campaign, 'find').mockReturnValue({ select: () => ({ lean: async () => [ad] }) });
    const hold = vi.spyOn(Campaign, 'findOneAndUpdate').mockReturnValue({ lean: async () => ad });
    const quota = vi.spyOn(BannerNetworkDay, 'updateOne').mockResolvedValue({ modifiedCount: 1 });
    const issue = vi.spyOn(BannerTicket, 'create').mockResolvedValue({});
    const inventory = vi.spyOn(BannerInventory, 'updateOne');
    const post = async body => {
      const res = { set() {}, json: data => data, sendStatus: code => code };
      return delivery({ method: 'POST', headers: { 'cf-ipcountry': 'CA' }, ip: '192.0.2.1', body }, res);
    };
    expect(await post({ action: 'modes' })).toEqual({ '320x50': 'outbid' });
    expect(find.mock.calls[0][0]).toMatchObject({ allowedCountries: { $in: ['*', 'CA'] }, allAges: true, paused: false });
    const url = 'https://cdn.example.org/serve/?cid=5';
    expect(find.mock.calls[0][0].image.test(url)).toBe(false);
    await post({ action: 'modes', supportsHosted: true });
    expect(find.mock.calls[1][0].image.test(url)).toBe(true);
    const body = { action: 'direct', size: ad.size, mode: 'outbid', country: 'US' };
    for (const bid of [undefined, null, '1', 0, -1, Infinity, 1.5, 1.51]) {
      expect((await post({ ...body, bid })).token).toBeUndefined();
    }
    expect(quota).not.toHaveBeenCalled();
    const result = await post({ ...body, bid: 1.49 });
    expect(result.image).toBe(ad.image);
    expect(hold.mock.calls[0][0]).toMatchObject({ delivery: 'outbid', size: ad.size, __v: 1 });
    expect(issue.mock.calls[0][0]).toMatchObject({ _id: result.token, country: 'CA', state: 'offered', delivery: 'outbid', size: ad.size });
    expect(inventory).not.toHaveBeenCalled();
  });
});

describe('Playwire competition', () => {
  function setup() {
    vi.useFakeTimers();
    const normal = vi.fn(), send = vi.fn(async () => ({ ok: false }));
    const slot = { getSlotElementId: () => 'one', getSlotId: () => 'test' };
    const unit = { id: 'one', type: 'banner', element: { isConnected: true, contains: () => true }, slot, refreshes: 0 };
    const container = { isConnected: true, dataset: { backfill: 'yes' }, contains: () => true, querySelector: () => null };
    const pubads = new EventTarget(), win = new EventTarget();
    const bid = { adUnitCode: unit.id, cpm: 1, currency: 'USD', requestTimestamp: Date.now() };
    const ramp = {
      settings: { slots: { one: unit }, amazonSlots: [] }, spaAds: vi.fn(), addUnits: vi.fn(),
      requestAd: vi.fn(), renderDeferredAd: vi.fn(), que: { push: f => f() }, getUnits: () => []
    };
    vi.stubGlobal('window', Object.assign(win, { ramp, googletag: { pubads: () => pubads },
      __pwpbjs__: { getHighestCpmBids: () => [bid] } }));
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
    const loaded = (hbFilled = true) => win.dispatchEvent(new CustomEvent('pw-ad-loaded', { detail: { slot: 'one', hbFilled } }));
    const run = options => startDirect({ normal, send, ramp, container, makeUnit: () => ({ type: 'banner' }),
      size: '320x50', host: { replaceChildren() {} }, eligible: () => true, modes: async () => ({ '320x50': 'outbid' }), ...options });
    const refresh = () => {
      unit.refreshes++;
      bid.requestTimestamp = Date.now();
      loaded();
    };
    return { normal, send, slot, pubads, bid, ramp, loaded, run, refresh, unit, container };
  }
  it('distinguishes a missing header fill, a stale price and a submitted refresh without changing releases', async () => {
    const { run, loaded, send, ramp, unit, refresh } = setup();
    const diagnose = vi.fn();
    const stop = run({ diagnose });
    await vi.advanceTimersByTimeAsync(1);
    loaded(false);
    await vi.advanceTimersByTimeAsync(30000);
    unit.refreshes++;
    loaded();
    await vi.advanceTimersByTimeAsync(30000);
    refresh();
    loaded();
    await vi.advanceTimersByTimeAsync(1);
    stop();
    expect(diagnose.mock.calls).toEqual([
      ['320x50', 'initial', 'selected'], ['320x50', 'initial', 'requested'],
      ['320x50', 'initial', 'noHeaderFill'], ['320x50', 'refresh', 'stalePrebid'],
      ['320x50', 'refresh', 'submitted'], ['320x50', 'refresh', 'duplicate'],
      ['320x50', 'refresh', 'noOffer']
    ]);
    expect(send).toHaveBeenCalledOnce();
    expect(ramp.renderDeferredAd).toHaveBeenCalledTimes(3);
  });

  it('classifies an opaque Amazon bid with an impression ID separately from empty APS responses', () => {
    const { ramp } = setup();
    const report = vi.fn();
    const bidResponse = { amznbid: '2', amzniid: 'id' };
    ramp.settings.amazonSlots.push({ slotID: 'one', bidResponse });
    expect(headerPrice(ramp, 'one', 0, report)).toBeUndefined();
    expect(report).toHaveBeenLastCalledWith('opaqueAmazon');
  });

  it.each([
    ['blank', 'gapBlankChanged', 'frameGpt', 'previousBlank'],
    ['retained', 'gapNeverTracked', 'frameGpt', 'previousBlank'],
    ['duplicate', 'gapExtraRender', 'frameGpt', 'previousPaid'],
    ['source', 'gapSourceChanged', 'frameGpt', 'previousPaid'],
    ['replacement', 'gapNodeChanged', 'framePlaywire', 'previousPaid'],
    ['other', 'gapNeverTracked', 'frameNonIframe', 'previousUnknown']
  ])('explains blocked refreshes without clearing the slot (%s)', async (scenario, gap, kind, previous) => {
    const { container, pubads, ramp, slot, run, refresh, send, loaded } = setup();
    const rotation = { trackOnly: true };
    const unbind = bindBackfill(container, {}, pubads, ramp, send, '320x50', rotation);
    const diagnose = vi.fn();
    const stop = run({ rotation, diagnose });
    await vi.advanceTimersByTimeAsync(1);
    loaded(false);
    const frame = Object.assign(new EventTarget(), { tagName: 'IFRAME', id: 'google_ads_iframe_test', isConnected: true,
      getBoundingClientRect: () => ({ width: 320, height: 50, top: 0, left: 0 }) });
    let content = frame;
    container.querySelector = () => content;
    slot.getResponseInformation = () => {
      if (scenario === 'other') throw new Error('Unavailable');
      return previous === 'previousPaid' ? { creativeId: 123 } : null;
    };
    document.elementFromPoint = () => content;
    pubads.clear = vi.fn();
    const event = type => pubads.dispatchEvent(Object.assign(new Event(type), {
      slot, isEmpty: scenario === 'blank' || scenario === 'retained', slotContentChanged: scenario !== 'retained'
    }));
    if (scenario === 'other') content = { tagName: 'IMG' };
    else {
      event('slotRequested');
      event('slotRenderEnded');
      event('slotOnload');
      if (scenario === 'duplicate') event('slotRenderEnded');
      if (scenario === 'source') frame.src = 'changed';
      if (scenario === 'replacement') content = { tagName: 'IFRAME', id: 'pw_ads_iframe_test' };
      if (scenario === 'source' || scenario === 'replacement') frame.dispatchEvent(new Event('load'));
    }
    await vi.advanceTimersByTimeAsync(31000);
    refresh();
    const response = scenario === 'other' ? 'responseUnknown' : previous === 'previousPaid' ? 'responsePresent' : 'responseEmpty';
    expect(diagnose.mock.calls.filter(c => c[1] === 'refresh').map(c => c[2])).toEqual([
      gap, kind, previous, response, content === frame ? 'boxFull' : 'boxUnknown', 'unknownFrame'
    ]);
    expect(send).not.toHaveBeenCalled();
    expect(pubads.clear).not.toHaveBeenCalled();
    expect(ramp.renderDeferredAd).toHaveBeenCalledTimes(2);
    stop();
    unbind();
  });

  it('distinguishes SDK setup failure from a deferred auction timeout', async () => {
    const { run, ramp, normal } = setup();
    const diagnose = vi.fn();
    ramp.addUnits.mockRejectedValueOnce(new Error('SDK'));
    run({ diagnose });
    await vi.advanceTimersByTimeAsync(1);
    expect(diagnose).toHaveBeenLastCalledWith('320x50', 'initial', 'addUnitsFailed');
    run({ diagnose });
    await vi.advanceTimersByTimeAsync(6001);
    expect(diagnose).toHaveBeenLastCalledWith('320x50', 'initial', 'eventTimeout');
    expect(normal).toHaveBeenCalledTimes(2);
  });

  it('compares current USD prices and passes opaque or stale demand to Playwire', () => {
    const { bid, ramp } = setup();
    const price = () => headerPrice(ramp, 'one', Date.now());
    expect(price()).toBe(1);
    ramp.settings.amazonSlots.push({ slotID: 'one', bidResponse: { hasBid: true, amznbid: '1.35' } });
    expect(price()).toBe(1.35);
    bid.currency = 'EUR';
    expect(price()).toBeUndefined();
    bid.currency = 'USD';
    ramp.settings.amazonSlots[0].bidResponse.amznbid = 'opaque';
    expect(price()).toBeUndefined();
    ramp.settings.amazonSlots.length = 0;
    bid.requestTimestamp--;
    expect(price()).toBeUndefined();
    expect(headerPrice(ramp, 'one', 0)).toBe(1);
    bid.requestTimestamp -= 60000;
    expect(headerPrice(ramp, 'one', 0)).toBeUndefined();
  });
  it('keeps fresh Prebid prices when APS reports no bid on load and refresh', async () => {
    const { run, loaded, refresh, bid, ramp, send } = setup();
    ramp.settings.amazonSlots.push({ slotID: 'one', bidResponse: {
      slotID: 'one', amznbid: '2', amzniid: '', amznp: '2', amznsz: '0x0', size: '0x0'
    } });
    const diagnose = vi.fn();
    const stop = run({ diagnose });
    bid.cpm = 0.79;
    await vi.advanceTimersByTimeAsync(1);
    loaded();
    await vi.advanceTimersByTimeAsync(30000);
    bid.cpm = 0.53;
    refresh();
    await vi.advanceTimersByTimeAsync(30000);
    window.__pwpbjs__.getHighestCpmBids = () => [];
    refresh();
    await vi.advanceTimersByTimeAsync(1);
    stop();
    expect(send.mock.calls.map(([, data]) => data.bid)).toEqual([0.79, 0.53]);
    expect(ramp.renderDeferredAd).toHaveBeenCalledTimes(3);
    expect(diagnose).toHaveBeenCalledWith('320x50', 'initial', 'emptyApsWithPrebid');
    expect(diagnose).toHaveBeenCalledWith('320x50', 'refresh', 'repeatedEmptyAps');
    expect(diagnose).toHaveBeenCalledWith('320x50', 'refresh', 'emptyApsOnly');
  });
  it('keeps pending or opaque APS responses separate from a real $2 bid', () => {
    const { ramp } = setup();
    const response = { amznbid: '1', amzniid: '' };
    ramp.settings.amazonSlots.push({ slotID: 'one', bidResponse: response });
    const price = () => headerPrice(ramp, 'one', Date.now());
    expect(price()).toBeUndefined();
    Object.assign(response, { amznbid: '2', amzniid: 'real-id' });
    expect(price()).toBeUndefined();
    response.hasBid = true;
    expect(price()).toBe(2);
  });

  it('continues to compete when the diagnostics transport fails', async () => {
    const { run, loaded, send, ramp } = setup();
    const stop = run({ diagnose: () => { throw new Error('telemetry unavailable'); } });
    await vi.advanceTimersByTimeAsync(1);
    loaded();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledOnce();
    expect(ramp.renderDeferredAd).toHaveBeenCalledOnce();
    stop();
  });
  it('compares a fresh price on every automatic refresh without starting extra auctions', async () => {
    const { run, loaded, normal, send, ramp, refresh, bid } = setup();
    const stop = run();
    await vi.advanceTimersByTimeAsync(1);
    expect(ramp.requestAd).toHaveBeenCalledWith('banner');
    loaded();
    await vi.advanceTimersByTimeAsync(5);
    expect(send).toHaveBeenCalledWith('direct', { size: '320x50', mode: 'outbid', bid: 1 });
    await vi.advanceTimersByTimeAsync(30000);
    bid.cpm = 0.8;
    refresh();
    loaded(); // Duplicate event for the same auction.
    await vi.advanceTimersByTimeAsync(1);
    stop();
    loaded();
    expect(ramp.renderDeferredAd).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith('direct', { size: '320x50', mode: 'outbid', bid: 0.8 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(ramp.requestAd).toHaveBeenCalledOnce();
    expect(normal).not.toHaveBeenCalled();
  });
  it('arms a queue slot without competing until the player enters the match', async () => {
    const { run, loaded, send, ramp, refresh, normal } = setup();
    let playing = false;
    const stop = run({ eligible: () => playing });
    await vi.advanceTimersByTimeAsync(1);
    loaded();
    expect(send).not.toHaveBeenCalled();
    expect(ramp.renderDeferredAd).toHaveBeenCalledOnce();
    playing = true;
    await vi.advanceTimersByTimeAsync(30000);
    refresh();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledOnce();
    expect(normal).not.toHaveBeenCalled();
    stop();
  });

  it('releases stale Prebid and Amazon quotes, then competes again on fresh demand', async () => {
    const { run, loaded, refresh, bid, ramp, unit, send } = setup();
    const amazon = { slotID: unit.id, bidResponse: { hasBid: true, amzniid: 'old', amznbid: '1.2' } };
    ramp.settings.amazonSlots.push(amazon);
    const stop = run();
    await vi.advanceTimersByTimeAsync(1);
    loaded();
    await vi.advanceTimersByTimeAsync(30000);
    refresh(); // New Prebid price, but Amazon still has the previous auction's quote.
    await vi.advanceTimersByTimeAsync(30000);
    unit.refreshes++;
    amazon.bidResponse = null;
    bid.requestTimestamp -= 1;
    loaded(); // Stale Prebid.
    await vi.advanceTimersByTimeAsync(30000);
    amazon.bidResponse = { hasBid: true, amzniid: 'new', amznbid: '1.1' };
    refresh();
    await vi.advanceTimersByTimeAsync(1);
    expect(send.mock.calls.map(([, data]) => data.bid)).toEqual([1.2, 1.1]);
    expect(ramp.renderDeferredAd).toHaveBeenCalledTimes(4);
    stop();
  });

  it('handles a new deferred callback even if the SDK reused its refresh count', async () => {
    const { run, loaded, unit, send, bid, ramp } = setup();
    const stop = run();
    await vi.advanceTimersByTimeAsync(1);
    unit.__renderDeferredSlot = vi.fn();
    loaded();
    await vi.advanceTimersByTimeAsync(30000);
    unit.__renderDeferredSlot = vi.fn();
    bid.requestTimestamp = Date.now();
    loaded();
    loaded();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(ramp.renderDeferredAd).toHaveBeenCalledTimes(2);
    stop();
  });

  it('ignores a late rejection from a timed-out auction during a fresh decision', async () => {
    const { run, loaded, send, ramp, refresh } = setup();
    let rejectFirst, resolveSecond;
    send.mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }));
    const stop = run();
    await vi.advanceTimersByTimeAsync(1);
    loaded();
    await vi.advanceTimersByTimeAsync(1201);
    expect(ramp.renderDeferredAd).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(29000);
    refresh();
    rejectFirst(new Error('late'));
    await vi.advanceTimersByTimeAsync(1);
    expect(ramp.renderDeferredAd).toHaveBeenCalledOnce();
    resolveSecond({ ok: false });
    await vi.advanceTimersByTimeAsync(1);
    expect(ramp.renderDeferredAd).toHaveBeenCalledTimes(2);
    stop();
  });

  it.each(['first load', 'no header bid', 'paid', 'frame reload', 'hidden', 'changed', 'decode error'])('verifies the creative before handoff (%s)', async scenario => {
    const { container, pubads, ramp, slot, run, refresh, send, loaded } = setup();
    const bounds = () => ({ left: 0, top: 0, width: 320, height: 50 });
    const frame = Object.assign(new EventTarget(), { id: 'google_ads_iframe_test', isConnected: true, getBoundingClientRect: bounds });
    let paid = null;
    container.querySelector = () => paid;
    container.querySelectorAll = () => paid ? [paid] : [];
    pubads.clear = vi.fn(() => { paid = null; return true; });
    document.elementFromPoint = () => paid || container;
    const link = { style: {}, append: vi.fn(), remove: vi.fn() };
    document.createElement = () => link;
    vi.stubGlobal('Image', class {
      style = {}; naturalWidth = 728; naturalHeight = 90;
      decode = async () => { if (scenario === 'decode error') throw new Error('image failed'); };
      getBoundingClientRect = bounds;
    });
    const host = { parentElement: container, append: vi.fn(), replaceChildren: vi.fn() };
    const rotation = {};
    const unbind = bindBackfill(container, host, pubads, ramp, send, '320x50', rotation);
    const stop = run({ host, rotation });
    const event = type => pubads.dispatchEvent(Object.assign(new Event(type), { slot, isEmpty: false }));
    await vi.advanceTimersByTimeAsync(1);
    const first = scenario === 'first load';
    const noBid = scenario === 'no header bid';
    if (!first) {
      loaded(!noBid);
      await vi.advanceTimersByTimeAsync(1);
      event('slotRequested');
      event('slotRenderEnded');
      await vi.advanceTimersByTimeAsync(500);
      paid = frame;
      event('slotOnload');
      if (scenario === 'frame reload') {
        await vi.advanceTimersByTimeAsync(5000);
        frame.dispatchEvent(new Event('load'));
        expect(rotation.remaining(ramp.settings.slots.one)).toBe(30000);
      }
      await vi.advanceTimersByTimeAsync(29500);
    }
    send.mockResolvedValueOnce({ token: 'offer', image: 'https://example.org/image', creativeSize: '728x90', destination: ad.destination })
      .mockResolvedValue({ ok: true });
    if (first) loaded();
    else refresh();
    await vi.advanceTimersByTimeAsync(499);
    expect(pubads.clear).not.toHaveBeenCalled();
    if (scenario === 'hidden') document.hidden = true;
    if (scenario === 'changed') {
      frame.src = 'new';
      frame.dispatchEvent(new Event('load'));
    }
    await vi.advanceTimersByTimeAsync(300);
    if (['hidden', 'changed', 'decode error'].includes(scenario)) {
      expect(pubads.clear).not.toHaveBeenCalled();
      expect(host.append).not.toHaveBeenCalled();
      expect(ramp.renderDeferredAd).toHaveBeenCalledTimes(2);
      stop();
      unbind();
      return;
    }
    if (first) expect(pubads.clear).not.toHaveBeenCalled();
    else expect(pubads.clear).toHaveBeenCalledWith([slot]);
    expect(host.append).toHaveBeenCalledOnce();
    expect(link.href).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1300);
    expect(link.href).toBe(ad.destination);
    expect(send.mock.calls.map(([action]) => action)).toEqual(first || noBid ? ['direct', 'view'] : ['direct', 'direct', 'view']);
    expect(ramp.renderDeferredAd).toHaveBeenCalledTimes(first ? 0 : 1);
    await vi.advanceTimersByTimeAsync(29000);
    expect(ramp.requestAd).toHaveBeenCalledTimes(2);
    stop();
    unbind();
  });
  it('cannot replace an ad if GPT requests the slot before the decision arrives', async () => {
    const { run, pubads, slot, normal, ramp, loaded } = setup();
    const stop = run({ send: () => new Promise(() => {}) });
    await vi.advanceTimersByTimeAsync(1);
    loaded();
    pubads.dispatchEvent(Object.assign(new Event('slotRequested'), { slot }));
    await vi.advanceTimersByTimeAsync(6500);
    expect(ramp.renderDeferredAd).not.toHaveBeenCalled();
    expect(normal).not.toHaveBeenCalled();
    stop();
  });
  it('falls back exactly once if the SDK never signals, and ignores late events', async () => {
    const { run, loaded, normal, send, ramp } = setup();
    const stop = run();
    await vi.advanceTimersByTimeAsync(6500);
    loaded();
    expect(normal).toHaveBeenCalledOnce();
    expect(ramp.renderDeferredAd).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    stop();
  });
  it('never waits indefinitely on the delivery API or starts a stale slot after cleanup', async () => {
    const { run, normal, ramp } = setup();
    const modes = () => new Promise(() => {});
    const stop = run({ modes });
    await vi.advanceTimersByTimeAsync(251);
    stop();
    run({ modes })();
    await vi.advanceTimersByTimeAsync(6500);
    expect(normal).toHaveBeenCalledOnce();
    expect(ramp.spaAds).not.toHaveBeenCalled();
  });
});
