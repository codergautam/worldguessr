const count = n => Number.isSafeInteger(n) && n >= 0;

export function validComparison(input, size) {
  if (!input || !Number.isFinite(input.backfill) || input.backfill < 0 || input.backfill > 100) return false;
  const { netRpm, sample } = input;
  if (netRpm != null && (!Number.isFinite(netRpm) || netRpm < 0 || netRpm > 100000)) return false;
  if (sample == null) return true;
  const { placement, requests, fills, blanks, bidders } = sample;
  if (sample.size !== size || !['game', 'home'].includes(placement) || ![requests, fills, blanks].every(count)
    || fills + blanks > requests || !Array.isArray(bidders) || bidders.length > 150) return false;
  const names = new Set();
  let attributed = 0;
  for (const bid of bidders) {
    if (!bid || typeof bid.name !== 'string' || !bid.name.trim() || bid.name.length > 80 || names.has(bid.name)
      || !count(bid.wins) || !bid.wins || !count(bid.priced) || bid.priced > bid.wins
      || !Number.isFinite(bid.cpmSum) || bid.cpmSum < 0 || bid.cpmSum > bid.priced * 100000) return false;
    names.add(bid.name);
    attributed += bid.wins;
  }
  return attributed <= fills;
}

export function estimateProfit({ impressions, spend }, { backfill = 0, netRpm, sample } = {}) {
  const { fills = 0, blanks = 0, bidders = [] } = sample || {};
  const priced = bidders.reduce((n, b) => n + b.priced, 0);
  const resolved = fills + blanks;
  // CPM is per win. Reserved inventory displaces a request, which may go unfilled.
  const sampleRpm = resolved && priced === fills ? bidders.reduce((n, b) => n + b.cpmSum, 0) / resolved : null;
  const rpm = netRpm ?? sampleRpm;
  const reserved = impressions - Math.round(impressions * backfill / 100);
  const cost = !reserved ? 0 : rpm == null ? null : reserved * rpm / 1000;
  const profit = cost == null ? null : spend - cost;
  return { reserved, rpm, sampleRpm, priced, resolved, cost, profit, margin: spend && profit != null ? profit / spend : null };
}
