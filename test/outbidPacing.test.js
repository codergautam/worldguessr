import { afterEach, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { delivery } from '../api/bannerDelivery.js';
import Campaign from '../models/Campaign.js';
import { BannerInventory, BannerNetworkDay, BannerTicket } from '../models/BannerInventory.js';

const size = '728x90';
const ad = { start: '2030-01-01', end: '2030-01-03', cap: 300, delivery: 'outbid', size, scaleWide: true,
  paused: false, allAges: true, allowedCountries: ['CA'], cpm: 1.5, image: 'https://example.org/ad',
  destination: 'https://example.org', days: [{ date: '2030-01-01', impressions: 80, clicks: 0 }] };
const send = (action, data = {}) => delivery({ method: 'POST', headers: { 'cf-ipcountry': 'CA' },
  body: { action, supportsHosted: true, supportsScaling: true, ...data } }, { set() {}, json: data => data });
const bid = (slot = size) => send('direct', { size: slot, mode: 'outbid', bid: 1 });

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('paces each campaign separately, spreads missed views over today and restarts at UTC midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-01-02T12:00:00Z'));
  // 80 yesterday leaves 120 for today. At noon 60 is exactly on pace.
  const today = { date: '2030-01-02', impressions: 60, clicks: 0 };
  const list = [{ ...ad, days: [...ad.days, today] }];
  vi.spyOn(Campaign, 'find').mockReturnValue({ select: () => ({ lean: async () => list }) });
  const quota = vi.spyOn(BannerNetworkDay, 'updateOne').mockResolvedValue({ modifiedCount: 1 });
  const hold = vi.spyOn(Campaign, 'findOneAndUpdate').mockReturnValue({ lean: async () => ad });
  vi.spyOn(BannerTicket, 'create').mockResolvedValue({});
  expect(await bid()).toEqual({ ok: false });
  today.impressions++;
  expect(await bid()).toEqual({ ok: false });
  expect(quota).not.toHaveBeenCalled();
  expect(hold).not.toHaveBeenCalled();
  list.push({ ...ad, _id: 'behind', cpm: 1.2 });
  expect((await bid()).token).toBeTruthy();
  expect(hold.mock.calls[0][0]._id).toBe('behind');
  list.pop();
  vi.setSystemTime(new Date('2030-01-02T13:00:00Z'));
  expect((await bid()).token).toBeTruthy();
  vi.setSystemTime(new Date('2030-01-03T00:00:00Z'));
  expect(await bid()).toEqual({ ok: false });
});

it.each(['backfill', 'outbid'])('spreads %s blanks across the UTC day without spending future hours', async delivery => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const today = { date: ad.start, impressions: 0, clicks: 0 };
  const c = { ...ad, delivery, cap: 5000000, end: '2030-01-30', days: [today] };
  vi.spyOn(Campaign, 'find').mockReturnValue({ select: () => ({ lean: async () => [c] }) });
  vi.spyOn(BannerTicket, 'findOneAndUpdate').mockReturnValue({ lean: async () => ({ country: 'CA' }) });
  vi.spyOn(BannerTicket, 'updateOne').mockResolvedValue({});
  vi.spyOn(BannerInventory, 'updateOne').mockResolvedValue({});
  const quota = vi.spyOn(BannerNetworkDay, 'updateOne').mockResolvedValue({ modifiedCount: 1 });
  const hold = vi.spyOn(Campaign, 'findOneAndUpdate').mockReturnValue({ lean: async () => c });
  const offer = () => send('offer', { token: 'x'.repeat(36) });
  // Blanks get a 30-second lead, including time to retry a failed view at the end.
  for (const [time, limit] of [['00:00:00', 58], ['06:00:00', 41725], ['12:00:00', 83391],
    ['12:01:00', 83507], ['23:59:30', 166666]]) {
    vi.setSystemTime(new Date(today.date + 'T' + time + 'Z'));
    expect((await offer()).image).toBe(ad.image);
    expect(hold.mock.calls.at(-1)[0].$expr.$lt[1]).toBe(limit);
    today.impressions = limit;
    expect(await offer()).toEqual({ ok: false });
  }
  expect(quota).toHaveBeenCalledTimes(5);
});

it.skipIf(!process.env.MONGO_TEST_URI)('shares the pace across sizes and gives blanks priority over paid bids', async () => {
  const dbName = 'wg_pace_' + new mongoose.Types.ObjectId();
  await mongoose.connect(process.env.MONGO_TEST_URI, { dbName, autoIndex: false });
  try {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-02T12:00:00Z'));
    const campaign = await Campaign.create({ ...ad, days: [...ad.days, { date: '2030-01-02', impressions: 59, clicks: 0 }] });
    const blank = async (slot = '320x50') => {
      const { token } = await send('blank', { size: slot, candidate: true });
      vi.setSystemTime(Date.now() + 1100);
      return { token, ...await send('offer', { token }) };
    };
    const view = ({ token }) => {
      vi.setSystemTime(Date.now() + 1100);
      return send('view', { token });
    };
    const offers = await Promise.all(Array.from({ length: 12 }, (_, i) => bid(i % 2 ? size : '320x50')));
    const wins = offers.filter(o => o.token);
    expect(wins).toHaveLength(1);
    expect(await view(wins[0])).toEqual({ ok: true });
    const backfill = await blank();
    expect(backfill.image).toBe(ad.image);
    expect(await view(backfill)).toEqual({ ok: true });
    expect((await blank(size)).image).toBeUndefined();
    expect(await bid()).toEqual({ ok: false });
    const saved = await Campaign.findById(campaign._id).lean();
    expect(saved.opportunity.bids).toBe(1);
    expect(saved.backfillImpressions).toBe(1);
    await Campaign.updateOne({ _id: campaign._id }, { $set: { delivery: 'backfill' } });
    vi.setSystemTime(new Date('2030-01-02T12:13:00Z'));
    const rush = await Promise.all(Array.from({ length: 12 }, (_, i) => blank(i % 2 ? size : '320x50')));
    expect(rush.filter(o => o.image)).toHaveLength(1);
    const claimed = vi.spyOn(BannerNetworkDay, 'updateOne');
    expect((await blank()).image).toBeUndefined();
    expect(claimed).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 15000);
    expect((await blank()).image).toBe(ad.image);
    vi.setSystemTime(new Date('2030-01-02T23:59:50Z'));
    await Campaign.updateOne({ _id: campaign._id }, { $set: { delivery: 'outbid', 'days.1.impressions': 120 } });
    expect((await blank()).image).toBeUndefined();
    expect(await bid()).toEqual({ ok: false });
    vi.setSystemTime(new Date('2030-01-03T00:00:00Z'));
    expect((await blank()).image).toBe(ad.image);
  } finally {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
