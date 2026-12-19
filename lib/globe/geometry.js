import earcut from './earcut.js';

/**
 * GeoJSON to GPU-ready typed arrays for the WebGL2 globe. No WebGL here.
 *
 * The globe is a unit sphere: for longitude λ and latitude φ (radians) a point
 * is (cos φ · sin λ, sin φ, cos φ · cos λ). Every position below uses that.
 *
 * Polygon rings are densified along straight lon/lat lines before anything
 * else, because that is how the source data (and the planar point-in-country
 * test) defines an edge: the 49th parallel stays on the 49th parallel instead
 * of bowing north as a great circle would. LineStrings are great-circle arcs.
 * Edge interpolation wraps Δlon into [-180, 180], so the ±180 seams in the
 * data and runtime overlays with unwrapped longitudes (170 → 190) both take
 * the short way.
 *
 * Fill (buildFill): each polygon is projected gnomonically about the centroid
 * of its outer ring and triangulated there with earcut. A gnomonic projection
 * maps great circles to straight lines, so earcut's planar triangles are
 * exactly spherical triangles, whatever the polygon's longitude span. That
 * handles the antimeridian and the poles with no special case: Antarctica's
 * ring, which runs down the 180 meridian to -90, along the pole and back up
 * -180, becomes a there-and-back spike on the sphere that ring cleaning
 * removes, leaving a loop around the pole, which earcut then covers. Each
 * polygon must lie within a hemisphere of that centroid (true for every
 * country, admin-1 region and overlay disc). Triangles are then split until
 * no edge spans more than maxEdgeDeg of arc, at the normalised chord midpoint.
 * Each edge decides alone whether it splits, and midpoints depend only on the
 * edge's endpoints (cached per feature), so a shared edge is split the same
 * way from both sides, inside a feature and across features with identical
 * border coordinates. Triangles wind counter-clockwise seen from outside.
 *
 * Lines (buildLines): `stride` = 12 floats (48 bytes) per vertex:
 *   [0..2]  current xyz
 *   [3..5]  previous point xyz
 *   [6..8]  next point xyz
 *   [9]     side, -1 or +1 (which side of the line to push this vertex)
 *   [10]    feature index in the input array
 *   [11]    distance along the line from its start, radians of arc
 * Each polyline point emits two vertices (side -1 then +1) and consecutive
 * points are joined by two triangles: (2i, 2i+1, 2i+2), (2i+1, 2i+3, 2i+2).
 * Joins share vertices, so quads never overlap. Open line ends carry a
 * mirrored neighbour (prev = 2·cur − next at the start, next = 2·cur − prev at
 * the end); a perspective projection keeps that point on the segment's screen
 * line, so the shader's miter maths yields a square end with no end flag.
 * Closed rings repeat their first point at the end with the full perimeter as
 * its distance, and both copies get the same prev/next, so the join at the
 * start is seamless. Polygon edges that only exist to cut a shape at the ±180
 * meridian or along a pole are not drawn; a ring left open by that cut whose
 * ends meet on the sphere is drawn closed.
 */

const RAD = Math.PI / 180;
const SAME_EPS2 = 1e-18; // squared chord under which two unit vectors are one point
const KEY = 2 ** 26; // edge cache key = lo * KEY + hi

export const LINE_STRIDE = 12;

export function lonLatToXyz(lonDeg, latDeg) {
  const lon = lonDeg * RAD;
  const lat = latDeg * RAD;
  const c = Math.cos(lat);
  return [c * Math.sin(lon), Math.sin(lat), c * Math.cos(lon)];
}

function same(a, b) {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz < SAME_EPS2;
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function arc(a, b) {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return 2 * Math.asin(Math.min(1, Math.sqrt(dx * dx + dy * dy + dz * dz) / 2));
}

function normalize(x, y, z) {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

// lon/lat coordinates -> xyz points with every edge cut into straight lon/lat
// steps of at most ~maxDeg of arc.
function densify(coords, maxDeg) {
  const out = [];
  for (let i = 0; i < coords.length; i++) {
    const [lon, lat] = coords[i];
    out.push(lonLatToXyz(lon, lat));
    if (i === coords.length - 1) break;
    const [lon2, lat2] = coords[i + 1];
    let dLon = lon2 - lon;
    dLon -= 360 * Math.round(dLon / 360);
    const dLat = lat2 - lat;
    const cos = Math.cos(Math.min(Math.abs(lat), Math.abs(lat2)) * RAD);
    const steps = Math.ceil(Math.hypot(dLat, dLon * cos) / maxDeg);
    for (let s = 1; s < steps; s++) out.push(lonLatToXyz(lon + (dLon * s) / steps, lat + (dLat * s) / steps));
  }
  return out;
}

// Drops repeated points and zero-width there-and-back spikes (both break
// triangulation and miter joins); for closed rings also the closing repeat.
function clean(points, closed) {
  const out = [];
  for (const p of points) {
    const k = out.length;
    if (k && same(out[k - 1], p)) continue;
    if (k > 1 && same(out[k - 2], p)) { out.pop(); continue; }
    out.push(p);
  }
  if (closed) while (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  return out;
}

function polygonsOf(geometry) {
  if (geometry?.type === 'Polygon') return [geometry.coordinates];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates;
  return null;
}

function linesOf(geometry) {
  if (geometry?.type === 'LineString') return [geometry.coordinates];
  if (geometry?.type === 'MultiLineString') return geometry.coordinates;
  return null;
}

export function buildFill(features, options) {
  const steps = buildFillSteps(features, options);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}

// buildFill as a generator that yields after each polygon, so a large set of
// shapes can be built between frames.
export function* buildFillSteps(features, { maxEdgeDeg = 2 } = {}) {
  const cosMax = Math.cos(maxEdgeDeg * RAD);
  const pos = [];
  const feat = [];
  const indices = [];
  const ranges = [];
  const cache = new Map();
  let fi = 0;

  const vertex = (p) => {
    pos.push(p[0], p[1], p[2]);
    feat.push(fi);
    return feat.length - 1;
  };
  const at = (i) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
  const long = (i, j) => pos[3 * i] * pos[3 * j] + pos[3 * i + 1] * pos[3 * j + 1] + pos[3 * i + 2] * pos[3 * j + 2] < cosMax;
  const mid = (i, j) => {
    const key = i < j ? i * KEY + j : j * KEY + i;
    let m = cache.get(key);
    if (m === undefined) {
      m = vertex(normalize(pos[3 * i] + pos[3 * j], pos[3 * i + 1] + pos[3 * j + 1], pos[3 * i + 2] + pos[3 * j + 2]));
      cache.set(key, m);
    }
    return m;
  };

  const subdivide = (a0, b0, c0) => {
    const stack = [a0, b0, c0];
    while (stack.length) {
      let c = stack.pop(), b = stack.pop(), a = stack.pop();
      const sab = long(a, b), sbc = long(b, c), sca = long(c, a);
      const n = sab + sbc + sca;
      if (n === 0) {
        indices.push(a, b, c);
      } else if (n === 3) {
        const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
        stack.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      } else if (n === 1) {
        if (sbc) [a, b, c] = [b, c, a];
        else if (sca) [a, b, c] = [c, a, b];
        const m = mid(a, b);
        stack.push(a, m, c, m, b, c);
      } else {
        if (!sab) [a, b, c] = [b, c, a];
        else if (!sbc) [a, b, c] = [c, a, b];
        const m1 = mid(a, b), m2 = mid(b, c);
        stack.push(m1, b, m2, a, m1, m2, a, m2, c);
      }
    }
  };

  for (; fi < features.length; fi++) {
    const start = indices.length;
    cache.clear();
    for (const poly of polygonsOf(features[fi]?.geometry) || []) {
      const outer = clean(densify(poly[0] || [], maxEdgeDeg), true);
      if (outer.length < 3) continue;
      const rings = [outer];
      for (let r = 1; r < poly.length; r++) {
        const hole = clean(densify(poly[r], maxEdgeDeg), true);
        if (hole.length >= 3) rings.push(hole);
      }

      let sx = 0, sy = 0, sz = 0;
      for (const p of outer) { sx += p[0]; sy += p[1]; sz += p[2]; }
      const c = normalize(sx, sy, sz);
      const e1 = Math.abs(c[1]) < 0.9 ? normalize(c[2], 0, -c[0]) : normalize(0, -c[2], c[1]);
      const e2 = [c[1] * e1[2] - c[2] * e1[1], c[2] * e1[0] - c[0] * e1[2], c[0] * e1[1] - c[1] * e1[0]];

      const flat = [];
      const holes = [];
      const local = [];
      for (let r = 0; r < rings.length; r++) {
        if (r) holes.push(local.length);
        for (const p of rings[r]) {
          const d = dot(p, c);
          flat.push(dot(p, e1) / d, dot(p, e2) / d);
          local.push(vertex(p));
        }
      }
      const tris = earcut(flat, holes.length ? holes : undefined, 2);
      for (let t = 0; t < tris.length; t += 3) {
        const a = local[tris[t]], b = local[tris[t + 1]], cc = local[tris[t + 2]];
        const pa = at(a), pb = at(b), pc = at(cc);
        const triple = pa[0] * (pb[1] * pc[2] - pb[2] * pc[1])
          + pa[1] * (pb[2] * pc[0] - pb[0] * pc[2])
          + pa[2] * (pb[0] * pc[1] - pb[1] * pc[0]);
        if (triple < 0) subdivide(a, cc, b);
        else subdivide(a, b, cc);
      }
      yield;
    }
    ranges.push({ start, count: indices.length - start });
  }

  return {
    positions: new Float32Array(pos),
    feature: new Float32Array(feat),
    indices: new Uint32Array(indices),
    ranges,
  };
}

// A polygon ring as polylines: [{ points, closed }], minus the edges that only
// cut the shape at the ±180 meridian or run along a pole.
function ringLines(ring, maxDeg) {
  const n = ring.length - 1; // edges; GeoJSON rings repeat their first point
  const seam = (i) => {
    const [x1, y1] = ring[i], [x2, y2] = ring[i + 1];
    return (x1 === x2 && Math.abs(x1) === 180) || (y1 === y2 && Math.abs(y1) === 90);
  };
  let first = -1;
  for (let i = 0; i < n && first < 0; i++) if (seam(i)) first = i;
  if (first < 0) return [{ points: clean(densify(ring, maxDeg), true), closed: true }];
  const pieces = [];
  let cur = [ring[(first + 1) % n]];
  for (let k = 1; k <= n; k++) {
    const i = (first + k) % n;
    if (seam(i)) {
      if (cur.length > 1) pieces.push(cur);
      cur = [ring[i + 1]];
    } else {
      cur.push(ring[i + 1]);
    }
  }
  return pieces.map((coords) => {
    const points = clean(densify(coords, maxDeg), false);
    const closed = points.length > 2 && same(points[0], points[points.length - 1]);
    if (closed) points.pop();
    return { points, closed };
  });
}

export function buildLines(features, { maxSegDeg = 1 } = {}) {
  const maxSeg = maxSegDeg * RAD;
  const data = [];
  const indices = [];
  const ranges = [];

  const emit = (input, closed, fi) => {
    if (input.length < (closed ? 3 : 2)) return;
    const pts = [];
    const count = closed ? input.length : input.length - 1;
    for (let i = 0; i < count; i++) {
      const a = input[i], b = input[(i + 1) % input.length];
      pts.push(a);
      const theta = arc(a, b);
      const steps = Math.ceil(theta / maxSeg - 1e-9);
      const s = Math.sin(theta);
      for (let k = 1; k < steps; k++) {
        const t = k / steps;
        const wa = Math.sin((1 - t) * theta) / s, wb = Math.sin(t * theta) / s;
        pts.push([wa * a[0] + wb * b[0], wa * a[1] + wb * b[1], wa * a[2] + wb * b[2]]);
      }
    }
    pts.push(closed ? pts[0] : input[input.length - 1]);
    const last = pts.length - 1;
    const base = data.length / LINE_STRIDE;
    let dist = 0;
    for (let i = 0; i <= last; i++) {
      const p = pts[i];
      if (i) dist += arc(pts[i - 1], p);
      const prev = i ? pts[i - 1] : closed ? pts[last - 1] : [2 * p[0] - pts[1][0], 2 * p[1] - pts[1][1], 2 * p[2] - pts[1][2]];
      const next = i < last ? pts[i + 1] : closed ? pts[1] : [2 * p[0] - prev[0], 2 * p[1] - prev[1], 2 * p[2] - prev[2]];
      for (const side of [-1, 1]) data.push(p[0], p[1], p[2], prev[0], prev[1], prev[2], next[0], next[1], next[2], side, fi, dist);
      if (i < last) {
        const v = base + 2 * i;
        indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
  };

  for (let fi = 0; fi < features.length; fi++) {
    const start = indices.length;
    const geometry = features[fi]?.geometry;
    for (const poly of polygonsOf(geometry) || []) {
      for (const ring of poly) {
        if (ring.length < 4) continue;
        for (const { points, closed } of ringLines(ring, maxSegDeg)) emit(points, closed, fi);
      }
    }
    for (const line of linesOf(geometry) || []) {
      const points = clean(line.map(([lon, lat]) => lonLatToXyz(lon, lat)), false);
      const closed = points.length > 2 && same(points[0], points[points.length - 1]);
      if (closed) points.pop();
      emit(points, closed, fi);
    }
    ranges.push({ start, count: indices.length - start });
  }

  return { data: new Float32Array(data), indices: new Uint32Array(indices), ranges, stride: LINE_STRIDE };
}

export function buildPoints(features) {
  const pos = [];
  const feat = [];
  for (let fi = 0; fi < features.length; fi++) {
    const g = features[fi]?.geometry;
    const coords = g?.type === 'Point' ? [g.coordinates] : g?.type === 'MultiPoint' ? g.coordinates : [];
    for (const [lon, lat] of coords) {
      pos.push(...lonLatToXyz(lon, lat));
      feat.push(fi);
    }
  }
  return { positions: new Float32Array(pos), feature: new Float32Array(feat) };
}
