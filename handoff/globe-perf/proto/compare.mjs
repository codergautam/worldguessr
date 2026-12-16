// Side-by-side screenshots: MapLibre kit globe (left) vs prototype (right) at identical cameras.
import { launch, newPage } from './serve.mjs';
import { mlPage, mlIdle, DONE } from './mlharness.mjs';
import { compose } from './compose.mjs';
const kind = process.argv[2] || 'chromium';
const views = [
  { name: 'home', lng: 15, lat: 25, zoom: 1.4 },
  { name: 'greece-z7', lng: 23.5, lat: 38, zoom: 7 },
  { name: 'gibraltar-z11', lng: -5.35, lat: 36.14, zoom: 11 },
];
const b = await launch(kind);
const ml = await mlPage(b);
await mlIdle(ml);
await ml.evaluate((done) => { const m = window.__mfQuizMap; for (const c of done) m.setFeatureState({ source: 'countries', id: c }, { done: 'first' }); }, DONE);
const pr = await newPage(b);
await pr.addInitScript(() => { window.__protoCfg = { hud: false, bg: '#01020d', maxZoom: 11 }; });
await pr.goto('https://proto.test/test.html');
await pr.waitForFunction(() => window.__proto && window.__proto.ready(), null, { timeout: 60000 });
await pr.evaluate((done) => { for (const c of done) window.__proto.setCountry(c, { done: 'first' }); }, DONE);
for (const v of views) {
  await ml.evaluate((v) => { const m = window.__mfQuizMap; m.setMaxZoom(11); m.jumpTo({ center: [v.lng, v.lat], zoom: v.zoom }); }, v);
  await pr.evaluate((v) => window.__proto.jumpTo(v), v);
  await mlIdle(ml, 40000);
  await pr.waitForFunction(() => window.__proto.ready(), null, { timeout: 40000 }).catch(() => console.log('proto not settled', v.name));
  await ml.waitForTimeout(1500); await mlIdle(ml, 20000);
  await pr.waitForFunction(() => window.__proto.ready(), null, { timeout: 20000 }).catch(() => {});
  const mlState = await ml.evaluate(() => { const m = window.__mfQuizMap; return { c: m.getCenter(), z: m.getZoom() }; });
  const st = await pr.evaluate(() => { const s = window.__proto.stats(); return { tiles: s.last.tiles, missing: s.last.missing, lod: s.last.lod, z: s.last.zoom, R: window.__proto.cam.R }; });
  console.log(v.name, 'ml', JSON.stringify(mlState), 'proto', JSON.stringify(st));
  const a = `shots/${kind}-${v.name}-maplibre.png`, p = `shots/${kind}-${v.name}-proto.png`;
  await ml.screenshot({ path: a }); await pr.screenshot({ path: p });
  await compose(b, [a, p], `shots/${kind}-${v.name}-side.png`, { labels: ['MapLibre (kit)', 'prototype'] });
  await compose(b, [a, p], `shots/${kind}-${v.name}-detail.png`, { crop: [330, 610, 240, 240], scale: 3, labels: ['MapLibre', 'proto'] });
}
await b.close();
