// Continuous zoom home -> target (like a long pinch), then snapshots while tiles settle.
import { launch, newPage } from './serve.mjs';
const kind = process.argv[2] || 'webkit';
const [lng, lat, z1, tag] = [+(process.argv[3] ?? 23.5), +(process.argv[4] ?? 38), +(process.argv[5] ?? 7), process.argv[6] || 'repro'];
const b = await launch(kind);
const page = await newPage(b);
const DELAY = +(process.env.DELAY || 0), FAIL = +(process.env.FAIL || 0);
if (DELAY || FAIL) {
  const seen = new Set();
  await page.context().route('**/World_Imagery/**', async (r) => {
    await new Promise((res) => setTimeout(res, DELAY * (0.6 + Math.random() * 0.8)));
    const u = r.request().url();
    if (FAIL && !seen.has(u) && Math.random() < FAIL) { seen.add(u); return r.fulfill({ status: 502, body: 'bad gateway', headers: { 'access-control-allow-origin': '*' } }); }
    seen.add(u); return r.continue();
  });
}
await page.addInitScript(() => { window.__protoCfg = { hud: true, bg: '#01020d', maxZoom: 11 }; });
await page.goto('https://proto.test/test.html');
await page.waitForFunction(() => window.__proto && window.__proto.ready(), null, { timeout: 60000 });
await page.evaluate(([lng, lat]) => window.__proto.jumpTo({ lng, lat, zoom: 1.4 }), [lng, lat]);
await page.waitForFunction(() => window.__proto.ready(), null, { timeout: 30000 });
const res = await page.evaluate(([z1]) => new Promise((done) => {
  const p = window.__proto, z0 = 1.4, dur = 2500, t0 = performance.now(), dts = []; let last = 0;
  const f = (ts) => { if (last) dts.push(ts - last); last = ts; const t = Math.min(1, (performance.now() - t0) / dur); p.jumpTo({ zoom: z0 + (z1 - z0) * t }); if (t < 1) requestAnimationFrame(f); else done({ dts, s: p.stats() }); };
  requestAnimationFrame(f);
}), [z1]);
const d = res.dts.slice().sort((a, b) => a - b);
console.log(tag, 'zoom frames', d.length, 'avg', (d.reduce((a, b) => a + b, 0) / d.length).toFixed(1), 'p95', d[Math.floor(d.length * .95)].toFixed(1), 'max', d[d.length - 1].toFixed(1));
console.log('at end', JSON.stringify(res.s.tiles), JSON.stringify({ want: res.s.last.want, missing: res.s.last.missing }));
for (const ms of [0, 400, 1500]) {
  await page.waitForTimeout(ms ? ms - (ms === 1500 ? 400 : 0) : 0);
  const s = await page.evaluate(() => window.__proto.stats());
  console.log(`+${ms}ms`, 'missing', s.last.missing, '/', s.last.want, JSON.stringify(s.tiles));
  await page.screenshot({ path: `shots/${kind}-${tag}-${ms}.png` });
}
await b.close();
