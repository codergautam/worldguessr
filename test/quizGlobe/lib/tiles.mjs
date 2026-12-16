// Deterministic stand-ins for the two tile servers the quiz globe uses and
// this container cannot reach. Both builds get byte-identical responses.
//  - server.arcgisonline.com World_Imagery: 256px JPEG tiles of a continuous
//    synthetic planet (low-frequency land/sea, per-pixel noise at every zoom,
//    a 10 degree graticule), so resampling and seams show up in diffs.
//  - tiles.openfreemap.org: a TileJSON, vector tiles with a `place` layer
//    (country labels and every capital from the kit's CAPITALS list), and glyph
//    PBFs with procedural SDF boxes so symbol layers lay out and draw.
import sharp from "sharp";
import { CAPITALS } from "@mapfinder/quiz-kit/core";
import { Pbf, zigzag } from "./pbf.mjs";

export const SAT_RE = /^https:\/\/server\.arcgisonline\.com\/ArcGIS\/rest\/services\/World_Imagery\/MapServer\/tile\/(\d+)\/(\d+)\/(\d+)/;
export const OFM_RE = /^https:\/\/tiles\.openfreemap\.org\//;
const OFM_TILES = "https://tiles.openfreemap.org/planet/qg/{z}/{x}/{y}.pbf";

function hash(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function landness(lng, lat) {
  const r = Math.PI / 180;
  return Math.sin(lng * r * 2.1 + 0.7) * Math.cos(lat * r * 3.3 - 0.4) +
    0.6 * Math.sin(lng * r * 5.7 - lat * r * 4.1 + 1.3) +
    0.3 * Math.sin(lng * r * 13.3 + lat * r * 11.9) - 0.15;
}

const satCache = new Map();
export async function satelliteTile(z, y, x) {
  const key = `${z}/${y}/${x}`;
  if (satCache.has(key)) return satCache.get(key);
  const size = 256;
  const world = size * 2 ** z;
  const raw = Buffer.alloc(size * size * 3);
  for (let j = 0; j < size; j++) {
    const gy = y * size + j;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (gy + 0.5)) / world))) * 180) / Math.PI;
    for (let i = 0; i < size; i++) {
      const gx = x * size + i;
      const lng = ((gx + 0.5) / world) * 360 - 180;
      const l = landness(lng, lat);
      const n = hash(gx, gy, z) - 0.5;
      let r, g, b;
      if (l > 0) {
        const k = Math.min(1, l);
        r = 60 + 90 * k; g = 90 + 50 * k; b = 40 + 20 * k;
      } else {
        const k = Math.min(1, -l);
        r = 5 + 20 * (1 - k); g = 40 + 40 * (1 - k); b = 70 + 50 * (1 - k);
      }
      if (Math.abs(lat) > 70) { r = g = b = 210; }
      r += n * 40; g += n * 40; b += n * 40;
      const gridLng = Math.abs(((lng + 180) % 10 + 10) % 10 - 5) > 5 - (360 / world) * 0.8;
      const gridLat = Math.abs(((lat + 90) % 10 + 10) % 10 - 5) > 5 - (360 / world) * 0.8;
      if (gridLng || gridLat) { r *= 0.35; g *= 0.35; b *= 0.35; }
      const o = (j * size + i) * 3;
      raw[o] = Math.max(0, Math.min(255, r));
      raw[o + 1] = Math.max(0, Math.min(255, g));
      raw[o + 2] = Math.max(0, Math.min(255, b));
    }
  }
  const jpeg = await sharp(raw, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 85 }).toBuffer();
  satCache.set(key, jpeg);
  return jpeg;
}

// Places: one country label and one capital per CAPITALS entry.
const PLACES = Object.entries(CAPITALS).flatMap(([code, [name, capital, lat, lng, clat, clng, , pop]], i) => [
  { lng: clng, lat: clat, props: { class: "country", name, "name:en": name, "name:latin": name, rank: pop > 5e7 ? 1 : pop > 1e7 ? 2 : pop > 1e6 ? 4 : 6, iso_a2: code } },
  { lng, lat, props: { class: "city", name: capital, "name:en": capital, "name:latin": capital, rank: pop > 3e7 ? 2 : 5, capital: 2 } },
]);

function lngLatToTile(lng, lat, z) {
  const n = 2 ** z;
  const x = ((lng + 180) / 360) * n;
  const s = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  return [x, y];
}

const mvtCache = new Map();
export function vectorTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (mvtCache.has(key)) return mvtCache.get(key);
  const extent = 4096;
  const keys = [];
  const values = [];
  const keyIndex = (k) => { let i = keys.indexOf(k); if (i < 0) { i = keys.length; keys.push(k); } return i; };
  const valueIndex = (v) => {
    const id = typeof v + ":" + v;
    let i = values.findIndex((e) => e.id === id);
    if (i < 0) { i = values.length; values.push({ id, v }); }
    return i;
  };
  const features = [];
  for (const p of PLACES) {
    const [tx, ty] = lngLatToTile(p.lng, p.lat, z);
    const px = Math.round((tx - x) * extent);
    const py = Math.round((ty - y) * extent);
    if (px < 0 || py < 0 || px >= extent || py >= extent) continue;
    const tags = [];
    for (const [k, v] of Object.entries(p.props)) tags.push(keyIndex(k), valueIndex(v));
    features.push({ tags, geometry: [9, zigzag(px), zigzag(py)] });
  }
  const pbf = new Pbf();
  pbf.message(3, (layer) => {
    layer.uint(15, 2);
    layer.string(1, "place");
    features.forEach((f, i) => layer.message(2, (m) => {
      m.uint(1, i + 1);
      m.packed(2, f.tags);
      m.uint(3, 1);
      m.packed(4, f.geometry);
    }));
    for (const k of keys) layer.string(3, k);
    for (const { v } of values) layer.message(4, (m) => (typeof v === "string" ? m.string(1, v) : Number.isInteger(v) && v >= 0 ? m.uint(5, v) : m.double(3, v)));
    layer.uint(5, extent);
  });
  const buf = pbf.finish();
  mvtCache.set(key, buf);
  return buf;
}

const glyphCache = new Map();
export function glyphRange(fontstack, range) {
  const key = fontstack + "|" + range;
  if (glyphCache.has(key)) return glyphCache.get(key);
  const [start, end] = range.split("-").map(Number);
  const pbf = new Pbf();
  pbf.message(1, (stack) => {
    stack.string(1, fontstack);
    stack.string(2, range);
    for (let id = start; id <= end; id++) {
      stack.message(3, (g) => {
        g.uint(1, id);
        if (id <= 32) {
          g.uint(3, 0).uint(4, 0).sint(5, 0).sint(6, -26).uint(7, id === 32 ? 6 : 0);
          return;
        }
        const w = 8 + (id % 5);
        const h = 12 + (id % 3) * 2;
        const pad = 3;
        const W = w + 2 * pad;
        const H = h + 2 * pad;
        const bmp = new Uint8Array(W * H);
        for (let j = 0; j < H; j++) {
          for (let i = 0; i < W; i++) {
            const dx = Math.max(pad + 1 - i, i - (pad + w - 2), 0);
            const dy = Math.max(pad + 1 - j, j - (pad + h - 2), 0);
            const inside = Math.min(i - pad - 1, pad + w - 2 - i, j - pad - 1, pad + h - 2 - j);
            const d = dx || dy ? Math.hypot(dx, dy) : -inside;
            bmp[j * W + i] = Math.max(0, Math.min(255, Math.round(192 - d * 24)));
          }
        }
        g.bytesField(2, bmp).uint(3, w).uint(4, h).sint(5, 1).sint(6, -26 + (16 - h)).uint(7, w + 2);
      });
    }
  });
  const buf = pbf.finish();
  glyphCache.set(key, buf);
  return buf;
}

export const TILEJSON = {
  tilejson: "3.0.0",
  name: "qg-synthetic",
  tiles: [OFM_TILES],
  minzoom: 0,
  maxzoom: 14,
  vector_layers: [{ id: "place", fields: { class: "String", name: "String", rank: "Number", capital: "Number" } }],
};

// A Playwright route handler for both hosts. `log`, when given, receives
// every request URL (for coverage checks).
export function makeTileHandler(log) {
  return async (route) => {
    const url = route.request().url();
    if (log) log(url);
    const sat = SAT_RE.exec(url);
    if (sat) {
      const [, z, y, x] = sat.map(Number);
      return route.fulfill({ status: 200, contentType: "image/jpeg", body: await satelliteTile(z, y, x), headers: { "access-control-allow-origin": "*" } });
    }
    if (OFM_RE.test(url)) {
      const u = new URL(url);
      const headers = { "access-control-allow-origin": "*" };
      if (u.pathname === "/planet") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(TILEJSON), headers });
      let m = /^\/planet\/qg\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(u.pathname);
      if (m) return route.fulfill({ status: 200, contentType: "application/x-protobuf", body: vectorTile(+m[1], +m[2], +m[3]), headers });
      m = /^\/fonts\/([^/]+)\/(\d+-\d+)\.pbf$/.exec(u.pathname);
      if (m) return route.fulfill({ status: 200, contentType: "application/x-protobuf", body: glyphRange(decodeURIComponent(m[1]), m[2]), headers });
      return route.fulfill({ status: 404, body: "", headers });
    }
    return route.fallback();
  };
}
