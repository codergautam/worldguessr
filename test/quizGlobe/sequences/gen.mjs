// Writes the input sequences motion.mjs and perf.mjs replay, as JSON.
//   node test/quizGlobe/sequences/gen.mjs
//
// Schema: { name, mode, region?, viewport: {width, height}, touch, camera:
// {center, zoom} (jumped to and settled before the first event), durationMs,
// events: [...] } where each event has `ms`
// (time from the start of the sequence) and one of:
//   {kind: "touch", type: "touchStart"|"touchMove"|"touchEnd", points: [{x, y, id}]}
//   {kind: "mouse", type: "mousePressed"|"mouseMoved"|"mouseReleased", x, y, buttons}
//   {kind: "wheel", x, y, deltaX, deltaY, modifiers}   (modifiers 2 = Ctrl)
//   {kind: "key", type: "keyDown"|"keyUp", key, autoRepeat?}
// Coordinates are CSS pixels in the viewport. A recorded sequence in the same
// shape can be dropped into this folder and is replayed the same way.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PHONE = { width: 393, height: 852 };
const DESKTOP = { width: 1280, height: 800 };
const ease = (t) => t * t * (3 - 2 * t);
const r1 = (v) => Math.round(v * 10) / 10;

// One finger: down at `from`, moves to `to` over `ms` at `hz`, lifts.
function touchDrag(from, to, { start = 100, ms = 260, hz = 120, accel = true, holdMs = 0 } = {}) {
  const ev = [{ ms: start, kind: "touch", type: "touchStart", points: [{ x: from[0], y: from[1], id: 1 }] }];
  const n = Math.round((ms / 1000) * hz);
  let last = from;
  for (let i = 1; i <= n; i++) {
    const k = accel ? (i / n) ** 1.6 : ease(i / n);
    last = [r1(from[0] + (to[0] - from[0]) * k), r1(from[1] + (to[1] - from[1]) * k)];
    ev.push({ ms: r1(start + (i * 1000) / hz), kind: "touch", type: "touchMove", points: [{ x: last[0], y: last[1], id: 1 }] });
  }
  ev.push({ ms: r1(start + ms + holdMs + 4), kind: "touch", type: "touchEnd", points: [] });
  return ev;
}

function pinch(center, fromGap, toGap, { start = 100, ms = 500, hz = 120, angle = 0.3 } = {}) {
  const pts = (gap) => {
    const dx = (Math.cos(angle) * gap) / 2, dy = (Math.sin(angle) * gap) / 2;
    return [{ x: r1(center[0] - dx), y: r1(center[1] - dy), id: 1 }, { x: r1(center[0] + dx), y: r1(center[1] + dy), id: 2 }];
  };
  const ev = [{ ms: start, kind: "touch", type: "touchStart", points: pts(fromGap) }];
  const n = Math.round((ms / 1000) * hz);
  for (let i = 1; i <= n; i++) ev.push({ ms: r1(start + (i * 1000) / hz), kind: "touch", type: "touchMove", points: pts(fromGap + (toGap - fromGap) * ease(i / n)) });
  ev.push({ ms: r1(start + ms + 6), kind: "touch", type: "touchEnd", points: [] });
  return ev;
}

function mouseDrag(from, to, { start = 100, ms = 220, hz = 60 } = {}) {
  const ev = [
    { ms: start - 20, kind: "mouse", type: "mouseMoved", x: from[0], y: from[1], buttons: 0 },
    { ms: start, kind: "mouse", type: "mousePressed", x: from[0], y: from[1], buttons: 1 },
  ];
  const n = Math.round((ms / 1000) * hz);
  let last = from;
  for (let i = 1; i <= n; i++) {
    const k = (i / n) ** 1.5;
    last = [r1(from[0] + (to[0] - from[0]) * k), r1(from[1] + (to[1] - from[1]) * k)];
    ev.push({ ms: r1(start + (i * 1000) / hz), kind: "mouse", type: "mouseMoved", x: last[0], y: last[1], buttons: 1 });
  }
  ev.push({ ms: r1(start + ms + 2), kind: "mouse", type: "mouseReleased", x: last[0], y: last[1], buttons: 0 });
  return ev;
}

function wheel(at, deltas, { start = 100, every = 16, modifiers = 0 } = {}) {
  return deltas.map((d, i) => ({ ms: r1(start + i * every), kind: "wheel", x: at[0], y: at[1], deltaX: 0, deltaY: d, modifiers }));
}

function keyHold(key, { start = 100, ms = 800, repeatAfter = 500, every = 33 } = {}) {
  const ev = [{ ms: start, kind: "key", type: "keyDown", key }];
  for (let t = start + repeatAfter; t < start + ms; t += every) ev.push({ ms: r1(t), kind: "key", type: "keyDown", key, autoRepeat: true });
  ev.push({ ms: start + ms, kind: "key", type: "keyUp", key });
  return ev;
}

const cx = PHONE.width / 2, cy = PHONE.height / 2;
const dx = DESKTOP.width / 2, dy = DESKTOP.height / 2;
const trackpad = [2, 3, 4, 6, 8, 10, 12, 12, 11, 10, 8, 6, 5, 4, 3, 2, 2, 1, 1, 1];
const SEQUENCES = [
  { name: "touch-fling", mode: "countries", viewport: PHONE, touch: true, durationMs: 2600, events: touchDrag([cx + 120, cy + 40], [cx - 150, cy + 10]) },
  { name: "touch-drag-stop", mode: "countries", viewport: PHONE, touch: true, durationMs: 1400, events: touchDrag([cx - 100, cy], [cx + 80, cy - 90], { ms: 600, hz: 60, accel: false, holdMs: 200 }) },
  { name: "touch-fling-zoomed", mode: "countries", viewport: PHONE, touch: true, camera: { center: [12, 48], zoom: 4.5 }, durationMs: 2400, events: touchDrag([cx, cy + 100], [cx - 40, cy - 160], { ms: 180 }) },
  { name: "pinch-zoom", mode: "countries", viewport: PHONE, touch: true, durationMs: 2600, events: [...pinch([cx, cy], 80, 300), ...pinch([cx + 20, cy + 30], 280, 120, { start: 1300, ms: 400 })] },
  { name: "mouse-fling", mode: "countries", viewport: DESKTOP, touch: false, durationMs: 2600, events: mouseDrag([dx - 200, dy], [dx + 220, dy + 40]) },
  { name: "trackpad-scroll", mode: "countries", viewport: DESKTOP, touch: false, durationMs: 2200, events: [...wheel([dx + 100, dy - 50], trackpad.map((d) => -d)), ...wheel([dx + 100, dy - 50], trackpad, { start: 1100 })] },
  { name: "trackpad-pinch", mode: "countries", viewport: DESKTOP, touch: false, durationMs: 2000, events: [...wheel([dx - 80, dy + 60], trackpad.map((d) => -d * 0.8), { modifiers: 2 }), ...wheel([dx - 80, dy + 60], trackpad.map((d) => d * 0.5), { start: 1000, modifiers: 2 })] },
  { name: "mouse-wheel-notches", mode: "countries", viewport: DESKTOP, touch: false, durationMs: 2200, events: [...wheel([dx, dy], [-100, -100, -100], { every: 120 }), ...wheel([dx, dy], [100, 100], { start: 1000, every: 140 })] },
  { name: "keyboard-arrows", mode: "countries", viewport: DESKTOP, touch: false, durationMs: 2600, events: [...keyHold("ArrowRight"), ...keyHold("ArrowUp", { start: 1300, ms: 150 }), ...keyHold("ArrowLeft", { start: 1700, ms: 400 })] },
  { name: "states-touch-fling", mode: "states", region: "US", viewport: PHONE, touch: true, durationMs: 2200, events: touchDrag([cx + 100, cy], [cx - 120, cy + 30]) },
];

// Every sequence starts from a fixed camera: the kit's opening camera depends
// on when the map's "load" fired, which is not what these compare.
const START = { countries: { center: [5, 40], zoom: 2.19 }, states: { center: [-96, 38], zoom: 3.24 } };
for (const s of SEQUENCES) s.camera = s.camera || START[s.mode];
for (const s of SEQUENCES) fs.writeFileSync(path.join(here, `${s.name}.json`), JSON.stringify(s, null, 1) + "\n");
console.log(`wrote ${SEQUENCES.length} sequences to ${here}`);
