// Interaction checks: drag + inertia, wheel zoom, pinch (CDP touch), tap -> hit test, capital hit accuracy.
import { launch, newPage } from './serve.mjs';
const kind = process.argv[2] || 'chromium';
const b = await launch(kind);
const page = await newPage(b);
await page.addInitScript(() => { window.__protoCfg = { hud: true, bg: '#01020d' }; });
await page.goto('https://proto.test/test.html');
await page.waitForFunction(() => window.__proto && window.__proto.ready(), null, { timeout: 60000 });
const cam = () => page.evaluate(() => { const c = window.__proto.cam; return { lng: +c.lng.toFixed(3), lat: +c.lat.toFixed(3), R: +c.R.toFixed(1) }; });
console.log('start', await cam());
// drag left quickly, then release: inertia should keep moving
await page.mouse.move(250, 420); await page.mouse.down();
for (let i = 1; i <= 8; i++) { await page.mouse.move(250 - i * 15, 420 + i * 2); await page.waitForTimeout(16); }
await page.mouse.up();
const a = await cam(); await page.waitForTimeout(250); const b2 = await cam(); await page.waitForTimeout(1500); const c = await cam();
console.log('after drag', a, '+250ms', b2, '+1.75s', c, 'inertia moved', (b2.lng - a.lng).toFixed(2), 'deg');
await page.mouse.move(195, 422); await page.mouse.wheel(0, -450); await page.waitForTimeout(200);
console.log('after wheel -450 (expect R x2)', await cam());
// tap: centre on France, click centre
await page.evaluate(() => window.__proto.jumpTo({ lng: 2.5, lat: 46.5, zoom: 3 }));
await page.waitForTimeout(300);
await page.mouse.click(195, 422);
await page.waitForTimeout(150);
console.log('tap hit', JSON.stringify(await page.evaluate(() => window.__protoLastHit)));
await page.waitForFunction(() => window.__proto.ready(), null, { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(250);
await page.screenshot({ path: `shots/${kind}-tap-picked.png` });
// pinch via CDP touch (Chromium only)
if (kind === 'chromium') {
  const cdp = await page.context().newCDPSession(page);
  const R0 = (await cam()).R;
  const tp = (x1, x2) => [{ x: x1, y: 422, id: 1 }, { x: x2, y: 422, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(165, 225) });
  for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(165 - i * 6, 225 + i * 6) }); await page.waitForTimeout(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(100);
  console.log('pinch 60px->180px: R ratio', ((await cam()).R / R0).toFixed(2), '(expect ~3)');
}
const caps = [['FR', 2.35, 48.86], ['DE', 13.4, 52.52], ['ES', -3.7, 40.42], ['IT', 12.5, 41.9], ['EG', 31.24, 30.04], ['PE', -77.04, -12.05], ['JP', 139.69, 35.69], ['AU', 149.13, -35.28], ['CA', -75.7, 45.42], ['BR', -47.88, -15.79], ['KE', 36.82, -1.29], ['RU', 37.62, 55.75], ['IN', 77.21, 28.61], ['CN', 116.4, 39.9], ['US', -77.04, 38.9], ['MX', -99.13, 19.43], ['AR', -58.38, -34.6], ['LS', 27.48, -29.31], ['ZA', 28.19, -25.75], ['SM', 12.45, 43.94], ['FJ', 178.44, -18.14], ['NZ', 174.78, -41.29], ['CL', -70.65, -33.45], ['ID', 106.85, -6.21], ['NO', 10.75, 59.91]];
const res = await page.evaluate((caps) => caps.map(([code, lng, lat]) => { const t = performance.now(); const got = window.__proto.hitLngLat(lng, lat); return [code, got, +(performance.now() - t).toFixed(3)]; }), caps);
const bad = res.filter(([c, g]) => c !== g);
console.log('capital hits', res.length - bad.length, '/', res.length, bad.length ? 'MISMATCH ' + JSON.stringify(bad) : '', 'max ms', Math.max(...res.map((r) => r[2])));
console.log('stats', JSON.stringify(await page.evaluate(() => { const s = window.__proto.stats(); return { mipLevels: s.mipLevels, stateBytes: s.stateBytes, tiles: s.tiles, tess: s.tess }; })));
await b.close();
