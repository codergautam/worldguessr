// Stands in for the `maplibre-gl` module (builds alias it here when
// QUIZ_GLOBE=wg). Everything is MapLibre's own export except Map, which
// installs the bridge, and AttributionControl, which also credits the sources
// the bridge keeps out of MapLibre's style. The real module is imported by its
// dist path, which the alias (an exact match on "maplibre-gl") never captures.

import { AttributionControl as MapLibreAttributionControl, Map as MapLibreMap } from "maplibre-gl/dist/maplibre-gl.mjs";
import { bridgeMapClass } from "./bridge.js";
import { createVectorLayer } from "./render/vector.js";
import { createRasterLayer } from "./render/raster.js";

export * from "maplibre-gl/dist/maplibre-gl.mjs";

const BridgedMap = bridgeMapClass(MapLibreMap, { createVectorLayer, createRasterLayer });

export class AttributionControl extends MapLibreAttributionControl {
  _updateAttributions() {
    const extra = this._map?._qg?.attributions();
    if (!extra?.length) return super._updateAttributions();
    const saved = this.options.customAttribution;
    const base = saved === undefined ? [] : Array.isArray(saved) ? saved : [saved];
    this.options.customAttribution = [...base, ...extra];
    try {
      super._updateAttributions();
    } finally {
      this.options.customAttribution = saved;
    }
  }
}

export { BridgedMap as Map, BridgedMap as MapLibreMap };
