// Visual parity: the same scenes (matched cameras, mid-effect frames on the
// virtual clock) rendered by two builds, screenshot pairs, pixel diffs.
//
//   node test/quizGlobe/visual.mjs [--a stock] [--b engine] [--only name,name] [--threshold 8]
//
// Writes out/results/visual-<a>-vs-<b>/<scene>/<shot>.{a,b,diff}.png, for the
// whole page and for the map canvas alone (everything else hidden), and
// summary.json. Exit code 1 when any canvas shot differs over the threshold.
import fs from "fs";
import path from "path";
import { diffPng } from "./lib/diff.mjs";
import { frames, openQuiz, pumpUntil, settle } from "./lib/page.mjs";
import { currentAnswer, interiorPoints, largePoints, project, tap, visibleOther } from "./lib/quiz.mjs";
import { args, launch, pair, resultsDir } from "./lib/run.mjs";

const VIEWPORT = { width: 800, height: 600 };
const CLOCK_SELECTOR = ".mf-quiz__chip";
const F = 1000 / 60;

async function jump(page, center, zoom) {
  await page.evaluate(({ center, zoom }) => window.__mfQuizMap.jumpTo({ center, zoom }), { center, zoom });
  await settle(page);
}

// The kit's opening camera depends on when the map's "load" fired (it frames
// the round around the prompt card as laid out at that moment), so "home"
// checks that, and the pick scenes start from a fixed camera instead.
const PICK_CAMERA = { center: [0, 45], zoom: 2.6 };

// Each scene: open a mode, act, then shots at times (ms after the action).
export const SCENES = [
  { name: "home", mode: "countries", act: async () => {}, shots: [0] },
  { name: "europe-z4", mode: "countries", act: (p) => jump(p, [12, 50], 4), shots: [0] },
  { name: "greece-z7", mode: "countries", act: (p) => jump(p, [22.5, 39], 7), shots: [0] },
  { name: "gibraltar-z11", mode: "capitals", act: (p) => jump(p, [-5.35, 36.13], 11), shots: [0] },
  { name: "states-us", mode: "states", region: "US", act: async () => {}, shots: [0] },
  { name: "states-in", mode: "states", region: "IN", act: async () => {}, shots: [0] },
  {
    name: "wrong-pick",
    mode: "countries",
    act: async (p) => {
      await jump(p, PICK_CAMERA.center, PICK_CAMERA.zoom);
      const ans = await currentAnswer(p);
      const other = await visibleOther(p, largePoints(), ans.round.country);
      if (!other) throw new Error("no other country on screen");
      await tap(p, other);
      return { answer: ans.round.country, tapped: other.code };
    },
    shots: [50, 150, 400, 900],
  },
  {
    name: "correct-pick",
    mode: "countries",
    act: async (p) => {
      await jump(p, PICK_CAMERA.center, PICK_CAMERA.zoom);
      const ans = await currentAnswer(p);
      const ll = interiorPoints()[ans.round.country];
      const pt = await project(p, ll);
      if (!pt) throw new Error("answer not on screen");
      await tap(p, pt);
      return { answer: ans.round.country, at: ll };
    },
    shots: [50, 200, 600, 1500],
  },
  {
    name: "capitals-reveal",
    mode: "capitals",
    act: async (p) => {
      await jump(p, [6, 47], 2.19);
      const ans = await currentAnswer(p);
      const ll = [ans.round.long + 9, ans.round.lat - 3];
      const pt = await project(p, ll);
      if (!pt) throw new Error("guess point not on screen");
      await tap(p, pt);
      return { answer: ans.round.country, guess: ll };
    },
    shots: [100, 400, 900, 1600, 3000],
  },
];

async function hideAllButCanvas(page, hide) {
  await page.evaluate((hide) => {
    let s = document.getElementById("qg-hide");
    if (hide && !s) {
      s = document.createElement("style");
      s.id = "qg-hide";
      s.textContent = "body *{visibility:hidden!important} canvas.maplibregl-canvas{visibility:visible!important} html,body{background:#000!important}";
      document.head.appendChild(s);
    } else if (!hide && s) s.remove();
  }, hide);
}

async function runScene(browser, variant, scene, dir, tag) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const state = await openQuiz(page, { variant, mode: scene.mode, region: scene.region });
  await pumpUntil(page, () => !!window.__mfQuizMap);
  await settle(page);
  const info = (await scene.act(page)) || {};
  let elapsed = 0;
  const shots = [];
  for (const at of scene.shots) {
    const n = Math.round((at - elapsed) / F);
    if (n > 0) await frames(page, n);
    elapsed += n * F;
    const cam = await page.evaluate(() => { const m = window.__mfQuizMap; const c = m.getCenter(); return [c.lng, c.lat, m.getZoom(), m.getBearing(), m.getPitch()]; });
    // The round clock counts virtual time since the run started, which
    // depends on how many frames loading took; it is left out of page diffs.
    const masks = await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }), CLOCK_SELECTOR);
    const base = path.join(dir, `${String(at).padStart(4, "0")}ms`);
    await page.screenshot({ path: `${base}.page.${tag}.png` });
    await hideAllButCanvas(page, true);
    await page.screenshot({ path: `${base}.canvas.${tag}.png` });
    await hideAllButCanvas(page, false);
    shots.push({ at, cam, base, masks });
  }
  const errors = await page.evaluate(() => window.__qg.errors);
  await context.close();
  return { info, shots, errors, console: state.console.filter((c) => !/GPU stall/.test(c.text)), blocked: state.blocked };
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith("visual.mjs")) {
  const opts = args();
  const [a, b] = pair(opts);
  const threshold = Number(opts.threshold ?? 8);
  const only = opts.only ? String(opts.only).split(",") : null;
  const out = resultsDir("visual", a, b);
  const browser = await launch();
  const summary = { a, b, threshold, viewport: VIEWPORT, scenes: [] };
  let failed = false;
  for (const scene of SCENES.filter((s) => !only || only.includes(s.name))) {
    const dir = path.join(out, scene.name);
    fs.mkdirSync(dir, { recursive: true });
    let ra, rb;
    try {
      ra = await runScene(browser, a, scene, dir, "a");
      rb = await runScene(browser, b, scene, dir, "b");
    } catch (e) {
      summary.scenes.push({ name: scene.name, error: String(e.stack || e) });
      console.log(`${scene.name}: ERROR ${e.message}`);
      failed = true;
      continue;
    }
    const shots = [];
    for (let i = 0; i < ra.shots.length; i++) {
      const s = ra.shots[i];
      const camDelta = ra.shots[i].cam.map((v, k) => Math.abs(v - rb.shots[i].cam[k]));
      const masks = [...s.masks, ...rb.shots[i].masks];
      const page = await diffPng(`${s.base}.page.a.png`, `${s.base}.page.b.png`, `${s.base}.page.diff.png`, { threshold, masks, cssWidth: VIEWPORT.width });
      const canvas = await diffPng(`${s.base}.canvas.a.png`, `${s.base}.canvas.b.png`, `${s.base}.canvas.diff.png`, { threshold });
      if (canvas.overThreshold > 0 || canvas.error) failed = true;
      shots.push({ at: s.at, camA: s.cam, camMaxDelta: Math.max(...camDelta), canvas, page });
      console.log(`${scene.name} @${s.at}ms  canvas: ${canvas.error || `${canvas.differingPct}% px differ, ${canvas.overThresholdPct}% > ${threshold}, max ${canvas.maxDelta}`}  page: ${page.error || `${page.differingPct}% / max ${page.maxDelta}`}  cam delta ${Math.max(...camDelta).toExponential(2)}`);
    }
    summary.scenes.push({ name: scene.name, mode: scene.mode, region: scene.region, info: [ra.info, rb.info], errors: [ra.errors, rb.errors], console: [ra.console, rb.console], blocked: [ra.blocked, rb.blocked], shots });
  }
  await browser.close();
  fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 2));
  console.log(`summary: ${path.join(out, "summary.json")}`);
  process.exit(failed ? 1 : 0);
}
