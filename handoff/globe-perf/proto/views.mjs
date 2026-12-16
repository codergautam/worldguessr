// Per-frame GPU volume at fixed cameras (forced repaints, tiles settled): MapLibre vs prototype.
import { launch, newPage } from './serve.mjs';
import { mlPage, mlIdle, DONE } from './mlharness.mjs';
import { writeFileSync } from 'fs';
const kind = process.argv[2] || 'chromium';
const views = [{ name: 'home', lng: 15, lat: 25, zoom: 1.4 }, { name: 'z3', lng: 12, lat: 47, zoom: 3.2 }, { name: 'z5', lng: 20, lat: 43, zoom: 5.2 }, { name: 'z7', lng: 4.5, lat: 51, zoom: 7 }];
const b = await launch(kind);
const ml = await mlPage(b); await mlIdle(ml);
await ml.evaluate((done) => { const m = window.__mfQuizMap; for (const c of done) m.setFeatureState({ source: 'countries', id: c }, { done: 'first' }); }, DONE);
const pr = await newPage(b);
await pr.addInitScript(() => { window.__protoCfg = { hud: false, bg: '#01020d' }; });
await pr.goto('https://proto.test/test.html');
await pr.waitForFunction(() => window.__proto && window.__proto.ready(), null, { timeout: 60000 });
await pr.evaluate((done) => { for (const c of done) window.__proto.setCountry(c, { done: 'first' }); }, DONE);
const gpuML = () => ml.evaluate(() => {
  const m = window.__mfQuizMap, gl = m.painter.context.gl, ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if (!ext) return null;
  return new Promise((res) => {
    const out = []; const o = m._render; let n = 0;
    m._render = function (...a) { const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); try { return o.apply(this, a); } finally { gl.endQuery(ext.TIME_ELAPSED_EXT); out.push(q); } };
    const step = () => { if (n++ < 40) { m.triggerRepaint(); requestAnimationFrame(step); } else setTimeout(() => { m._render = o; res(+(out.map((q) => gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6).sort((a, b) => a - b)[20]).toFixed(3)); }, 300); };
    step();
  });
});
const gpuPR = () => pr.evaluate(() => new Promise((res) => { window.__proto.resetTimers(); let n = 0; const step = () => { if (n++ < 40) { window.__proto.redraw(); requestAnimationFrame(step); } else setTimeout(() => res(window.__proto.stats().gpuAvg), 300); }; step(); }));
const rows = [];
for (const v of views) {
  await ml.evaluate((v) => window.__mfQuizMap.jumpTo({ center: [v.lng, v.lat], zoom: v.zoom }), v);
  await pr.evaluate((v) => window.__proto.jumpTo(v), v);
  await ml.waitForTimeout(1500); await mlIdle(ml, 40000);
  await pr.waitForFunction(() => window.__proto.ready(), null, { timeout: 40000 }).catch(() => {});
  const frame = async (page, fire) => { await page.evaluate(() => { window.__instr.reset(); window.__instr.on = true; }); await page.evaluate(fire); await page.waitForTimeout(200); return page.evaluate(() => { window.__instr.on = false; return window.__instr.summary(); }); };
  const fm = await frame(ml, () => window.__mfQuizMap.triggerRepaint());
  const fp = await frame(pr, () => window.__proto.redraw());
  const row = { view: v.name, ml: { draws: fm.draws, idx: fm.idx, verts: fm.verts, gpuMs: await gpuML() }, proto: { draws: fp.draws, idx: fp.idx, verts: fp.verts, gpuMs: await gpuPR() } };
  rows.push(row); console.log(JSON.stringify(row));
}
writeFileSync(`results/views-${kind}.json`, JSON.stringify(rows, null, 1));
await b.close();
