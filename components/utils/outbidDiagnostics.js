import config from '../../clientConfig';

// Best effort, separate from delivery so telemetry never consumes an offer or its rate limit.
const pending = [];
let timer;
async function flush() {
  clearTimeout(timer);
  timer = undefined;
  window.removeEventListener('pagehide', flush);
  const events = pending.splice(0);
  if (!events.length) return;
  try {
    await window.fetch(config().apiUrl + '/api/outbidDiagnostics', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
      referrerPolicy: 'no-referrer', keepalive: true, body: JSON.stringify({ events })
    });
  } catch {}
}

export function traceOutbid(size, phase, reason) {
  if (!window.fetch || process.env.NEXT_PUBLIC_CAMPAIGN_DEMO === 'true') return;
  pending.push(size + '.' + phase + '.' + reason);
  if (!timer) {
    timer = setTimeout(flush, 10000);
    window.addEventListener('pagehide', flush);
  }
  if (pending.length >= 24) flush();
}
