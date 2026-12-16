// Loads the real quiz page (a build from test/quizGlobe/build.mjs) in a
// Playwright page served from http://localhost, so the kit exposes its map as
// window.__mfQuizMap. Tile, glyph and flag hosts are answered with
// deterministic synthetic data (lib/tiles.mjs); any other outside request is
// refused and recorded.
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { fileURLToPath } from "url";
import { quizOf } from "../../../shared/modes/client.js";
import { readBuild } from "../build.mjs";
import { makeTileHandler } from "./tiles.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const INIT_JS = fs.readFileSync(path.join(here, "init.js"), "utf8");
export const ORIGIN = "http://localhost:8790";

const builds = new Map();
function buildOf(variant) {
  if (!builds.has(variant)) builds.set(variant, readBuild(variant));
  return builds.get(variant);
}

// Same selection as QuizWebView's quizSource: a solo run gets its own maps.
export function pageHtml(variant, mode, region) {
  const { header, maps, html } = buildOf(variant);
  const pool = quizOf(mode)?.pool;
  const chosen = !mode ? Object.values(maps).join("")
    : pool === "board" ? maps[region]
    : maps.countries + (pool === "shapes" ? maps.shapes : "");
  if (mode && pool === "board" && !maps[region]) throw new Error(`no board ${region}`);
  return header + chosen + html;
}

const flagCache = new Map();
async function flagPng(code, width) {
  const key = code + "/" + width;
  if (!flagCache.has(key)) {
    let h = 0;
    for (const c of code) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const w = Math.max(8, width);
    const hgt = Math.round(w * 0.66);
    const raw = Buffer.alloc(w * hgt * 3);
    const cols = [[h & 255, (h >> 8) & 255, (h >> 16) & 255], [255 - (h & 255), 200, (h >> 4) & 255], [30, (h >> 12) & 255, 180]];
    for (let j = 0; j < hgt; j++) for (let i = 0; i < w; i++) raw.set(cols[Math.floor((j / hgt) * 3)], (j * w + i) * 3);
    flagCache.set(key, await sharp(raw, { raw: { width: w, height: hgt, channels: 3 } }).png().toBuffer());
  }
  return flagCache.get(key);
}

// Prepares a page (before navigation): init script, routes, message capture.
//   clock: "virtual" (deterministic, harness-driven frames) | "real"
//   gl: count WebGL calls per frame
export async function preparePage(page, { clock = "virtual", gl = false, hardware = 8 } = {}) {
  const state = { messages: [], console: [], blocked: [], requests: [] };
  await page.addInitScript({ content: `window.__qgCfg=${JSON.stringify({ clock, gl })};` +
    // The kit sizes its pixel ratio and tile cache from these; pin them so a
    // run does not depend on the machine.
    `Object.defineProperty(navigator,"hardwareConcurrency",{get:()=>${hardware}});Object.defineProperty(navigator,"deviceMemory",{get:()=>${hardware}});` +
    // QuizWebView's host bridge: messages the page posts are kept for the harness.
    `window.__qgMessages=[];window.ReactNativeWebView={postMessage:(m)=>{try{window.__qgMessages.push(JSON.parse(m))}catch(e){window.__qgMessages.push(m)}}};` });
  await page.addInitScript({ content: INIT_JS });
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") state.console.push({ type: m.type(), text: m.text() }); });
  page.on("pageerror", (e) => state.console.push({ type: "pageerror", text: String(e.stack || e) }));
  const tiles = makeTileHandler((url) => state.requests.push(url));
  await page.context().route(/^https:\/\/(server\.arcgisonline\.com|tiles\.openfreemap\.org)\//, tiles);
  await page.context().route(/^https:\/\/flagcdn\.com\/w(\d+)\/([a-z-]+)\.png/, async (route) => {
    const [, w, code] = /w(\d+)\/([a-z-]+)\.png/.exec(route.request().url());
    route.fulfill({ status: 200, contentType: "image/png", body: await flagPng(code, +w) });
  });
  // The Capitals card's city photo lookup (components/quiz/cityIntel.js): a
  // summary with no thumbnail, so the card shows no photo in either build.
  await page.context().route(/^https:\/\/en\.wikipedia\.org\/api\/rest_v1\/page\/summary\//, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ type: "standard", title: "stub" }), headers: { "access-control-allow-origin": "*" } }));
  await page.context().route((url) => !/^(blob:|data:)/.test(url.href) && !url.href.startsWith(ORIGIN) && !/^https:\/\/(server\.arcgisonline\.com|tiles\.openfreemap\.org|flagcdn\.com|en\.wikipedia\.org)\//.test(url.href), (route) => {
    state.blocked.push(route.request().url());
    route.fulfill({ status: 404, body: "" });
  });
  return state;
}

// Opens the quiz page and sends INIT with the given props (QuizWebView's
// shape: { mode, region, islands, bests, standby, devRounds, lang, volume,
// insets } for solo, { party: { gameData, seat, timeOffset, blocked } } for a
// party). `htmlMode: null` loads every map, as QuizWebView does for a party;
// `init: false` leaves INIT to the caller. Returns the harness state from
// preparePage.
export async function openQuiz(page, { variant = "stock", mode = "countries", region, props = {}, clock = "virtual", gl = false, hardware = 8, htmlMode, init: sendInit = true } = {}) {
  const state = await preparePage(page, { clock, gl, hardware });
  const html = pageHtml(variant, htmlMode === undefined ? mode : htmlMode, region);
  await page.route(ORIGIN + "/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/quiz.html") return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    state.blocked.push(u.href);
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(ORIGIN + "/quiz.html", { waitUntil: "load" });
  await page.waitForFunction(() => window.__qgMessages.some((m) => m && m.type === "ready"), null, { timeout: 30000 });
  if (!sendInit) return state;
  const init = props.party ? props : { mode, region, islands: false, bests: {}, lang: "en", volume: 0, insets: { top: 0, right: 0, bottom: 0, left: 0 }, ...props };
  // Re-seeded here so randomness spent while the bundle loaded (which differs
  // between builds) does not change the rounds the run draws.
  await page.evaluate((p) => { window.__qg.reseed(); window.__embedApply({ type: "init", props: p }); }, init);
  return state;
}

// Virtual clock: run frames (with short real pauses so network, workers and
// decoding can progress) until `predicate` (a page function source) is true.
export async function pumpUntil(page, predicate, { timeoutMs = 60000, frameMs = 1000 / 60, framesPerPump = 1, pauseMs = 4, arg } = {}) {
  const start = Date.now();
  for (;;) {
    const done = await page.evaluate(({ src, n, dt, arg }) => {
      for (let i = 0; i < n; i++) window.__qg.frame(dt);
      return (0, eval)(src)(arg);
    }, { src: String(predicate), n: framesPerPump, dt: frameMs, arg });
    if (done) return done;
    if (Date.now() - start > timeoutMs) throw new Error(`pumpUntil timed out: ${String(predicate).slice(0, 120)}`);
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
  }
}

// Runs n virtual frames. Each is followed by a real rendering update, so
// animation events a frame caused (animationend, transitionend, which the kit
// reacts to) are delivered before the next frame, the same way every run.
// `lockstep` (default) also waits, in real time, until every tile the frame
// asked for has arrived (`areTilesLoaded`), so a camera flight into new
// ground draws the same tiles on the same frame in every run and build.
export async function frames(page, n, { dt = 1000 / 60, lockstep = true, tileTimeoutMs = 10000 } = {}) {
  let ms = 0;
  for (let i = 0; i < n; i++) {
    ms += await page.evaluate(async (dt) => { const ms = window.__qg.frame(dt); await window.__qg.realFrame(); return ms; }, dt);
    if (!lockstep) continue;
    const until = Date.now() + tileTimeoutMs;
    while (Date.now() < until && !(await page.evaluate(() => { const m = window.__mfQuizMap; try { return !m || m.areTilesLoaded(); } catch (e) { return false; } }))) {
      await new Promise((r) => setTimeout(r, 5));
    }
  }
  return ms;
}

// The map is ready for a matched-camera shot when the style is loaded, no
// camera animation runs, and every tile in view is loaded.
export async function settle(page, opts = {}) {
  // Several consecutive settled frames, so raster and symbol fades finish.
  return pumpUntil(page, (need) => {
    const m = window.__mfQuizMap;
    let ok = false;
    try { ok = !!(m && m.isStyleLoaded() && !m.isMoving() && m.areTilesLoaded() && m.loaded()); } catch (e) {}
    window.__qgStreak = ok ? (window.__qgStreak || 0) + 1 : 0;
    return window.__qgStreak >= need;
  }, { ...opts, arg: opts.streak ?? 30 });
}
