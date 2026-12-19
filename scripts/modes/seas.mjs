// Sea features for the quiz globe (buildGlobeCountries.mjs).
//
// The satellite base map draws the oceans in a clean blue, but it draws a few
// closed-in seas from the raw photo, and there the water is dark green or
// black. On the globe that looks like a country nobody has found yet. Each sea
// named here goes into countries.json as a feature with `sea: true` and no
// code, and the globe tints it to match the sea next to it. No code means the
// scorers ignore it (buildCountryIndex skips features without one).
//
// Source: Natural Earth 1:10m marine areas (public domain).

// Only seas that the base map draws dark. The Caspian Sea is blue already.
export const SEAS = ['Sea of Azov', 'Sea of Marmara'];

const round = (n) => Math.round(n * 1000) / 1000;

export function seaFeatures(marine) {
  return SEAS.map((name) => {
    const f = marine.features.find((m) => m.properties?.name === name);
    if (!f) throw new Error(`Natural Earth marine areas have no "${name}"`);
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    // Outer rings only: an island in a sea belongs to a country's own shape.
    const rings = polys.map((poly) => poly[0].map(([x, y]) => [round(x), round(y)]));
    return {
      type: 'Feature',
      properties: { code: null, name, sea: true },
      geometry: rings.length === 1 ? { type: 'Polygon', coordinates: [rings[0]] } : { type: 'MultiPolygon', coordinates: rings.map((r) => [r]) },
    };
  });
}
