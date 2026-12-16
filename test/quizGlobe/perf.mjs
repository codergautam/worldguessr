// Performance: frame-time distributions and per-frame GL work for two builds
// on the real clock, under CPU throttling and device profiles.
//
//   node test/quizGlobe/perf.mjs [--a stock] [--b engine] [--profiles desktop-4x,iphone]
//        [--scenarios spin,fling,pinch,tap] [--modes cost,realtime] [--repeat 1]
//
// Two modes per scenario:
//  - cost: virtual clock, the same camera path frame by frame in both builds
//    (one warm-up pass first so tiles are cached). Per frame: main-thread ms
//    of the rAF callbacks (CPU throttled), ms for the GPU to finish the frame
//    (a 1px readPixels; SwiftShader, so this is CPU-rendered GPU work), draw
//    calls and upload bytes. "tap" is a wrong pick and counts what the flash
//    uploads over the next second.
//  - realtime: the real clock, inputs at their real times; rendered-frame
//    intervals (p50/p90/p99, share over 16.7 and 33 ms). Under SwiftShader
//    the GPU process caps this at a few fps whatever the build, so it says
//    little about a phone; the cost numbers are the comparable ones.
// Writes out/results/perf-<a>-vs-<b>/summary.json and raw frames per run.
import fs from "fs";
import path from "path";
import { devices, webkit } from "./lib/pw.mjs";
import { frames, openQuiz, pumpUntil, settle } from "./lib/page.mjs";
import { focusMap, loadSequence, replayReal, replayVirtual } from "./lib/input.mjs";
import { largePoints, currentAnswer, visibleOther, tap } from "./lib/quiz.mjs";
import { args, launch, pair, resultsDir } from "./lib/run.mjs";

export const PROFILES = {
  "desktop-4x": { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, throttle: 4, touch: false, hardware: 8 },
  "desktop-6x": { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, throttle: 6, touch: false, hardware: 8 },
  iphone: { ...devices["iPhone 15"], viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, throttle: 4, touch: true, hardware: 8 },
  chromebook: { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, throttle: 6, touch: false, hardware: 4 },
};

const SCENARIOS = {
  spin: { run: (page) => page.evaluate(() => new Promise((resolve) => {
    const m = window.__mfQuizMap;
    const c = m.getCenter();
    m.easeTo({ center: [c.lng + 150, c.lat * 0.5], duration: 2500, easing: (t) => t, essential: true });
    m.once("moveend", () => setTimeout(resolve, 200));
  })) },
  fling: { run: (page, prof) => replayReal(page, loadSequence(prof.touch ? "touch-fling" : "mouse-fling")) },
  pinch: { run: (page, prof) => replayReal(page, loadSequence(prof.touch ? "pinch-zoom" : "trackpad-pinch")) },
  tap: {
    run: async (page, prof) => {
      const ans = await currentAnswer(page);
      const other = await visibleOther(page, largePoints(), ans && ans.round && ans.round.country);
      if (!other) throw new Error("no other country on screen");
      await page.evaluate(() => window.__qgRecMark("tap"));
      await tap(page, other, { touch: prof.touch });
      await new Promise((r) => setTimeout(r, 1000));
    },
  },
};

// Page-side recorder: one row per rendered map frame, plus vsync ticks.
const RECORDER = () => {
  const m = window.__mfQuizMap;
  const rec = { rows: [], ticks: [], marks: [], on: false };
  window.__qgRecMark = (name) => rec.marks.push({ name, t: performance.now(), row: rec.rows.length });
  m.on("render", () => {
    if (!rec.on) return;
    const c = m.getCenter();
    rec.rows.push({ t: performance.now(), moving: m.isMoving() ? 1 : 0, gl: window.__qg.takeGl(), raf: window.__qg.takeRafMs(), lng: c.lng, z: m.getZoom() });
  });
  const tick = (ts) => { if (rec.on) { rec.ticks.push(ts); requestAnimationFrame(tick); } };
  window.__qgRec = {
    start() { rec.rows = []; rec.ticks = []; rec.marks = []; window.__qg.takeGl(); window.__qg.takeRafMs(); rec.on = true; requestAnimationFrame(tick); },
    stop() { rec.on = false; return rec; },
  };
};

async function settledReal(page, timeoutMs = 60000) {
  const start = Date.now();
  let streak = 0;
  while (Date.now() - start < timeoutMs) {
    const ok = await page.evaluate(() => { const m = window.__mfQuizMap; try { return !!(m && m.isStyleLoaded() && !m.isMoving() && m.areTilesLoaded() && m.loaded()); } catch (e) { return false; } });
    streak = ok ? streak + 1 : 0;
    if (streak >= 10) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))].toFixed(2); };
const sum = (rows, k) => rows.reduce((t, r) => t + r.gl[k], 0);

export function stats(rec) {
  const rows = rec.rows;
  const moving = rows.filter((r, i) => r.moving || (rows[i - 1] && rows[i - 1].moving));
  const dts = [];
  for (let i = 1; i < rows.length; i++) if (rows[i].moving || rows[i - 1].moving) dts.push(rows[i].t - rows[i - 1].t);
  const n = Math.max(1, rows.length);
  const raf = rows.map((r) => r.raf);
  return {
    renderedFrames: rows.length,
    movingFrames: moving.length,
    frameMs: { p50: pct(dts, 0.5), p90: pct(dts, 0.9), p99: pct(dts, 0.99), max: dts.length ? +Math.max(...dts).toFixed(1) : null,
      over16_7pct: dts.length ? +((100 * dts.filter((d) => d > 17.7).length) / dts.length).toFixed(1) : null,
      over33pct: dts.length ? +((100 * dts.filter((d) => d > 34.4).length) / dts.length).toFixed(1) : null,
      droppedVsyncs: dts.reduce((t, d) => t + Math.max(0, Math.round(d / 16.667) - 1), 0) },
    mainThreadMsPerFrame: { p50: pct(raf, 0.5), p90: pct(raf, 0.9), p99: pct(raf, 0.99), mean: +(raf.reduce((a, b) => a + b, 0) / n).toFixed(2) },
    perFrame: {
      draws: +(sum(rows, "draws") / n).toFixed(1),
      drawsMax: rows.length ? Math.max(...rows.map((r) => r.gl.draws)) : 0,
      bufferKB: +((sum(rows, "bufferDataBytes") + sum(rows, "bufferSubDataBytes")) / 1024 / n).toFixed(1),
      textureKB: +((sum(rows, "texImageBytes") + sum(rows, "texSubImageBytes")) / 1024 / n).toFixed(1),
      useProgram: +(sum(rows, "useProgram") / n).toFixed(1),
      uniforms: +(sum(rows, "uniforms") / n).toFixed(1),
    },
    totals: {
      bufferDataCalls: sum(rows, "bufferData"), bufferDataKB: +(sum(rows, "bufferDataBytes") / 1024).toFixed(1),
      bufferSubDataCalls: sum(rows, "bufferSubData"), bufferSubDataKB: +(sum(rows, "bufferSubDataBytes") / 1024).toFixed(1),
      texImageCalls: sum(rows, "texImage"), texImageKB: +(sum(rows, "texImageBytes") / 1024).toFixed(1),
      texSubImageCalls: sum(rows, "texSubImage"), texSubImageKB: +(sum(rows, "texSubImageBytes") / 1024).toFixed(1),
      programsLinked: sum(rows, "programs"),
    },
    vsyncTicks: rec.ticks.length,
  };
}

async function runOne(browser, variant, profName, prof, scenario, outDir, rep) {
  const { throttle, touch, hardware, ...ctxOpts } = prof;
  const context = await browser.newContext({ ...ctxOpts, hasTouch: touch, isMobile: !!touch });
  const page = await context.newPage();
  const state = await openQuiz(page, { variant, mode: "countries", clock: "real", gl: true, hardware });
  await page.waitForFunction(() => !!window.__mfQuizMap, null, { timeout: 60000 });
  const settled = await settledReal(page);
  await page.evaluate(`(${RECORDER})()`);
  let cdp = null;
  if (throttle > 1 && browser.browserType().name() === "chromium") {
    cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
    await cdp.send("Performance.enable");
  }
  const metric = async () => cdp ? Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value])) : null;
  const m0 = await metric();
  const t0 = Date.now();
  await page.evaluate(() => window.__qgRec.start());
  await SCENARIOS[scenario].run(page, prof);
  const rec = await page.evaluate(() => window.__qgRec.stop());
  const wall = Date.now() - t0;
  const m1 = await metric();
  if (cdp) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const s = stats(rec);
  s.wallMs = wall;
  s.settledBeforeStart = settled;
  if (m0 && m1) s.mainThreadBusyPct = +((100 * (m1.TaskDuration - m0.TaskDuration) * 1000) / wall).toFixed(1);
  const canvas = await page.evaluate(() => { const c = window.__mfQuizMap.getCanvas(); return [c.width, c.height, window.__mfQuizMap.getPixelRatio()]; });
  s.canvas = canvas;
  if (scenario === "tap") {
    const mark = rec.marks.find((x) => x.name === "tap");
    const after = rec.rows.slice(mark ? mark.row : 0);
    s.tap = {
      frames: after.length,
      uploadKB: +((after.reduce((t, r) => t + r.gl.bufferDataBytes + r.gl.bufferSubDataBytes + r.gl.texImageBytes + r.gl.texSubImageBytes, 0)) / 1024).toFixed(1),
      bufferKB: +((after.reduce((t, r) => t + r.gl.bufferDataBytes + r.gl.bufferSubDataBytes, 0)) / 1024).toFixed(1),
      textureKB: +((after.reduce((t, r) => t + r.gl.texImageBytes + r.gl.texSubImageBytes, 0)) / 1024).toFixed(1),
      maxFrameMainMs: after.length ? +Math.max(...after.map((r) => r.raf)).toFixed(1) : null,
    };
  }
  s.errors = await page.evaluate(() => window.__qg.errors);
  s.consoleErrors = state.console.filter((c) => c.type !== "warning").length;
  fs.writeFileSync(path.join(outDir, `${profName}.${scenario}.${variant}.${rep}.json`), JSON.stringify({ stats: s, rows: rec.rows, ticks: rec.ticks }));
  await context.close();
  return s;
}


// Virtual-clock cost run: warm-up pass, back to the start camera, measured pass.
const COST = {
  spin: () => ({ events: [], durationMs: 2700, start: (page) => page.evaluate(() => { const m = window.__mfQuizMap; const c = m.getCenter(); m.easeTo({ center: [c.lng + 150, c.lat * 0.5], duration: 2500, easing: (t) => t, essential: true }); }) }),
  fling: (prof) => loadSequence(prof.touch ? "touch-fling" : "mouse-fling"),
  pinch: (prof) => loadSequence(prof.touch ? "pinch-zoom" : "trackpad-pinch"),
};

// Frame-time percentiles cover frames in which the map drew (draw calls > 0);
// upload totals cover every frame.
export function costStats(samples) {
  const all = samples.map((s) => s[6]);
  const m = all.filter((x) => x.gl.draws > 0);
  const main = m.map((x) => x.main), sync = m.map((x) => x.sync), total = m.map((x) => x.main + x.sync);
  const g = (k) => all.reduce((t, x) => t + x.gl[k], 0);
  const n = Math.max(1, m.length);
  return {
    frames: all.length,
    drawnFrames: m.length,
    mainMs: { p50: pct(main, 0.5), p90: pct(main, 0.9), p99: pct(main, 0.99), max: pct(main, 1) },
    gpuFinishMs: { p50: pct(sync, 0.5), p90: pct(sync, 0.9), p99: pct(sync, 0.99), max: pct(sync, 1) },
    frameCostMs: { p50: pct(total, 0.5), p90: pct(total, 0.9), p99: pct(total, 0.99), over16_7pct: +((100 * total.filter((x) => x > 16.7).length) / n).toFixed(1), over33pct: +((100 * total.filter((x) => x > 33.3).length) / n).toFixed(1) },
    perFrame: { draws: +(g("draws") / n).toFixed(1), drawsMax: Math.max(0, ...m.map((x) => x.gl.draws)), prims: Math.round(g("prims") / n), useProgram: +(g("useProgram") / n).toFixed(1), uniforms: +(g("uniforms") / n).toFixed(1),
      bufferKB: +((g("bufferDataBytes") + g("bufferSubDataBytes")) / 1024 / n).toFixed(1), textureKB: +((g("texImageBytes") + g("texSubImageBytes")) / 1024 / n).toFixed(1) },
    totals: { bufferDataCalls: g("bufferData"), bufferDataKB: +(g("bufferDataBytes") / 1024).toFixed(1), bufferSubDataCalls: g("bufferSubData"), bufferSubDataKB: +(g("bufferSubDataBytes") / 1024).toFixed(1),
      texImageCalls: g("texImage"), texImageKB: +(g("texImageBytes") / 1024).toFixed(1), texSubImageCalls: g("texSubImage"), texSubImageKB: +(g("texSubImageBytes") / 1024).toFixed(1), programsLinked: g("programs") },
  };
}

async function runCost(browser, variant, profName, prof, scenario, outDir, rep) {
  const { throttle, touch, hardware, ...ctxOpts } = prof;
  const context = await browser.newContext({ ...ctxOpts, hasTouch: touch, isMobile: !!touch });
  const page = await context.newPage();
  const state = await openQuiz(page, { variant, mode: "countries", clock: "virtual", gl: true, hardware });
  await pumpUntil(page, () => !!window.__mfQuizMap);
  await settle(page);
  await focusMap(page);
  const cdp = await context.newCDPSession(page);
  let res;
  if (scenario === "tap") {
    const ans = await currentAnswer(page);
    const other = await visibleOther(page, largePoints(), ans && ans.round && ans.round.country);
    if (!other) throw new Error("no other country on screen");
    if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
    await page.evaluate(() => window.__qg.takeGl());
    await tap(page, other, { touch });
    res = await replayVirtual(page, { events: [], durationMs: 1000 }, { measure: true });
  } else {
    const seq = COST[scenario](prof);
    const start = await page.evaluate(() => { const m = window.__mfQuizMap; const c = m.getCenter(); return { center: [c.lng, c.lat], zoom: m.getZoom() }; });
    if (seq.start) await seq.start(page);
    await replayVirtual(page, seq);
    await page.evaluate((c) => { const m = window.__mfQuizMap; m.stop(); m.jumpTo(c); }, start);
    await settle(page);
    if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
    if (seq.start) await seq.start(page);
    res = await replayVirtual(page, seq, { measure: true });
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const s = costStats(res.path);
  if (scenario === "tap") {
    const m = res.path.map((x) => x[6].gl);
    const b = m.reduce((t, x) => t + x.bufferDataBytes + x.bufferSubDataBytes, 0), tx = m.reduce((t, x) => t + x.texImageBytes + x.texSubImageBytes, 0);
    s.tap = { uploadKB: +((b + tx) / 1024).toFixed(1), bufferKB: +(b / 1024).toFixed(1), textureKB: +(tx / 1024).toFixed(1) };
  }
  s.canvas = await page.evaluate(() => { const c = window.__mfQuizMap.getCanvas(); return [c.width, c.height, window.__mfQuizMap.getPixelRatio()]; });
  s.errors = await page.evaluate(() => window.__qg.errors);
  s.consoleErrors = state.console.filter((c) => c.type !== "warning").length;
  fs.writeFileSync(path.join(outDir, `cost.${profName}.${scenario}.${variant}.${rep}.json`), JSON.stringify({ stats: s, path: res.path }));
  await context.close();
  return s;
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith("perf.mjs")) {
  const opts = args();
  const [a, b] = pair(opts);
  const profiles = opts.profiles ? String(opts.profiles).split(",") : Object.keys(PROFILES);
  const scenarios = opts.scenarios ? String(opts.scenarios).split(",") : Object.keys(SCENARIOS);
  const repeat = Number(opts.repeat || 1);
  const modes = opts.modes ? String(opts.modes).split(",") : ["cost", "realtime"];
  const out = resultsDir("perf", a, b);
  const summary = { a, b, runs: [], webkit: null };
  const browser = await launch();
  const variants = a === b ? [a, b + "#2"] : [a, b];
  for (const profName of profiles) {
    for (const scenario of scenarios) {
      for (const mode of modes) {
        if (mode === "realtime" && !SCENARIOS[scenario]) continue;
        if (mode === "cost" && !COST[scenario] && scenario !== "tap") continue;
        for (let rep = 0; rep < repeat; rep++) {
          for (const v of variants) {
            const variant = v.split("#")[0];
            const tag = rep + (v.includes("#") ? "b" : "");
            try {
              if (mode === "cost") {
                const s = await runCost(browser, variant, profName, PROFILES[profName], scenario, out, tag);
                summary.runs.push({ mode, profile: profName, scenario, variant: v, rep, stats: s });
                const c = s.frameCostMs;
                console.log(`cost     ${profName.padEnd(11)} ${scenario.padEnd(6)} ${v.padEnd(8)} frames ${String(s.frames).padStart(4)}  main p50/p90/p99 ${s.mainMs.p50}/${s.mainMs.p90}/${s.mainMs.p99}  gpu ${s.gpuFinishMs.p50}/${s.gpuFinishMs.p90}/${s.gpuFinishMs.p99}  total ${c.p50}/${c.p90}/${c.p99} ms (>16.7 ${c.over16_7pct}%, >33 ${c.over33pct}%)  draws ${s.perFrame.draws}  buf ${s.perFrame.bufferKB} KB/f  tex ${s.perFrame.textureKB} KB/f${s.tap ? `  TAP upload ${s.tap.uploadKB} KB (buf ${s.tap.bufferKB}, tex ${s.tap.textureKB})` : ""}`);
              } else {
                const s = await runOne(browser, variant, profName, PROFILES[profName], scenario, out, tag);
                summary.runs.push({ mode, profile: profName, scenario, variant: v, rep, stats: s });
                const f = s.frameMs;
                console.log(`realtime ${profName.padEnd(11)} ${scenario.padEnd(6)} ${v.padEnd(8)} frames ${String(s.renderedFrames).padStart(4)}  dt p50/p90/p99 ${f.p50}/${f.p90}/${f.p99} ms  >16.7 ${f.over16_7pct}%  >33 ${f.over33pct}%  main p50/p90 ${s.mainThreadMsPerFrame.p50}/${s.mainThreadMsPerFrame.p90} ms  busy ${s.mainThreadBusyPct}%  draws ${s.perFrame.draws}${s.tap ? `  tap upload ${s.tap.uploadKB} KB` : ""}`);
              }
            } catch (e) {
              summary.runs.push({ mode, profile: profName, scenario, variant: v, rep, error: String(e.stack || e) });
              console.log(`${mode} ${profName} ${scenario} ${v}: ERROR ${e.message}`);
            }
          }
        }
      }
    }
  }
  await browser.close();
  try {
    const wk = await webkit.launch();
    await wk.close();
    summary.webkit = "launches (not yet wired into the profiles)";
  } catch (e) {
    summary.webkit = "unavailable: " + String(e.message).split("\n")[0];
  }
  console.log(`webkit: ${summary.webkit}`);
  // Runs from earlier invocations (other profiles or scenarios) are kept.
  const file = path.join(out, "summary.json");
  try {
    const key = (r) => [r.mode, r.profile, r.scenario, r.variant, r.rep].join("|");
    const fresh = new Set(summary.runs.map(key));
    summary.runs = [...JSON.parse(fs.readFileSync(file, "utf8")).runs.filter((r) => !fresh.has(key(r))), ...summary.runs];
  } catch {}
  fs.writeFileSync(file, JSON.stringify(summary, null, 2));
  console.log(`summary: ${path.join(out, "summary.json")}`);
}
