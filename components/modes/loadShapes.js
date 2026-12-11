// public/modes/shapes.json (built by scripts/modes/buildShapes.mjs): one SVG
// path per country for the Shapes quiz. Fetched once per page, like
// utils/loadBorders.js does for the polygons. Another file of the same
// schema (the States outlines, public/modes/states/shapes.json) is passed
// by its path and cached on its own.

import { asset } from '../../lib/basePath';

const COUNTRIES = '/modes/shapes.json';
// path -> { promise, data }
const files = new Map();

export function loadShapes(path = COUNTRIES) {
  const hit = files.get(path);
  if (hit?.data) return Promise.resolve(hit.data);
  if (hit) return hit.promise;
  const entry = { data: null, promise: null };
  entry.promise = fetch(asset(path))
    .then((res) => {
      if (!res.ok) throw new Error(`${path} ${res.status}`);
      return res.json();
    })
    .then((data) => {
      entry.data = data;
      return data;
    })
    .catch((err) => {
      files.delete(path);
      throw err;
    });
  files.set(path, entry);
  return entry.promise;
}

// Synchronous reads for render: null until loadShapes(path) has resolved.
export function shapeFor(code, path = COUNTRIES) {
  return files.get(path)?.data?.shapes?.[code] ?? null;
}
export function shapesData(path = COUNTRIES) {
  return files.get(path)?.data ?? null;
}
