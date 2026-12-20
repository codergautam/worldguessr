// Cache each quiz board and outline file once per page. Only Shapes needs
// the country silhouettes. States uses the features of the selected board.

import { asset } from '../../lib/basePath';
import { countriesUrlFor, quizOf } from '../../shared/modes/client.js';

const COUNTRIES = '/modes/shapes.json';
const WORLD = '/modes/countries-delta.json';
// path -> { promise, data }
const files = new Map();

// Restore the original GeoJSON once per page, before the map and the
// question pool share it. Accumulate in integers so borders stay exact.
function decodeRing(deltas) {
  const ring = [];
  let x = 0, y = 0;
  for (let i = 0; i < deltas.length; i += 2) {
    x += deltas[i];
    y += deltas[i + 1];
    ring.push([x / 1000, y / 1000]);
  }
  return ring;
}

export function loadShapes(path = COUNTRIES) {
  const hit = files.get(path);
  if (hit?.data) return Promise.resolve(hit.data);
  if (hit) return hit.promise;
  const entry = { data: null, promise: null };
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 12000);
  entry.promise = fetch(asset(path), { signal: ctrl.signal })
    .then((res) => {
      if (!res.ok) throw new Error(`${path} ${res.status}`);
      return res.json();
    })
    .then((data) => {
      const valid = path.endsWith('/shapes.json') ? data?.shapes : data?.features?.length;
      if (!valid) throw new Error(`Invalid quiz data: ${path}`);
      if (path === WORLD) {
        for (const { geometry } of data.features) {
          const { type, coordinates } = geometry;
          geometry.coordinates = type === 'Polygon' ? coordinates.map(decodeRing) : coordinates.map(poly => poly.map(decodeRing));
        }
      }
      entry.data = data;
      return data;
    })
    .catch((err) => {
      files.delete(path);
      throw err;
    })
    .finally(() => clearTimeout(timeout));
  files.set(path, entry);
  return entry.promise;
}

// The globe and question pool both accept the same parsed GeoJSON.
// The kit reads silhouettes by URL, so share one local URL for that file.
let silhouettes;
export async function loadQuizBoard(mode, region) {
  const spec = quizOf(mode);
  if (!spec || spec.input === 'choice') return {};
  const board = spec.pool === 'board';
  const path = board ? `/modes/states/${region.toLowerCase()}.json` : WORLD;
  const [data, shapes] = await Promise.all([loadShapes(path), spec.pool === 'shapes' && loadShapes()]);
  if (shapes && !silhouettes) {
    silhouettes = URL.createObjectURL(new Blob([JSON.stringify(shapes)], { type: 'application/json' }));
  }
  return {
    countriesUrl: countriesUrlFor(mode, data),
    boardUrl: () => data,
    shapesUrl: shapes ? silhouettes : undefined,
  };
}

// Synchronous reads for render: null until loadShapes(path) has resolved.
export function shapeFor(code, path = COUNTRIES) {
  return files.get(path)?.data?.shapes?.[code] ?? null;
}
export function shapesData(path = COUNTRIES) {
  return files.get(path)?.data ?? null;
}
