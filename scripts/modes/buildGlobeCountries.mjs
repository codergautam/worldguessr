// Regenerates public/modes/countries.json (GeoJSON): every country polygon the quiz
// globe draws AND the polygon index both sides score country targets with
// (ws/classes/Game.js COUNTRY_INDEX, the client scorer), so a click on the
// globe is scored against exactly the shape that was clicked.
// Run: node scripts/modes/buildGlobeCountries.mjs   (then buildQuizCountries)
//
// Source: Natural Earth 1:10m admin-0 (public domain), simplified in degrees
// so the file stays small enough to fetch at game start. Every feature keeps
// just { code } (ISO_A2_EH, null for the few disputed areas), including the
// non-pool territories, so the globe has no holes in its land.

import fs from 'node:fs';
import path from 'node:path';
import { simplifyRing } from '../../shared/modes/outline.js';
import { loadNaturalEarth10m, loadNaturalEarthMarine } from './naturalEarth.mjs';
import { seaFeatures } from './seas.mjs';
import { dropSpikes } from './spikes.mjs';

// Degrees (0.01 = about 1 km). Coasts and small islands then sit on the
// satellite photo at the zooms the quiz uses; the file is about 3 MB (1 MB
// gzipped), against 0.9 MB for the old 1:50m at 0.02, which drifted visibly.
const TOLERANCE = 0.01;
// .json, not .geojson: ws/classes/Game.js imports it with `with {type:"json"}`,
// which Node only honours for the .json extension.
const out = path.resolve('public/modes/countries.json');

const ne = await loadNaturalEarth10m();
const round = (n) => Math.round(n * 1000) / 1000;
const simp = (ring) => {
  const s = simplifyRing(ring, TOLERANCE).map(([x, y]) => [round(x), round(y)]);
  // A ring must stay closed and keep at least a triangle.
  if (s.length < 4) return null;
  const [fx, fy] = s[0], [lx, ly] = s[s.length - 1];
  if (fx !== lx || fy !== ly) s.push([fx, fy]);
  return dropSpikes(s);
};

// The seas go first, so a country is drawn over a sea where the two shapes
// overlap at the coast.
const features = seaFeatures(await loadNaturalEarthMarine());
for (const f of ne.features) {
  const codeRaw = f.properties?.ISO_A2_EH;
  const code = codeRaw && codeRaw !== '-99' ? codeRaw : null;
  const g = f.geometry;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const kept = [];
  for (const poly of polys) {
    const rings = poly.map(simp).filter(Boolean);
    if (rings.length) kept.push(rings);
  }
  if (!kept.length) continue;
  features.push({
    type: 'Feature',
    properties: { code, name: f.properties?.NAME ?? null },
    geometry: kept.length === 1 ? { type: 'Polygon', coordinates: kept[0] } : { type: 'MultiPolygon', coordinates: kept },
  });
}

const body = JSON.stringify({ type: 'FeatureCollection', features });
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, body);
console.log(`[globeCountries] wrote ${features.length} features (${(body.length / 1024).toFixed(0)} KB) to ${out}`);

// The web download stores each ring as flat millidegree deltas. The points
// are already rounded to this precision above. See components/modes/loadShapes.js.
function encodeRing(ring) {
  let x = 0, y = 0;
  return ring.flatMap(([lng, lat]) => {
    const nextX = Math.round(lng * 1000), nextY = Math.round(lat * 1000);
    const delta = [nextX - x, nextY - y];
    x = nextX;
    y = nextY;
    return delta;
  });
}
for (const { geometry } of features) {
  const { type, coordinates } = geometry;
  geometry.coordinates = type === 'Polygon' ? coordinates.map(encodeRing) : coordinates.map(poly => poly.map(encodeRing));
}
fs.writeFileSync(path.resolve('public/modes/countries-delta.json'), JSON.stringify({ type: 'FeatureCollection', features }));
