// Frame-by-frame parity: two builds of the quiz page run side by side on the
// same virtual clock and every frame (60 fps virtual) of a sequence is
// captured in both and compared (whole page, map canvas alone, camera,
// markers and other DOM state).
//
//   node test/quizGlobe/frames.mjs [--a stock] [--b engine]
//     [--only intro,wrong,correct,hint,reveal,occlusion,occlusion-flag,leaving]
//     [--viewports desktop,phone] [--threshold 8] [--canvas 0]
//
// Writes, under out/results/frames/: <a>-vs-<b>.<sequence>.<viewport>.png
// (contact sheet: <a> row, <b> row, diff row for 12 evenly spaced frames and
// the worst one), ...heat.png (largest delta per pixel over the whole
// sequence), ...frames.json (per-frame stats) and summary.json.
//
// Every time source is frozen (lib/init.js: rAF, timers, performance.now,
// Date; lib/frames-init.js: CSS animations and transitions, with the
// document timeline stopped through CDP). Before each virtual frame both
// pages wait, in real time, until no fetch, image, bitmap decode or worker
// request is in flight, so loading lands on the same frame in every run.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { decode, diffRaw, diffImage, heatImage, contactSheet } from "./lib/frames-image.mjs";
import { openQuiz } from "./lib/page.mjs";
import { currentAnswer, interiorPoints, largePoints } from "./lib/quiz.mjs";
import { args, launch, pair, HERE } from "./lib/run.mjs";

const FRAMES_INIT = path.join(path.dirname(fileURLToPath(import.meta.url)), "lib/frames-init.js");
const F = 1000 / 60;
const AA_PCT = 0.02; // share of pixels over the threshold that still reads as antialiasing noise

export const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, thumb: 300 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, thumb: 150 },
};

const INIT_PROPS = { islands: false, bests: {}, lang: "en", volume: 0, insets: { top: 0, right: 0, bottom: 0, left: 0 } };

// ---------------------------------------------------------------- one page

async function openSide(browser, variant, vp, mode, region) {
  const { thumb, ...ctxOpts } = VIEWPORTS[vp];
  const context = await browser.newContext(ctxOpts);
  const page = await context.newPage();
  await page.addInitScript({ path: FRAMES_INIT });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
  const state = await openQuiz(page, { variant, mode, region, init: false });
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
  const touch = !!ctxOpts.hasTouch;
  return { variant, context, page, cdp, state, touch, canvas: null, timeouts: 0 };
}

async function sendInit(side, mode, region) {
  await side.page.evaluate((p) => { window.__qg.reseed(); window.__embedApply({ type: "init", props: p }); }, { ...INIT_PROPS, mode, region });
  await quiesce(side);
}

// Real-time wait until nothing async is in flight (then whatever is left
// needs a virtual frame). Returns the DOM/camera record of the frame.
async function quiesce(side, capMs = 20000) {
  const r = await side.page.evaluate(async (capMs) => {
    const qg = window.__qg, fr = window.__fr;
    const t0 = qg.realNow();
    const turn = () => new Promise((res) => { const c = new MessageChannel(); c.port1.onmessage = () => res(); c.port2.postMessage(0); });
    let quiet = 0, timeout = null;
    await qg.realFrame();
    for (;;) {
      for (let i = 0; i < 4; i++) await turn();
      if (!fr.busy()) { if (++quiet >= 2) break; }
      else quiet = 0;
      if (qg.realNow() - t0 > capMs) { timeout = { fetch: fr.fetch, body: fr.body, bitmap: fr.bitmap, xhr: fr.xhr, img: fr.img, worker: fr.worker, fonts: document.fonts && document.fonts.status }; break; }
      await qg.realFrame();
    }
    return { waited: Math.round(qg.realNow() - t0), timeout };
  }, capMs);
  if (r.timeout) side.timeouts++;
  return r;
}

const RECORD = () => {
  const m = window.__mfQuizMap;
  const r4 = (n) => Math.round(n * 1e4) / 1e4;
  let cam = null;
  if (m) {
    try { const c = m.getCenter(); cam = [r4(c.lng), r4(c.lat), r4(m.getZoom()), r4(m.getBearing()), r4(m.getPitch()), m.isMoving() ? 1 : 0]; } catch (e) {}
  }
  const op = (el) => (+getComputedStyle(el).opacity).toFixed(3);
  const markers = [...document.querySelectorAll(".maplibregl-marker")].map((el) => {
    const kids = [...el.querySelectorAll("*")].slice(0, 16).map(op).join(",");
    return [String(el.className).replace(/maplibregl-marker(-anchor-\S+)?/g, "").trim(), el.style.transform, el.style.opacity || "", op(el), kids].join(" | ");
  });
  const globe = document.querySelector(".mf-globe");
  const stars = [...document.querySelectorAll(".mf-stars")].map((s) => s.style.transform).join(" ; ");
  const quiz = document.querySelector(".mf-quiz");
  return {
    t: window.__qg.now(),
    cam,
    markers,
    globe: globe ? String(globe.className).trim() + " op=" + op(globe) : null,
    stars,
    quiz: quiz ? String(quiz.className).trim() : null,
    chip: (document.querySelector(".mf-quiz__chip") || {}).textContent || null,
    loaded: m ? (() => { try { return !!(m.loaded() && m.areTilesLoaded()); } catch (e) { return false; } })() : false,
  };
};

async function step(side, { capture, canvas }) {
  const r = await side.page.evaluate(({ dt, cap }) => {
    const qg = window.__qg, fr = window.__fr;
    const m = window.__mfQuizMap;
    if (m && !fr.hooked) { fr.hooked = true; m.on("render", () => { fr.renders++; }); }
    fr.sync();
    const before = fr.renders;
    qg.frame(dt);
    fr.sync();
    const rendered = fr.renders !== before;
    // Read while the drawing buffer still holds this frame (same task as the render).
    let url = null;
    if (cap && rendered) { try { url = m.getCanvas().toDataURL("image/png"); } catch (e) {} }
    return { rendered, url };
  }, { dt: F, cap: capture && canvas });
  const q = await quiesce(side);
  if (r.url) side.canvas = Buffer.from(r.url.slice(r.url.indexOf(",") + 1), "base64");
  return { rendered: r.rendered, q };
}

// ---------------------------------------------------------------- the pair

class Pair {
  constructor(sides, opts) {
    this.sides = sides;
    this.opts = opts;
    this.frames = [];
    this.vp = opts.vp;
    this.heat = null;
    this.pageHeat = null;
    this.selected = new Map();
    this.worst = null;
    this.frameNo = 0; // virtual frames run since INIT
    this.events = [];
  }
  get A() { return this.sides[0]; }
  async each(fn) { return Promise.all(this.sides.map(fn)); }
  async eval(fn, arg) { return this.each((s) => s.page.evaluate(fn, arg)); }
  async quiesce() { return this.each((s) => quiesce(s)); }
  note(what) { this.events.push({ frame: this.frames.length, at: this.frameNo, what }); }

  // Runs n frames without capture.
  async run(n) {
    for (let i = 0; i < n; i++) { await this.each((s) => step(s, { capture: false })); this.frameNo++; }
  }

  // Runs frames until `pred` (page function) holds on both pages.
  async until(pred, { max = 900, arg, label = "until" } = {}) {
    const firstTrue = [null, null];
    for (let i = 0; i < max; i++) {
      const ok = await this.eval(pred, arg);
      ok.forEach((v, k) => { if (v && firstTrue[k] === null) firstTrue[k] = this.frameNo; });
      if (ok.every(Boolean)) {
        if (firstTrue[0] !== firstTrue[1]) this.events.push({ frame: this.frames.length, at: this.frameNo, what: `${label}: true first at frame ${firstTrue[0]} (${this.sides[0].variant}) vs ${firstTrue[1]} (${this.sides[1].variant})` });
        return i;
      }
      await this.each((s) => step(s, { capture: false }));
      this.frameNo++;
    }
    throw new Error(`${label}: not reached in ${max} frames (${firstTrue})`);
  }

  // Map settled on both pages for `streak` consecutive frames.
  async settle(streak = 20, max = 900) {
    await this.eval(() => { window.__frStreak = 0; });
    return this.until((need) => {
      const m = window.__mfQuizMap;
      let ok = false;
      try { ok = !!(m && m.isStyleLoaded() && !m.isMoving() && m.areTilesLoaded() && m.loaded()); } catch (e) {}
      window.__frStreak = ok ? (window.__frStreak || 0) + 1 : 0;
      return window.__frStreak >= need;
    }, { max, arg: streak, label: "settle" });
  }

  async jump(center, zoom) {
    await this.eval(({ center, zoom }) => window.__mfQuizMap.jumpTo({ center, zoom }), { center, zoom });
    await this.settle();
  }

  // Pointer input, the same on both pages: touch on a touch context, else mouse.
  async pointer(type, x, y) {
    await this.each(async (s) => {
      if (s.touch) {
        const t = { touchStart: "touchStart", down: "touchStart", move: "touchMove", up: "touchEnd" }[type];
        await s.cdp.send("Input.dispatchTouchEvent", { type: t, touchPoints: t === "touchEnd" ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
      } else {
        const t = { down: "mousePressed", move: "mouseMoved", up: "mouseReleased" }[type];
        await s.cdp.send("Input.dispatchMouseEvent", { type: t, x, y, button: "left", buttons: type === "up" ? 0 : 1, clickCount: type === "move" ? 0 : 1 });
      }
    });
    await this.quiesce();
  }
  async tap({ x, y }, what = "tap") {
    this.note(`${what} at ${x.toFixed(0)},${y.toFixed(0)}`);
    if (!this.A.touch) await this.each((s) => s.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }));
    await this.pointer("down", x, y);
    await this.pointer("up", x, y);
  }

  // Captures n frames: run a frame on both, screenshot both, compare.
  async capture(n, during) {
    for (let i = 0; i < n; i++) {
      if (during) await during(this.frames.length);
      const steps = await this.each((s) => step(s, { capture: true, canvas: this.opts.canvas }));
      this.frameNo++;
      await this.grab(steps);
    }
  }

  async grab(steps) {
    const idx = this.frames.length;
    const [recs, shots] = await Promise.all([this.eval(RECORD), this.each((s) => s.page.screenshot({ type: "png" }))]);
    const [ia, ib] = await Promise.all(shots.map(decode));
    if (!this.pageHeat) this.pageHeat = new Uint8Array(ia.width * ia.height);
    const scale = ia.width / VIEWPORTS[this.vp].viewport.width;
    const masks = (this.opts.masks || []).map((r) => ({ x: r.x * scale, y: r.y * scale, width: r.width * scale, height: r.height * scale }));
    const page = diffRaw(ia, ib, { threshold: this.opts.threshold, heat: this.pageHeat, masks });
    let canvas = null;
    if (this.opts.canvas && this.sides.every((s) => s.canvas)) {
      const [ca, cb] = await Promise.all(this.sides.map((s) => decode(s.canvas)));
      canvas = diffRaw(ca, cb, { threshold: this.opts.threshold });
    }
    const camDelta = recs[0].cam && recs[1].cam ? Math.max(...recs[0].cam.slice(0, 5).map((v, k) => Math.abs(v - recs[1].cam[k]))) : null;
    const dom = {
      markers: JSON.stringify(recs[0].markers) === JSON.stringify(recs[1].markers),
      globe: recs[0].globe === recs[1].globe,
      stars: recs[0].stars === recs[1].stars,
      quiz: recs[0].quiz === recs[1].quiz,
      chip: recs[0].chip === recs[1].chip,
    };
    const f = {
      i: idx,
      t: Math.round(recs[0].t - (this.t0 ?? recs[0].t)),
      tSame: recs[0].t === recs[1].t,
      page,
      canvas,
      camA: recs[0].cam,
      camB: recs[1].cam,
      camDelta,
      dom,
      rendered: steps.map((s) => s.rendered),
      waited: steps.map((s) => s.q.waited),
      timeout: steps.some((s) => s.q.timeout),
    };
    if (idx === 0) this.t0 = recs[0].t;
    if (!dom.markers) f.markers = [recs[0].markers, recs[1].markers];
    if (!dom.globe) f.globe = [recs[0].globe, recs[1].globe];
    if (!dom.stars) f.stars = [recs[0].stars, recs[1].stars];
    this.frames.push(f);
    const want = this.opts.pick(idx);
    const score = (page.overPct || 0) * 1000 + (page.max || 0);
    if (want || !this.worst || score > this.worst.score) {
      const entry = { i: idx, a: shots[0], b: shots[1], diff: await diffImage(ia, ib), stats: page };
      if (want) this.selected.set(idx, entry);
      if (!this.worst || score > this.worst.score) this.worst = { ...entry, score };
    }
    if (idx === 0) this.base = ia;
  }

  async close() { await this.each((s) => s.context.close()); }
}

// ---------------------------------------------------------------- sequences

const PICK_ZOOM = 2.4;

// Visible features nearest the screen centre other than `exclude`, from page A.
async function visibleOthers(page, points, exclude) {
  return page.evaluate(({ points, exclude }) => {
    const m = window.__mfQuizMap;
    const tr = m._camera ? m._camera.transform : m.transform;
    const r = m.getCanvas().getBoundingClientRect();
    const blocks = [...document.querySelectorAll("[data-blocks-map], .mf-quiz__chip")].map((e) => e.getBoundingClientRect());
    const out = [];
    for (const [code, ll] of Object.entries(points)) {
      if (exclude.includes(code)) continue;
      if (tr.isLocationOccluded({ lng: ll[0], lat: ll[1] })) continue;
      const p = m.project(ll);
      const x = r.left + p.x, y = r.top + p.y;
      if (x < 30 || y < 30 || x > window.innerWidth - 30 || y > window.innerHeight - 30) continue;
      if (blocks.some((b) => x > b.left - 10 && x < b.right + 10 && y > b.top - 10 && y < b.bottom + 10)) continue;
      out.push({ code, x, y, d: Math.hypot(x - window.innerWidth / 2, y - window.innerHeight / 2) });
    }
    return out.sort((a, b) => a.d - b.d);
  }, { points, exclude });
}

async function screenPoint(page, ll) {
  return page.evaluate((ll) => {
    const m = window.__mfQuizMap;
    const p = m.project(ll);
    const r = m.getCanvas().getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }, ll);
}

async function answerOf(pair) {
  const [a, b] = await Promise.all(pair.sides.map((s) => currentAnswer(s.page)));
  if (!a || !a.round) throw new Error("no current answer");
  if (!b || !b.round || b.round.country !== a.round.country) pair.note(`rounds differ: ${a.round.country} vs ${b && b.round && b.round.country}`);
  return a;
}

// Centres the answer (its interior point, or a nearby view for the wrong
// picks) and returns its screen point.
async function centreOn(pair, code, zoom = PICK_ZOOM, offset = [0, 0]) {
  const ll = interiorPoints()[code];
  if (!ll) throw new Error(`no point for ${code}`);
  await pair.jump([ll[0] + offset[0], Math.max(-60, Math.min(60, ll[1] + offset[1]))], zoom);
  return { ll, pt: await screenPoint(pair.A.page, ll) };
}

const settledAfterInit = async (pair) => { await pair.settle(30, 1500); };

export const SEQUENCES = {
  // Page init to settled: the globe fade-in, opening ease, the first round's
  // turn, star parallax, the first shooting star (2.5 s).
  intro: {
    mode: "countries",
    frames: 420,
    async run(pair) {
      await pair.capture(420);
    },
  },

  // Wrong pick (red flash, arrow label), the same country again while its
  // flash fades out, then a second wrong pick and a correct one 100 ms apart.
  wrong: {
    mode: "countries",
    frames: 246,
    async setup(pair) {
      await settledAfterInit(pair);
      const ans = await answerOf(pair);
      const { pt } = await centreOn(pair, ans.round.country, PICK_ZOOM, [8, 4]);
      const others = await visibleOthers(pair.A.page, largePoints(), [ans.round.country]);
      if (others.length < 2) throw new Error("fewer than two other countries on screen");
      pair.plan = { answer: ans.round.country, w1: others[0], w2: others[1], ok: pt };
      pair.note(`answer ${ans.round.country}, wrong ${others[0].code} then ${others[1].code}`);
    },
    async run(pair) {
      const { w1, w2, ok } = pair.plan;
      await pair.capture(246, async (i) => {
        if (i === 0) await pair.tap(w1, `wrong ${w1.code}`);
        if (i === 36) await pair.tap(w1, `wrong ${w1.code} again`);
        if (i === 90) await pair.tap(w2, `wrong ${w2.code}`);
        if (i === 96) await pair.tap(ok, "correct");
      });
    },
  },

  // Shapes (one round at a time, scored): four first-try finds, then the
  // fifth is captured: flare flash, planted flag and label, the flight, the
  // +points pop, the chip bump and the streak confetti.
  correct: {
    mode: "shapes",
    frames: 270,
    async setup(pair) {
      await settledAfterInit(pair);
      for (let r = 0; r < 4; r++) {
        const ans = await answerOf(pair);
        const { pt } = await centreOn(pair, ans.round.country);
        await pair.tap(pt, `round ${r + 1} correct ${ans.round.country}`);
        await pair.until((idx) => { const c = document.querySelector(".mf-quiz__chip"); const m = c && /(\d+)\s*\/\s*\d+/.exec(c.textContent); return !!m && Number(m[1]) > idx; }, { arg: ans.idx, max: 900, label: `round ${r + 2}` });
      }
      const ans = await answerOf(pair);
      const { pt } = await centreOn(pair, ans.round.country);
      pair.plan = { answer: ans.round.country, pt };
      pair.note(`fifth answer ${ans.round.country}`);
    },
    async run(pair) {
      await pair.capture(270, async (i) => { if (i === 0) await pair.tap(pair.plan.pt, `correct ${pair.plan.answer} (5th in a row)`); });
    },
  },

  // The Hint pill: the circle fading in and the camera framing it.
  hint: {
    mode: "countries",
    frames: 180,
    async setup(pair) {
      await settledAfterInit(pair);
      const ans = await answerOf(pair);
      await centreOn(pair, ans.round.country, 2.2, [70, 0]);
      pair.plan = { btn: await pair.A.page.evaluate(() => { const r = document.querySelector(".mf-tag--hint").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }) };
    },
    async run(pair) {
      await pair.capture(180, async (i) => { if (i === 0) await pair.tap(pair.plan.btn, "hint"); });
    },
  },

  // Capitals reveal: pin, answer fill, arc and arc head, pair camera, beacon
  // disc, column and all three pulse rings (2.2 s each), names, the card.
  reveal: {
    mode: "capitals",
    frames: 432,
    async setup(pair) {
      await settledAfterInit(pair);
      await pair.jump([6, 47], 2.19);
      const ans = await answerOf(pair);
      const ll = [ans.round.long + 9, ans.round.lat - 3];
      await pair.jump([ll[0] - 4, ll[1]], 2.19);
      pair.plan = { pt: await screenPoint(pair.A.page, ll), answer: ans.round.country };
      pair.note(`answer ${ans.round.text || ans.round.country}`);
    },
    async run(pair) {
      await pair.capture(432, async (i) => { if (i === 0) await pair.tap(pair.plan.pt, "guess"); });
    },
  },

  // Markers over the limb: after a Capitals reveal (pin, pole) the globe
  // turns 150 degrees and back, so both go behind the planet and return.
  occlusion: {
    mode: "capitals",
    frames: 230,
    async setup(pair) {
      await SEQUENCES.reveal.setup(pair);
      await pair.tap(pair.plan.pt, "guess");
      await pair.run(330);
      await pair.settle(10);
    },
    async run(pair) {
      const turn = (deg) => pair.eval((deg) => { const m = window.__mfQuizMap; const c = m.getCenter(); m.easeTo({ center: [c.lng + deg, c.lat], zoom: Math.min(m.getZoom(), 2), duration: 1300, easing: (t) => t * (2 - t), essential: true }); }, deg);
      await pair.capture(230, async (i) => {
        if (i === 10) { pair.note("turn +150"); await turn(150); }
        if (i === 110) { pair.note("turn -150"); await turn(-150); }
      });
    },
  },

  // The same with a race find's planted flag and label.
  "occlusion-flag": {
    mode: "countries",
    frames: 200,
    async setup(pair) {
      await settledAfterInit(pair);
      const ans = await answerOf(pair);
      const { pt } = await centreOn(pair, ans.round.country);
      pair.plan = { pt, answer: ans.round.country };
    },
    async run(pair) {
      const turn = (deg) => pair.eval((deg) => { const m = window.__mfQuizMap; const c = m.getCenter(); m.easeTo({ center: [c.lng + deg, c.lat], duration: 1100, easing: (t) => t * (2 - t), essential: true }); }, deg);
      await pair.capture(200, async (i) => {
        if (i === 0) await pair.tap(pair.plan.pt, `correct ${pair.plan.answer}`);
        if (i === 40) { pair.note("turn +150"); await turn(150); }
        if (i === 110) { pair.note("turn -150"); await turn(-150); }
      });
    },
  },

  // The kit's leaving: GlobeEngine's zoom-out ease (520 ms, cubic) and the
  // card's mfOut. The native page never passes `leaving`, so this sets what
  // the prop sets: the same easeTo call and the two classes.
  leaving: {
    mode: "countries",
    frames: 60,
    async setup(pair) { await settledAfterInit(pair); },
    async run(pair) {
      await pair.capture(60, async (i) => {
        if (i !== 0) return;
        pair.note("leaving (emulated)");
        await pair.eval(() => {
          const m = window.__mfQuizMap;
          m.easeTo({ zoom: m.getZoom() - 1.2, pitch: 0, duration: 520, easing: (t) => t * t * t, essential: true });
          document.querySelector(".mf-globe")?.classList.add("mf-globe--leaving");
          document.querySelector(".mf-quiz")?.classList.add("mf-quiz--leaving");
        });
      });
    },
  },
};

// ---------------------------------------------------------------- report

function ranges(frames, pred) {
  const out = [];
  let cur = null;
  for (const f of frames) {
    if (pred(f)) {
      if (!cur) cur = { from: f.i, to: f.i, worstOverPct: 0, worstMax: 0, worstFrame: f.i };
      cur.to = f.i;
      if (f.page.overPct > cur.worstOverPct) { cur.worstOverPct = f.page.overPct; cur.worstFrame = f.i; }
      cur.worstMax = Math.max(cur.worstMax, f.page.max || 0);
    } else if (cur) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out;
}

function summarize(pair, seqName) {
  const fr = pair.frames;
  const by = (k) => fr.reduce((w, f) => ((f.page[k] || 0) > (w.page[k] || 0) ? f : w), fr[0]);
  const worstPct = by("overPct"), worstMax = by("max");
  const canvasFrames = fr.filter((f) => f.canvas);
  const cw = canvasFrames.length ? canvasFrames.reduce((w, f) => (f.canvas.overPct > w.canvas.overPct ? f : w)) : null;
  const domKeys = ["markers", "globe", "stars", "quiz", "chip"];
  const dom = Object.fromEntries(domKeys.map((k) => {
    const bad = fr.filter((f) => !f.dom[k]).map((f) => f.i);
    return [k, bad.length ? { frames: bad.length, first: bad[0], last: bad[bad.length - 1] } : 0];
  }));
  const firstMarker = fr.find((f) => f.markers);
  const cam = fr.filter((f) => f.camDelta != null);
  const camWorst = cam.length ? cam.reduce((w, f) => (f.camDelta > w.camDelta ? f : w)) : null;
  return {
    sequence: seqName,
    viewport: pair.vp,
    frames: fr.length,
    identicalFrames: fr.filter((f) => f.page.anyPct === 0).length,
    overAA: ranges(fr, (f) => f.page.overPct > AA_PCT || (f.page.max || 0) >= 64),
    anyDiff: ranges(fr, (f) => f.page.anyPct > 0),
    worstFrame: { byOverPct: { i: worstPct.i, t: worstPct.t, ...worstPct.page }, byMax: { i: worstMax.i, t: worstMax.t, ...worstMax.page } },
    canvasWorst: cw ? { i: cw.i, t: cw.t, ...cw.canvas } : null,
    canvasOverAA: canvasFrames.filter((f) => f.canvas.overPct > AA_PCT).length,
    camera: camWorst ? { worstDelta: camWorst.camDelta, frame: camWorst.i, a: camWorst.camA, b: camWorst.camB, framesOver1e3: cam.filter((f) => f.camDelta > 1e-3).length } : null,
    dom,
    firstMarkerDiff: firstMarker ? { i: firstMarker.i, a: firstMarker.markers[0], b: firstMarker.markers[1] } : null,
    timeSkew: fr.filter((f) => !f.tSame).length,
    quiesceTimeouts: pair.sides.map((s) => s.timeouts),
    events: pair.events,
    plan: pair.plan ? JSON.parse(JSON.stringify(pair.plan)) : null,
  };
}

async function writeOutputs(pair, seqName, outDir, tag) {
  const base = path.join(outDir, `${tag}.${seqName}.${pair.vp}`);
  const cols = [...pair.selected.values()].sort((x, y) => x.i - y.i).map((e) => ({ ...e, label: `#${e.i} ${Math.round(pair.frames[e.i].t)}ms\n${e.stats.overPct}% max ${e.stats.max}` }));
  if (pair.worst && !pair.selected.has(pair.worst.i)) cols.push({ ...pair.worst, worst: true, label: `WORST #${pair.worst.i} ${Math.round(pair.frames[pair.worst.i].t)}ms\n${pair.worst.stats.overPct}% max ${pair.worst.stats.max}` });
  const [a, b] = pair.sides.map((s) => s.variant);
  if (cols.length) await contactSheet(cols, { thumbWidth: VIEWPORTS[pair.vp].thumb, rowLabels: [a, b, "diff"], title: `${seqName} ${pair.vp}: ${a} vs ${b}, ${pair.frames.length} frames`, out: `${base}.png` });
  if (pair.base && pair.pageHeat) fs.writeFileSync(`${base}.heat.png`, await heatImage(pair.base, pair.pageHeat));
  if (pair.worst) {
    fs.writeFileSync(`${base}.worst.a.png`, pair.worst.a);
    fs.writeFileSync(`${base}.worst.b.png`, pair.worst.b);
    fs.writeFileSync(`${base}.worst.diff.png`, pair.worst.diff);
  }
  fs.writeFileSync(`${base}.frames.json`, JSON.stringify(pair.frames));
}

export async function runOne(browser, [a, b], seqName, vp, opts) {
  const seq = SEQUENCES[seqName];
  const sides = await Promise.all([a, b].map((v) => openSide(browser, v, vp, seq.mode, seq.region)));
  const n = seq.frames;
  const picks = new Set(Array.from({ length: 12 }, (_, k) => Math.round((k * (n - 1)) / 11)));
  // The race's stopwatch counts virtual time since the board loaded: masked
  // only when asked (a load-timing difference shows in it otherwise).
  const pair = new Pair(sides, { ...opts, vp, pick: (i) => picks.has(i) });
  try {
    await Promise.all(sides.map((s) => sendInit(s, seq.mode, seq.region)));
    if (seq.setup) await seq.setup(pair);
    pair.note("capture starts");
    await seq.run(pair);
    return pair;
  } finally {
    await pair.close().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = args();
  const [a, b] = pair(opts);
  const only = opts.only ? String(opts.only).split(",") : Object.keys(SEQUENCES);
  const vps = opts.viewports ? String(opts.viewports).split(",") : ["desktop", "phone"];
  const threshold = Number(opts.threshold ?? 8);
  const canvas = opts.canvas === undefined ? true : !["0", "false"].includes(String(opts.canvas));
  const outDir = path.join(HERE, "out", "results", "frames");
  fs.mkdirSync(outDir, { recursive: true });
  const tag = `${a}-vs-${b}`;
  const sumFile = path.join(outDir, "summary.json");
  const browser = await launch();
  let failed = false;
  for (const seqName of only) {
    for (const vp of vps) {
      const t0 = Date.now();
      let entry;
      try {
        const p = await runOne(browser, [a, b], seqName, vp, { threshold, canvas });
        await writeOutputs(p, seqName, outDir, tag);
        entry = summarize(p, seqName);
      } catch (e) {
        entry = { sequence: seqName, viewport: vp, error: String(e.stack || e) };
        failed = true;
      }
      entry.seconds = Math.round((Date.now() - t0) / 1000);
      let all = {};
      try { all = JSON.parse(fs.readFileSync(sumFile, "utf8")); } catch {}
      all[tag] = all[tag] || {};
      all[tag][`${seqName}.${vp}`] = { ...entry, at: new Date().toISOString(), builds: Object.fromEntries([a, b].map((v) => { try { return [v, JSON.parse(fs.readFileSync(path.join(HERE, "out", v, "meta.json"), "utf8")).sha1.slice(0, 12)]; } catch { return [v, null]; } })) };
      fs.writeFileSync(sumFile, JSON.stringify(all, null, 2));
      if (entry.error) console.log(`${tag} ${seqName}.${vp}: ERROR ${entry.error.split("\n")[0]}`);
      else {
        const w = entry.worstFrame.byOverPct;
        console.log(`${tag} ${seqName}.${vp}: ${entry.frames} frames, ${entry.identicalFrames} identical, worst #${w.i} (${w.t}ms) ${w.overPct}% >${threshold} max ${entry.worstFrame.byMax.max}; canvas worst ${entry.canvasWorst ? entry.canvasWorst.overPct + "% max " + entry.canvasWorst.max : "-"}; cam ${entry.camera ? entry.camera.worstDelta : "-"}; dom ${JSON.stringify(entry.dom)}; ranges ${entry.overAA.map((r) => r.from + "-" + r.to).join(",") || "none"} (${entry.seconds}s)`);
      }
    }
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
}
