// Motion parity: replays each input sequence through two builds on the
// virtual clock and compares the camera frame by frame.
//
//   node test/quizGlobe/motion.mjs [--a stock] [--b engine] [--only touch-fling,pinch-zoom]
//
// Writes out/results/motion-<a>-vs-<b>/<sequence>.json (both paths) and
// summary.json. Deviation is reported in degrees, zoom levels and an
// approximate screen distance (px at the frame's zoom). Exit code 1 when any
// frame deviates by more than 0.01 px or 1e-6 zoom.
import fs from "fs";
import path from "path";
import { openQuiz, pumpUntil, settle } from "./lib/page.mjs";
import { focusMap, loadSequence, replayVirtual, sequenceNames } from "./lib/input.mjs";
import { args, launch, pair, resultsDir } from "./lib/run.mjs";

async function runSequence(browser, variant, seq) {
  const context = await browser.newContext({ viewport: seq.viewport, deviceScaleFactor: 1, hasTouch: !!seq.touch, isMobile: false });
  const page = await context.newPage();
  const state = await openQuiz(page, { variant, mode: seq.mode, region: seq.region });
  await pumpUntil(page, () => !!window.__mfQuizMap);
  await settle(page);
  if (seq.camera) {
    await page.evaluate((c) => window.__mfQuizMap.jumpTo(c), seq.camera);
    await settle(page);
  }
  await focusMap(page);
  const res = await replayVirtual(page, seq);
  res.errors = await page.evaluate(() => window.__qg.errors);
  res.console = state.console.filter((c) => !/GPU stall/.test(c.text));
  await context.close();
  return res;
}

export function compare(pa, pb) {
  const n = Math.min(pa.length, pb.length);
  let maxLng = 0, maxLat = 0, maxZoom = 0, maxBearing = 0, maxPx = 0, firstFrame = -1, movingMismatch = 0;
  for (let i = 0; i < n; i++) {
    const [la, ta, za, ba, , ma] = pa[i];
    const [lb, tb, zb, bb, , mb] = pb[i];
    const dLng = Math.abs((((la - lb) % 360) + 540) % 360 - 180);
    const dLat = Math.abs(ta - tb);
    const dZ = Math.abs(za - zb);
    const pxPerDeg = (512 * 2 ** za) / 360;
    const px = Math.hypot(dLng * Math.cos((ta * Math.PI) / 180), dLat) * pxPerDeg;
    if ((px > 1e-6 || dZ > 1e-9) && firstFrame < 0) firstFrame = i;
    maxLng = Math.max(maxLng, dLng); maxLat = Math.max(maxLat, dLat); maxZoom = Math.max(maxZoom, dZ);
    maxBearing = Math.max(maxBearing, Math.abs(ba - bb)); maxPx = Math.max(maxPx, px);
    if (ma !== mb) movingMismatch++;
  }
  const travel = pa.length > 1 ? {
    lng: pa[pa.length - 1][0] - pa[0][0],
    lat: pa[pa.length - 1][1] - pa[0][1],
    zoom: pa[pa.length - 1][2] - pa[0][2],
    movingFrames: pa.filter((p) => p[5]).length,
  } : null;
  return { frames: n, lengthMismatch: pa.length !== pb.length, maxLng, maxLat, maxZoom, maxBearing, maxPx, firstDeviatingFrame: firstFrame, movingMismatch, travelA: travel };
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith("motion.mjs")) {
  const opts = args();
  const [a, b] = pair(opts);
  const names = opts.only ? String(opts.only).split(",") : sequenceNames();
  const out = resultsDir("motion", a, b);
  const browser = await launch();
  const summary = { a, b, sequences: [] };
  let failed = false;
  for (const name of names) {
    const seq = loadSequence(name);
    try {
      const ra = await runSequence(browser, a, seq);
      const rb = await runSequence(browser, b, seq);
      const cmp = compare(ra.path, rb.path);
      fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ name, a: ra, b: rb, cmp }));
      const bad = cmp.maxPx > 0.01 || cmp.maxZoom > 1e-6 || cmp.lengthMismatch;
      if (bad) failed = true;
      summary.sequences.push({ name, cmp, dropped: [ra.dropped, rb.dropped], errors: [ra.errors, rb.errors], console: [ra.console.length, rb.console.length] });
      const t = cmp.travelA;
      console.log(`${name}: ${cmp.frames} frames, max ${cmp.maxPx.toExponential(2)} px, zoom ${cmp.maxZoom.toExponential(2)}, first deviating frame ${cmp.firstDeviatingFrame}; travel lng ${t.lng.toFixed(2)} lat ${t.lat.toFixed(2)} zoom ${t.zoom.toFixed(3)}, moving ${t.movingFrames} frames; dropped events ${ra.dropped}/${rb.dropped}`);
    } catch (e) {
      failed = true;
      summary.sequences.push({ name, error: String(e.stack || e) });
      console.log(`${name}: ERROR ${e.message}`);
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 2));
  console.log(`summary: ${path.join(out, "summary.json")}`);
  process.exit(failed ? 1 : 0);
}
