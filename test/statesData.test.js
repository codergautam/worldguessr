// public/modes/states/*.json, built by scripts/modes/buildStates.mjs: the
// boards of the States quiz. The globe draws and clicks these shapes, so a
// spike shows as a stray line and a gap between two states shows as a double
// line where a click hits nothing.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { boardRounds, buildCountryIndex, pointInCountry } from '@mapfinder/quiz-kit/core';
import { dropSpikes } from '../scripts/modes/spikes.mjs';
import { BOARD_ORDER, BOARDS } from '../scripts/modes/statesBoards.mjs';
import { getMode } from '../shared/modes/catalog.js';

const EXPECTED_UNITS = { US: 50, CA: 13, MX: 32, BR: 27, GB: 12, DE: 16, FR: 13, ES: 17, IT: 20, NL: 12, IN: 36, AU: 8 };
// The configured frames leave these out on purpose: they are a pan away.
const OUTSIDE_FRAME = new Set(['US-AK', 'US-HI', 'ES-CN']);
// Units with no land border to another unit of their board.
const NO_NEIGHBOUR = new Set(['US-AK', 'US-HI', 'CA-PE', 'GB-NIR', 'FR-20R', 'ES-CN', 'ES-IB', 'IT-82', 'IT-88', 'IN-AN', 'IN-LD', 'AU-TAS']);
const LANGS = ['en', 'de', 'es', 'fr', 'ru'];

const read = (name) => JSON.parse(fs.readFileSync(new URL(`../public/modes/states/${name}`, import.meta.url), 'utf8'));
const sizeOf = (name) => fs.statSync(new URL(`../public/modes/states/${name}`, import.meta.url)).size;
const polygonsOf = (f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates);
const signedArea = (r) => r.reduce((s, p, i) => (i ? s + r[i - 1][0] * p[1] - p[0] * r[i - 1][1] : s), 0);
const key = (p) => `${p[0]},${p[1]}`;

// Every edge of the board, oriented so its unit lies on its left (outer rings
// counter-clockwise, holes clockwise).
function edgesOf(board) {
  const edges = [];
  for (const f of board.features) {
    for (const poly of polygonsOf(f)) {
      poly.forEach((ring, ri) => {
        const r = (signedArea(ring) > 0) === (ri === 0) ? ring : [...ring].reverse();
        for (let i = 0; i + 1 < r.length; i++) edges.push({ code: f.properties.code, a: r[i], b: r[i + 1] });
      });
    }
  }
  return edges;
}

// True when segments ab and cd cross at a point inside both.
function cross(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

const boards = Object.fromEntries(BOARD_ORDER.filter((cc) => fs.existsSync(new URL(`../public/modes/states/${cc.toLowerCase()}.json`, import.meta.url)))
  .map((cc) => [cc, read(`${cc.toLowerCase()}.json`)]));

describe('States boards', () => {
  it('keeps Alaska and Hawaii in the final five even with the earliest possible shuffle', () => {
    const items = boards.US.features.map((f) => f.properties);
    const late = ['US-AK', 'US-HI'];
    let i = 0;
    const rounds = boardRounds(items, { rng: () => late.includes(items[i++].code) ? 0 : 0.999 });
    expect(rounds.slice(-5).map((r) => r.country)).toEqual(expect.arrayContaining(late));
  });

  it('has a file for every board', () => {
    expect(Object.keys(boards)).toEqual(BOARD_ORDER);
  });

  it('offers the boards the States mode lists, at their sizes', () => {
    expect(getMode('states').regions).toEqual(BOARD_ORDER);
    expect(getMode('states').boardSizes).toEqual(EXPECTED_UNITS);
  });

  for (const cc of BOARD_ORDER) {
    describe(cc, () => {
      const board = boards[cc];
      const cfg = BOARDS[cc];
      if (!board) return;
      const index = buildCountryIndex(board);
      const codes = board.features.map((f) => f.properties.code);

      it('is a well-formed board', () => {
        expect(Object.keys(board)).toEqual(['type', 'board', 'unit', 'units', 'frame', 'discKm', 'features']);
        expect(board.board).toBe(cc);
        expect(board.unit).toBe(cfg.unit);
        expect(board.units).toBe(cfg.units);
        expect(board.discKm).toBeGreaterThanOrEqual(6);
        expect(board.discKm).toBeLessThanOrEqual(35);
        const [[w, s], [e, n]] = board.frame;
        expect(w).toBeLessThan(e);
        expect(s).toBeLessThan(n);
        expect(w).toBeGreaterThanOrEqual(-180);
        expect(e).toBeLessThanOrEqual(180);
      });

      it('has the expected units, each code once, sorted', () => {
        expect(board.features.length).toBe(EXPECTED_UNITS[cc]);
        expect(new Set(codes).size).toBe(codes.length);
        expect([...codes].sort()).toEqual(codes);
        for (const c of codes) expect(c.startsWith(`${cc}-`) && c.length > cc.length + 1).toBe(true);
      });

      it('has closed rings of at least 4 points and no spike', () => {
        const bad = [];
        for (const f of board.features) {
          expect(['Polygon', 'MultiPolygon']).toContain(f.geometry.type);
          for (const poly of polygonsOf(f)) {
            for (const ring of poly) {
              const closed = ring.length >= 4 && key(ring[0]) === key(ring[ring.length - 1]);
              if (!closed || dropSpikes(ring).length !== ring.length) bad.push(f.properties.code);
            }
          }
        }
        expect(bad).toEqual([]);
      });

      it('names every unit in every language', () => {
        for (const f of board.features) {
          const p = f.properties;
          expect(p.name).toBe(p.names.en);
          for (const l of LANGS) {
            expect(typeof p.names[l]).toBe('string');
            expect(p.names[l].trim().length).toBeGreaterThan(0);
            expect(p.names[l]).not.toBe(p.code);
          }
        }
      });

      it('puts every label point inside its unit, and inside the frame', () => {
        const [[w, s], [e, n]] = board.frame;
        for (const f of board.features) {
          const { code, lat, long } = f.properties;
          expect(pointInCountry(index, lat, long, code), code).toBe(true);
          if (!OUTSIDE_FRAME.has(code)) expect(long >= w && long <= e && lat >= s && lat <= n, code).toBe(true);
        }
      });

      it('ranks the starters first and the tiny units last', () => {
        const starters = new Set(cfg.starters);
        for (const f of board.features) {
          const { code, rank, tiny } = f.properties;
          expect(rank === 0, code).toBe(starters.has(code));
          if (tiny || cfg.finishers?.includes(code)) expect(rank, code).toBe(7);
          else if (!starters.has(code)) expect([1, 2, 3, 4]).toContain(rank);
          expect(tiny === undefined || tiny === true).toBe(true);
        }
      });

      // Neighbours share their border exactly. Simplifying each state's ring
      // on its own keeps different points on the two sides of a border, so
      // the two lines weave across each other: slivers of overlap and of gap
      // alternate along it. Two checks catch that:
      // - an edge with no reversed twin is on the country's outline, so the
      //   point just outside it lies in no other unit;
      // - no edge of the board crosses another edge.
      // Germany simplified ring by ring fails both (269 edges over a
      // neighbour, 208 crossings). A third check makes sure every unit with a
      // land neighbour shares at least one exact edge, so a source that stops
      // sharing its vertices fails too.
      it('gives neighbours the same border', () => {
        const edges = edgesOf(board);
        const all = new Map();
        for (const e of edges) {
          const k = `${key(e.a)}|${key(e.b)}`;
          all.set(k, (all.get(k) || 0) + 1);
        }
        const shares = new Set();
        const overlaps = [];
        for (const e of edges) {
          const twin = all.has(`${key(e.b)}|${key(e.a)}`);
          if (twin) { shares.add(e.code); continue; }
          const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
          const nudge = 1e-5 / len;
          const x = (e.a[0] + e.b[0]) / 2 + (e.b[1] - e.a[1]) * nudge, y = (e.a[1] + e.b[1]) / 2 - (e.b[0] - e.a[0]) * nudge;
          for (const entry of index) {
            if (entry.code === e.code || x < entry.minX || x > entry.maxX || y < entry.minY || y > entry.maxY) continue;
            if (pointInCountry([entry], y, x, entry.code)) overlaps.push(`${e.code} over ${entry.code} at ${y},${x}`);
          }
        }
        expect(overlaps.slice(0, 5)).toEqual([]);
        expect(codes.filter((c) => !shares.has(c) && !NO_NEIGHBOUR.has(c))).toEqual([]);

        const CELL = 0.25;
        const grid = new Map();
        const crossings = [];
        edges.forEach((e, i) => {
          const cells = new Set();
          for (let gx = Math.floor(Math.min(e.a[0], e.b[0]) / CELL); gx <= Math.floor(Math.max(e.a[0], e.b[0]) / CELL); gx++) {
            for (let gy = Math.floor(Math.min(e.a[1], e.b[1]) / CELL); gy <= Math.floor(Math.max(e.a[1], e.b[1]) / CELL); gy++) cells.add(`${gx},${gy}`);
          }
          const seen = new Set();
          for (const c of cells) {
            for (const j of grid.get(c) || []) {
              if (seen.has(j)) continue;
              seen.add(j);
              if (cross(e.a, e.b, edges[j].a, edges[j].b)) crossings.push(`${e.code} x ${edges[j].code} near ${e.a}`);
            }
            if (!grid.has(c)) grid.set(c, []);
            grid.get(c).push(i);
          }
        });
        expect(crossings.slice(0, 5)).toEqual([]);
      });
    });
  }

  it('keeps Berlin as a hole in Brandenburg and Bremen in two pieces', () => {
    const de = boards.DE;
    const index = buildCountryIndex(de);
    const berlin = de.features.find((f) => f.properties.code === 'DE-BE').properties;
    expect(pointInCountry(index, berlin.lat, berlin.long, 'DE-BB')).toBe(false);
    const bb = de.features.find((f) => f.properties.code === 'DE-BB');
    expect(polygonsOf(bb)[0].length).toBe(2);
    expect(de.features.find((f) => f.properties.code === 'DE-HB').geometry.type).toBe('MultiPolygon');
  });

  it('stays within the size budget', () => {
    let total = 0;
    for (const cc of BOARD_ORDER) {
      const size = sizeOf(`${cc.toLowerCase()}.json`);
      expect(size, cc).toBeLessThanOrEqual(400 * 1024);
      total += size;
    }
    expect(total).toBeLessThanOrEqual(1.6 * 1024 * 1024);
    expect(sizeOf('shapes.json')).toBeLessThanOrEqual(150 * 1024);
  });
});

describe('States outline previews', () => {
  const shapes = read('shapes.json');

  it('has the schema of public/modes/shapes.json', () => {
    expect(Object.keys(shapes)).toEqual(['schemaVersion', 'size', 'shapes']);
    expect(shapes.schemaVersion).toBe(1);
    for (const s of Object.values(shapes.shapes)) {
      expect(Object.keys(s)).toEqual(['d', 'viewBox']);
      expect(s.d.startsWith('M')).toBe(true);
    }
  });

  it('holds 8 units per board, the starters first, boards in order', () => {
    const keys = Object.keys(shapes.shapes);
    const byBoard = BOARD_ORDER.map((cc) => keys.filter((k) => k.startsWith(`${cc}-`)));
    expect(byBoard.flat()).toEqual(keys);
    BOARD_ORDER.forEach((cc, i) => {
      expect(byBoard[i].length, cc).toBe(8);
      expect(byBoard[i].slice(0, BOARDS[cc].starters.length)).toEqual(BOARDS[cc].starters);
      for (const k of byBoard[i]) expect(boards[cc].features.some((f) => f.properties.code === k)).toBe(true);
    });
  });
});
