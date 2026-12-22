import { afterEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { delivery } from '../api/bannerDelivery.js';
import admin, { reportData } from '../api/campaigns.js';
import { BannerBidSample, BannerNetworkDay, BannerTicket } from '../models/BannerInventory.js';
import Campaign from '../models/Campaign.js';
import User from '../models/User.js';
import { dateKey, summary } from '../shared/campaigns.js';
import { estimateProfit, playwireRates } from '../shared/campaignProfit.js';

describe('campaign opportunity cost', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('weights visible bids by the observed fill rate and never treats a hidden price as zero', () => {
    const live = { fills: 30, blanks: 20, bidders: [{ priced: 20, cpmSum: 30 }] };
    expect(playwireRates({}, live).rpm).toBeCloseTo(0.9);
    expect(playwireRates({ netRpm: 0.7 }, live).rpm).toBe(0.7);
    expect(playwireRates({}, { ...live, bidders: [] }).rpm).toBeNull();
    expect(playwireRates({}, { ...live, fills: 60 }).rpm).toBeNull();
    expect(playwireRates({}, { ...live, bidders: [{ priced: 1, cpmSum: 2 }] }).rpm).toBeNull();
    const sample = { fills: 2, blanks: 2, bidders: [{ priced: 2, cpmSum: 3 }] };
    expect(playwireRates({ sample }, { ...live, bidders: [] })).toMatchObject({ sampleRpm: null, rpm: 0.75 });
  });

  it('preserves tracked costs across changes in delivery and assumptions', () => {
    const stats = { impressions: 10000, spend: 15 };
    const campaign = { backfillImpressions: 4000, opportunity: { bids: 2000, sweeps: 4000, cpmSum: 6500 } };
    for (const assumptions of [{ backfill: 0, netRpm: 1.1 }, { backfill: 100 }, { backfill: 30, netRpm: 5 }]) {
      expect(estimateProfit(stats, assumptions, campaign)).toMatchObject({
        reserved: 6000, cost: 6.5, profit: 8.5, unpriced: 0
      });
    }
    expect(reportData(campaign)).not.toHaveProperty('opportunity');
  });

  it('keeps missing prices unknown and applies a fallback rate only to unpriced views', () => {
    const stats = { impressions: 10, spend: 0.015 };
    const campaign = { backfillImpressions: 4, opportunity: { bids: 2, cpmSum: 1.5 } };
    const partial = estimateProfit(stats, { backfill: 100 }, campaign);
    expect(partial).toMatchObject({
      reserved: 6, unpriced: 4, cost: null, profit: null
    });
    expect(partial.tracked).toMatchObject({ impressions: 6, cost: 0.0015 });
    expect(partial.tracked.profit).toBeCloseTo(0.0075, 6);
    expect(partial.tracked.margin).toBeCloseTo(5 / 6);
    expect(estimateProfit(stats, {}, { backfillImpressions: 0 }).tracked).toBeNull();
    expect(estimateProfit(stats, { backfill: 50, netRpm: 1 }, campaign)).toMatchObject({
      reserved: 6, unpriced: 4, cost: 0.0055
    });
  });

  it.each([
    ['outbid', { netRpm: 0.4 }, 1.25],
    ['sweep', { netRpm: 0.4 }, 0.4],
    ['sweep', { sample: { fills: 1, blanks: 1, bidders: [{ priced: 1, cpmSum: 0.5 }] } }, 0.25],
    ['sweep', undefined, null],
    ['sweep', { sample: { fills: 1, blanks: 1, bidders: [{ priced: 1, cpmSum: 0.5 }] } }, null, '320x50']
  ])('prices %s at offer time and keeps the price private', async (mode, comparison, price, slotSize) => {
    const today = dateKey(Date.now());
    const ad = { _id: 'one', delivery: mode, size: '728x90', comparison, start: today, end: today,
      cap: 10, days: [], cpm: 1.5, destination: 'https://example.org', image: 'banner' };
    vi.spyOn(Campaign, 'find').mockReturnValue({ select: () => ({ lean: async () => [ad] }) });
    vi.spyOn(Campaign, 'findOneAndUpdate').mockReturnValue({ lean: async () => ad });
    vi.spyOn(BannerNetworkDay, 'updateOne').mockResolvedValue({ modifiedCount: 1 });
    vi.spyOn(BannerBidSample, 'find').mockReturnValue({ lean: async () => [] });
    const create = vi.spyOn(BannerTicket, 'create').mockResolvedValue({});
    const body = { action: 'direct', mode, size: slotSize || ad.size, bid: 1.25, supportsScaling: true };
    const result = await delivery({ method: 'POST', headers: {}, ip: '192.0.2.1', body }, { set() {}, json: data => data });
    expect(create.mock.calls[0][0].opportunityCpm).toBe(price);
    expect(result).not.toHaveProperty('opportunityCpm');
    expect(result).not.toHaveProperty('comparison');
  });

  it.skipIf(!process.env.MONGO_TEST_URI)('counts each view at its original price across mode changes in MongoDB', async () => {
    const dbName = 'wg_bids_' + new mongoose.Types.ObjectId();
    await mongoose.connect(process.env.MONGO_TEST_URI, { dbName, autoIndex: false });
    try {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(dateKey(Date.now() + 86400000) + 'T12:00:00Z'));
      vi.spyOn(User, 'exists').mockResolvedValue({ _id: 'admin' });
      const res = { set() {}, json: data => data, status: n => { throw Error('Status ' + n); } };
      const send = (action, data = {}, ip = 0) => delivery({ method: 'POST', body: { action, ...data },
        headers: { 'cf-ipcountry': 'CA', 'cf-connecting-ip': '192.0.2.' + ip } }, res);
      const today = dateKey(Date.now()), size = '728x90';
      for (let i = 1; i <= 40; i++) {
        await send('bidSample', { size, filled: i <= 20, bidder: 'Test', cpm: 1.5 }, i);
      }
      const samples = await admin({ method: 'POST', body: { secret: 'mock', action: 'bidders' } }, res);
      expect(samples[size]).toMatchObject({ fills: 20, blanks: 20, bidders: [{ name: 'Test', wins: 20 }] });
      const ad = { name: 'One', client: 'Example', size, start: today, end: today, cap: 50, cpm: 1.5,
        delivery: 'sweep', image: 'https://example.org/banner', destination: 'https://example.org', allAges: true, allowedCountries: ['CA'] };
      let c = await Campaign.create(ad);
      const edit = async (action, input) => {
        c = await admin({ method: 'POST', body: { id: c.id, version: c.__v, secret: 'mock', action, input } }, res);
      };
      const change = async mode => { await edit('edit', { ...ad, delivery: mode }); await edit('resume'); };
      const direct = () => send('direct', { mode: c.delivery, size, bid: 0.5, supportsHosted: true });
      const view = async ({ token }) => {
        vi.setSystemTime(Date.now() + 1100);
        return (await send('view', { token })).ok;
      };
      const [first, second, stale] = await Promise.all([direct(), direct(), direct()]);
      expect(await Promise.all([view(first), view(second)])).toEqual([true, true]);
      expect(await view(first)).toBe(false);
      await change('outbid');
      expect(await view(stale)).toBe(false);
      expect(await view(await direct())).toBe(true);
      for (const mode of ['outbid', 'backfill', 'sweep']) {
        await change(mode);
        const blank = await send('blank', { candidate: true });
        vi.setSystemTime(Date.now() + 1100);
        await send('offer', { token: blank.token, supportsHosted: true });
        expect(await view(blank)).toBe(true);
      }
      await edit('compare', { netRpm: 2, backfill: 100 });
      expect(await view(await direct())).toBe(true);
      await edit('edit', { ...ad, delivery: 'measure' });
      expect(c.backfillImpressions).toBe(3);
      expect(c.toObject().opportunity).toEqual({ bids: 1, sweeps: 3, cpmSum: 4 });
      expect(estimateProfit(summary(c), c.comparison, c)).toMatchObject({ cost: 0.004, reserved: 4, unpriced: 0 });
      expect(reportData(c)).not.toHaveProperty('opportunity');
    } finally {
      if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });
});
