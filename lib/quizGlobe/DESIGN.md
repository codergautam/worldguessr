# Quiz globe engine (lib/quizGlobe)

A drop-in replacement for the `maplibre-gl` module as the quiz kit
(`@mapfinder/quiz-kit`) sees it. The goal is the stock globe's look, motion and
effects exactly, at a steady 60 fps on phones and low-end Chromebooks.

## Principle

Keep MapLibre's `Map`, so camera, transform, gesture handlers, inertia,
easeTo/flyTo, Marker, events, attribution and the kit's private hooks
(`_camera.transform`, `_handlers._changes`, `touchZoomRotate._tapDragZoom`,
`isLocationOccluded`) stay MapLibre's own code. Motion feel is identical by
construction. **Never reimplement camera or gesture maths.**

Only drawing changes. The heavy sources are **owned**: the bridge keeps them
out of MapLibre's style, so they get no worker tiling, no tile reloads on wrap
change, and no buffer re-uploads on feature-state changes. Each layer that reads
an owned source becomes a MapLibre **custom layer with the same id at the same
position in the layer order**. The engine draws it with its own GL code,
projecting through MapLibre's own globe projection
(`options.shaderData.vertexShaderPrelude` + `define`, and
`options.getProjectionData({tileID})` / `defaultProjectionData`). The
globe-to-mercator transition and the clipping plane then match exactly. Every
other layer (symbols, circles, fill-extrusion, small effect lines) stays native
MapLibre and keeps exact parity.

Owned sources (initial set):
- `satellite` (raster; tiles may be a `quizsatN://` protocol registered by the
  kit with `addProtocol`, which returns 512px grouped tiles; honour it)
- `countries` (geojson, `promoteId: "code"`, feature-state driven), `borders`,
  `context` (geojson URLs or inline data, read once)
- `answer`, `micro` (geojson, set by `setData`)

## Files and owners

| File | Owner | Purpose |
|---|---|---|
| `index.js` | bridge | `export *` from the real maplibre-gl, plus `Map` (subclass) |
| `bridge.js` | bridge | style interception, owned sources/layers, API overrides |
| `style.js` | bridge | expression + paint/layout evaluation, transitions, feature state |
| `query.js` | bridge | `queryRenderedFeatures` / hit tests for owned layers (CPU) |
| `render/vector.js` | vector renderer | fill + line custom layers |
| `render/tess.js`, `render/tessWorker.js` | vector renderer | geojson to globe meshes off the main thread |
| `render/raster.js`, `render/tiles.js` | raster renderer | satellite custom layer, tile pyramid |
| `render/gl.js` | vector renderer (raster may add) | program/buffer helpers, shared |
| `test/` harness lives in `test/quizGlobe/` | harness | parity + perf harness (Playwright) |

The real module is imported inside `lib/quizGlobe` as
`maplibre-gl/dist/maplibre-gl.js` (or whichever specifier avoids the alias).
Builds alias `maplibre-gl` to `lib/quizGlobe/index.js` for every importer
outside `lib/quizGlobe` only when `QUIZ_GLOBE=wg` is set, in `embed/build.mjs`
and later `next.config.js`.

## Bridge ↔ renderer contract

The bridge creates, per owned layer, a `RenderLayer` and passes it to the
renderer factory for its type: `createVectorLayer(rl)` (fill/line) or
`createRasterLayer(rl)` (raster). Each returns an object implementing
MapLibre's `CustomLayerInterface` (`id`, `type: 'custom'`,
`renderingMode: '2d'`, `onAdd`, `prerender?`, `render`, `onRemove`). The
bridge inserts it into the style with `map.addLayer(custom, beforeId)`.

```js
RenderLayer = {
  id, type,                        // 'fill' | 'line' | 'raster'
  source,                          // OwnedSource (below)
  map,                             // the Map
  visible(),                       // layout visibility && minzoom/maxzoom at current zoom
  // Uniform (layer-wide) paint values evaluated for the current zoom and time,
  // including running transitions, e.g. {'fill-color':[r,g,b,a] premultiplied? NO:
  // straight 0..1 floats], 'fill-opacity':1, 'fill-layer-opacity'?...}.
  paint(),
  // Data-driven paint: true if a property depends on feature props/state.
  dataDriven: Set<propertyName>,
  // Per-feature evaluated values for data-driven props, packed for a texture:
  // Float32Array RGBA per feature index (colour * opacity rules applied as
  // MapLibre does), plus a mask (filter result, 0/1). Changes bump `version`.
  featureValues(): {version, color: Float32Array, width?: Float32Array, opacity?: Float32Array, mask: Uint8Array},
  requestRepaint(),                // map.triggerRepaint()
}

OwnedSource = {
  id, kind,                        // 'geojson' | 'raster'
  // geojson:
  features(): Array<{index, id, properties, geometry}>,  // stable indices until version changes
  version,                         // bumps on setData / load
  on('data', fn),
  loaded,                          // true once data parsed
  // raster:
  tiles: [urlTemplate], tileSize, minzoom, maxzoom, scheme,
}
```

Paint semantics follow the MapLibre style spec exactly, evaluated with
`@maplibre/maplibre-gl-style-spec` (`createExpression`,
`createPropertyExpression`, `isExpression`, `latest`). Transitions follow
MapLibre: `*-transition` {duration, delay}, interpolation with MapLibre's
`easeCubicInOut` from the previous evaluated value. Feature-state changes do
not transition, matching MapLibre. `fill-color`/`line-color` blending is premultiplied
alpha like MapLibre. Line width is in CSS px × pixelRatio, with round join/cap
when the layout asks for them. `line-opacity`, `fill-opacity` and the kit's
`fill-layer-opacity` (if MapLibre 6.16 supports it, match it; otherwise treat
it as a layer-wide multiplier) apply.

## Rules

- 60 fps target on iPhone 16e and low-end Chromebooks. No reduction in
  resolution, imagery level, border detail or visual fidelity versus stock.
- Pixel parity target: screenshots of stock vs engine at the same camera
  differ only by antialiasing noise.
- Main thread work per frame during motion: only uniform updates and draws. No
  geometry rebuild, no buffer re-upload, no per-feature loops on camera change.
- Feature-state changes update a small texture (one texel per feature), never
  vertex buffers.
- No to-dos, measurements or history in code comments (see AGENTS.md).
