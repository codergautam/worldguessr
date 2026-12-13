// Regenerates public/modes/states/<cc>.json (one board of the States quiz per
// country: every state as a GeoJSON feature the globe draws and clicks) and
// public/modes/states/shapes.json (outline previews for the hub).
// Run: node scripts/modes/buildStates.mjs [--names <file.tsv>]
// --names also writes one line per unit (board, code, the five names, tiny,
// rank, square km), for checking the names by eye.
//
// Source: Natural Earth 1:10m admin-1 (public domain). The boards and what
// counts as one unit on each are in statesBoards.mjs.
//
// Neighbours must share their border exactly: two states simplified one by
// one leave slivers between them, which the globe draws as a double line and
// where a click hits nothing. So every border is cut into arcs at the points
// where three or more lines meet, each arc is simplified once, and both sides
// get that same arc.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildCountryIndex, pointInCountry } from '@mapfinder/quiz-kit/core';
import { outlinePath, simplifyRing } from '../../shared/modes/outline.js';
import { loadNaturalEarthAdmin1 } from './naturalEarth.mjs';
import { dropSpikes } from './spikes.mjs';
import { BOARD_ORDER, BOARDS } from './statesBoards.mjs';

const EXPECTED_UNITS = { US: 50, CA: 13, MX: 32, BR: 27, GB: 12, DE: 16, FR: 13, ES: 17, IT: 20, NL: 12, IN: 36, AU: 8 };
const DEFAULT_TOLERANCE = 0.01;
const DEFAULT_MIN_RING_KM2 = 3;
// A unit is tiny when its land is under this share of the board's frame.
const TINY_SHARE = 0.001;
// Hub previews: the same size as public/modes/shapes.json. Its pixel
// tolerance is 0.4; at 0.4 the 96 state outlines (1:10m, many small coastal
// states) come to 193 KB against a budget of 150 KB, so this is a temporary
// 0.6 until the budget or the tolerance is settled.
const SHAPE_SIZE = 100;
const SHAPE_TOLERANCE = 0.6;
const SHAPES_PER_BOARD = 8;
const EARTH_KM = 6371.0088;
const RAD = Math.PI / 180;

const outDir = path.resolve('public/modes/states');
const namesArg = process.argv.indexOf('--names');
const namesTsv = namesArg === -1 ? null : path.resolve(process.argv[namesArg + 1]);

const round = (n) => Math.round(n * 1000) / 1000;
const keyOf = (p) => `${p[0]},${p[1]}`;
const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];

// Twice the signed area in degrees: positive for a counter-clockwise ring.
function signedArea(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return s;
}

// Square km on the sphere. Works on an open or a closed ring.
function areaKm2(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += (ring[i][0] - ring[j][0]) * RAD * (2 + Math.sin(ring[j][1] * RAD) + Math.sin(ring[i][1] * RAD));
  }
  return (Math.abs(s) * EARTH_KM * EARTH_KM) / 2;
}

const polygonKm2 = (poly) => Math.max(0, poly.reduce((s, r, i) => s + (i ? -1 : 1) * areaKm2(r), 0));
const boxKm2 = ([[w, s], [e, n]]) => EARTH_KM * EARTH_KM * (e - w) * RAD * (Math.sin(n * RAD) - Math.sin(s * RAD));

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------- merge

// One unit's rows into rings: every edge that has a reversed twin inside the
// unit is an inner border and goes; what is left is chained into rings.
// Rings come out open (no repeated last point) as lists of vertex keys,
// outer rings counter-clockwise and holes clockwise.
function dissolve(rows, points) {
  const edges = new Map();
  for (const f of rows) {
    const g = f.geometry;
    for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
      poly.forEach((src, ri) => {
        // The unit lies on the left of every edge: outer rings run
        // counter-clockwise, holes clockwise.
        const ring = (signedArea(src) > 0) === (ri === 0) ? src : [...src].reverse();
        for (let i = 0; i + 1 < ring.length; i++) {
          if (samePoint(ring[i], ring[i + 1])) continue;
          const a = keyOf(ring[i]), b = keyOf(ring[i + 1]);
          points.set(a, ring[i]);
          points.set(b, ring[i + 1]);
          const twin = `${b}|${a}`;
          if (edges.get(twin) > 0) edges.set(twin, edges.get(twin) - 1);
          else edges.set(`${a}|${b}`, (edges.get(`${a}|${b}`) || 0) + 1);
        }
      });
    }
  }
  const out = new Map();
  for (const [e, count] of edges) {
    if (!count) continue;
    const [a, b] = e.split('|');
    if (!out.has(a)) out.set(a, []);
    for (let i = 0; i < count; i++) out.get(a).push(b);
  }
  const rings = [];
  for (const start of [...out.keys()]) {
    while (out.get(start).length) {
      const ring = [start];
      let prev = start, cur = out.get(start).shift();
      while (cur !== start) {
        ring.push(cur);
        const next = out.get(cur);
        if (!next?.length) throw new Error(`dissolve: open chain at ${cur}`);
        // Where two rings touch at one point, take the sharpest left turn,
        // so each ring closes on itself.
        let best = 0;
        if (next.length > 1) {
          const [px, py] = points.get(prev), [cx, cy] = points.get(cur);
          let bestTurn = -Infinity;
          next.forEach((k, i) => {
            const [nx, ny] = points.get(k);
            const ux = cx - px, uy = cy - py, vx = nx - cx, vy = ny - cy;
            const turn = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
            if (turn > bestTurn) { bestTurn = turn; best = i; }
          });
        }
        prev = cur;
        cur = next.splice(best, 1)[0];
      }
      rings.push(ring);
    }
  }
  return rings;
}

// Rings into polygons: each hole goes to the smallest outer ring round it.
function polygonsFromRings(rings, points, code) {
  const coords = (r) => r.map((k) => points.get(k));
  const outers = [], holes = [];
  for (const r of rings) (signedArea(coords(r)) > 0 ? outers : holes).push(r);
  const polys = outers.map((r) => ({ outer: r, holes: [], km2: areaKm2(coords(r)) }));
  for (const h of holes) {
    const c = coords(h);
    // A point just left of the hole's longest edge is inside the unit, so
    // inside the outer ring the hole belongs to.
    let li = 0, len = -1;
    for (let i = 0; i < c.length; i++) {
      const [a, b] = [c[i], c[(i + 1) % c.length]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > len) { len = l; li = i; }
    }
    const [a, b] = [c[li], c[(li + 1) % c.length]];
    const nudge = 1e-6 / len;
    const x = (a[0] + b[0]) / 2 - (b[1] - a[1]) * nudge, y = (a[1] + b[1]) / 2 + (b[0] - a[0]) * nudge;
    const host = polys.filter((p) => pointInRing(x, y, coords(p.outer))).sort((p, q) => p.km2 - q.km2)[0];
    if (!host) throw new Error(`${code}: a hole has no outer ring`);
    host.holes.push(h);
  }
  return polys;
}

// The same loop of vertices, whichever point and direction it starts from.
function loopKey(ring) {
  const n = ring.length;
  let m = 0;
  for (let i = 1; i < n; i++) if (ring[i] < ring[m]) m = i;
  const forward = ring[(m + 1) % n] < ring[(m + n - 1) % n];
  const seq = [];
  for (let i = 0; i < n; i++) seq.push(ring[forward ? (m + i) % n : (m - i + n) % n]);
  return { key: seq.join(';'), seq, forward };
}

// ---------------------------------------------------------------- arcs

// The kit's simplifyRing keeps both end points, so it serves an open arc. It
// hands a line back untouched when the result would be under four points (a
// ring needs a triangle); an arc needs only its two ends, so those few arcs
// get the same Douglas-Peucker pass here, without that floor.
function simplifyArc(arc, tol) {
  if (arc.length > 4) {
    const s = simplifyRing(arc, tol);
    if (s !== arc) return s;
  }
  const keep = new Uint8Array(arc.length);
  keep[0] = keep[arc.length - 1] = 1;
  const stack = [[0, arc.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = arc[a], [bx, by] = arc[b];
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    let worst = -1, worstD = tol * tol;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = arc[i];
      const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
      const d = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worst !== -1) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return arc.filter((_, i) => keep[i]);
}

// Rounds once, so both sides of a border get the very same numbers, and drops
// a point that rounding made equal to the one before it.
function roundLine(line) {
  const out = [];
  for (const [x, y] of line) {
    const p = [round(x), round(y)];
    if (!out.length || !samePoint(out[out.length - 1], p)) out.push(p);
  }
  return out;
}

// An arc keeps its source line, so it can be simplified again more finely.
function simplified(a) {
  a.pts = roundLine(a.loop ? simplifyRing(a.src, a.tol) : simplifyArc(a.src, a.tol));
  return a;
}

// Cuts every kept ring of the board into shared arcs and simplifies each arc
// once. Returns the rings as lists of { arc, rev } and the arc store.
function buildArcs(units, points, tol) {
  const rings = [];
  for (const u of units) for (const p of u.polys) for (const r of [p.outer, ...p.holes]) rings.push(r);
  // A junction is a vertex with three or more different neighbours over all
  // rings of the board: where a border meets the coast or another border.
  const near = new Map();
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      if (!near.has(r[i])) near.set(r[i], new Set());
      near.get(r[i]).add(r[(i + 1) % r.length]).add(r[(i + r.length - 1) % r.length]);
    }
  }
  const junction = (k) => near.get(k).size >= 3;
  const arcs = new Map();
  const refsOf = new Map();
  for (const r of rings) {
    const n = r.length;
    const first = r.findIndex(junction);
    if (first === -1) {
      // No junction: a loop of its own (an island, or an enclave and the hole
      // it fills). Simplified as a closed ring, the way countries.json is.
      const { key, seq, forward } = loopKey(r);
      if (!arcs.has(key)) {
        arcs.set(key, simplified({ loop: true, src: [...seq, seq[0]].map((k) => points.get(k)), tol }));
      }
      refsOf.set(r, [{ arc: key, rev: !forward }]);
      continue;
    }
    const refs = [];
    let cur = [r[first]];
    for (let s = 1; s <= n; s++) {
      const k = r[(first + s) % n];
      cur.push(k);
      if (!junction(k)) continue;
      // An arc is named by its first edge in its canonical direction, and the
      // ring on the other side walks it backwards: both find the same arc.
      const fwd = `${cur[0]}>${cur[1]}`, bwd = `${cur[cur.length - 1]}>${cur[cur.length - 2]}`;
      const rev = bwd < fwd;
      const key = rev ? bwd : fwd;
      if (!arcs.has(key)) {
        arcs.set(key, simplified({ loop: false, src: (rev ? [...cur].reverse() : cur).map((q) => points.get(q)), tol }));
      }
      refs.push({ arc: key, rev });
      cur = [k];
    }
    refsOf.set(r, refs);
  }
  return { arcs, refsOf };
}

// A ring's points from its arcs, with where each point came from.
function assemble(refs, arcs) {
  const pts = [], from = [];
  for (const { arc, rev } of refs) {
    const a = arcs.get(arc);
    const n = a.pts.length;
    for (let j = 0; j < n; j++) {
      const idx = rev ? n - 1 - j : j;
      const p = a.pts[idx];
      if (pts.length && samePoint(pts[pts.length - 1], p)) continue;
      pts.push(p);
      from.push({ arc, idx, end: !a.loop && (idx === 0 || idx === n - 1) });
    }
  }
  if (pts.length && !samePoint(pts[0], pts[pts.length - 1])) { pts.push(pts[0]); from.push(from[0]); }
  return { pts, from };
}

function removeFromArc(a, idx) {
  if (!a.loop) { a.pts.splice(idx, 1); return; }
  // A loop's first point is also its last.
  const open = a.pts.slice(0, -1);
  open.splice(idx === open.length ? 0 : idx, 1);
  a.pts = [...open, open[0]];
}

// The globe shows a thin spike as a stray line, so no ring may keep one.
// dropSpikes finds them; each is taken out of the shared arc, so both sides
// lose it. A spike on a junction cannot go from one ring only, so the point
// next to it on an arc goes instead, until the corner is no longer sharp.
function removeSpikes(rings, arcs, stats) {
  for (let changed = true; changed;) {
    changed = false;
    for (const refs of rings) {
      const { pts, from } = assemble(refs, arcs);
      if (pts.length < 4) continue;
      const kept = dropSpikes(pts);
      if (kept.length === pts.length) continue;
      const open = kept.slice(0, -1);
      let j = 0, gone = -1;
      for (let i = 0; i < pts.length - 1; i++) {
        if (j < open.length && samePoint(pts[i], open[j])) j++;
        else { gone = i; break; }
      }
      if (gone === -1) gone = 0;
      let pick = from[gone];
      if (pick.end) {
        stats.junctionSpikes++;
        const n = pts.length - 1;
        const prev = from[(gone + n - 1) % n], next = from[(gone + 1) % n];
        pick = !prev.end ? prev : !next.end ? next : null;
        if (!pick) { stats.unresolved++; continue; }
      }
      removeFromArc(arcs.get(pick.arc), pick.idx);
      changed = true;
    }
  }
}

// True when segments ab and cd cross at a point inside both.
function crosses(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

// The arcs with an edge that crosses another edge.
function crossingArcs(arcs) {
  const CELL = 0.25;
  const grid = new Map();
  const bad = new Set();
  for (const [key, a] of arcs) {
    for (let i = 0; i + 1 < a.pts.length; i++) {
      const p = a.pts[i], q = a.pts[i + 1];
      const seen = new Set();
      for (let gx = Math.floor(Math.min(p[0], q[0]) / CELL); gx <= Math.floor(Math.max(p[0], q[0]) / CELL); gx++) {
        for (let gy = Math.floor(Math.min(p[1], q[1]) / CELL); gy <= Math.floor(Math.max(p[1], q[1]) / CELL); gy++) {
          const cell = `${gx},${gy}`;
          for (const e of grid.get(cell) || []) {
            if (seen.has(e)) continue;
            seen.add(e);
            if (crosses(p, q, e.p, e.q)) { bad.add(key); bad.add(e.key); }
          }
          if (!grid.has(cell)) grid.set(cell, []);
          grid.get(cell).push({ key, p, q });
        }
      }
    }
  }
  return bad;
}

// Two lines simplified apart can cross where they run close (an island off a
// coast, the two shores of a narrow inlet). Such arcs are simplified again at
// half the tolerance until nothing crosses; the spike pass runs after each
// round, since a new point can make a new spike.
function untangle(rings, arcs, stats) {
  for (let pass = 0; ; pass++) {
    removeSpikes(rings, arcs, stats);
    const bad = crossingArcs(arcs);
    if (!bad.size) return;
    if (pass === 12) { stats.crossings = bad.size; return; }
    for (const key of bad) {
      const a = arcs.get(key);
      a.tol = a.tol > 1e-4 ? a.tol / 2 : 0;
      simplified(a);
    }
    stats.refined += bad.size;
  }
}

// ---------------------------------------------------------------- labels

function segDist(x, y, a, b, k) {
  const ax = a[0] * k, bx = b[0] * k, px = x * k;
  const dx = bx - ax, dy = b[1] - a[1], len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (y - a[1]) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), y - (a[1] + t * dy));
}

// A point inside the polygon: the given one when it is inside, otherwise the
// grid point farthest from every edge.
function insidePoint(poly, given) {
  const index = buildCountryIndex({ features: [{ properties: { code: 'x' }, geometry: { type: 'Polygon', coordinates: poly } }] });
  const inside = (lat, lng) => pointInCountry(index, lat, lng, 'x');
  if (given) {
    const lat = round(given[1]), long = round(given[0]);
    if (inside(lat, long)) return { lat, long };
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of poly[0]) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  for (const N of [24, 64, 160]) {
    let best = null;
    for (let i = 1; i < N; i++) {
      for (let j = 1; j < N; j++) {
        const x = round(minX + ((maxX - minX) * i) / N), y = round(minY + ((maxY - minY) * j) / N);
        if (!inside(y, x)) continue;
        const k = Math.cos(y * RAD);
        let d = Infinity;
        for (const ring of poly) for (let e = 0; e + 1 < ring.length; e++) d = Math.min(d, segDist(x, y, ring[e], ring[e + 1], k));
        if (!best || d > best.d) best = { lat: y, long: x, d };
      }
    }
    if (best) return { lat: best.lat, long: best.long };
  }
  throw new Error('no inside point found');
}

// ---------------------------------------------------------------- boards

function unitsOf(cc, cfg, ne) {
  const rows = ne.features.filter((f) => f.properties.iso_a2 === cc && cfg.keep(f.properties));
  const units = new Map();
  for (const f of rows) {
    const p = f.properties;
    let code, names;
    if (cfg.group) {
      const key = cfg.group(p);
      const g = cfg.groups[key];
      if (!g) throw new Error(`${cc}: group "${key}" (${p.iso_3166_2} ${p.name}) has no entry in groups`);
      code = g.code;
      names = g.names;
    } else {
      code = p.iso_3166_2;
      if (!code || !code.startsWith(`${cc}-`)) throw new Error(`${cc}: bad code "${code}" for ${p.name}`);
      if (units.has(code)) throw new Error(`${cc}: two rows have the code ${code}`);
      const pick = (v) => String(v || p.name || '').trim();
      names = { en: pick(p.name_en), de: pick(p.name_de), es: pick(p.name_es), fr: pick(p.name_fr), ru: pick(p.name_ru) };
    }
    if (cfg.names?.[code]) names = cfg.names[code];
    if (!units.has(code)) units.set(code, { code, names, rows: [], given: cfg.group ? null : [p.longitude, p.latitude] });
    units.get(code).rows.push(f);
  }
  if (units.size !== EXPECTED_UNITS[cc]) throw new Error(`${cc}: ${units.size} units, expected ${EXPECTED_UNITS[cc]}`);
  return [...units.values()];
}

function buildBoard(cc, cfg, ne, stats) {
  const tol = cfg.tolerance ?? DEFAULT_TOLERANCE;
  const minKm2 = cfg.minRingKm2 ?? DEFAULT_MIN_RING_KM2;
  const points = new Map();
  const units = unitsOf(cc, cfg, ne);
  const coords = (r) => r.map((k) => points.get(k));
  for (const u of units) u.polys = polygonsFromRings(dissolve(u.rows, points), points, u.code);

  // Small islands go, and so do small holes, unless another unit's kept
  // polygon fills the hole (an enclave such as Berlin).
  const filled = new Set();
  for (const u of units) {
    u.polys.sort((a, b) => b.km2 - a.km2);
    u.polys = u.polys.filter((p, i) => i === 0 || p.km2 >= minKm2);
    for (const p of u.polys) filled.add(loopKey(p.outer).key);
  }
  for (const u of units) {
    for (const p of u.polys) p.holes = p.holes.filter((h) => areaKm2(coords(h)) >= minKm2 || filled.has(loopKey(h).key));
  }

  const { arcs, refsOf } = buildArcs(units, points, tol);
  untangle([...refsOf.values()], arcs, stats);

  const features = [];
  for (const u of units) {
    const polys = [];
    for (const p of u.polys) {
      const outer = assemble(refsOf.get(p.outer), arcs).pts;
      if (outer.length < 4) {
        if (p === u.polys[0]) throw new Error(`${u.code}: its largest polygon vanished`);
        continue;
      }
      const holes = p.holes.map((h) => assemble(refsOf.get(h), arcs).pts).filter((h) => h.length >= 4);
      polys.push([outer, ...holes]);
    }
    polys.sort((a, b) => polygonKm2(b) - polygonKm2(a));
    const km2 = polys.reduce((s, p) => s + polygonKm2(p), 0);
    const label = insidePoint(polys[0], u.given);
    features.push({ u, polys, km2, label });
  }

  let frame = cfg.frame;
  if (!frame) {
    let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
    for (const { polys } of features) {
      for (const [x, y] of polys[0][0]) {
        w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
      }
    }
    const dx = e - w, dy = n - s;
    // A card covers the top of the screen, hence the wider margin north.
    frame = [[round(Math.max(-180, w - dx * 0.06)), round(s - dy * 0.06)], [round(Math.min(180, e + dx * 0.06)), round(n + dy * 0.2)]];
  }
  const frameKm2 = boxKm2(frame);
  const discKm = Math.min(35, Math.max(6, Math.round(Math.sqrt(frameKm2) * 0.012)));

  const starters = new Set(cfg.starters);
  const finishers = new Set(cfg.finishers);
  for (const s of cfg.starters) if (!features.some((f) => f.u.code === s)) throw new Error(`${cc}: starter ${s} is not a unit`);
  for (const f of features) f.tiny = f.km2 < frameKm2 * TINY_SHARE;
  const ranked = features.filter((f) => !starters.has(f.u.code) && !finishers.has(f.u.code) && !f.tiny)
    .sort((a, b) => b.km2 - a.km2 || (a.u.code < b.u.code ? -1 : 1));
  ranked.forEach((f, i) => { f.rank = 1 + Math.floor((i * 4) / ranked.length); });
  for (const f of features) {
    if (starters.has(f.u.code)) {
      f.rank = 0;
      if (f.tiny) stats.tinyStarters.push(f.u.code);
    } else if (f.tiny || finishers.has(f.u.code)) f.rank = 7;
  }

  features.sort((a, b) => (a.u.code < b.u.code ? -1 : 1));
  const out = {
    type: 'FeatureCollection', board: cc, unit: cfg.unit, units: cfg.units, frame, discKm,
    features: features.map((f) => ({
      type: 'Feature',
      properties: {
        code: f.u.code, name: f.u.names.en, names: f.u.names, lat: f.label.lat, long: f.label.long, rank: f.rank,
        ...(f.tiny ? { tiny: true } : {}),
      },
      geometry: f.polys.length === 1 ? { type: 'Polygon', coordinates: f.polys[0] } : { type: 'MultiPolygon', coordinates: f.polys },
    })),
  };

  // Hub previews: the starters and finishers, then the largest units
  // that are not tiny. A board with too few of those (Australia has seven)
  // fills up with its largest tiny ones.
  const byCode = new Map(features.map((f) => [f.u.code, f]));
  const picks = [...cfg.starters, ...finishers];
  const bySize = [...features].sort((a, b) => b.km2 - a.km2);
  for (const f of [...bySize.filter((q) => !q.tiny), ...bySize.filter((q) => q.tiny)]) {
    if (picks.length >= SHAPES_PER_BOARD) break;
    if (!picks.includes(f.u.code)) picks.push(f.u.code);
  }
  const shapes = {};
  for (const code of picks.slice(0, SHAPES_PER_BOARD)) {
    // The simplified shape, so the preview matches what the globe draws.
    const feature = { geometry: { type: 'MultiPolygon', coordinates: byCode.get(code).polys } };
    const { d, viewBox } = outlinePath([feature], { size: SHAPE_SIZE, tolerance: SHAPE_TOLERANCE });
    shapes[code] = { d, viewBox };
  }
  return { out, features, shapes, frameKm2 };
}

const ne = await loadNaturalEarthAdmin1();
fs.mkdirSync(outDir, { recursive: true });
const allShapes = {};
const tsv = [];
let totalBytes = 0, totalGzip = 0, totalPoints = 0, totalUnits = 0;
console.log('board  units  points    bytes     gzip  discKm  tiny');
for (const cc of BOARD_ORDER) {
  const stats = { junctionSpikes: 0, unresolved: 0, refined: 0, crossings: 0, tinyStarters: [] };
  const { out, features, shapes } = buildBoard(cc, BOARDS[cc], ne, stats);
  const body = JSON.stringify(out);
  fs.writeFileSync(path.join(outDir, `${cc.toLowerCase()}.json`), body);
  Object.assign(allShapes, shapes);
  let points = 0;
  for (const f of features) for (const p of f.polys) for (const r of p) points += r.length;
  const gz = zlib.gzipSync(body, { level: 9 }).length;
  const bytes = Buffer.byteLength(body);
  totalBytes += bytes; totalGzip += gz; totalPoints += points; totalUnits += features.length;
  const tiny = features.filter((f) => f.tiny).map((f) => f.u.code);
  console.log(`${cc.padEnd(5)} ${String(features.length).padStart(6)} ${String(points).padStart(7)} ${String(bytes).padStart(8)} ${String(gz).padStart(8)} ${String(out.discKm).padStart(7)}  ${tiny.join(' ')}`);
  if (stats.junctionSpikes) console.log(`      ${stats.junctionSpikes} spikes on a junction, ${stats.unresolved} left`);
  if (stats.refined) console.log(`      ${stats.refined} arcs simplified again so no two lines cross`);
  if (stats.crossings) throw new Error(`${cc}: ${stats.crossings} arcs still cross`);
  if (stats.unresolved) throw new Error(`${cc}: ${stats.unresolved} spikes could not be removed`);
  if (stats.tinyStarters.length) console.log(`      tiny starters (kept at rank 0): ${stats.tinyStarters.join(' ')}`);
  for (const f of features) {
    const n = f.u.names;
    tsv.push([cc, f.u.code, n.en, n.de, n.es, n.fr, n.ru, f.tiny ? 'yes' : '', f.rank, Math.round(f.km2)].join('\t'));
  }
}
const shapesBody = JSON.stringify({ schemaVersion: 1, size: SHAPE_SIZE, shapes: allShapes });
fs.writeFileSync(path.join(outDir, 'shapes.json'), shapesBody);
console.log(`total ${String(totalUnits).padStart(6)} ${String(totalPoints).padStart(7)} ${String(totalBytes).padStart(8)} ${String(totalGzip).padStart(8)}`);
console.log(`shapes.json: ${Object.keys(allShapes).length} outlines, ${shapesBody.length} bytes`);
if (namesTsv) {
  fs.writeFileSync(namesTsv, `${tsv.join('\n')}\n`);
  console.log(`names: ${namesTsv}`);
}
