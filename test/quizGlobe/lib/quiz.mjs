// Quiz-level helpers: the current round's answer, interior points of
// countries and states (for taps), and taps on a geographic point.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function ringArea(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2;
}
function inRing(p, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = dx || dy ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
// A point well inside the largest polygon: the grid sample farthest from any edge.
function interiorPoint(geometry) {
  const polys = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  if (!polys.length) return null;
  const poly = polys.reduce((a, b) => (Math.abs(ringArea(b[0])) > Math.abs(ringArea(a[0])) ? b : a));
  const xs = poly[0].map((c) => c[0]), ys = poly[0].map((c) => c[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best = null;
  const N = 40;
  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= N; j++) {
      const p = [x0 + ((x1 - x0) * i) / N, y0 + ((y1 - y0) * j) / N];
      if (!inRing(p, poly[0]) || poly.slice(1).some((h) => inRing(p, h))) continue;
      let d = Infinity;
      for (const ring of poly) for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) d = Math.min(d, segDist(p, ring[l], ring[k]));
      if (!best || d > best.d) best = { p, d };
    }
  }
  return { p: best ? best.p : [(x0 + x1) / 2, (y0 + y1) / 2], area: Math.abs(ringArea(poly[0])) };
}

const pointCache = new Map();
// code -> [lng, lat] for every feature of a public/modes file.
export function interiorPoints(file = "countries.json") {
  if (!pointCache.has(file)) {
    const data = JSON.parse(fs.readFileSync(path.join(root, "public/modes", file), "utf8"));
    const best = {};
    // A code can have several features (overseas parts): keep the largest.
    for (const f of data.features) {
      const code = f.properties && f.properties.code;
      if (!code || f.properties.sea) continue;
      const r = interiorPoint(f.geometry);
      if (r && (!best[code] || r.area > best[code].area)) best[code] = r;
    }
    pointCache.set(file, best);
  }
  return Object.fromEntries(Object.entries(pointCache.get(file)).map(([k, v]) => [k, v.p]));
}

// Like interiorPoints, only features whose largest part spans at least
// `minArea` square degrees (a wrong pick must not land on a neighbour).
export function largePoints(file = "countries.json", minArea = 15) {
  interiorPoints(file);
  return Object.fromEntries(Object.entries(pointCache.get(file)).filter(([, v]) => v.area >= minArea).map(([k, v]) => [k, v.p]));
}

// The current round's answer, read from the page: the rounds array the
// screen keeps in a hook, matched by the prompt (flag, name or capital).
export async function currentAnswer(page) {
  return page.evaluate(() => {
    const card = document.querySelector(".mf-card");
    if (!card) return null;
    const key = Object.keys(card).find((k) => k.startsWith("__reactFiber"));
    let f = card[key];
    while (f && !(f.memoizedProps && "devRounds" in f.memoizedProps)) f = f.return;
    let rounds = null;
    for (let h = f && f.memoizedState; h && !rounds; h = h.next) {
      const v = h.memoizedState;
      if (Array.isArray(v) && v.length && v[0] && typeof v[0] === "object" && "country" in v[0] && "mode" in v[0]) rounds = v;
    }
    const target = card.querySelector(".mf-find__target");
    const text = target ? target.firstChild && target.firstChild.textContent.trim() : null;
    const flag = card.querySelector("img.mf-find__inlineflag");
    const flagCode = flag ? (/\/([a-z-]+)\.png/.exec(flag.getAttribute("src")) || [])[1] : null;
    const chip = document.querySelector(".mf-quiz__chip");
    const idx = chip ? (/(\d+)\s*\/\s*(\d+)/.exec(chip.textContent) || [])[1] : null;
    let round = null;
    if (rounds) {
      if (flagCode) round = rounds.find((r) => r.country.toLowerCase() === flagCode);
      if (!round && text) round = rounds.find((r) => r.text === text);
      if (!round && idx) round = rounds[Number(idx) - 1];
    }
    return { text, flagCode, idx: idx && Number(idx), round, roundsLength: rounds && rounds.length };
  });
}

// Screen position of a geographic point, or null when it is on the far side.
export async function project(page, lngLat) {
  return page.evaluate((ll) => {
    const m = window.__mfQuizMap;
    const tr = m._camera ? m._camera.transform : m.transform;
    if (tr.isLocationOccluded({ lng: ll[0], lat: ll[1] })) return null;
    const p = m.project(ll);
    const r = m.getCanvas().getBoundingClientRect();
    const x = r.left + p.x, y = r.top + p.y;
    return x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight ? { x, y } : null;
  }, lngLat);
}

// Visible features nearest the screen centre other than `exclude`.
export async function visibleOther(page, points, exclude) {
  const list = await page.evaluate(({ points, exclude }) => {
    const m = window.__mfQuizMap;
    const tr = m._camera ? m._camera.transform : m.transform;
    const r = m.getCanvas().getBoundingClientRect();
    const out = [];
    for (const [code, ll] of Object.entries(points)) {
      if (code === exclude) continue;
      if (tr.isLocationOccluded({ lng: ll[0], lat: ll[1] })) continue;
      const p = m.project(ll);
      const x = r.left + p.x, y = r.top + p.y;
      if (x < 40 || y < 200 || x > window.innerWidth - 40 || y > window.innerHeight - 60) continue;
      out.push({ code, x, y, d: Math.hypot(x - window.innerWidth / 2, y - window.innerHeight / 2) });
    }
    return out.sort((a, b) => a.d - b.d);
  }, { points, exclude });
  return list[0] || null;
}

// A tap: CDP touch when the context has touch, else a mouse click.
export async function tap(page, { x, y }, { touch = false } = {}) {
  const cdp = await page.context().newCDPSession(page);
  if (touch) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1, buttons: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1, buttons: 0 });
  }
  await cdp.detach();
}
