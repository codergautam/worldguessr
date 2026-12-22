import { clientIp, createIpLimiter } from '../serverUtils/ipThrottle.js';
import { sizes } from '../shared/campaigns.js';

const limited = createIpLimiter({ max: 120, windowMs: 60000 });
const reasons = [
  'modeTimeout', 'modeFailed', 'selected', 'hidden', 'roadblock', 'sdkMissing', 'setupTimeout',
  'spaFailed', 'addUnitsFailed', 'unitMissing', 'requestFailed', 'requested', 'eventTimeout', 'bypass',
  'roundMissing', 'duplicate', 'staleAmazon', 'noHeaderFill', 'flagMissing', 'ineligible', 'clockRunning',
  'pending', 'slotChanged', 'unknownFrame', 'frameMissing', 'otherContent', 'frameHidden', 'clearMissing',
  'gapNeverTracked', 'gapOtherUnit', 'gapReloadPending', 'gapReloadBackfill', 'gapSlotChanged',
  'gapReloadBlank', 'gapSourceChanged', 'gapNodeChanged', 'gapDirectClear', 'gapBackfillClear',
  'gapUnknownRender', 'gapExtraRender', 'gapBlankLoaded', 'gapBlankChanged', 'gapBlankUnspecified',
  'frameOther', 'frameNonIframe', 'frameGpt', 'frameOtherGpt', 'framePlaywire',
  'previousPaid', 'previousBlank', 'previousUnknown',
  'responseUnknown', 'responsePresent', 'responseEmpty', 'boxUnknown', 'boxZero', 'boxSmall', 'boxFull',
  'prebidMissing', 'amazonMissing', 'currencyMissing', 'nonUsd', 'invalidPrice', 'wrongUnit', 'timestampMissing',
  'stalePrebid', 'futurePrebid', 'opaqueAmazon', 'emptyApsWithPrebid', 'emptyApsOnly', 'repeatedEmptyAps',
  'noPrice', 'readFailed', 'submitted', 'noOffer',
  'decisionTimeout', 'offerFailed', 'offered', 'handoffFailed', 'displayed', 'notViewable',
  'viewRejected', 'counted'
];
const allowed = new Set(sizes.flatMap(size => ['initial', 'refresh'].flatMap(phase =>
  reasons.map(reason => size + '.' + phase + '.' + reason))));

// One bounded aggregate per interval. No player identifiers, prices or campaign data.
const counts = new Map();
let timer;
function increment(key) {
  counts.set(key, (counts.get(key) || 0) + 1);
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    console.log('[outbid]', JSON.stringify({ at: new Date().toISOString(), counts: Object.fromEntries(counts) }));
    counts.clear();
  }, 30000);
  timer.unref?.();
}

export function recordOutbid(size, reason) {
  if (sizes.includes(size)) increment(size + '.server.' + reason);
}

export default function handler(req, res) {
  if (req.method !== 'POST') return res.sendStatus(405);
  if (!['https://www.worldguessr.com', 'https://worldguessr.com'].includes(req.headers.origin)) return res.sendStatus(403);
  if (limited(clientIp(req))) return res.sendStatus(429);
  const events = req.body?.events;
  if (!Array.isArray(events) || !events.length || events.length > 24 || !events.every(e => allowed.has(e))) return res.sendStatus(400);
  events.forEach(increment);
  return res.sendStatus(204);
}
