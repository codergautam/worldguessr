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

function sampleRates(sample, automatic) {
  const { fills = 0, blanks = 0, bidders = [] } = sample || {};
  const priced = bidders.reduce((n, b) => n + b.priced, 0);
  const resolved = fills + blanks;
  const cpmSum = bidders.reduce((n, b) => n + b.cpmSum, 0);
  // Estimate hidden wins at the visible mean only with enough coverage.
  // An imported sample still needs all wins priced.
  const sampleRpm = automatic
    ? priced >= 20 && priced * 2 >= fills ? cpmSum / priced * fills / resolved : null
    : resolved && priced === fills ? cpmSum / resolved : null;
  return { sampleRpm, priced, resolved };
}

export function playwireRates(comparison, live) {
  const { netRpm, sample } = comparison || {};
  const rates = sampleRates(live || sample, !!live);
  const fallback = live && sample && rates.sampleRpm == null ? sampleRates(sample, false).sampleRpm : null;
  return { ...rates, rpm: netRpm ?? rates.sampleRpm ?? fallback };
}

export function estimateProfit({ impressions, spend }, comparison = {}, { backfillImpressions, opportunity } = {}, live) {
  const rates = playwireRates(comparison, live);
  const { bids = 0, sweeps = 0, cpmSum = 0 } = opportunity || {};
  const reserved = impressions - (backfillImpressions ?? Math.round(impressions * (comparison.backfill ?? 0) / 100));
  // Only older views and reservations without a price need today's rate.
  const unpriced = reserved - bids - sweeps;
  const cost = unpriced && rates.rpm == null ? null : (cpmSum + unpriced * (rates.rpm ?? 0)) / 1000;
  const profit = cost == null ? null : spend - cost;
  // Campaign CPM is fixed. Exclude both revenue and cost for missing views in the subtotal.
  const covered = impressions - unpriced;
  const revenue = impressions ? spend * covered / impressions : 0;
  const tracked = covered > 0 && backfillImpressions != null ? {
    impressions: covered, cost: cpmSum / 1000, profit: revenue - cpmSum / 1000,
    margin: revenue ? (revenue - cpmSum / 1000) / revenue : null
  } : null;
  return { ...rates, reserved, unpriced, tracked, cost, profit, margin: spend && profit != null ? profit / spend : null };
}
