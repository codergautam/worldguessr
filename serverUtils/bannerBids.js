import { BannerBidSample } from '../models/BannerInventory.js';
import { sizes } from '../shared/campaigns.js';
import { createIpLimiter } from './ipThrottle.js';

// Estimates only. Never use client telemetry for billing or auction decisions.
const limited = createIpLimiter({ max: 3, windowMs: 60000 });

export async function recordBidSample({ size, filled, bidder, cpm }, network) {
  if (!sizes.includes(size) || typeof filled !== 'boolean' || limited(network)) return false;
  const result = { at: new Date(), filled };
  if (filled && Number.isFinite(cpm) && cpm > 0 && cpm <= 100) {
    result.cpm = cpm;
    if (typeof bidder === 'string' && /^[\w .-]{1,60}$/.test(bidder)) result.bidder = bidder;
  }
  await BannerBidSample.updateOne({ _id: size }, {
    $push: { results: { $each: [result], $slice: -500 } }
  }, { upsert: true });
  return true;
}

function summarize({ _id: size, results }) {
  const since = Date.now() - 86400000;
  const bidders = new Map();
  let fills = 0, blanks = 0;
  for (const { at, filled, bidder, cpm } of results) {
    if (at < since) continue;
    if (!filled) { blanks++; continue; }
    fills++;
    const name = bidder || 'Unattributed';
    if (!bidders.has(name)) bidders.set(name, { name, wins: 0, priced: 0, cpmSum: 0 });
    const row = bidders.get(name);
    row.wins++;
    if (cpm != null) { row.priced++; row.cpmSum += cpm; }
  }
  return { size, requests: fills + blanks, fills, blanks, bidders: [...bidders.values()] };
}

// Three bounded documents. Share one refresh across simultaneous requests.
let latest = {}, expires = 0, loading;
export async function bidderSamples() {
  if (Date.now() < expires) return latest;
  loading ||= BannerBidSample.find({}).lean().then(rows => {
    const samples = rows.map(summarize).filter(row => row.requests);
    latest = Object.fromEntries(samples.map(row => [row.size, row]));
    expires = Date.now() + 60000;
    return latest;
  }).finally(() => { loading = undefined; });
  return loading;
}

// A cache miss must never make an ad wait for a sample query.
export function cachedSample(size) {
  if (Date.now() >= expires) bidderSamples().catch(() => {});
  if (Date.now() < expires + 60000) return latest[size];
}
