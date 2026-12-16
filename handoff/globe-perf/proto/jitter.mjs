// Slow pan jitter: 30 frames, each moving the view 0.5 device px east at the centre. Tracks the
// x-centroid of bright border pixels in a central crop; residual from a straight line = jitter.
import { launch, newPage } from './serve.mjs';
import { mlPage, mlIdle } from './mlharness.mjs';
const kind = process.argv[2] || 'webkit';
const cases = [{ eng: 'proto', lng: 25.3, lat: 37.0, zoom: 7 }, { eng: 'proto', lng: -5.35, lat: 36.14, zoom: 11 }, { eng: 'maplibre', lng: 25.3, lat: 37.0, zoom: 7 }];
const b = await launch(kind);
const ana = await b.newPage();
const aligned = (pa, pb) => ana.evaluate(async ([a64, b64]) => {
  const load = async (s) => { const im = new Image(); await new Promise((r) => { im.onload = r; im.src = 'data:image/png;base64,' + s; }); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, c.width, c.height); };
  const A = await load(a64), B = await load(b64), W = A.width, H = A.height;
  let sb = 0, nb = 0, mx = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W - 2; x++) {
    const i = 4 * (y * W + x + 2), j = 4 * (y * W + x);
    const bright = Math.min(A.data[i], A.data[i + 1], A.data[i + 2]) > 150 || Math.min(B.data[j], B.data[j + 1], B.data[j + 2]) > 150;
    if (!bright) continue;
    const d = (Math.abs(A.data[i] - B.data[j]) + Math.abs(A.data[i + 1] - B.data[j + 1]) + Math.abs(A.data[i + 2] - B.data[j + 2])) / 3;
    sb += d; nb++; mx = Math.max(mx, d);
  }
  return [nb ? sb / nb : 0, nb, mx];
}, [pa.toString('base64'), pb.toString('base64')]);
const centroid = (png) => ana.evaluate(async (b64) => {
  const im = new Image(); await new Promise((r) => { im.onload = r; im.src = 'data:image/png;base64,' + b64; });
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data; let sw = 0, sx = 0;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = 4 * (y * c.width + x); const w = Math.max(0, Math.min(d[i], d[i + 1], d[i + 2]) - 150); sw += w; sx += w * x; }
  return sw ? sx / sw : NaN;
}, png.toString('base64'));
for (const cs of cases) {
  let page, set;
  if (cs.eng === 'proto') {
    page = await newPage(b);
    await page.addInitScript(() => { window.__protoCfg = { hud: false, bg: '#01020d', maxZoom: 11 }; });
    await page.goto('https://proto.test/test.html');
    await page.waitForFunction(() => window.__proto && window.__proto.ready(), null, { timeout: 60000 });
    set = (lng) => page.evaluate(([lng, cs]) => window.__proto.jumpTo({ lng, lat: cs.lat, zoom: cs.zoom }), [lng, cs]);
    await set(cs.lng); await page.waitForFunction(() => window.__proto.ready(), null, { timeout: 40000 }).catch(() => {}); await page.waitForTimeout(800);
  } else {
    page = await mlPage(b); await mlIdle(page);
    set = (lng) => page.evaluate(([lng, cs]) => { const m = window.__mfQuizMap; m.setMaxZoom(11); m.jumpTo({ center: [lng, cs.lat], zoom: cs.zoom }); }, [lng, cs]);
    await set(cs.lng); await page.waitForTimeout(1000); await mlIdle(page, 40000);
  }
  const R = 512 * 2 ** cs.zoom / (2 * Math.PI) / Math.cos(cs.lat * Math.PI / 180);
  const step = 0.25 / (R * Math.cos(cs.lat * Math.PI / 180)) * 180 / Math.PI; // 0.25 css = 0.5 device px
  const diffs = []; let prev = null;
  for (let k = 0; k < 12; k++) {
    await set(cs.lng + k * step * 4);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const png = await page.screenshot({ clip: { x: 95, y: 322, width: 200, height: 200 } });
    if (prev) diffs.push(await aligned(prev, png));
    prev = png;
  }
  console.log(kind, cs.eng, 'zoom', cs.zoom, 'aligned 2px-shift diff on border pixels: mean', (diffs.reduce((a, d) => a + d[0], 0) / diffs.length).toFixed(2), 'worst frame mean', Math.max(...diffs.map((d) => d[0])).toFixed(2), 'border px/frame', Math.round(diffs[0][1]), '(0-255 scale)');
  await set(cs.lng);
  const xs = [];
  for (let k = 0; k < 30; k++) {
    await set(cs.lng + k * step);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    xs.push(await centroid(await page.screenshot({ clip: { x: 95, y: 322, width: 200, height: 200 } })));
  }
  const n = xs.length, mx = (n - 1) / 2, my = xs.reduce((a, b) => a + b) / n;
  let sxy = 0, sxx = 0; xs.forEach((y, i) => { sxy += (i - mx) * (y - my); sxx += (i - mx) ** 2; });
  const slope = sxy / sxx, res = xs.map((y, i) => y - (my + slope * (i - mx)));
  const deltas = xs.slice(1).map((x, i) => x - xs[i]);
  console.log(kind, cs.eng, 'zoom', cs.zoom, 'slope px/frame', slope.toFixed(3), '(expect -0.5)', 'residual rms', Math.sqrt(res.reduce((a, r) => a + r * r, 0) / n).toFixed(3), 'max', Math.max(...res.map(Math.abs)).toFixed(3), 'frame deltas min/max', Math.min(...deltas).toFixed(2), Math.max(...deltas).toFixed(2));
  await page.context().close();
}
await b.close();
