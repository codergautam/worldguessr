import { afterEach, describe, expect, it, vi } from 'vitest';
import { canBackfill, countryCode, countryTotals, countryRows, inventorySummary } from '../shared/bannerDelivery.js';
import { bindBackfill } from '../components/utils/bannerDelivery.js';
import handler, { NETWORK_DAILY_ADS, delivery, network } from '../api/bannerDelivery.js';
import { BannerInventory, BannerNetworkDay, BannerTicket } from '../models/BannerInventory.js';
import Campaign from '../models/Campaign.js';

const campaign = { delivery: 'backfill', size: '728x90', name: 'City', client: 'Example', destination: 'https://example.org', image: 'banner', allAges: true };
describe('incremental inventory', () => {
  it('requires an explicit general audience campaign and a complete banner', () => {
    expect(canBackfill(campaign)).toBe(true);
    for (const patch of [{ delivery: 'manual' }, { delivery: 'measure' }, { size: '320x50' }, { allAges: false },
      { image: '' }, { destination: '' }]) {
      expect(canBackfill({ ...campaign, ...patch })).toBe(false);
    }
  });
  it('keeps incomplete and pre-tracking data in Unknown without double counting', () => {
    const days = [
      { date: '2026-12-20', impressions: 4, clicks: 1 },
      { date: '2026-12-21', impressions: 7, clicks: 2, countries: {
        CA: { impressions: 3, clicks: 1 }, DE: { impressions: 2 }, ZZ: { impressions: 1, clicks: 1 }
      } }
    ];
    expect(countryTotals(days, ['impressions', 'clicks'])).toEqual({
      CA: { impressions: 3, clicks: 1 }, DE: { impressions: 2, clicks: 0 }, ZZ: { impressions: 6, clicks: 2 }
    });
    expect(countryRows(days, 'CA', ['impressions', 'clicks']).map(row => row.impressions)).toEqual([0, 3]);
    expect(countryCode('ca')).toBe('CA');
    for (const missing of ['XX', 'T1', 'UU', '$x.y', '', undefined]) expect(countryCode(missing)).toBe('ZZ');
  });
  it('excludes today and the first partial day, and includes zero days', () => {
    const rows = [{ _id: '2026-12-17', viewable: 800 }, { _id: '2026-12-18', viewable: 100 },
      { _id: '2026-12-20', viewable: 50 }, { _id: '2026-12-21', viewable: 500 }];
    expect(inventorySummary(rows, '2026-12-21')).toMatchObject({ days: 3, average: 50, month: 1500 });
    expect(inventorySummary(rows.slice(-1), '2026-12-21').month).toBeNull();
  });
});

// Chromium reports the slot and its image as not visible whenever the game's
// transparent navbar lies over them, so paint visibility is false throughout.
function stack(covered = false, size = '728x90') {
  const handlers = {};
  const pubads = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    removeEventListener: (name, fn) => { if (handlers[name] === fn) delete handlers[name]; }
  };
  const slot = { getSlotElementId: () => 'head2', getSlotId: () => 'test_0' };
  const element = { isConnected: true };
  const unit = { slot, element, imps: 0, refreshes: 0, isEmpty: true, rules: { refresh: { blankAdSetting: 'next' } } };
  const ramp = { settings: { slots: { head2: unit } }, configurations: { houseAds: {} }, blockRefresh: vi.fn() };
  let creative = false;
  const container = { isConnected: true, dataset: { backfill: 'yes' }, contains: e => e === element,
    querySelector: () => creative ? {} : null };
  const host = { parentElement: { contains: node => node === element }, replaceChildren: vi.fn(), append: vi.fn(),
    getBoundingClientRect: () => ({ left: 0, top: 5, width: 728, height: 90 }) };
  const send = vi.fn(async action => action === 'blank' ? { token: 'one' } : action === 'offer'
    ? { image: 'img', destination: 'https://example.org', client: 'Demo' } : { ok: true });
  const img = { style: {} };
  const doc = { hidden: false, createElement: tag => tag === 'img' ? img : { style: {}, append: vi.fn() }, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  doc.elementFromPoint = () => covered ? {} : element;
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const observers = new Set();
  const mutation = () => [...observers].forEach(fn => fn());
  vi.stubGlobal('MutationObserver', class { constructor(fn) { this.fn = fn; } observe() { observers.add(this.fn); } disconnect() { observers.delete(this.fn); } });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(fn) { this.fn = fn; }
    observe(target) {
      this.fn([{ target, intersectionRatio: 1, isVisible: false }]);
    }
    disconnect() {}
  });
  const stop = bindBackfill(container, host, pubads, ramp, send, size);
  const request = () => handlers.slotRequested({ slot });
  const render = (isEmpty = true, slotContentChanged = !isEmpty) => handlers.slotRenderEnded({ slot, isEmpty, slotContentChanged });
  function paid(early = false) {
    request();
    const frame = { id: 'google_ads_iframe_test_0', tagName: 'IFRAME', isConnected: true,
      getBoundingClientRect: host.getBoundingClientRect, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    element.contains = node => node === frame;
    container.querySelector = () => creative ? frame : null;
    container.querySelectorAll = () => creative ? [frame] : [];
    document.elementFromPoint = () => covered ? {} : creative ? frame : element;
    host.parentElement.contains = node => node === element || node === frame;
    pubads.clear = vi.fn(() => { creative = false; frame.isConnected = false; return true; });
    creative = true;
    unit.isEmpty = false;
    unit.imps++;
    if (early) handlers.slotOnload?.({ slot });
    render(false);
    if (!early) handlers.slotOnload?.({ slot });
    return frame;
  }
  return { request, render, paid, pubads, send, stop, host, img, handlers, ramp, unit, container,
    cover() { covered = true; },
    uncover() { covered = false; },
    inMatch(yes) { container.dataset.backfill = yes ? 'yes' : 'no'; mutation(); },
    startAuction() { unit.refreshes++; mutation(); },
    takeover() { creative = true; mutation(); } };
}

describe('incremental banner lifecycle', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it('fits a verified wide creative inside a small blank and limits the click area to the image', async () => {
    vi.useFakeTimers();
    const s = stack(false, '320x50');
    const destination = 'https://example.org';
    s.send.mockResolvedValueOnce({ token: 'one' }).mockResolvedValueOnce({
      image: 'https://cdn.example.org/ad', creativeSize: '728x90', destination
    });
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(1200);
    expect(s.send.mock.calls[0][1].size).toBe('320x50');
    Object.assign(s.img, { style: {}, naturalWidth: 728, naturalHeight: 90 });
    s.img.onload();
    const link = s.host.append.mock.calls[0][0];
    expect(parseFloat(link.style.width)).toBe(320);
    expect(parseFloat(link.style.height)).toBeCloseTo(320 * 90 / 728);
    expect(link.href).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1200);
    expect(link.href).toBe(destination);
    s.request();
    expect(s.host.replaceChildren).toHaveBeenCalled();
    s.stop();
  });
  it.each([728, 320])('checks a hosted image of width %i before releasing a retained ad', async width => {
    vi.useFakeTimers();
    const s = stack();
    const image = 'https://cdn.example.org/serve/?cid=5';
    const destination = 'https://example.org/visit?bta=42&nci=1';
    s.send.mockResolvedValueOnce({ token: 'one' }).mockResolvedValueOnce({ image, destination });
    s.paid();
    await vi.advanceTimersByTimeAsync(31000);
    s.unit.isEmpty = true;
    s.request(); s.render(true, false);
    await vi.advanceTimersByTimeAsync(1500);
    expect(s.img).toMatchObject({ src: image, referrerPolicy: 'no-referrer' });
    Object.assign(s.img, { naturalWidth: width, naturalHeight: 90 });
    s.img.onload();
    await vi.advanceTimersByTimeAsync(1200);
    if (width === 728) {
      expect(s.pubads.clear).toHaveBeenCalledOnce();
      expect(s.host.append.mock.calls[0][0]).toMatchObject({ href: destination, target: '_top' });
      expect(s.send).toHaveBeenLastCalledWith('view', { token: 'one' });
    } else {
      expect(s.pubads.clear).not.toHaveBeenCalled();
      expect(s.host.append).not.toHaveBeenCalled();
      expect(s.send).toHaveBeenCalledTimes(2);
    }
    s.stop();
  });
  it('does not compete with a fill, an unknown response, or a late empty from a previous slot', async () => {
    vi.useFakeTimers();
    const s = stack();
    s.request(); s.render(false); s.render();
    s.request(); s.render(null);
    s.request(); s.unit.slot = {}; s.render();
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.send).not.toHaveBeenCalled();
    expect(s.ramp.blockRefresh).not.toHaveBeenCalled();
    s.stop();
    expect(s.handlers).toEqual({});
  });
  it.each(['house', 'active house', 'creative', 'hidden', 'covered', 'disallowed', 'immediate'])('does not offer on %s', async reason => {
    vi.useFakeTimers();
    const s = stack(reason === 'covered');
    if (reason === 'house') s.ramp.configurations.houseAds['728x90'] = {};
    if (reason === 'active house') s.ramp.activeConfig = { houseAds: { '728x90': {} } };
    if (reason === 'creative') s.takeover();
    if (reason === 'hidden') document.hidden = true;
    if (reason === 'disallowed') s.container.dataset.backfill = 'no';
    if (reason === 'immediate') s.unit.rules.refresh.blankAdSetting = 'immediately';
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(2500);
    expect(s.send.mock.calls.map(c => c[0])).not.toContain('offer');
    expect(s.host.append).not.toHaveBeenCalled();
    s.stop();
  });
  it('distinguishes a queue blank from a remaining Playwire iframe', async () => {
    const s = stack();
    s.inMatch(false);
    s.request(); s.render();
    await Promise.resolve();
    expect(s.send).toHaveBeenCalledWith('blank', { candidate: false, reason: 'outsideGame', retained: false });
    s.inMatch(true);
    s.container.querySelector = () => ({ tagName: 'IFRAME' });
    s.request(); s.render();
    await Promise.resolve();
    expect(s.send).toHaveBeenLastCalledWith('blank', { candidate: false, reason: 'iframe', retained: false });
    s.stop();
  });
  it('cancels an offer still in flight on the next request', async () => {
    vi.useFakeTimers();
    const s = stack();
    let resolve;
    s.send.mockResolvedValueOnce({ token: 'one' }).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(1100);
    s.request();
    resolve({ image: 'img' });
    await vi.advanceTimersByTimeAsync(1);
    expect(s.host.append).not.toHaveBeenCalled();
    s.stop();
  });
  it.each(['refresh', 'takeover', 'unmount'])('removes a loading banner before it counts on %s', async reason => {
    vi.useFakeTimers();
    const s = stack();
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(1100);
    s.img.onload();
    expect(s.host.append).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(999);
    if (reason === 'refresh') s.request();
    if (reason === 'takeover') s.takeover();
    if (reason === 'unmount') s.stop();
    await vi.advanceTimersByTimeAsync(2500);
    expect(s.host.replaceChildren).toHaveBeenCalledOnce();
    expect(s.send.mock.calls.map(c => c[0])).toEqual(['blank', 'offer']);
    expect(s.ramp.blockRefresh).not.toHaveBeenCalled();
  });
  it.each([30000, 30700])('tracks late clicks through bidding until a request at %i ms', async requestAt => {
    vi.useFakeTimers();
    const s = stack();
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(1100);
    s.img.onload();
    const link = s.host.append.mock.calls[0][0];
    await vi.advanceTimersByTimeAsync(26500);
    s.startAuction();
    await vi.advanceTimersByTimeAsync(900);
    link.onclick();
    expect(s.send.mock.calls.map(c => c[0])).toEqual(['blank', 'offer', 'view', 'click']);
    await vi.advanceTimersByTimeAsync(requestAt - 28500);
    expect(s.host.replaceChildren).not.toHaveBeenCalled();
    s.request();
    expect(s.host.replaceChildren).toHaveBeenCalledOnce();
    link.onclick();
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.send).toHaveBeenCalledTimes(4);
    expect(s.host.replaceChildren).toHaveBeenCalledOnce();
    expect(s.ramp.blockRefresh).not.toHaveBeenCalled();
    s.stop();
  });
  it('expires a displayed banner after 30 seconds if Playwire never requests again', async () => {
    vi.useFakeTimers();
    const s = stack();
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(1300);
    s.img.onload();
    await vi.advanceTimersByTimeAsync(29999);
    expect(s.host.replaceChildren).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(s.host.replaceChildren).toHaveBeenCalledOnce();
    expect(s.send.mock.calls.map(c => c[0])).toEqual(['blank', 'offer', 'view']);
    s.stop();
  });
  it('does not mount a late image after the next auction starts', async () => {
    vi.useFakeTimers();
    const s = stack();
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(1100);
    s.startAuction();
    s.img.onload();
    expect(s.host.append).not.toHaveBeenCalled();
    s.stop();
  });
  it('never bills a covered image even after the empty placement qualified', async () => {
    vi.useFakeTimers();
    const s = stack();
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(1100);
    expect(s.send.mock.calls.map(c => c[0])).toEqual(['blank', 'offer']);
    s.cover();
    s.img.onload();
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.send).toHaveBeenCalledTimes(2);
    s.stop();
  });
  it('rechecks the blank before requesting a banner', async () => {
    vi.useFakeTimers();
    const s = stack();
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(900);
    s.cover();
    await vi.advanceTimersByTimeAsync(200);
    expect(s.send.mock.calls.map(c => c[0])).toEqual(['blank']);
    s.stop();
  });
  it('waits for a covered slot or image to clear, then needs a full clear second', async () => {
    vi.useFakeTimers();
    const s = stack(true);
    const actions = () => s.send.mock.calls.map(c => c[0]);
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(3000);
    expect(actions()).toEqual(['blank']);
    s.uncover();
    await vi.advanceTimersByTimeAsync(900);
    expect(actions()).toEqual(['blank']);
    await vi.advanceTimersByTimeAsync(400);
    expect(actions()).toEqual(['blank', 'offer']);
    s.img.onload();
    await vi.advanceTimersByTimeAsync(500);
    s.cover();
    await vi.advanceTimersByTimeAsync(300);
    s.uncover();
    await vi.advanceTimersByTimeAsync(900);
    expect(actions()).toEqual(['blank', 'offer']);
    await vi.advanceTimersByTimeAsync(400);
    expect(actions()).toEqual(['blank', 'offer', 'view']);
    s.stop();
  });
  it('checks every empty refresh in a match but skips the queue on the same slot', async () => {
    vi.useFakeTimers();
    const s = stack();
    const actions = () => s.send.mock.calls.splice(0).map(c => c[0]);
    const next = async () => {
      s.startAuction();
      s.request(); s.render();
      await vi.advanceTimersByTimeAsync(5000);
      return actions();
    };
    s.inMatch(false);
    s.request(); s.render(false);
    s.unit.imps++;
    expect(await next()).toEqual(['blank']);
    s.inMatch(true);
    expect(await next()).toEqual(['blank', 'offer']);
    expect(await next()).toEqual(['blank', 'offer']);
    s.inMatch(false);
    expect(await next()).toEqual(['blank']);
    s.inMatch(true);
    expect(await next()).toEqual(['blank', 'offer']);
    s.stop();
  });
  it.each([true, false])('retires only a known fill after 30 visible seconds with the replacement ready (early load %s)', async early => {
    vi.useFakeTimers();
    const s = stack();
    s.paid(early);
    await vi.advanceTimersByTimeAsync(29900);
    s.startAuction(); s.request(); s.unit.isEmpty = true; s.render();
    await vi.advanceTimersByTimeAsync(99);
    expect(s.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.send).toHaveBeenCalledWith('blank', { candidate: true, reason: 'eligible', retained: true });
    expect(s.pubads.clear).not.toHaveBeenCalled();
    s.img.onload();
    expect(s.pubads.clear).toHaveBeenCalledWith([s.unit.slot]);
    expect(s.host.append).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1100);
    s.startAuction(); s.request(); s.render();
    await vi.advanceTimersByTimeAsync(1200);
    s.img.onload();
    await vi.advanceTimersByTimeAsync(1100);
    expect(s.pubads.clear).toHaveBeenCalledOnce();
    expect(s.send.mock.calls.map(c => c[0])).toEqual(['blank', 'offer', 'view', 'blank', 'offer', 'view']);
    s.startAuction(); s.paid();
    expect(s.host.replaceChildren).toHaveBeenCalledTimes(2);
    s.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['measure', 'changed', 'other', 'hidden', 'covered', 'navigation', 'failed', 'remains', 'new auction', 'unmount'])('protects the previous creative on %s', async reason => {
    vi.useFakeTimers();
    const s = stack();
    const frame = s.paid();
    if (reason === 'measure') s.send.mockResolvedValueOnce({ token: 'test' }).mockResolvedValue({ ok: false });
    if (reason === 'hidden') document.hidden = true;
    if (reason === 'covered') s.cover();
    await vi.advanceTimersByTimeAsync(31000);
    if (reason === 'other') s.container.querySelectorAll = () => [frame, {}];
    if (reason === 'failed' || reason === 'remains') s.pubads.clear.mockImplementation(() => reason === 'remains');
    s.startAuction(); s.request(); s.unit.isEmpty = true; s.render(true, reason === 'changed');
    await vi.advanceTimersByTimeAsync(1800);
    if (reason === 'measure') expect(s.send.mock.calls.map(c => c[0])).toEqual(['blank', 'offer']);
    if (reason === 'new auction') s.startAuction();
    if (reason === 'navigation') frame.addEventListener.mock.calls.find(([name]) => name === 'load')[1]();
    if (reason === 'unmount') s.stop();
    s.img.onload?.();
    expect(s.host.append).not.toHaveBeenCalled();
    expect(s.pubads.clear).toHaveBeenCalledTimes(['failed', 'remains'].includes(reason) ? 1 : 0);
    s.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts only foreground time and cancels the wait if a new fill arrives', async () => {
    vi.useFakeTimers();
    const s = stack();
    s.paid();
    await vi.advanceTimersByTimeAsync(20000);
    document.hidden = true;
    await vi.advanceTimersByTimeAsync(10000);
    document.hidden = false;
    s.startAuction(); s.request(); s.unit.isEmpty = true; s.render();
    await vi.advanceTimersByTimeAsync(9500);
    expect(s.send).not.toHaveBeenCalled();
    s.startAuction(); s.paid();
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.send.mock.calls).toEqual([['blank', { candidate: false, reason: 'auction', retained: false }]]);
    expect(s.host.append).not.toHaveBeenCalled();
    s.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses fresh tickets on consecutive blanks between paid fills without changing Playwire refreshes', async () => {
    vi.useFakeTimers();
    const s = stack();
    s.request(); s.render(false);
    s.unit.imps++;
    for (const token of ['a', 'b']) {
      s.startAuction();
      s.request();
      s.send.mockResolvedValueOnce({ token });
      s.render();
      await vi.advanceTimersByTimeAsync(1100);
      expect(s.send).toHaveBeenLastCalledWith('offer', { token });
      s.img.onload();
      await vi.advanceTimersByTimeAsync(28900);
      expect(s.send).toHaveBeenLastCalledWith('view', { token });
    }
    s.startAuction();
    s.request();
    expect(s.host.replaceChildren).toHaveBeenCalledTimes(2);
    s.render(false);
    await vi.advanceTimersByTimeAsync(30000);
    expect(s.send.mock.calls.map(([action]) => action)).toEqual(['blank', 'offer', 'view', 'blank', 'offer', 'view']);
    expect(s.ramp.blockRefresh).not.toHaveBeenCalled();
    s.stop();
  });
  it('measures each refresh once even when no direct ad is due', async () => {
    vi.useFakeTimers();
    const s = stack();
    for (const token of ['a', 'b']) {
      s.send.mockResolvedValueOnce({ token }).mockResolvedValueOnce({ ok: false });
      s.startAuction();
      s.request(); s.render(); s.render();
      await vi.advanceTimersByTimeAsync(30000);
      expect(s.send).toHaveBeenLastCalledWith('offer', { token });
    }
    expect(s.send).toHaveBeenCalledTimes(4);
    expect(s.host.append).not.toHaveBeenCalled();
    s.stop();
  });
  it('only counts a loaded creative after a second, and removes it on refresh', async () => {
    vi.useFakeTimers();
    const s = stack();
    s.request(); s.render();
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.send.mock.calls.map(c => c[0])).toEqual(['blank', 'offer']);
    expect(s.host.append).not.toHaveBeenCalled();
    s.img.onload();
    await vi.advanceTimersByTimeAsync(999);
    expect(s.send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    const link = s.host.append.mock.calls[0][0];
    link.onauxclick({ button: 2 });
    expect(s.send).toHaveBeenCalledTimes(3);
    link.onauxclick({ button: 1 });
    expect(s.send.mock.calls.map(c => c[0])).toEqual(['blank', 'offer', 'view', 'click']);
    s.request();
    expect(s.host.replaceChildren).toHaveBeenCalledOnce();
    s.stop();
  });
});

describe('banner abuse limits', () => {
  afterEach(() => vi.restoreAllMocks());
  const from = ip => ({ headers: { 'cf-connecting-ip': ip, 'x-forwarded-for': String(Math.random()) } });
  const response = () => ({ set() {}, status(code) { this.code = code; return this; }, send() {},
    sendStatus(code) { this.code = code; }, json(data) { this.data = data; } });

  it('counts only recognized exclusion reasons and still accepts older clients', async () => {
    const update = vi.spyOn(BannerInventory, 'updateOne').mockResolvedValue({});
    for (const reason of ['iframe', 'bad.key', undefined]) {
      await delivery({ method: 'POST', body: { action: 'blank', candidate: false, reason }, headers: {} }, response());
    }
    expect(update.mock.calls[0][1].$inc['reasons.iframe']).toBe(1);
    for (const [, change] of update.mock.calls.slice(1)) {
      expect(Object.keys(change.$inc).some(k => k.startsWith('reasons.'))).toBe(false);
    }
  });

  it('attributes a recovered opportunity to its original ticket and counts it only once in viewable', async () => {
    const update = vi.spyOn(BannerInventory, 'updateOne').mockResolvedValue({});
    const create = vi.spyOn(BannerTicket, 'create').mockResolvedValue({});
    vi.spyOn(Campaign, 'find').mockReturnValue({ select: () => ({ lean: async () => [] }) });
    const headers = { 'cf-ipcountry': 'CA' };
    const res = response();
    await delivery({ method: 'POST', headers, body: { action: 'blank', candidate: true, reason: 'eligible', retained: true } }, res);
    const ticket = create.mock.calls[0][0];
    expect(ticket.retained).toBe(true);
    expect(update.mock.calls[0][1].$inc).toMatchObject({ blanks: 1, 'rotation.blanks': 1, 'countries.CA.rotation.blanks': 1 });
    vi.spyOn(BannerTicket, 'findOneAndUpdate').mockReturnValue({ lean: async () => ticket });
    await delivery({ method: 'POST', headers: {}, body: { action: 'offer', token: res.data.token, retained: false } }, res);
    expect(update.mock.calls[1][1].$inc).toMatchObject({ viewable: 1, 'rotation.viewable': 1, 'rotation.recovered': 1,
      'countries.CA.rotation.recovered': 1 });
    expect(res.data).toEqual({ ok: false });
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('identifies a network by the Cloudflare address and the IPv6 /64', () => {
    expect(network(from('203.0.113.9'))).toBe('203.0.113.9');
    expect(network(from('::ffff:203.0.113.9'))).toBe('203.0.113.9');
    expect(network(from('::ffff:cb00:7109'))).toBe('203.0.113.9');
    expect(network(from('2001:db8:1:2:aaaa::1'))).toBe('2001:db8:1:2');
    expect(network(from('2001:0DB8:0001:0002::1'))).toBe('2001:db8:1:2');
    expect(network(from('2001:db8:1:2:3:4:5:6'))).toBe('2001:db8:1:2');
    expect(network(from('2001:db8::1'))).toBe('2001:db8:0:0');
    expect(network(from('::1'))).toBe('0:0:0:0');
  });
  it('stops requests that rotate the forwarded header', async () => {
    const codes = [];
    for (let i = 0; i < 241; i++) {
      const res = response();
      await handler({ method: 'POST', ...from('198.51.100.1') }, res);
      codes.push(res.code);
    }
    expect(codes.slice(0, 240).every(code => code === 403)).toBe(true);
    expect(codes[240]).toBe(429);
  });
  it('charges the network quota only for reserved ads and stops at a capped counter', async () => {
    const quota = vi.spyOn(BannerNetworkDay, 'updateOne').mockResolvedValue({ modifiedCount: 1 });
    vi.spyOn(BannerInventory, 'updateOne').mockResolvedValue({});
    vi.spyOn(BannerTicket, 'updateOne').mockResolvedValue({});
    vi.spyOn(BannerTicket, 'findOneAndUpdate').mockReturnValue({ lean: async () => ({ country: 'CA' }) });
    const live = { ...campaign, _id: 'one', start: '2020-01-01', end: '2020-01-01', cap: 1e6, cpm: 1, days: [] };
    let due = [];
    vi.spyOn(Campaign, 'find').mockReturnValue({ select: () => ({ lean: async () => due }) });
    vi.spyOn(Campaign, 'findOneAndUpdate').mockReturnValue({ lean: async () => live });
    const offer = async ip => {
      const res = response();
      await delivery({ method: 'POST', body: { action: 'offer', token: 'x'.repeat(36) }, ...from(ip) }, res);
      return !!res.data.image;
    };
    const ip = '198.51.100.2';
    expect(await offer(ip)).toBe(false);
    expect(quota).not.toHaveBeenCalled();
    due = [{ ...live, cap: 0 }];
    expect(await offer(ip)).toBe(false);
    expect(quota).not.toHaveBeenCalled();
    due = [live];
    // A competing tab can take the last slot after the pacing check.
    Campaign.findOneAndUpdate.mockReturnValueOnce({ lean: async () => null });
    expect(await offer(ip)).toBe(false);
    const [key, update] = quota.mock.calls[0];
    expect(key._id).not.toContain(ip);
    expect(update[0].$set.offers.$min[0]).toBe(NETWORK_DAILY_ADS);
    expect(quota).toHaveBeenLastCalledWith(key, { $inc: { offers: -1 } });
    Campaign.findOneAndUpdate.mockClear();
    quota.mockResolvedValueOnce({ modifiedCount: 0, upsertedCount: 0 });
    expect(await offer(ip)).toBe(false);
    expect(Campaign.findOneAndUpdate).not.toHaveBeenCalled();
    quota.mockResolvedValueOnce({ modifiedCount: 0, upsertedCount: 1 });
    expect(await offer('198.51.100.3')).toBe(true);
    expect(quota.mock.calls.at(-1)[0]).not.toEqual(key);
  });
});
