import { expect, test, vi } from 'vitest';
import { TileLayer } from '../lib/globe/render/tiles.js';

test('the borderless Capitals globe has land in every quadrant with all imagery hosts offline', async () => {
  const layer = Object.assign(Object.create(TileLayer.prototype), {
    tiles: new Map(), uploads: [], inflight: 0, dems: new Map(), demUploads: [],
    frame: 0, visibleTiles: v => v.lon ? [[5, 2, 1], [5, 28, 3], [5, 6, 20], [5, 18, 23]] : [[2, 1, 1]],
    upload(t) { t.state = 'ready'; },
  });
  const fetchLocal = globalThis.fetch;
  const remote = vi.fn().mockResolvedValue({ ok: false, status: 503 });
  vi.stubGlobal('fetch', (url, options) => url.startsWith('data:') ? fetchLocal(url, options) : remote(url));
  vi.stubGlobal('createImageBitmap', async blob => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Invalid JPEG');
    return {};
  });
  try {
    for (let now = 0; now <= 200; now += 100) {
      // Pan to fresh tiles after the initial zoom 2 batch fails.
      layer.update({ now, lon: now === 200 ? 1 : 0 });
      await vi.waitFor(() => expect(layer.inflight).toBe(0));
    }
    expect(layer.covered()).toBe(true);
    expect(remote).toHaveBeenCalledTimes(16);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a stalled download frees its slot and backs off instead of continuously redrawing', async () => {
  const layer = Object.assign(Object.create(TileLayer.prototype), {
    tiles: new Map(), uploads: [], inflight: 0, now: 0,
  });
  vi.useFakeTimers();
  vi.stubGlobal('fetch', (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  try {
    const tile = layer.tile(2, 0, 0);
    layer.request(tile);
    await vi.advanceTimersByTimeAsync(10000);
    expect(layer.inflight).toBe(0);
    expect(tile.state).toBe('idle');
    expect(tile.retryAt).toBeGreaterThan(0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

test('an imagery outage allows vector play and retries on a stationary globe', async () => {
  const layer = Object.assign(Object.create(TileLayer.prototype), {
    tiles: new Map(), uploads: [], inflight: 0, dems: new Map(), demUploads: [],
    frame: 0, visibleTiles: () => [[2, 1, 1]],
  });
  vi.useFakeTimers();
  const fetchTile = vi.fn().mockResolvedValue({ ok: false, status: 503 });
  vi.stubGlobal('fetch', fetchTile);
  try {
    const update = () => layer.update({ now: performance.now() });
    update();
    await vi.advanceTimersByTimeAsync(100);
    update();
    await vi.advanceTimersByTimeAsync(100);
    update();
    expect(fetchTile).toHaveBeenCalledTimes(20);
    expect(layer.covered()).toBe(false);
    expect(layer.canDisplay(performance.now())).toBe(false);
    expect(layer.nextRetry).toBeGreaterThan(performance.now());
    await vi.advanceTimersByTimeAsync(2500);
    expect(layer.canDisplay(performance.now())).toBe(true);
    fetchTile.mockResolvedValue({ ok: true, blob: async () => ({}) });
    vi.stubGlobal('createImageBitmap', async () => ({}));
    update();
    await vi.advanceTimersByTimeAsync(1);
    expect(layer.uploads).toHaveLength(16);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
