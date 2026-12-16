// One-time tessellation of the countries into static GPU-ready buffers, per LOD.
// Borders: rings are cut into shared arcs (topology), each arc simplified once per LOD,
// so neighbours' borders stay identical and every shared border is stored once.
// Fills: the LOD's rings are clipped to a lon/lat grid (so triangles follow the sphere)
// and earcut per cell. Both outputs are grouped into spatial bins for range culling.
import earcut from 'earcut';

const D2R = Math.PI / 180;
export const LODS = [
  { tol: 0.06, cell: 4 },
  { tol: 0.015, cell: 2 },
  { tol: 0.004, cell: 1 },
  { tol: 0, cell: 1 },
];
const BIN = 15; // degrees
const NBX = 360 / BIN, NBY = 180 / BIN;
const DENSIFY = 0.5; // max degrees per source segment
const CHUNK = 64;
export const NO_ID = 0xffff, NONE = 0xfffe;

const pkey = (x, y) => (x + 180000) * 180001 + (y + 90000);

function buildArcs(features) {
  const owners = new Map();
  const segKey = (ax, ay, bx, by) => { const a = pkey(ax, ay), b = pkey(bx, by); return a < b ? a + '_' + b : b + '_' + a; };
  features.forEach((f, fi) => {
    for (const poly of f.polys) for (const ring of poly) {
      const n = ring.length / 2;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        const key = segKey(ring[2 * k], ring[2 * k + 1], ring[2 * j], ring[2 * j + 1]);
        const o = owners.get(key);
        if (o) { if (!o.includes(fi)) o.push(fi); } else owners.set(key, [fi]);
      }
    }
  });
  const arcs = [], arcByKey = new Map();
  const refs = features.map((f) => f.polys.map((poly) => poly.map(() => null)));
  features.forEach((f, fi) => {
    f.polys.forEach((poly, pi) => poly.forEach((ring, ri) => {
      const n = ring.length / 2;
      if (n < 2) { refs[fi][pi][ri] = []; return; }
      const keys = [], sigs = [];
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        const ax = ring[2 * k], ay = ring[2 * k + 1], bx = ring[2 * j], by = ring[2 * j + 1];
        const key = segKey(ax, ay, bx, by);
        const art = (ax === bx && Math.abs(ax) === 180000) || (ay <= -89990 && by <= -89990);
        keys.push(key);
        sigs.push(owners.get(key).slice().sort((a, b) => a - b).join(',') + (art ? '!' : ''));
      }
      const cuts = [];
      for (let k = 0; k < n; k++) if (sigs[k] !== sigs[(k - 1 + n) % n]) cuts.push(k);
      const out = [];
      const make = (start, nseg, closed) => {
        const sig = sigs[start];
        let key;
        if (closed) {
          let mn = keys[0]; for (const k of keys) if (k < mn) mn = k;
          key = 'C' + sig + '|' + mn + '|' + nseg;
        } else {
          const a = keys[start], b = keys[(start + nseg - 1) % n];
          key = (a < b ? a + '|' + b : b + '|' + a) + '|' + nseg;
        }
        const sx = ring[2 * start], sy = ring[2 * start + 1];
        let id = arcByKey.get(key);
        if (id !== undefined) {
          const p = arcs[id].pts;
          const rev = !closed && !(Math.round(p[0] * 1000) === sx && Math.round(p[1] * 1000) === sy);
          out.push({ arc: id, rev });
          return;
        }
        const pts = new Float64Array((nseg + 1) * 2);
        for (let s = 0; s <= nseg; s++) { const k = (start + s) % n; pts[2 * s] = ring[2 * k] / 1000; pts[2 * s + 1] = ring[2 * k + 1] / 1000; }
        const own = owners.get(keys[start]).filter((o) => !features[o].sea);
        id = arcs.length;
        arcs.push({ pts, owners: own, border: own.length > 0 && !sig.endsWith('!'), closed });
        arcByKey.set(key, id);
        out.push({ arc: id, rev: false });
      };
      if (!cuts.length) make(0, n, true);
      else for (let c = 0; c < cuts.length; c++) {
        const a = cuts[c], b = cuts[(c + 1) % cuts.length];
        make(a, ((b - a + n) % n) || n, false);
      }
      refs[fi][pi][ri] = out;
    }));
  });
  return { arcs, refs };
}

function densify(pts) {
  const out = [pts[0], pts[1]];
  for (let i = 2; i < pts.length; i += 2) {
    const ax = pts[i - 2], ay = pts[i - 1], bx = pts[i], by = pts[i + 1];
    const k = Math.ceil(Math.hypot(bx - ax, by - ay) / DENSIFY);
    for (let s = 1; s < k; s++) out.push(ax + (bx - ax) * s / k, ay + (by - ay) * s / k);
    out.push(bx, by);
  }
  return new Float64Array(out);
}

const toVec = (lon, lat, o, i) => {
  const l = lon * D2R, p = lat * D2R, c = Math.cos(p);
  o[i] = c * Math.sin(l); o[i + 1] = Math.sin(p); o[i + 2] = c * Math.cos(l);
};

// Douglas-Peucker on unit vectors (chord distance ~ radians). Returns kept indices.
function dp(v, n, tol, from, to, keep) {
  const stack = [from, to];
  while (stack.length) {
    const b = stack.pop(), a = stack.pop();
    if (b - a < 2) continue;
    const ax = v[3 * a], ay = v[3 * a + 1], az = v[3 * a + 2];
    const dx = v[3 * b] - ax, dy = v[3 * b + 1] - ay, dz = v[3 * b + 2] - az;
    const L2 = dx * dx + dy * dy + dz * dz;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      let px = v[3 * i] - ax, py = v[3 * i + 1] - ay, pz = v[3 * i + 2] - az;
      let t = L2 > 0 ? (px * dx + py * dy + pz * dz) / L2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      px -= t * dx; py -= t * dy; pz -= t * dz;
      const d = px * px + py * py + pz * pz;
      if (d > best) { best = d; bi = i; }
    }
    if (best > tol * tol) { keep[bi] = 1; stack.push(a, bi, bi, b); }
  }
}

function simplifyArc(arc, tolDeg) {
  const p = arc.dens, n = p.length / 2;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  if (tolDeg === 0) keep.fill(1);
  else {
    const tol = tolDeg * D2R;
    if (arc.closed) {
      let far = 0, fd = -1;
      for (let i = 1; i < n - 1; i++) { const d = (arc.vec[3 * i] - arc.vec[0]) ** 2 + (arc.vec[3 * i + 1] - arc.vec[1]) ** 2 + (arc.vec[3 * i + 2] - arc.vec[2]) ** 2; if (d > fd) { fd = d; far = i; } }
      if (far) { keep[far] = 1; dp(arc.vec, n, tol, 0, far, keep); dp(arc.vec, n, tol, far, n - 1, keep); }
    } else dp(arc.vec, n, tol, 0, n - 1, keep);
  }
  const out = [];
  let lx = NaN, ly = NaN;
  for (let i = 0; i < n; i++) if (keep[i] && (p[2 * i] !== lx || p[2 * i + 1] !== ly)) { lx = p[2 * i]; ly = p[2 * i + 1]; out.push(lx, ly); }
  return new Float64Array(out);
}

// Sutherland-Hodgman against an axis-aligned half plane: keep coord[axis] <= m (side=1) or >= m (side=-1).
function clipRing(r, axis, m, side) {
  const out = [];
  const n = r.length / 2;
  if (!n) return out;
  let px = r[2 * (n - 1)], py = r[2 * (n - 1) + 1];
  let pin = side * ((axis ? py : px) - m) <= 0;
  for (let i = 0; i < n; i++) {
    const x = r[2 * i], y = r[2 * i + 1];
    const inn = side * ((axis ? y : x) - m) <= 0;
    if (inn !== pin) {
      const pa = axis ? py : px, ca = axis ? y : x;
      const t = (m - pa) / (ca - pa);
      if (axis) out.push(px + (x - px) * t, m); else out.push(m, py + (y - py) * t);
    }
    if (inn) out.push(x, y);
    px = x; py = y; pin = inn;
  }
  return out;
}

function gridPieces(rings, cell, emit) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const o = rings[0];
  for (let i = 0; i < o.length; i += 2) { x0 = Math.min(x0, o[i]); x1 = Math.max(x1, o[i]); y0 = Math.min(y0, o[i + 1]); y1 = Math.max(y1, o[i + 1]); }
  x0 = Math.floor(x0 / cell) * cell; y0 = Math.floor(y0 / cell) * cell;
  x1 = Math.max(x0 + cell, Math.ceil(x1 / cell) * cell); y1 = Math.max(y0 + cell, Math.ceil(y1 / cell) * cell);
  const rec = (rs, x0, y0, x1, y1) => {
    const nx = Math.round((x1 - x0) / cell), ny = Math.round((y1 - y0) / cell);
    if (nx <= 1 && ny <= 1) { emit(rs, (x0 + x1) / 2, (y0 + y1) / 2); return; }
    const axis = nx >= ny ? 0 : 1;
    const m = axis ? y0 + Math.floor(ny / 2) * cell : x0 + Math.floor(nx / 2) * cell;
    for (const side of [1, -1]) {
      const outer = clipRing(rs[0], axis, m, side);
      if (outer.length < 6) continue;
      const sub = [outer];
      for (let h = 1; h < rs.length; h++) { const c = clipRing(rs[h], axis, m, side); if (c.length >= 6) sub.push(c); }
      if (axis) rec(sub, x0, side > 0 ? y0 : m, x1, side > 0 ? m : y1);
      else rec(sub, side > 0 ? x0 : m, y0, side > 0 ? m : x1, y1);
    }
  };
  rec(rings, x0, y0, x1, y1);
}

const binOf = (lon, lat) => Math.min(NBX - 1, Math.max(0, Math.floor((lon + 180) / BIN))) + NBX * Math.min(NBY - 1, Math.max(0, Math.floor((lat + 90) / BIN)));

function capOf(vecs, idxs) {
  let cx = 0, cy = 0, cz = 0;
  for (const i of idxs) { cx += vecs[3 * i]; cy += vecs[3 * i + 1]; cz += vecs[3 * i + 2]; }
  const L = Math.hypot(cx, cy, cz) || 1; cx /= L; cy /= L; cz /= L;
  let mn = 1;
  for (const i of idxs) mn = Math.min(mn, cx * vecs[3 * i] + cy * vecs[3 * i + 1] + cz * vecs[3 * i + 2]);
  return { c: [cx, cy, cz], r: Math.acos(Math.max(-1, Math.min(1, mn))) };
}

function buildFills(features, refs, arcSimp, cell) {
  const binVerts = Array.from({ length: NBX * NBY }, () => []);
  const binIdx = Array.from({ length: NBX * NBY }, () => []);
  let pieces = 0;
  features.forEach((f, fi) => f.polys.forEach((poly, pi) => {
    const rings = [];
    poly.forEach((ring, ri) => {
      const out = [];
      for (const { arc, rev } of refs[fi][pi][ri]) {
        const s = arcSimp[arc];
        const m = s.length / 2;
        for (let k = 0; k < m; k++) {
          const q = rev ? m - 1 - k : k;
          const x = s[2 * q], y = s[2 * q + 1];
          const L = out.length;
          if (L && out[L - 2] === x && out[L - 1] === y) continue;
          out.push(x, y);
        }
      }
      if (out.length > 2 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
      if (out.length >= 6) rings.push(out);
      else if (ri === 0) rings.push(null);
    });
    if (!rings.length || !rings[0]) return;
    gridPieces(rings, cell, (rs, cx, cy) => {
      const flat = [], holes = [];
      rs.forEach((r, i) => { if (i) holes.push(flat.length / 2); for (const v of r) flat.push(v); });
      const tri = earcut(flat, holes.length ? holes : null, 2);
      if (!tri.length) return;
      pieces++;
      const b = binOf(cx, cy), V = binVerts[b], I = binIdx[b];
      const base = V.length / 3;
      for (let i = 0; i < flat.length; i += 2) V.push(flat[i], flat[i + 1], fi);
      for (const t of tri) I.push(base + t);
    });
  }));
  let nv = 0, ni = 0;
  for (let b = 0; b < binVerts.length; b++) { nv += binVerts[b].length / 3; ni += binIdx[b].length; }
  const vbuf = new ArrayBuffer(nv * 16), f32 = new Float32Array(vbuf), u16 = new Uint16Array(vbuf);
  const ibuf = new Uint32Array(ni);
  const bins = [];
  const tmp = new Float64Array(3);
  let vo = 0, io = 0;
  for (let b = 0; b < binVerts.length; b++) {
    const V = binVerts[b], I = binIdx[b];
    if (!I.length) continue;
    const v0 = vo, vecs = new Float64Array(V.length), ids = [];
    for (let i = 0; i < V.length; i += 3) {
      toVec(V[i], V[i + 1], tmp, 0);
      const k = vo * 4;
      f32[k] = tmp[0]; f32[k + 1] = tmp[1]; f32[k + 2] = tmp[2]; u16[k * 2 + 6] = V[i + 2];
      vecs[i] = tmp[0]; vecs[i + 1] = tmp[1]; vecs[i + 2] = tmp[2]; ids.push(i / 3);
      vo++;
    }
    for (let i = 0; i < I.length; i++) ibuf[io + i] = I[i] + v0;
    bins.push({ start: io, count: I.length, ...capOf(vecs, ids) });
    io += I.length;
  }
  return { vbuf, ibuf, bins, verts: nv, indices: ni, pieces };
}

function buildBorders(arcs, arcSimp) {
  const binPts = Array.from({ length: NBX * NBY }, () => []);
  arcs.forEach((arc, ai) => {
    if (!arc.border) return;
    const s = arcSimp[ai], m = s.length / 2;
    if (m < 2) return;
    const a = arc.owners[0], b = arc.owners.length > 1 ? arc.owners[1] : NONE;
    for (let c = 0; c < m - 1; c += CHUNK) {
      const e = Math.min(m - 1, c + CHUNK), mid = (c + e) >> 1;
      const P = binPts[binOf(s[2 * mid], s[2 * mid + 1])];
      for (let k = c; k <= e; k++) P.push(s[2 * k], s[2 * k + 1], k === e ? NO_ID : a, k === e ? NO_ID : b);
    }
  });
  let n = 0;
  for (const P of binPts) n += P.length / 4;
  const pbuf = new ArrayBuffer(n * 16), f32 = new Float32Array(pbuf), u16 = new Uint16Array(pbuf);
  const bins = [], tmp = new Float64Array(3);
  let o = 0;
  for (const P of binPts) {
    if (!P.length) continue;
    const start = o, vecs = new Float64Array(P.length / 4 * 3), ids = [];
    for (let i = 0; i < P.length; i += 4) {
      toVec(P[i], P[i + 1], tmp, 0);
      const k = o * 4;
      f32[k] = tmp[0]; f32[k + 1] = tmp[1]; f32[k + 2] = tmp[2]; u16[k * 2 + 6] = P[i + 2]; u16[k * 2 + 7] = P[i + 3];
      const j = i / 4; vecs[3 * j] = tmp[0]; vecs[3 * j + 1] = tmp[1]; vecs[3 * j + 2] = tmp[2]; ids.push(j);
      o++;
    }
    bins.push({ start, count: o - start, ...capOf(vecs, ids) });
  }
  return { pbuf, bins, points: n };
}

// Greedy 4-colouring of countries whose borders come within ~0.05deg of each other, so that two
// neighbours' outlines land in different coverage channels (MapLibre draws each ring separately,
// and overlapping neighbour outlines combine; one country's own joins never double up).
function colourCountries(features, arcs) {
  const cells = new Map();
  arcs.forEach((a) => {
    if (!a.border) return;
    for (let i = 0; i < a.dens.length; i += 2) {
      const k = Math.floor(a.dens[i] * 20) * 10000 + Math.floor(a.dens[i + 1] * 20);
      let s = cells.get(k); if (!s) cells.set(k, (s = new Set()));
      for (const o of a.owners) s.add(o);
    }
  });
  const adj = features.map(() => new Set());
  for (const [k, s] of cells) {
    const near = new Set(s);
    for (const d of [1, 10000, 10001, 9999]) { const t = cells.get(k + d); if (t) for (const o of t) near.add(o); }
    for (const a of near) for (const b of near) if (a !== b) adj[a].add(b);
  }
  const order = features.map((_, i) => i).sort((a, b) => adj[b].size - adj[a].size);
  const col = new Int8Array(features.length).fill(-1);
  let conflicts = 0;
  for (const i of order) {
    const used = [0, 0, 0, 0];
    for (const j of adj[i]) if (col[j] >= 0) used[col[j]]++;
    let best = 0;
    for (let c = 1; c < 4; c++) if (used[c] < used[best]) best = c;
    if (used[best]) conflicts++;
    col[i] = best;
  }
  return { col, conflicts };
}

export function tessellate(features) {
  const t0 = performance.now();
  const { arcs, refs } = buildArcs(features);
  for (const arc of arcs) {
    arc.dens = densify(arc.pts);
    const n = arc.dens.length / 2;
    arc.vec = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) toVec(arc.dens[2 * i], arc.dens[2 * i + 1], arc.vec, 3 * i);
  }
  const { col, conflicts } = colourCountries(features, arcs);
  const t1 = performance.now();
  const lods = LODS.map((L) => {
    const simp = arcs.map((a) => simplifyArc(a, L.tol));
    const fills = buildFills(features, refs, simp, L.cell);
    const borders = buildBorders(arcs, simp);
    return { tol: L.tol, cell: L.cell, fills, borders };
  });
  const t2 = performance.now();
  return { lods, colours: col, stats: { colourConflicts: conflicts, arcs: arcs.length, borderArcs: arcs.filter((a) => a.border).length, topoMs: Math.round(t1 - t0), lodMs: Math.round(t2 - t1) } };
}
