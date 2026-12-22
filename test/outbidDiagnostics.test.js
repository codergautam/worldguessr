import { afterEach, expect, it, vi } from 'vitest';
import handler, { recordOutbid } from '../api/outbidDiagnostics.js';
import { traceOutbid } from '../components/utils/outbidDiagnostics.js';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('batches only labels and reports client and server decisions separately', async () => {
  vi.useFakeTimers();
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const fetch = vi.fn().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('window', Object.assign(new EventTarget(), { fetch, location: { protocol: 'https:' } }));
  traceOutbid('320x50', 'initial', 'selected');
  traceOutbid('320x50', 'refresh', 'submitted');
  expect(fetch).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('pagehide'));
  expect(fetch).toHaveBeenCalledOnce();
  const [url, options] = fetch.mock.calls[0];
  expect(url).toMatch(/\/api\/outbidDiagnostics$/);
  expect(options).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true });
  const { events } = JSON.parse(options.body);
  expect(events).toEqual(['320x50.initial.selected', '320x50.refresh.submitted']);
  const post = (events, origin = 'https://www.worldguessr.com') => handler(
    { method: 'POST', headers: { origin }, body: { events } }, { sendStatus: code => code });
  expect(post(events, 'https://example.org')).toBe(403);
  for (const invalid of [[], [...events, '320x50.server.priceWon'], ['unknown'], Array(25).fill(events[0]), null]) {
    expect(post(invalid)).toBe(400);
  }
  expect(post(events)).toBe(204);
  expect(post(['320x50.refresh.gapSourceChanged', '320x50.refresh.frameGpt', '320x50.refresh.previousPaid',
    '320x50.refresh.responsePresent', '320x50.refresh.boxFull'])).toBe(204);
  expect(post(['320x50.refresh.frameGpt123'])).toBe(400);
  recordOutbid('320x50', 'priceLost');
  recordOutbid('320x50', 'priceLost');
  await vi.advanceTimersByTimeAsync(30001);
  expect(log).toHaveBeenCalledOnce();
  expect(JSON.parse(log.mock.calls[0][1]).counts).toEqual({
    '320x50.initial.selected': 1, '320x50.refresh.submitted': 1, '320x50.server.priceLost': 2,
    '320x50.refresh.gapSourceChanged': 1, '320x50.refresh.frameGpt': 1, '320x50.refresh.previousPaid': 1,
    '320x50.refresh.responsePresent': 1, '320x50.refresh.boxFull': 1
  });
  expect(fetch).toHaveBeenCalledOnce();
});
