// lib/globe/geometry.js: GeoJSON to typed arrays for the WebGL2 globe. The
// fill checks compare each triangulated feature's spherical area with an exact
// area of the source rings taken along straight lon/lat edges, which is what
// catches a polygon triangulated the wrong way round the globe (antimeridian,
// Antarctica's pole ring) or a hole that went missing.
// Runs under `node --test` and under vitest.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  lonLatToXyz, buildFill, buildLines, buildPoints, LINE_STRIDE,
} from '../lib/globe/geometry.js';

const { describe, it } = process.env.VITEST ? await import('vitest') : await import('node:test');

const RAD = Math.PI / 180;
const read = (path) => JSON.parse(fs.readFileSync(new URL(path, import.meta.url), 'utf8'));
const countries = read('../public/modes/countries.json').features;
const stateBoards = fs.readdirSync(new URL('../public/modes/states/', import.meta.url))
  .filter((f) => f !== 'shapes.json')
  .map((f) => [f, read(`../public/modes/states/${f}`).features]);
const byCode = (code) => countries.findIndex((f) => f.properties.code === code);

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const arcDeg = (a, b) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)) / RAD;
const vec = (arr, i, off = 0, stride = 3) => [arr[i * stride + off], arr[i * stride + off + 1], arr[i * stride + off + 2]];

function triangles(fill, fi) {
  const { start, count } = fill.ranges[fi];
  const out = [];
  for (let t = start; t < start + count; t += 3) {
    out.push([0, 1, 2].map((k) => vec(fill.positions, fill.indices[t + k])));
  }
  return out;
}

// Van Oosterom–Strackee solid angle of each triangle.
const sphericalArea = (tris) => tris.reduce((sum, [a, b, c]) => (
  sum + 2 * Math.atan2(Math.abs(dot(a, cross(b, c))), 1 + dot(a, b) + dot(b, c) + dot(c, a))
), 0);

// Exact area enclosed by straight lon/lat edges: -∮ sin φ dλ (Green's theorem).
function ringArea(ring) {
  let s = 0;
  for (let i = 0; i + 1 < ring.length; i++) {
    const [l1, p1] = ring[i].map((v) => v * RAD);
    const [l2, p2] = ring[i + 1].map((v) => v * RAD);
    const dl = l2 - l1;
    s += Math.abs(p2 - p1) < 1e-12 ? dl * Math.sin(p1) : (dl * (Math.cos(p1) - Math.cos(p2))) / (p2 - p1);
  }
  return Math.abs(s);
}
function referenceArea(geometry) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polys.reduce((sum, [outer, ...holes]) => sum + ringArea(outer) - holes.reduce((h, r) => h + ringArea(r), 0), 0);
}

// A disc of radius rDeg; lonOffset shifts every longitude (keeps them unwrapped).
function disc(lon, lat, rDeg, { n = 96, unwrap = true } = {}) {
  const r = rDeg * RAD, p = lat * RAD;
  const ring = [];
  for (let k = 0; k <= n; k++) {
    const th = ((k % n) / n) * 2 * Math.PI;
    const p2 = Math.asin(Math.sin(p) * Math.cos(r) + Math.cos(p) * Math.sin(r) * Math.cos(th));
    let l2 = lon + Math.atan2(Math.sin(th) * Math.sin(r) * Math.cos(p), Math.cos(r) - Math.sin(p) * Math.sin(p2)) / RAD;
    if (!unwrap) l2 = ((l2 + 540) % 360) - 180;
    ring.push([l2, p2 / RAD]);
  }
  return { type: 'Polygon', coordinates: [ring] };
}

function insideSome(tris, p) {
  return tris.some(([a, b, c]) => dot(cross(a, b), p) >= 0 && dot(cross(b, c), p) >= 0 && dot(cross(c, a), p) >= 0);
}

function time(label, fn) {
  const t0 = performance.now();
  const out = fn();
  console.log(`${label}: ${(performance.now() - t0).toFixed(0)}ms`);
  return out;
}

describe('lonLatToXyz', () => {
  it('follows the globe convention', () => {
    const close = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-12, `${a} vs ${b}`));
    close(lonLatToXyz(0, 0), [0, 0, 1]);
    close(lonLatToXyz(90, 0), [1, 0, 0]);
    close(lonLatToXyz(0, 90), [0, 1, 0]);
    close(lonLatToXyz(180, 0), [0, 0, -1]);
  });
});

describe('buildFill on countries.json', () => {
  const fill = time('buildFill countries.json', () => buildFill(countries));
  console.log(`  fill: ${fill.positions.length / 3} vertices, ${fill.indices.length / 3} triangles`);

  it('emits consistent arrays and a triangle for every feature', () => {
    assert.equal(fill.feature.length, fill.positions.length / 3);
    assert.equal(fill.ranges.length, countries.length);
    for (let i = 0; i < fill.indices.length; i++) assert.ok(fill.indices[i] < fill.feature.length);
    countries.forEach((f, fi) => {
      assert.ok(fill.ranges[fi].count >= 3, f.properties.name);
      const { start, count } = fill.ranges[fi];
      for (let t = start; t < start + count; t++) assert.equal(fill.feature[fill.indices[t]], fi);
    });
  });

  it('keeps every edge under maxEdgeDeg, including Russia, Fiji and the USA', () => {
    let worst = 0;
    for (let t = 0; t < fill.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => vec(fill.positions, fill.indices[t + k]));
      worst = Math.max(worst, arcDeg(a, b), arcDeg(b, c), arcDeg(c, a));
    }
    assert.ok(worst <= 2 + 1e-4, `longest edge ${worst}`);
    for (const code of ['RU', 'FJ', 'US']) assert.ok(triangles(fill, byCode(code)).length > 0, code);
  });

  it('matches the spherical area of large, antimeridian and polar countries within 1%', () => {
    for (const code of ['FR', 'ES', 'BR', 'US', 'CA', 'RU', 'AQ', 'FJ', 'NZ', 'JP', 'ID', 'CN', 'AU', 'GL']) {
      const got = sphericalArea(triangles(fill, byCode(code)));
      const want = referenceArea(countries[byCode(code)].geometry);
      assert.ok(Math.abs(got - want) <= 0.01 * want, `${code}: ${got} vs ${want}`);
    }
  });

  // Per feature this would fail only on a few atolls (Kiribati, Marshall Is.)
  // whose rings cross themselves, where the signed reference area cancels lobes.
  it('matches the total spherical area of all features within 0.01%', () => {
    let got = 0, want = 0;
    countries.forEach((f, fi) => { got += sphericalArea(triangles(fill, fi)); want += referenceArea(f.geometry); });
    assert.ok(Math.abs(got - want) <= 1e-4 * want, `${got} vs ${want}`);
  });

  it('covers the south pole with outward-facing Antarctica triangles', () => {
    const tris = triangles(fill, byCode('AQ'));
    for (const [a, b, c] of tris) assert.ok(dot(cross(sub(b, a), sub(c, a)), a) >= 0);
    for (const lon of [0, 90, 180, -135]) assert.ok(insideSome(tris, lonLatToXyz(lon, -89.9)), `lon ${lon}`);
    assert.ok(!insideSome(tris, lonLatToXyz(0, 0)));
  });

  // The bound allows Float32 rounding on zero-area triangles from collinear
  // source points; a flipped triangle of any visible size is far below it.
  it('faces every triangle outward', () => {
    for (let t = 0; t < fill.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => vec(fill.positions, fill.indices[t + k]));
      assert.ok(dot(cross(sub(b, a), sub(c, a)), a) >= -1e-8);
    }
  });
});

describe('buildFill on states boards and overlays', () => {
  it('matches every admin-1 region\'s area within 1%', () => {
    for (const [file, features] of stateBoards) {
      const fill = buildFill(features);
      features.forEach((f, fi) => {
        const got = sphericalArea(triangles(fill, fi));
        const want = referenceArea(f.geometry);
        assert.ok(Math.abs(got - want) <= 0.01 * want, `${file} ${f.properties?.name}: ${got} vs ${want}`);
      });
    }
  });

  it('fills discs across the antimeridian (unwrapped and wrapped) and around a pole', () => {
    const cap = (r) => 2 * Math.PI * (1 - Math.cos(r * RAD));
    const cases = [
      [disc(180, 0, 5), 5],
      [disc(180, 10, 5, { unwrap: false }), 5],
      [disc(30, 88, 5), 5],
      [disc(0, -89.9, 20), 20],
    ];
    const fill = buildFill(cases.map(([geometry]) => ({ geometry })));
    cases.forEach(([, r], fi) => {
      const area = sphericalArea(triangles(fill, fi));
      assert.ok(Math.abs(area - cap(r)) < 0.01 * cap(r), `case ${fi}: ${area} vs ${cap(r)}`);
    });
    assert.ok(insideSome(triangles(fill, 2), [0, 1, 0]));
    assert.ok(insideSome(triangles(fill, 3), [0, -1, 0]));
  });

  it('keeps a slot for skipped geometry', () => {
    const fill = buildFill([{ geometry: { type: 'Point', coordinates: [0, 0] } }, { geometry: null }, { geometry: disc(0, 0, 1) }]);
    assert.deepEqual(fill.ranges.slice(0, 2).map((r) => r.count), [0, 0]);
    assert.ok(fill.ranges[2].count > 0);
    assert.ok([...fill.feature].every((v) => v === 2));
  });
});

describe('buildLines', () => {
  const lines = time('buildLines countries.json', () => buildLines(countries));
  console.log(`  lines: ${lines.data.length / LINE_STRIDE} vertices, ${lines.indices.length / 3} triangles`);
  const v = (i) => ({
    cur: vec(lines.data, i, 0, LINE_STRIDE),
    prev: vec(lines.data, i, 3, LINE_STRIDE),
    next: vec(lines.data, i, 6, LINE_STRIDE),
    side: lines.data[i * LINE_STRIDE + 9],
    feature: lines.data[i * LINE_STRIDE + 10],
    dist: lines.data[i * LINE_STRIDE + 11],
  });

  it('builds countries.json with short segments and no repeated points', () => {
    assert.equal(lines.stride, 12);
    assert.equal(lines.ranges.length, countries.length);
    for (let t = 0; t < lines.indices.length; t += 6) {
      const a = v(lines.indices[t]), b = v(lines.indices[t + 2]);
      const d = arcDeg(a.cur, b.cur);
      assert.ok(d > 0 && d <= 1 + 1e-4, `segment ${d}`);
      assert.equal(a.side, -1);
      assert.equal(lines.data[lines.indices[t + 1] * LINE_STRIDE + 9], 1);
    }
  });

  it('joins a closed ring seamlessly at its start', () => {
    const r = 3;
    const out = buildLines([{ geometry: disc(10, 20, r) }]);
    const n = out.data.length / LINE_STRIDE;
    const at = (i) => [...out.data.slice(i * LINE_STRIDE, i * LINE_STRIDE + 9)];
    assert.deepEqual(at(0), at(n - 2));
    assert.deepEqual(at(1), at(n - 1));
    assert.equal(out.indices.length, (n / 2 - 1) * 6);
    const perimeter = out.data[(n - 1) * LINE_STRIDE + 11];
    assert.ok(Math.abs(perimeter - 2 * Math.PI * Math.sin(r * RAD)) < 1e-3, `${perimeter}`);
  });

  it('keeps an unwrapped LineString across 180 short', () => {
    const out = buildLines([{ geometry: { type: 'LineString', coordinates: [[170, 0], [190, 0]] } }]);
    const n = out.data.length / LINE_STRIDE;
    assert.equal(n, 2 * 21);
    const total = out.data[(n - 1) * LINE_STRIDE + 11];
    assert.ok(Math.abs(total - 20 * RAD) < 1e-5, `${total}`);
    const lons = [];
    for (let i = 0; i < n; i += 2) {
      const [x, , z] = vec(out.data, i, 0, LINE_STRIDE);
      lons.push(Math.atan2(x, z) / RAD);
    }
    assert.ok(lons.every((l) => Math.abs(l) >= 170 - 1e-3), lons.join(','));
    // Open ends mirror their neighbour: prev, cur and next sit on one straight line.
    const first = vec(out.data, 0, 0, LINE_STRIDE), prev = vec(out.data, 0, 3, LINE_STRIDE), next = vec(out.data, 0, 6, LINE_STRIDE);
    sub(first, prev).forEach((d, k) => assert.ok(Math.abs(d - (next[k] - first[k])) < 1e-6));
  });

  it('skips antimeridian and pole cut edges and closes the ring they cut', () => {
    const aq = byCode('AQ'), ru = byCode('RU');
    for (const fi of [aq, ru]) {
      const { start, count } = lines.ranges[fi];
      for (let t = start; t < start + count; t += 6) {
        const a = v(lines.indices[t]).cur, b = v(lines.indices[t + 2]).cur;
        const onSeam = (p) => Math.abs(p[0]) < 1e-6 && p[2] < 0;
        assert.ok(!(onSeam(a) && onSeam(b)), `feature ${fi} draws along 180`);
      }
    }
    // Antarctica's mainland ring stays one closed line through the old cut.
    const near = (p) => Math.abs(p[0]) < 1e-4 && p[2] < 0 && Math.abs(p[1] - Math.sin(-84.353 * RAD)) < 1e-5;
    const { start, count } = lines.ranges[aq];
    const joins = [];
    for (let t = start; t < start + count; t += 6) if (near(v(lines.indices[t]).cur)) joins.push(v(lines.indices[t]));
    assert.equal(joins.length, 1);
    const { cur, prev, next } = joins[0];
    assert.ok(cur.some((c, k) => Math.abs(prev[k] - (2 * c - next[k])) > 1e-6), 'mirrored end instead of a join');
  });

  it('drops repeated points', () => {
    const out = buildLines([{ geometry: { type: 'LineString', coordinates: [[0, 0], [0, 0], [0.5, 0], [0.5, 0], [1, 0]] } }]);
    assert.equal(out.data.length / LINE_STRIDE, 6);
  });
});

describe('buildPoints', () => {
  it('emits one entry per point', () => {
    const out = buildPoints([
      { geometry: { type: 'Point', coordinates: [90, 0] } },
      { geometry: disc(0, 0, 1) },
      { geometry: { type: 'MultiPoint', coordinates: [[0, 90], [0, 0]] } },
    ]);
    assert.deepEqual([...out.feature], [0, 2, 2]);
    assert.deepEqual([...out.positions].map((x) => Math.round(x * 1e6) / 1e6), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});
