import { describe, expect, it, vi, afterEach } from 'vitest';
import { createSimulator, examples } from '../scripts/banner-demo/campaign.js';
import { observeFill } from '../scripts/banner-demo/observeFill.js';
import { dailyReport, summary, totals } from '../shared/campaigns.js';
import { inventoryRevenue, inventorySince } from '../shared/bannerDelivery.js';
import { estimateProfit, validComparison } from '../shared/campaignProfit.js';
import handler, { validateCampaign } from '../api/campaigns.js';
import Campaign from '../models/Campaign.js';
import User from '../models/User.js';

const today = '2026-12-21';
const input = {
  name: 'Test', client: 'Agency', cap: 5000000, cpm: 1.5,
  start: today, end: '2027-01-19', size: '728x90', destination: 'https://example.org'
};

describe('Playwire banner observation', () => {
  it('matches GPT requests by slot instance and separates first blanks from refreshes and house inventory', () => {
    const handlers = {};
    const pubads = {
      addEventListener: (name, fn) => { handlers[name] = fn; },
      removeEventListener: vi.fn()
    };
    let winner;
    const unsubscribe = vi.fn();
    const ramp = { settings: { slots: {} }, configurations: { houseAds: { '300x250': {} } },
      onAdRendered: fn => { winner = fn; return unsubscribe; } };
    const unit = (name, placement, width) => {
      const slot = { getSlotElementId: () => name };
      const element = { isConnected: true, dataset: { selectorId: placement }, closest: () => ({ dataset: { width } }) };
      return ramp.settings.slots[name] = { slot, element, refreshes: 0 };
    };
    const probe = observeFill(pubads, ramp);
    const first = unit('standard_iab_head2', 'pw-game-ad-3', '728');
    handlers.slotRequested(first);
    handlers.slotRenderEnded({ slot: first.slot, isEmpty: true, size: null });
    handlers.slotRenderEnded({ slot: first.slot, isEmpty: true });
    first.refreshes++;
    handlers.slotRequested(first);
    handlers.slotRenderEnded({ slot: first.slot, isEmpty: false });
    const win = { adUnit: 'standard_iab_head2', bidder: 'Google', cpm: 1.5, currency: 'USD', utm: { private: 'ignore' } };
    winner(win);
    winner(win);
    handlers.slotRequested(first);
    handlers.slotRenderEnded({ slot: first.slot, isEmpty: true });
    handlers.slotRequested(first);
    const second = unit('standard_iab_head2', 'pw-game-ad-4', '728');
    handlers.slotRenderEnded({ slot: first.slot, isEmpty: true });
    handlers.slotRequested(second);
    const home = unit('standard_iab_cntr1', 'pw-home-ad-5', '300');
    handlers.slotRequested(home);
    handlers.slotRenderEnded({ slot: home.slot, isEmpty: true });
    expect(probe.rows()).toEqual([
      { placement: 'game', size: '728x90', requests: 5, fills: 1, blanks: 2, firstBlankCandidates: 1, unresolved: 2,
        bidders: [{ name: 'Google', wins: 1, priced: 1, cpmSum: 1.5 }] },
      { placement: 'home', size: '300x250', requests: 1, fills: 0, blanks: 1, firstBlankCandidates: 0, unresolved: 0, bidders: [] }
    ]);
    winner({ ...win, currency: 'EUR', bidder: 'Another bidder' });
    handlers.slotRenderEnded({ slot: second.slot, isEmpty: false });
    expect(probe.rows()[0].bidders[1]).toEqual({ name: 'Another bidder', wins: 1, priced: 0, cpmSum: 0 });
    expect(validComparison({ backfill: 0, sample: probe.rows()[0] }, '728x90')).toBe(true);
    probe.stop();
    expect(pubads.removeEventListener).toHaveBeenCalledTimes(2);
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});

describe('direct campaign comparison', () => {
  const sample = { size: '728x90', placement: 'game', fills: 80, blanks: 20, requests: 110, bidders: [
    { name: 'Bidder A', wins: 60, priced: 60, cpmSum: 60 },
    { name: 'Bidder B', wins: 20, priced: 20, cpmSum: 40 }
  ] };
  const stats = { impressions: 10000, spend: 15 };
  it('uses weighted value per resolved request, only on reserved placements', () => {
    expect(estimateProfit(stats, { backfill: 40, sample })).toMatchObject({
      reserved: 6000, rpm: 1, cost: 6, profit: 9, margin: 0.6
    });
    expect(estimateProfit(stats, { backfill: 0, sample, netRpm: 2 }).profit).toBe(-5);
    expect(estimateProfit(stats, { backfill: 100 }).profit).toBe(15);
    expect(estimateProfit({ impressions: 0, spend: 0 }, { backfill: 0 }).margin).toBeNull();
  });
  it('does not price unknown wins at zero or accept mismatched samples', () => {
    const partial = { ...sample, bidders: sample.bidders.slice(0, 1) };
    expect(estimateProfit(stats, { backfill: 0, sample: partial }).profit).toBeNull();
    expect(estimateProfit(stats, { backfill: 0, sample: partial, netRpm: 0.8 }).profit).toBe(7);
    const good = { sample, backfill: 40, netRpm: null };
    expect(validComparison(good, '728x90')).toBe(true);
    expect(validComparison(good, '320x50')).toBe(false);
    for (const invalid of [{ backfill: 105 }, { netRpm: -1 }, { sample: { ...sample, requests: 1 } },
      { sample: { ...sample, bidders: [...sample.bidders, sample.bidders[0]] } }]) {
      expect(validComparison({ ...good, ...invalid }, '728x90')).toBe(false);
    }
  });
});

describe('measure-only inventory revenue', () => {
  it('subtracts the snapshot once, including country counts, without changing sitewide history', () => {
    const baseline = { _id: today, blanks: 20, candidates: 6, viewable: 4, countries: { CA: { viewable: 4 } },
      rotation: { blanks: 3, viewable: 2, recovered: 1 } };
    const rows = [{ _id: '2026-12-20', viewable: 70 },
      { _id: today, blanks: 27, candidates: 9, viewable: 6, countries: { CA: { viewable: 5 }, FR: { viewable: 1 } },
        rotation: { blanks: 10, viewable: 4, recovered: 2 } },
      { _id: '2026-12-22', viewable: 7 }];
    const result = inventorySince(rows, baseline);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ blanks: 7, candidates: 3, viewable: 2, countries: { CA: { viewable: 1 }, FR: { viewable: 1 } } });
    expect(result[0].rotation).toEqual({ blanks: 7, viewable: 2, recovered: 1 });
    expect(result[1]).toEqual(rows[2]);
    expect(inventorySince(rows)[1].countries.CA.viewable).toBe(5);
  });
  it('values only viewable slots inside the campaign without adding spend', () => {
    const c = { ...input, delivery: 'measure', days: [] };
    const rows = [{ _id: '2026-12-20', viewable: 1000 }, { _id: today, blanks: 7000, candidates: 460, viewable: 280 },
      { _id: '2026-12-22', viewable: 500 }];
    expect(inventoryRevenue(c, rows, today)).toEqual({ start: today, today: 0.42, total: 0.42 });
    expect(summary(c, today).spend).toBe(0);
    expect(inventoryRevenue(c, [], today).total).toBe(0);
  });
  it('uses cumulative daily pacing, allows catch-up and stops at the goal and end date', () => {
    const c = { ...input, delivery: 'measure', end: '2026-12-23', cap: 3000, cpm: 2, days: [] };
    const rows = [{ _id: today, viewable: 5000 }, { _id: '2026-12-22', viewable: 100 },
      { _id: '2026-12-23', viewable: 4000 }, { _id: '2026-12-24', viewable: 800 }];
    expect(inventoryRevenue(c, rows, '2026-12-22')).toEqual({ start: today, today: 0.2, total: 2.2 });
    expect(inventoryRevenue(c, rows, '2026-12-23')).toEqual({ start: today, today: 3.8, total: 6 });
    expect(inventoryRevenue(c, rows, '2026-12-24')).toEqual({ start: today, today: 0, total: 6 });
  });
});

describe('campaign delivery', () => {
  it('counts a placement and click once and rejects placements belonging to other campaigns', () => {
    const run = createSimulator();
    const c = { ...input, id: 'one', days: [] };
    const other = { ...input, id: 'two', days: [] };
    const id = run(c, 'show', null, today);
    expect(run(c, 'click', id, today)).toBeNull();
    expect(run(other, 'impression', id, today)).toBeNull();
    expect(run(c, 'impression', id, today)).toBe(true);
    expect(run(c, 'impression', id, today)).toBeNull();
    expect(run(c, 'click', id, today)).toBe(true);
    expect(run(c, 'click', id, today)).toBeNull();
    expect(summary(c, today)).toMatchObject({ impressions: 1, clicks: 1, spend: 0.0015 });
    expect(summary(other, today).impressions).toBe(0);
  });

  it('carries unused capacity, rejects stale views, and stops at the cap', () => {
    const run = createSimulator();
    const c = { ...input, id: 'one', days: [] };
    const tomorrow = '2026-12-22';
    expect(summary(c, today).target).toBe(166666);
    const id = run(c, 'show', null, today);
    expect(run(c, 'impression', id, tomorrow)).toBeNull();
    const pending = run(c, 'show', null, tomorrow);
    run(c, 'fill', null, tomorrow);
    expect(run(c, 'impression', pending, tomorrow)).toBeNull();
    expect(summary(c, tomorrow).impressions).toBe(333333);
    expect(run(c, 'show', null, tomorrow)).toBeNull();
    run(c, 'fill', null, c.end);
    expect(summary(c, c.end)).toMatchObject({ status: 'Completed', spend: 7500, impressions: 5000000 });
    expect(run(c, 'show', null, c.end)).toBeNull();
  });

  it('uses individual dates, prices and goals, including one-day campaigns', () => {
    const run = createSimulator();
    const c = { ...input, cpm: 2.25, cap: 120000, end: today, days: [] };
    expect(summary(c, '2026-12-20').status).toBe('Scheduled');
    expect(summary(c, '2026-12-22').status).toBe('Ended');
    expect(run({ ...c, paused: true }, 'show', null, today)).toBeNull();
    run(c, 'fill', null, today);
    expect(summary(c, today)).toMatchObject({ budget: 270, spend: 270, duration: 1 });
    const rows = examples(today).flatMap(example => summary(example, today).days);
    expect(totals(rows).ctr).toBe(totals(rows).clicks / totals(rows).impressions);
  });

  it('validates dates, goals, prices, destinations and changes to recorded campaigns', () => {
    expect(validateCampaign(input, [])).toBeUndefined();
    for (const invalid of [{ start: '2026-02-30' }, { end: '2020-05-01' }, { name: ' ' }, { cap: 0.1 },
      { cpm: 0 }, { cpm: Infinity }, { size: 'unknown' }, { destination: 'javascript:test' }, { image: 'http://example.com' }]) {
      expect(validateCampaign({ ...input, ...invalid }, [])).toBeTruthy();
    }
    expect(validateCampaign(input, [{ date: '2026-10-01', impressions: 1 }])).toBeTruthy();
    expect(validateCampaign(input, [{ date: today, impressions: input.cap + 1 }])).toBeTruthy();
  });
  it('requires explicit countries or explicit worldwide approval for automatic delivery', () => {
    const ad = { ...input, delivery: 'backfill', allAges: true, image: 'data:image/png;base64,YQ==' };
    for (const allowedCountries of [undefined, [], 'US', ['XX'], ['ZZ'], ['*', 'CA'], ['USA'], [null]]) {
      expect(validateCampaign({ ...ad, allowedCountries }, [])).toBeTruthy();
    }
    for (const allowedCountries of [['*'], ['CA', 'GB']]) {
      expect(validateCampaign({ ...ad, allowedCountries }, [])).toBeUndefined();
    }
  });
  it('accepts hosted images in every mode but still validates links, size and audience', () => {
    const ad = { ...input, delivery: 'measure', image: 'https://cdn.example.org/serve/?cid=5' };
    expect(validateCampaign(ad, [])).toBeUndefined();
    expect(validateCampaign({ ...ad, delivery: 'manual' }, [])).toBeUndefined();
    expect(validateCampaign({ ...ad, delivery: 'backfill', allAges: true, allowedCountries: ['CA'] }, [])).toBeUndefined();
    for (const patch of [
      { image: 'http://cdn.example.org/img' }, { image: 'https://name:pass@example.org' },
      { image: '<img src=x>' }, { image: 'https://example.org/" onerror="bad' },
      { destination: '' }, { destination: 'javascript:test' }, { size: '320x50' },
      { delivery: 'backfill', allAges: false, allowedCountries: ['CA'] },
      { delivery: 'backfill', allAges: true, allowedCountries: ['CA'], size: '320x50' }
    ]) expect(validateCampaign({ ...ad, ...patch }, [])).toBeTruthy();
  });
});

async function post(body) {
  const res = { set: vi.fn(), status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
  await handler({ method: 'POST', body }, res);
  expect(res.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  return res;
}

describe('client reports', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows every elapsed UTC day and keeps prior spend when narrowing the chart', () => {
    const c = { ...input, end: '2026-12-23', days: [
      { date: '2026-12-23', impressions: 3000, clicks: 6 },
      { date: today, impressions: 1000, clicks: 1 }
    ] };
    const rows = dailyReport(c, 0, '2026-12-25');
    expect(rows.map(r => [r.date, r.impressions, r.clicks, r.ctr, r.spend, r.totalSpend])).toEqual([
      [today, 1000, 1, 0.001, 1.5, 1.5],
      ['2026-12-22', 0, 0, 0, 0, 1.5],
      ['2026-12-23', 3000, 6, 0.002, 4.5, 6]
    ]);
    expect(dailyReport(c, 2, c.end)).toEqual(rows.slice(1));
    expect(rows.at(-1).totalSpend).toBe(summary(c).spend);
  });

  it('stops at today and retains day one, including fractional cents', () => {
    const c = { ...input, days: [{ date: today, impressions: 1, clicks: 0 }] };
    expect(dailyReport(c, 0, '2026-12-20')).toEqual([]);
    expect(dailyReport(c, 7, today)).toMatchObject([{ date: today, totalSpend: 0.0015 }]);
  });

  it('only grants management access to admins, never to a report key', async () => {
    const exists = vi.spyOn(User, 'exists').mockResolvedValue(null);
    for (const action of ['get', 'list', 'inventory', 'record', 'compare', 'edit', 'share', 'revoke', 'create', 'pause', 'resume']) {
      expect((await post({ action, key: 'a'.repeat(32) })).code).toBe(403);
      expect((await post({ action, secret: 'staff' })).code).toBe(403);
    }
    expect(exists).toHaveBeenCalledWith({ secret: 'staff', admin: true });
  });

  it('keeps hosted URLs and query parameters on edit without fetching a banner', async () => {
    vi.spyOn(User, 'exists').mockResolvedValue({ _id: 'admin' });
    const c = new Campaign({ ...input, delivery: 'measure', __v: 0, paused: true });
    vi.spyOn(c, 'save').mockResolvedValue(c);
    vi.spyOn(Campaign, 'findById').mockResolvedValue(c);
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'));
    const ad = { ...input, delivery: 'measure', image: 'https://cdn.example.org/serve/?cid=5',
      destination: 'https://example.org/visit?bta=42&nci=1' };
    const args = { id: c.id, secret: 'admin', version: 0, action: 'edit' };
    for (const delivery of ['measure', 'manual', 'backfill', 'sweep', 'outbid', 'measure']) {
      const allAges = !['measure', 'manual'].includes(delivery);
      if (allAges) c.paused = false;
      const response = await post({ ...args, input: { ...ad, delivery, allAges, allowedCountries: ['CA'] } });
      expect(response.data.toObject()).toMatchObject({ ...ad, delivery, paused: true, allAges });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('switches an existing campaign without rewriting its report or treating old sweep views as blanks', async () => {
    vi.spyOn(User, 'exists').mockResolvedValue({ _id: 'admin' });
    const ad = { ...input, delivery: 'sweep', image: 'https://cdn.example.org/banner?cid=5', allAges: true, allowedCountries: ['CA'] };
    const days = [{ date: today, impressions: 4, clicks: 1, countries: { CA: { impressions: 4, clicks: 1 } } }];
    const c = new Campaign({ ...ad, days, reportKey: 'x'.repeat(32), holds: [{ token: 'pending' }], __v: 3 });
    vi.spyOn(c, 'save').mockResolvedValue(c);
    vi.spyOn(Campaign, 'findById').mockResolvedValue(c);
    const edit = patch => post({ id: c.id, version: 3, secret: 'admin', action: 'edit', input: { ...ad, ...patch } });
    for (const patch of [{ delivery: 'manual' }, { delivery: 'outbid', size: '320x50' }, { cpm: 2 },
      { delivery: 'outbid', allAges: false }, { allowedCountries: [] }, { cap: 3 }]) {
      expect((await edit(patch)).code).toBe(400);
    }
    expect(c.save).not.toHaveBeenCalled();
    for (const delivery of ['backfill', 'measure', 'outbid', 'sweep']) {
      c.paused = false;
      const measuring = delivery === 'measure';
      const result = await edit({ delivery, allowedCountries: measuring ? undefined : ['CA'], allAges: !measuring });
      expect(result.data).toBe(c);
      expect(c.toObject()).toMatchObject({ delivery, days, reportKey: 'x'.repeat(32), paused: !measuring, allAges: !measuring,
        image: ad.image, destination: ad.destination, allowedCountries: ['CA'], backfillImpressions: 0, holds: [] });
      expect(summary(c, today)).toMatchObject({ impressions: 4, clicks: 1, spend: 0.006 });
    }
    expect((await post({ action: 'record', id: c.id, secret: 'admin', version: 3 })).code).toBe(400);
  });

  it('keeps historical blanks through repeated mode changes and protects manual records', async () => {
    vi.spyOn(User, 'exists').mockResolvedValue({ _id: 'admin' });
    const ad = { ...input, delivery: 'outbid', image: 'https://cdn.example.org/ad', allAges: true, allowedCountries: ['CA'] };
    const c = new Campaign({ ...ad, delivery: 'manual', days: [{ date: today, impressions: 15, clicks: 0 }], __v: 2 });
    vi.spyOn(c, 'save').mockResolvedValue(c);
    vi.spyOn(Campaign, 'findById').mockResolvedValue(c);
    const edit = delivery => post({ id: c.id, secret: 'admin', version: 2, action: 'edit', input: { ...ad, delivery } });
    expect((await edit('sweep')).code).toBe(400);
    c.delivery = 'backfill';
    expect((await edit('outbid')).data.backfillImpressions).toBe(15);
    c.days[0].impressions += 5;
    expect((await edit('backfill')).data.backfillImpressions).toBe(15);
  });

  it('opts a running campaign into both wide slots without changing its creative or spend', async () => {
    vi.spyOn(User, 'exists').mockResolvedValue({ _id: 'admin' });
    const ad = { ...input, delivery: 'outbid', image: 'https://example.org/tag', allAges: true, allowedCountries: ['CA'] };
    const c = new Campaign({ ...ad, days: [{ date: today, impressions: 4, clicks: 1 }], __v: 2 });
    vi.spyOn(c, 'save').mockResolvedValue(c);
    vi.spyOn(Campaign, 'findById').mockResolvedValue(c);
    expect(c.scaleWide).toBeFalsy();
    const edit = patch => post({ action: 'edit', id: c.id, secret: 'admin', version: 2, input: { ...ad, ...patch } });
    expect((await edit({ scaleWide: true })).data.toObject()).toMatchObject({ ...ad, scaleWide: true, paused: true });
    expect((await edit({})).data.scaleWide).toBe(true);
    expect((await edit({ scaleWide: false })).data.scaleWide).toBe(false);
    expect(summary(c, today)).toMatchObject({ impressions: 4, clicks: 1, spend: 0.006 });
  });

  it('saves edited backfill paused and leaves activation to an admin', async () => {
    vi.spyOn(User, 'exists').mockResolvedValue({ _id: 'admin' });
    const ad = { ...input, delivery: 'backfill', allAges: true, image: 'data:image/png;base64,YQ==', allowedCountries: ['CA'] };
    const c = new Campaign({ ...ad, __v: 2, paused: false });
    vi.spyOn(c, 'save').mockResolvedValue(c);
    vi.spyOn(Campaign, 'findById').mockResolvedValue(c);
    const args = { id: c.id, secret: 'admin', version: 2 };
    await post({ ...args, action: 'edit', input: { ...ad, paused: false, allowedCountries: ['GB', 'GB'] } });
    expect(c.paused).toBe(true);
    expect(c.allowedCountries).toEqual(['GB']);
    expect(c.$where).toEqual({ 'days.0': { $exists: false } });
    await post({ ...args, action: 'resume' });
    expect(c.paused).toBe(false);
  });

  it('limits a link to its campaign, excludes private fields and refuses revoked keys', async () => {
    const key = 'a'.repeat(32);
    const days = [{ date: today, impressions: 3, clicks: 1, countries: { CA: { impressions: 3, clicks: 1 } } }];
    const record = { ...input, _id: 'internal', days, reportKey: key, image: 'private', comparison: { netRpm: 2 }, backfillImpressions: 2 };
    const find = vi.spyOn(Campaign, 'findOne').mockImplementation(query => ({
      select: () => ({ lean: async () => query.reportKey === record.reportKey ? record : null })
    }));
    expect((await post({ action: 'report', key: { $ne: null } })).code).toBe(404);
    expect(find).not.toHaveBeenCalled();
    const { data } = await post({ action: 'report', id: 'another campaign', key });
    expect(data.name).toEqual(record.name);
    expect(data.days).toEqual(days);
    for (const field of ['_id', 'reportKey', 'image', 'destination', 'comparison', 'backfillImpressions']) expect(data).not.toHaveProperty(field);
    expect(data).not.toHaveProperty('delivery');
    record.delivery = 'measure';
    expect(summary((await post({ action: 'report', key })).data, today).status).toBe('Measuring');
    delete record.reportKey;
    expect((await post({ action: 'report', key })).code).toBe(404);
  });

  it('persists only the private aggregates and rejects stale or invalid comparisons', async () => {
    vi.spyOn(User, 'exists').mockResolvedValue({ _id: 'admin' });
    const c = new Campaign({ ...input, __v: 1 });
    vi.spyOn(c, 'save').mockResolvedValue(c);
    vi.spyOn(Campaign, 'findById').mockResolvedValue(c);
    const args = { action: 'compare', id: c.id, secret: 'admin', version: 1 };
    const sample = { placement: 'game', size: c.size, requests: 4, fills: 3, blanks: 1,
      bidders: [{ name: 'A', wins: 3, priced: 3, cpmSum: 3, utm: 'private' }] };
    const settings = { backfill: 30, netRpm: 0.8, sample };
    expect((await post({ ...args, version: 0, input: settings })).code).toBe(409);
    expect((await post({ ...args, input: { ...settings, backfill: -1 } })).code).toBe(400);
    await post({ ...args, input: settings });
    expect(c.save).toHaveBeenCalledOnce();
    expect(c.comparison.netRpm).toBe(0.8);
    expect(c.comparison.sample.bidders[0].toObject()).toEqual({ name: 'A', wins: 3, priced: 3, cpmSum: 3 });
  });

  it('replaces recorded days without double counting and rejects stale edits and overspend', async () => {
    vi.spyOn(User, 'exists').mockResolvedValue({ _id: 'admin' });
    const c = new Campaign({ ...input, start: '2025-01-01', end: '2025-01-31', __v: 4 });
    vi.spyOn(c, 'save').mockResolvedValue(c);
    vi.spyOn(Campaign, 'findById').mockResolvedValue(c);
    const update = (impressions, version = 4) => post({ action: 'record', id: c.id, secret: 'admin', version,
      row: { date: '2025-01-02', impressions, clicks: 1 } });
    await update(100);
    await update(125);
    expect(c.days).toHaveLength(1);
    expect((await update(5000001)).code).toBe(400);
    expect((await update(40, 3)).code).toBe(409);
    expect(c.days[0].impressions).toBe(125);
  });
});
