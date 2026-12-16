// Replays an input sequence (sequences/*.json) through CDP, the same way for
// every build. Virtual clock: events are dispatched at their exact virtual
// times between frames and each is confirmed handled before the clock moves.
// Real clock: events are dispatched at their real times while the page runs.
import fs from "fs";
import path from "path";
import { HERE } from "./run.mjs";

const KEYS = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, "+": 187, "-": 189 };

export function loadSequence(name) {
  return JSON.parse(fs.readFileSync(path.join(HERE, "sequences", `${name}.json`), "utf8"));
}
export function sequenceNames() {
  return fs.readdirSync(path.join(HERE, "sequences")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
}

export async function dispatch(cdp, e) {
  if (e.kind === "touch") return cdp.send("Input.dispatchTouchEvent", { type: e.type, touchPoints: e.points.map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 4, radiusY: 4, force: 1 })) });
  if (e.kind === "mouse") return cdp.send("Input.dispatchMouseEvent", { type: e.type, x: e.x, y: e.y, button: e.type === "mouseMoved" && !e.buttons ? "none" : "left", buttons: e.buttons, clickCount: e.type === "mouseMoved" ? 0 : 1 });
  if (e.kind === "wheel") return cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: e.x, y: e.y, deltaX: e.deltaX || 0, deltaY: e.deltaY || 0, modifiers: e.modifiers || 0 });
  if (e.kind === "key") {
    const code = KEYS[e.key] || 0;
    return cdp.send("Input.dispatchKeyEvent", { type: e.type === "keyDown" ? "rawKeyDown" : "keyUp", key: e.key, code: e.key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, autoRepeat: !!e.autoRepeat });
  }
  throw new Error(`unknown event kind ${e.kind}`);
}

// Before a sequence: focus the map canvas (keyboard events go to it).
export async function focusMap(page) {
  await page.evaluate(() => window.__mfQuizMap.getCanvas().focus());
}

const cameraOf = () => {
  const m = window.__mfQuizMap;
  const c = m.getCenter();
  return [c.lng, c.lat, m.getZoom(), m.getBearing(), m.getPitch(), m.isMoving() ? 1 : 0];
};

// Polls from Node: the page's own timers are virtual and do not run here.
async function handled(page, before, waitMs) {
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (await page.evaluate((n) => window.__qg.inputs > n, before)) return true;
    await new Promise((r) => setTimeout(r, 1));
  }
  return false;
}

// Virtual clock replay. Returns one camera sample per frame:
// [lng, lat, zoom, bearing, pitch, moving] after that frame ran. With
// `measure`, each sample also gets {main, sync, gl}: main-thread ms of the
// frame's rAF callbacks, ms for a 1px readPixels right after it (waits for
// the GPU, SwiftShader here, to finish the frame), and the GL counters since
// the previous frame.
export async function replayVirtual(page, seq, { frameMs = 1000 / 60, waitMs = 250, measure = false } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const events = [...seq.events].sort((a, b) => a.ms - b.ms);
  const n = Math.ceil(seq.durationMs / frameMs);
  const t0 = await page.evaluate(() => { window.__qg.takeGl(); return window.__qg.now(); });
  const path = [];
  let dropped = 0;
  let k = 0;
  for (let f = 0; f < n; f++) {
    const end = (f + 1) * frameMs;
    while (k < events.length && events[k].ms < end) {
      const e = events[k++];
      const before = await page.evaluate(({ t0, ms }) => { window.__qg.advance(Math.max(0, t0 + ms - window.__qg.now())); return window.__qg.inputs; }, { t0, ms: e.ms });
      await dispatch(cdp, e);
      if (!(await handled(page, before, waitMs))) dropped++;
    }
    path.push(await page.evaluate(({ t0, end, cam, measure }) => {
      const qg = window.__qg;
      const main = qg.frame(Math.max(0, t0 + end - qg.now()));
      const sample = (0, eval)(cam)();
      if (measure) {
        const gl = window.__mfQuizMap.painter.context.gl;
        const s = qg.realNow();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        sample.push({ main, sync: qg.realNow() - s, gl: qg.takeGl() });
      }
      return sample;
    }, { t0, end, cam: String(cameraOf), measure }));
  }
  await cdp.detach();
  return { path, dropped, frames: n };
}

// Real clock replay: dispatch at real times (relative to the call).
export async function replayReal(page, seq) {
  const cdp = await page.context().newCDPSession(page);
  const events = [...seq.events].sort((a, b) => a.ms - b.ms);
  const start = Date.now();
  for (const e of events) {
    const wait = start + e.ms - Date.now();
    if (wait > 1) await new Promise((r) => setTimeout(r, wait));
    await dispatch(cdp, e);
  }
  const rest = start + seq.durationMs - Date.now();
  if (rest > 0) await new Promise((r) => setTimeout(r, rest));
  await cdp.detach();
  return { lateMs: Date.now() - start - seq.durationMs };
}
