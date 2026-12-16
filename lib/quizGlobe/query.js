// CPU hit tests for owned geojson layers, standing in for MapLibre's
// queryRenderedFeatures. Geometry is tested in Web Mercator, the space MapLibre
// tiles and draws it in, so an edge is the same straight segment the globe
// shows. Edges are binned into horizontal bands once per data version; a point
// query reads the one band under it (even-odd over all rings of a feature, as
// MapLibre's polygonContainsPoint does) and a line query the bands its
// tolerance spans.

const BANDS = 2048;
const MAX_LAT = 85.051129;

export function mercatorX(lng) {
  return (180 + lng) / 360;
}

export function mercatorY(lat) {
  const l = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  return (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (l * Math.PI) / 360))) / 360;
}

function eachLine(geometry, polygonal, fn) {
  if (!geometry) return;
  const { type, coordinates: c } = geometry;
  if (type === "Polygon") c.forEach((ring) => fn(ring, true));
  else if (type === "MultiPolygon") c.forEach((poly) => poly.forEach((ring) => fn(ring, true)));
  else if (type === "LineString") fn(c, false);
  else if (type === "MultiLineString") c.forEach((line) => fn(line, false));
  else if (type === "GeometryCollection") geometry.geometries.forEach((g) => eachLine(g, polygonal, fn));
}

export class HitIndex {
  // The index can be built in slices (step) while the page is idle, so the
  // first hit test does not pay for the whole build; finish() completes it.
  constructor(features) {
    this.count = features.length;
    this.ready = false;
    this._features = features;
    this._phase = 0;
    this._next = 0;
    this._parity = new Uint8Array(this.count);
    this._dist = new Float64Array(this.count).fill(Infinity);
  }

  finish() {
    if (!this.ready) this.step(() => Infinity);
    return this;
  }

  // Works until timeLeft() (ms) runs out or the index is complete; returns
  // true when complete. Each vertex is projected once into a flat edge list,
  // which is then binned into bands.
  step(timeLeft) {
    const features = this._features;
    if (this._phase === 0) {
      let n = 0;
      for (const f of features) {
        eachLine(f.geometry, true, (line) => {
          if (line.length > 1) n += line.length - 1;
        });
      }
      this._flat = new Float64Array(n * 4);
      this._flatOwner = new Int32Array(n);
      this._flatFlags = new Uint8Array(n);
      this._counts = new Uint32Array(BANDS);
      this._edges = 0;
      this._e = 0;
      this.minX = Infinity;
      this.maxX = -Infinity;
      this._phase = 1;
    }
    if (this._phase === 1) {
      const { _flat: flat, _flatOwner: flatOwner, _flatFlags: flatFlags, _counts: counts } = this;
      let { minX, maxX, _e: e, _edges: edges } = this;
      let fi = this._next;
      const project = (line, ring) => {
        if (line.length < 2) return;
        let x1 = mercatorX(line[0][0]);
        let y1 = mercatorY(line[0][1]);
        if (x1 < minX) minX = x1;
        if (x1 > maxX) maxX = x1;
        for (let i = 1; i < line.length; i++) {
          const x2 = mercatorX(line[i][0]);
          const y2 = mercatorY(line[i][1]);
          if (x2 < minX) minX = x2;
          if (x2 > maxX) maxX = x2;
          const o = 4 * e;
          flat[o] = x1;
          flat[o + 1] = y1;
          flat[o + 2] = x2;
          flat[o + 3] = y2;
          flatOwner[e] = features[fi].index;
          flatFlags[e] = ring ? 1 : 0;
          const b0 = this._band(y1 < y2 ? y1 : y2);
          const b1 = this._band(y1 < y2 ? y2 : y1);
          for (let b = b0; b <= b1; b++) counts[b]++;
          edges += b1 - b0 + 1;
          e++;
          x1 = x2;
          y1 = y2;
        }
      };
      let work = 0;
      for (; fi < features.length; fi++) {
        if (work > 4096) {
          work = 0;
          if (timeLeft() <= 0) break;
        }
        const before = e;
        eachLine(features[fi].geometry, true, project);
        work += e - before + 1;
      }
      Object.assign(this, { minX, maxX, _e: e, _edges: edges, _next: fi });
      if (fi < features.length) return false;
      const offsets = new Uint32Array(BANDS + 1);
      for (let b = 0; b < BANDS; b++) offsets[b + 1] = offsets[b] + counts[b];
      this.offsets = offsets;
      this._fill = offsets.slice(0, BANDS);
      this.coords = new Float64Array(edges * 4);
      this.owner = new Int32Array(edges);
      // Bit 0: the edge belongs to a polygon ring (counts for containment).
      this.flags = new Uint8Array(edges);
      this._counts = null;
      this._next = 0;
      this._phase = 2;
    }
    const { _flat: flat, _flatOwner: flatOwner, _flatFlags: flatFlags, _fill: fill, coords, owner, flags } = this;
    const n = this._e;
    let i = this._next;
    while (i < n) {
      const stop = Math.min(n, i + 8192);
      for (; i < stop; i++) {
        const o = 4 * i;
        const y1 = flat[o + 1];
        const y2 = flat[o + 3];
        const b0 = this._band(y1 < y2 ? y1 : y2);
        const b1 = this._band(y1 < y2 ? y2 : y1);
        for (let b = b0; b <= b1; b++) {
          const k = fill[b]++;
          coords[4 * k] = flat[o];
          coords[4 * k + 1] = y1;
          coords[4 * k + 2] = flat[o + 2];
          coords[4 * k + 3] = y2;
          owner[k] = flatOwner[i];
          flags[k] = flatFlags[i];
        }
      }
      if (i < n && timeLeft() <= 0) break;
    }
    this._next = i;
    if (i < n) return false;
    this._flat = this._flatOwner = this._flatFlags = this._fill = this._features = null;
    this.ready = true;
    return true;
  }

  _band(y) {
    return Math.max(0, Math.min(BANDS - 1, Math.floor(y * BANDS)));
  }

  _shifts(x) {
    const out = [x];
    if (this.maxX > 1) out.push(x + 1);
    if (this.minX < 0) out.push(x - 1);
    return out;
  }

  // Feature indices whose polygons contain the mercator point (x, y).
  contains(x, y) {
    const { offsets, coords, owner, flags } = this;
    // Per feature: bit 0 seen, bit 1 current parity, bit 2 inside at some shift.
    const state = this._parity;
    const touched = [];
    const b = this._band(y);
    for (const px of this._shifts(x)) {
      for (let k = offsets[b]; k < offsets[b + 1]; k++) {
        if (!(flags[k] & 1)) continue;
        const x1 = coords[4 * k];
        const y1 = coords[4 * k + 1];
        const x2 = coords[4 * k + 2];
        const y2 = coords[4 * k + 3];
        if ((y1 > y) !== (y2 > y) && px < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) {
          const f = owner[k];
          if (!(state[f] & 1)) {
            state[f] |= 1;
            touched.push(f);
          }
          state[f] ^= 2;
        }
      }
      for (const f of touched) {
        if (state[f] & 2) state[f] |= 4;
        state[f] &= ~2;
      }
    }
    const out = [];
    for (const f of touched) {
      if (state[f] & 4) out.push(f);
      state[f] = 0;
    }
    return out;
  }

  // Feature indices with an edge within `tol` (mercator units) of (x, y).
  near(x, y, tol) {
    const { offsets, coords, owner } = this;
    const dist = this._dist;
    const touched = [];
    const b0 = this._band(y - tol);
    const b1 = this._band(y + tol);
    const tol2 = tol * tol;
    for (const px of this._shifts(x)) {
      for (let b = b0; b <= b1; b++) {
        for (let k = offsets[b]; k < offsets[b + 1]; k++) {
          const x1 = coords[4 * k];
          const y1 = coords[4 * k + 1];
          const dx = coords[4 * k + 2] - x1;
          const dy = coords[4 * k + 3] - y1;
          const len2 = dx * dx + dy * dy;
          const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - x1) * dx + (y - y1) * dy) / len2)) : 0;
          const ex = x1 + t * dx - px;
          const ey = y1 + t * dy - y;
          const d2 = ex * ex + ey * ey;
          if (d2 <= tol2) {
            const f = owner[k];
            if (dist[f] === Infinity) touched.push(f);
            if (d2 < dist[f]) dist[f] = d2;
          }
        }
      }
    }
    for (const f of touched) dist[f] = Infinity;
    return touched;
  }

  // Feature indices with an edge crossing the mercator box [x0, x1] x [y0, y1]
  // (x0 in [0, 1), x1 may pass 1 for a box across the antimeridian), plus the
  // polygons that contain the box's centre.
  inBox(x0, y0, x1, y1) {
    const { offsets, coords, owner } = this;
    const seen = this._parity;
    const out = [];
    const b0 = this._band(y0);
    const b1 = this._band(y1);
    const hits = (ax, ay, bx, by, l, r) => {
      if ((ax >= l && ax <= r && ay >= y0 && ay <= y1) || (bx >= l && bx <= r && by >= y0 && by <= y1)) return true;
      // Clips the segment to the box (Liang-Barsky).
      const dx = bx - ax;
      const dy = by - ay;
      let t0 = 0;
      let t1 = 1;
      const p = [-dx, dx, -dy, dy];
      const q = [ax - l, r - ax, ay - y0, y1 - ay];
      for (let i = 0; i < 4; i++) {
        if (p[i] === 0) {
          if (q[i] < 0) return false;
        } else {
          const t = q[i] / p[i];
          if (p[i] < 0) {
            if (t > t1) return false;
            if (t > t0) t0 = t;
          } else {
            if (t < t0) return false;
            if (t < t1) t1 = t;
          }
        }
      }
      return t0 <= t1;
    };
    for (const shift of [0, 1, -1]) {
      const l = x0 + shift;
      const r = x1 + shift;
      if (r < this.minX || l > this.maxX) continue;
      for (let b = b0; b <= b1; b++) {
        for (let k = offsets[b]; k < offsets[b + 1]; k++) {
          const f = owner[k];
          if (seen[f]) continue;
          if (hits(coords[4 * k], coords[4 * k + 1], coords[4 * k + 2], coords[4 * k + 3], l, r)) {
            seen[f] = 1;
            out.push(f);
          }
        }
      }
    }
    for (const f of out) seen[f] = 0;
    const cx = (x0 + x1) / 2;
    for (const f of this.contains(cx >= 1 ? cx - 1 : cx, (y0 + y1) / 2)) if (!out.includes(f)) out.push(f);
    return out;
  }
}
