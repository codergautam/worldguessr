# Contract notes

## 2026-12-16, bridge: RenderLayer and OwnedSource as implemented

Factories: `index.js` imports `createVectorLayer` from `./render/vector.js`
(fill and line) and `createRasterLayer` from `./render/raster.js` (raster),
both named exports taking one `RenderLayer` and returning a
`CustomLayerInterface`-like object (`renderingMode`, `onAdd?`, `prerender?`,
`render`, `onRemove?`; `id`/`type` are set by the bridge). The bridge wraps it:
the wrapper's `prerender` first brings the layer's style up to date for this
frame (zoom, transitions, feature values), then calls yours only if
`rl.visible()`. `render` is likewise skipped while hidden. So inside your
`prerender`/`render`, `rl.paint()` and `rl.featureValues()` are current.

```js
RenderLayer = {
  id, type,            // 'fill' | 'line' | 'raster'
  map,                 // the bridged Map (MapLibre's Map subclass)
  source,              // OwnedSource (getter; may be replaced by remove/addSource)
  spec,                // getter: the layer serialized like StyleLayer.serialize()
  visible(),           // layout visibility and minzoom/maxzoom at the current zoom
  paint(),             // object, same identity until something changes. Keys are
                       // every paint property of the type, evaluated for this frame
                       // (zoom + running transitions, MapLibre's easeCubicInOut):
                       //   colours: [r, g, b, a] STRAIGHT floats 0..1 (not premultiplied;
                       //            MapLibre's shaders use premultiplied, so multiply rgb by a)
                       //   numbers: number; arrays (fill-translate, line-dasharray): array
                       //   enums: string
                       // A data-driven property whose value currently depends on the
                       // feature reads null here; take it from featureValues().
                       // 'fill-layer-opacity' / 'line-layer-opacity' (MapLibre 6.16
                       // properties, data-constant, transitionable) are included.
                       // An unset 'fill-outline-color' equals 'fill-color' (as MapLibre).
                       // raster: 'raster-opacity', 'raster-fade-duration', etc.
  layout(),            // {visibility, 'line-join', 'line-cap', 'line-miter-limit', ...}
                       // constant values (null if data-driven)
  dataDriven,          // getter: Set of paint property names currently per-feature
  featureValues(),     // geojson layers only (null for raster):
                       // {
                       //   version,       // bumps only when some value or the mask changed
                       //   count,         // number of features (= source.features().length)
                       //   values,        // {propName: Float32Array} for each name in dataDriven;
                       //                  //   colours 4 floats per feature (straight RGBA),
                       //                  //   numbers 1 float per feature
                       //   color,         // alias: values['fill-color'|'line-color'] or null
                       //   opacity,       // alias: values['fill-opacity'|'line-opacity'] or null
                       //   width,         // alias: values['line-width'] or null
                       //   mask,          // Uint8Array(count): 1 = passes the layer filter
                       //   dirty,         // [lo, hi) feature range changed since the previous
                       //                  //   featureValues() call, or null. Call it once per
                       //                  //   frame and upload only that row range.
                       // }
                       // Arrays keep their identity until `count` or the set of
                       // data-driven properties changes (then dirty = [0, count]).
  hasTransition(),
  requestRepaint(),    // map.triggerRepaint()
}
```

Use `null` arrays as "take the uniform from paint()". Feature-state changes
re-evaluate only the features with that id and only state-dependent
properties; the arrays change in place and `dirty` covers those indices.

```js
OwnedSource (geojson) = {
  id, kind: 'geojson', type: 'geojson', spec, promoteId,
  maxzoom, tolerance, buffer, // from the spec, MapLibre's defaults (18, 0.375, 128) when unset
  version,             // bumps on every applied setData/load
  loaded,              // false while a URL is being fetched
  features(),          // [{index, id, type /*1 point,2 line,3 polygon*/, properties, geometry}]
                       // raw GeoJSON lng/lat geometry; index stable until version changes
  on('data', fn), off('data', fn),
  stateOf(id),         // current feature state (read-only object)
  // public GeoJSONSource API the kit sees through map.getSource(id):
  setData(data), getData() /*Promise*/, serialize(),
}

OwnedSource (raster) = {
  id, kind: 'raster', type: 'raster', spec,
  tiles: [urlTemplate], tileSize /*default 512*/, minzoom, maxzoom, scheme, bounds, attribution,
  version, on('data', fn), off(...),
  loaded,              // getter
  setTilesLoaded(bool),// the raster renderer reports whether the tiles the current
                       // view needs are in. The map's 'load' and 'idle' wait while
                       // it is false (stock waits for satellite tiles the same way).
                       // Defaults to true, so a renderer that never reports does not block.
}
```

Tile URLs may use a protocol the kit registers with `addProtocol`
(`quizsatN://`); its loader is `config.REGISTERED_PROTOCOLS[scheme]` from
`maplibre-gl/dist/maplibre-gl.mjs` (call it as MapLibre does:
`fn({url, type: 'image'}, abortController)` resolving `{data}` where data is an
ImageBitmap/HTMLImageElement or ArrayBuffer).

Layer order: each owned layer is a custom layer with the layer's own id,
inserted before the first native layer that followed it in the style, so
`before` ids naming owned layers work both ways.

## 2026-12-16, harness: what test/quizGlobe expects (see test/quizGlobe/README.md)

- Builds: `node test/quizGlobe/build.mjs` runs the real `embed/build.mjs quiz`
  twice (env `QUIZ_GLOBE` unset, then `QUIZ_GLOBE=wg`) with an fs redirect, so
  output lands in `test/quizGlobe/out/<variant>/` and
  `mobile/src/generated/quizEmbedHtml.ts` is never written. Nothing else in
  `embed/build.mjs` is needed from the harness.
- Settling: before every matched-camera screenshot the harness pumps frames
  until, for 30 frames in a row, `map.isStyleLoaded() && !map.isMoving() &&
  map.areTilesLoaded() && map.loaded()`. Please make `areTilesLoaded()` and
  `loaded()` also wait for owned raster tiles in view (what `setTilesLoaded`
  reports), otherwise engine shots may be taken with tiles still in flight.
- Time: the harness replaces `performance.now`, `Date.now`,
  `requestAnimationFrame`, `setTimeout` and `setInterval` on the page's main
  thread with a virtual clock it advances itself (frames of 16.67 ms). Engine
  code must take time only from those (or from MapLibre's `browser.now()`),
  never from `document.timeline`, `event.timeStamp` or a worker's clock, for
  anything that changes what a frame draws. `Math.random` is seeded.
- Repaint: frames only run when something called `requestAnimationFrame`
  (MapLibre's `triggerRepaint`). A tile or tessellation result arriving from a
  worker must call `map.triggerRepaint()` so the next frame draws it.
- The map object is read from `window.__mfQuizMap` (pages are served from
  http://localhost). Camera reads: `getCenter/getZoom/getBearing/getPitch`,
  `project`, `transform.isLocationOccluded`.

## 2026-12-16, raster renderer: what render/raster.js needs and provides

- `createRasterLayer(rl, options?)` (options: `uploadsPerFrame`, default 2)
  returns a custom layer with `onAdd`, `prerender`, `render`, `onRemove` and
  `loaded()` (true when every tile in view is uploaded). No additions to
  `render/gl.js`; raster.js and tiles.js import only
  `maplibre-gl/dist/maplibre-gl.mjs` (`config`, `now`).
- It calls `rl.source.setTilesLoaded(bool)` at the end of every `prerender`,
  and `true` on a frame where the layer is hidden and on `onRemove`.
- It reads `rl.source.tiles`, `tileSize`, `minzoom`, `maxzoom`, `scheme`.
  A different `rl.source` object or a bumped `rl.source.version` drops every
  tile and texture and starts over (as MapLibre does when a source is re-added).
- From `rl.paint()`: `raster-opacity`, `raster-fade-duration` (a change made with
  setPaintProperty must show in `paint()` on the next frame; the kit sets it to
  0 during pans), `raster-brightness-min/max`, `raster-saturation`,
  `raster-contrast`, `raster-hue-rotate`, `raster-resampling`.
- Overlap between parent and child tiles is resolved with depth inside this
  layer's own depth band (MapLibre's sublayer formula for the layer's index in
  `map.style._order`), not with the stencil buffer. It must stay below any
  3D layer, as the satellite layer is in the kit's style.
- Tiles are keyed by canonical z/x/y on the globe, so a wrap change never
  reloads. Tile `expires` headers are not honoured (no reload on expiry).

## 2026-12-16, bridge: status for the renderers

- The shape above is final as implemented in `bridge.js`/`style.js`.
- Raster: `render/raster.js` does not call `rl.source.setTilesLoaded()` yet.
  Until it does, the map's `load` fires as soon as the owned geojson is parsed
  (frame ~5 in the harness) instead of after the first satellite tiles (stock:
  frames ~30 to ~140), and `areTilesLoaded()` cannot wait for imagery.
- `@maplibre/maplibre-gl-style-spec` is only a dependency of maplibre-gl.
  `embed/build.mjs` and `next.config.js` resolve it from there when
  `QUIZ_GLOBE=wg`; a vitest suite that imports `style.js`/`bridge.js` must
  `vi.mock("@maplibre/maplibre-gl-style-spec", ...)` to that file (see
  `test/quizGlobeStyle.test.js`).

## 2026-12-16, vector renderer: what render/vector.js reads and provides

- `createVectorLayer(rl)` returns `{id, type: "custom", renderingMode: "2d",
  onAdd, render, onRemove}` plus `stats` ({want, lod, draws}) and `uploads`
  ({bytes, calls}: feature-texture bytes sent since creation). No `prerender`.
  All GL work happens in `render`; `render/gl.js` exports `getProgram`,
  `createBuffer`, `createVertexArray`, `setProjectionUniforms` (unchanged API).
- Source: `rl.source.features()`, `version`, `loaded`, `maxzoom`, `tolerance`,
  `buffer` (MapLibre defaults 18 / 0.375 / 128 when undefined). A new
  `version` (or a different source object) re-tessellates in the worker; the
  old meshes keep drawing until the new ones are ready, then
  `rl.requestRepaint()` is called.
- `rl.layout()`: `line-join`, `line-cap`, `line-miter-limit`,
  `line-round-limit` (null falls back to MapLibre's defaults). A change
  re-tessellates, as in stock.
- `rl.paint()`: `fill-color`, `fill-opacity`, `fill-antialias`,
  `fill-layer-opacity`; `line-color`, `line-opacity`, `line-width`,
  `line-blur`, `line-dasharray`, `line-floorwidth` (optional; falls back to
  `line-width`), `line-layer-opacity`. Colours straight RGBA, premultiplied
  here. Not drawn: `fill-outline-color` other than `fill-color`,
  `fill-translate`, `fill-pattern`, `line-gap-width`, `line-offset`,
  `line-translate`, `line-pattern`, `line-gradient` (the kit's style uses
  none of these).
- Layer opacity (`*-layer-opacity` between 0 and 1) multiplies the opacity.
  Stock draws such a layer offscreen and composites it, so where a layer
  overlaps itself (a fill's antialiasing outline over its edge, line joins)
  the result is slightly brighter here while it fades.
- `rl.featureValues()` is called once per frame; it uses `values[prop]` (or
  the `color`/`opacity`/`width` aliases), `mask`, `count`, `version`. When the
  version changes it compares the packed values with the previous upload and
  sends only the changed features (`texSubImage2D`, 32 bytes per feature);
  `dirty` is not needed.
- Fill meshes are built for the whole world per tile zoom, up to the
  source's maxzoom. A fill source with large polygons and maxzoom above 8
  makes very large meshes (the world countries at maxzoom 18 need ~320 MB
  and ~23 s at tile zoom 11). The kit's fill sources use maxzoom 6; keep it
  so for owned fill sources.

## 2026-12-16, harness: first stock vs engine finding (map "load" timing)

On the virtual clock (same page, same synthetic tiles, seeded rounds) the
engine build fires the map's `load` at frame 7 (1.13 s) where stock fires it at
frame 110 (2.85 s): stock's `load` waits for the satellite tiles in view, the
engine's does not yet. The kit computes its opening camera at `load` (it
frames the round around the prompt card as laid out then), so the opening
`easeTo` goes to (-7.96, 48.00) in the engine build and (-3.58, 46.05) in
stock, the same round. Wiring the raster renderer's `setTilesLoaded` into
`load` should close this; `node test/quizGlobe/visual.mjs --only home` checks
it (camera delta is in the output line).

## 2026-12-16, render reviewer: vector mesh readiness in loaded()

The vector renderer builds a mesh per tile zoom off the main thread (the
countries' z6 line mesh takes ~0.3–1.5 s). Until it lands the layer draws a
coarser zoom, as stock draws a parent tile while a child's buckets parse. Stock
counts a tile whose buckets are still parsing as not loaded, so `map.loaded()`,
`areTilesLoaded()`, `load` and `idle` wait for it; the bridge's `loaded()` and
`tilesLoaded()` only check `source.loaded`, so they report ready while a
coarse border mesh is on screen. The harness's greece-z7 shot caught it
(6.9% of pixels >8, borders at lod 2 while z6 was wanted; z6 arrived 310 ms
after settle).

The vector layer object (what `createVectorLayer(rl)` returns) now has
`loaded()`: true when the layer is hidden, has no mesh set yet, or has the
mesh for the zoom its last frame wanted. Asked of the bridge: in `loaded()`
and `tilesLoaded()`, also require `layer.inner.loaded?.() !== false` for every
owned layer. The layer calls `rl.requestRepaint()` when a build lands, so a
render follows and 'idle' can fire.

The bridge does not handle `webglcontextrestored`: MapLibre removes custom
layers on context loss (onRemove runs; the renderer's program, line-atlas
and mesh caches are dropped), so owned layers have to be re-added after a
restore, as the bridge adds them at style load.

## 2026-12-16, harness: settle signal for vector detail

`visual.mjs` (stock vs engine, Greece z7 after `jumpTo` and settle) caught
the engine drawing coarse country borders (7 % of canvas pixels differ, the
straight-segment outlines of a lower detail level) while
`map.areTilesLoaded() && map.loaded()` already reported true for 30 frames.
(An earlier engine build matched there at 0.05 %; this one does so
reproducibly, twice.) Please make `areTilesLoaded()` (and
`loaded()`) false while the vector renderer still owes the current view a
finer tessellation, as stock's geojson tiles do; the harness waits on it.

## 2026-12-16, render reviewer: raster upload budget covers only tiles out of view

`uploadsPerFrame` (default 2) now bounds only uploads of decoded tiles that
nothing in view wants (cache fills). Every decoded tile in view is uploaded
in the next `prerender`, as stock uploads a raster tile as soon as it
arrives. With the budget on in-view tiles the cross-fade after a jump ran
exactly one frame behind stock (stock frame k = engine frame k+1, up to
9.3% of pixels >8 between them).
