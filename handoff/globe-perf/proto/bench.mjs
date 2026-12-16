// Benchmarks MapLibre (kit embed) vs prototype in one browser: six eased antimeridian spins per run.
import { launch, newPage } from './serve.mjs';
import { mlPage, mlIdle, DONE } from './mlharness.mjs';
import { writeFileSync } from 'fs';
const kind = process.argv[2] || 'chromium';
const only = process.argv[3]; // optional engine filter
const SCEN = [{ name: 'home', lng: 15, lat: 20, zoom: 1.4 }, { name: 'z4', lng: 10, lat: 45, zoom: 4 }];
const THR = kind === 'chromium' ? [1, 4, 6] : [1];
const LEGS_JS = `async (label) => {
  const m = window.__mfQuizMap;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const legs = [[150, 25], [160, -30], [-170, 10], [140, 40], [-150, -20], [170, 0]];
  const out = [];
  for (const [dlng, lat] of legs) {
    const c = m.getCenter();
    const ts = [];
    let on = true;
    const tick = (t) => { if (!on) return; ts.push(t); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    await new Promise((res) => { m.once('moveend', res); m.easeTo({ center: [c.lng + dlng, lat], duration: 2400, easing: easeOut, essential: true }); });
    on = false;
    const d = ts.slice(1).map((t, i) => t - ts[i]);
    const third = (a) => { const s = a.slice().sort((x, y) => x - y); return { n: a.length, avg: +(a.reduce((x, y) => x + y, 0) / (a.length || 1)).toFixed(1), p95: s[Math.floor(0.95 * (s.length - 1))] | 0, max: s[s.length - 1] | 0, over25: a.filter((x) => x > 25).length, over35: a.filter((x) => x > 35).length }; };
    const n = d.length, k = Math.ceil(n / 3);
    out.push({ dlng, lat, A: third(d.slice(0, k)), B: third(d.slice(k, 2 * k)), C: third(d.slice(2 * k)), all: third(d) });
    await sleep(700);
  }
  return { kind: 'bench', label, legs: out, canvas: [m.getCanvas().width, m.getCanvas().height] };
}`;
function gpuWrapML() {
  const m = window.__mfQuizMap, gl = m.painter.context.gl, ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  window.__gpu = [];
  if (!ext || m.__gpuWrapped) return !!ext;
  m.__gpuWrapped = true;
  const o = m._render, qs = [];
  m._render = function (...a) {
    const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    try { return o.apply(this, a); } finally {
      gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push(q);
      while (qs.length && gl.getQueryParameter(qs[0], gl.QUERY_RESULT_AVAILABLE)) { const x = qs.shift(); if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) window.__gpu.push(gl.getQueryParameter(x, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(x); }
    }
  };
  return true;
}
const results = [];
const b = await launch(kind);
for (const engine of ['maplibre', 'proto']) {
  if (only && only !== engine) continue;
  for (const sc of SCEN) for (const thr of THR) {
    let page;
    if (engine === 'maplibre') {
      page = await mlPage(b);
      await mlIdle(page);
      await page.evaluate(({ done, sc }) => { const m = window.__mfQuizMap; for (const c of done) m.setFeatureState({ source: 'countries', id: c }, { done: 'first' }); m.jumpTo({ center: [sc.lng, sc.lat], zoom: sc.zoom }); }, { done: DONE, sc });
      await page.waitForTimeout(1000); await mlIdle(page, 40000);
      await page.evaluate(gpuWrapML);
    } else {
      page = await newPage(b);
      await page.addInitScript(() => { window.__protoCfg = { hud: false, bg: '#01020d' }; });
      await page.goto('https://proto.test/test.html');
      await page.waitForFunction(() => window.__proto && window.__proto.ready(), null, { timeout: 60000 });
      await page.evaluate(({ done, sc }) => { for (const c of done) window.__proto.setCountry(c, { done: 'first' }); window.__proto.jumpTo(sc); }, { done: DONE, sc });
      await page.waitForTimeout(1000);
      await page.waitForFunction(() => window.__proto.ready(), null, { timeout: 40000 }).catch(() => console.log('proto not settled'));
      await page.evaluate(() => window.__proto.resetTimers());
    }
    const cdp = kind !== 'webkit' ? await page.context().newCDPSession(page) : null;
    if (cdp && thr > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: thr });
    await page.evaluate(() => { window.__instr.reset(); window.__instr.on = true; });
    const label = `${engine}-${sc.name}-x${thr}`;
    const r = engine === 'maplibre' ? await page.evaluate(`(${LEGS_JS})(${JSON.stringify(label)})`) : await page.evaluate((label) => window.__protoBench({ label, settle: 0 }), label);
    const instr = await page.evaluate(() => { window.__instr.on = false; return window.__instr.summary(); });
    const gpu = engine === 'maplibre' ? await page.evaluate(() => { const g = window.__gpu || []; return g.length ? +(g.reduce((a, x) => a + x, 0) / g.length).toFixed(2) : null; })
      : await page.evaluate(() => window.__proto.stats().gpuAvg);
    if (cdp && thr > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const all = r.legs.map((l) => l.all);
    const agg = { n: all.reduce((a, x) => a + x.n, 0), avg: +(all.reduce((a, x) => a + x.avg * x.n, 0) / all.reduce((a, x) => a + x.n, 0)).toFixed(1), p95max: Math.max(...all.map((x) => x.p95)), max: Math.max(...all.map((x) => x.max)), over25: all.reduce((a, x) => a + x.over25, 0), over35: all.reduce((a, x) => a + x.over35, 0) };
    const row = { kind, engine, scen: sc.name, thr, agg, instr, gpuMs: gpu, legs: r.legs, canvas: r.canvas, extra: r.extra };
    results.push(row);
    console.log(`${kind} ${label.padEnd(20)} frames=${agg.n} avg=${agg.avg} worstLegP95=${agg.p95max} max=${agg.max} >25=${agg.over25} >35=${agg.over35} | draws=${instr.draws} idx=${instr.idx} verts=${instr.verts} js=${instr.jsAvg}/${instr.jsP95}p95 gpu=${gpu}ms canvas=${r.canvas}`);
    writeFileSync(`results/bench-${kind}${only ? '-' + only : ''}.json`, JSON.stringify(results, null, 1));
    await page.context().close();
  }
}
await b.close();
