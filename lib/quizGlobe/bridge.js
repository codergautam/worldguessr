// The bridge between the quiz kit and MapLibre's Map. Heavy sources are
// "owned": they never enter MapLibre's style, so they get no worker tiling,
// no tile reloads and no buffer re-uploads. Each layer that reads an owned
// source becomes a MapLibre custom layer with the same id at the same place in
// the layer order, drawn by a renderer from render/. Every Map method the kit
// uses on those ids is answered here the way MapLibre answers it for a real
// source or layer, so the kit cannot tell the difference.

import { ErrorEvent, MapSourceDataEvent, config, now } from "maplibre-gl/dist/maplibre-gl.mjs";
import { FeatureValues, LayerStyle, deepEqual, geometryTypeCode, validationErrors } from "./style.js";
import { HitIndex, mercatorX, mercatorY } from "./query.js";

export const OWNED_SOURCES = new Set(["satellite", "countries", "borders", "context", "answer", "micro"]);

const VECTOR_TYPES = new Set(["fill", "line"]);
const EMPTY_STATE = Object.freeze({});

export function isOwnable(id, spec) {
  if (!OWNED_SOURCES.has(id) || !spec || typeof spec !== "object") return false;
  if (spec.type === "geojson") return !spec.cluster;
  if (spec.type === "raster") return Array.isArray(spec.tiles) && spec.tiles.length > 0;
  return false;
}

const wrapLng = (lng) => ((((lng + 180) % 360) + 360) % 360) - 180;

class Emitter {
  constructor() {
    this._listeners = {};
  }

  on(type, fn) {
    (this._listeners[type] ||= []).push(fn);
    return this;
  }

  off(type, fn) {
    const list = this._listeners[type];
    if (list) this._listeners[type] = list.filter((f) => f !== fn);
    return this;
  }

  _emit(type, data) {
    for (const fn of this._listeners[type] || []) fn(data);
  }
}

function toFeatures(data) {
  if (!data || typeof data !== "object") return [];
  if (data.type === "FeatureCollection") return data.features || [];
  if (data.type === "Feature") return [data];
  if (data.type) return [{ type: "Feature", properties: {}, geometry: data }];
  return [];
}

// An owned GeoJSON source. Also the object getSource() returns for it, so it
// carries the public GeoJSONSource methods the kit may call.
export class OwnedGeoJSONSource extends Emitter {
  constructor(bridge, id, spec) {
    super();
    this._bridge = bridge;
    this.id = id;
    this.kind = "geojson";
    this.type = "geojson";
    this.spec = { ...spec };
    this.promoteId = spec.promoteId;
    this.attribution = spec.attribution;
    // GeoJSONSource's tiling options, with MapLibre's defaults.
    this.maxzoom = spec.maxzoom ?? 18;
    this.tolerance = spec.tolerance ?? 0.375;
    this.buffer = spec.buffer ?? 128;
    this.version = 0;
    this.loaded = false;
    this._features = [];
    this._idIndex = new Map();
    this._states = new Map();
    this._data = undefined;
    this._token = 0;
    this._hitIndex = null;
    this._hitVersion = -1;
    this._abort = null;
    this.setData(spec.data);
  }

  features() {
    return this._features;
  }

  _idOf(feature, index) {
    const p = this.promoteId;
    if (p) {
      const name = typeof p === "string" ? p : p._geojsonTileLayer;
      let id = feature.properties ? feature.properties[name] : undefined;
      if (typeof id === "boolean") id = Number(id);
      return id;
    }
    if (this.spec.generateId) return index || 0;
    if ("id" in feature) {
      if (typeof feature.id === "string") return isNaN(feature.id) ? undefined : parseInt(feature.id, 10);
      if (typeof feature.id === "number" && !isNaN(feature.id)) return feature.id;
    }
    return undefined;
  }

  _apply(data) {
    const raw = toFeatures(data);
    const filter = this.spec.filter ? this._bridge.sourceFilter(this.spec.filter) : null;
    const features = [];
    const idIndex = new Map();
    for (let i = 0; i < raw.length; i++) {
      const f = raw[i];
      if (!f || !f.geometry) continue;
      const item = {
        index: features.length,
        id: undefined,
        type: geometryTypeCode(f.geometry.type),
        properties: f.properties || {},
        geometry: f.geometry,
      };
      item.id = this._idOf(f, i);
      if (filter && !filter.filter({ zoom: 0 }, item)) continue;
      item.index = features.length;
      features.push(item);
      if (item.id !== undefined && item.id !== null) {
        const key = String(item.id);
        const list = idIndex.get(key);
        if (list) list.push(item.index);
        else idIndex.set(key, [item.index]);
      }
    }
    this._data = data;
    this._features = features;
    this._idIndex = idIndex;
    this.version++;
    this.loaded = true;
    this._emit("data", { source: this, version: this.version });
    this._bridge.sourceChanged(this, "content");
  }

  // GeoJSONSource.setData: a URL is fetched, an object applies at once.
  setData(data) {
    const token = ++this._token;
    this.spec.data = data;
    this._abort?.abort();
    this._abort = null;
    if (typeof data === "string") {
      this.loaded = false;
      const controller = new AbortController();
      this._abort = controller;
      this._bridge.fetchJSON(data, controller).then((json) => {
        if (token !== this._token) return;
        this._abort = null;
        this._apply(json);
      }, (err) => {
        if (token !== this._token || controller.signal.aborted) return;
        this._abort = null;
        this.loaded = true;
        this._bridge.error(err);
        this._bridge.sourceChanged(this, "content");
      });
    } else {
      this._apply(data);
    }
    return this;
  }

  async getData() {
    if (!this.loaded) {
      await new Promise((resolve) => {
        const done = () => {
          this.off("data", done);
          resolve();
        };
        this.on("data", done);
      });
    }
    return this._data;
  }

  serialize() {
    return { ...this.spec, type: "geojson", data: this._data ?? this.spec.data };
  }

  isLoaded() {
    return this.loaded;
  }

  // The hit index of the current data, complete unless `partial` is set.
  hitIndex(partial) {
    if (this._hitVersion !== this.version) {
      this._hitIndex = new HitIndex(this._features);
      this._hitVersion = this.version;
    }
    return partial ? this._hitIndex : this._hitIndex.finish();
  }

  indicesOf(id) {
    if (id === undefined || id === null) return undefined;
    return this._idIndex.get(String(id));
  }

  stateOf(id) {
    if (id === undefined || id === null) return EMPTY_STATE;
    return this._states.get(String(id)) || EMPTY_STATE;
  }

  getState(id) {
    return { ...this.stateOf(id) };
  }

  // Returns true when a value changed.
  setState(id, state) {
    const key = String(id);
    const prev = this._states.get(key);
    let changed = !prev;
    const next = prev ? { ...prev } : {};
    for (const k in state) {
      if (!(k in next) || !deepEqual(next[k], state[k])) changed = true;
      next[k] = state[k];
    }
    if (changed) this._states.set(key, next);
    return changed;
  }

  // id undefined: every feature's state. key undefined: all of one feature's.
  removeState(id, key) {
    if (id === undefined) {
      const had = this._states.size > 0;
      this._states.clear();
      return had;
    }
    const k = String(id);
    const prev = this._states.get(k);
    if (!prev) return false;
    if (key === undefined) {
      this._states.delete(k);
      return true;
    }
    if (!(key in prev)) return false;
    const next = { ...prev };
    delete next[key];
    this._states.set(k, next);
    return true;
  }

  _destroy() {
    this._token++;
    this._abort?.abort();
  }
}

// An owned raster source: the renderer reads its tiles and reports whether
// the tiles it needs for the current view are in (setTilesLoaded).
export class OwnedRasterSource extends Emitter {
  constructor(bridge, id, spec) {
    super();
    this._bridge = bridge;
    this.id = id;
    this.kind = "raster";
    this.type = "raster";
    this.spec = { ...spec };
    this.tiles = spec.tiles.slice();
    this.tileSize = spec.tileSize ?? 512;
    this.minzoom = spec.minzoom ?? 0;
    this.maxzoom = spec.maxzoom ?? 22;
    this.scheme = spec.scheme ?? "xyz";
    this.bounds = spec.bounds;
    this.attribution = spec.attribution;
    this.version = 1;
    this._tilesLoaded = true;
  }

  get loaded() {
    return this._tilesLoaded;
  }

  setTilesLoaded(loaded) {
    const was = this._tilesLoaded;
    this._tilesLoaded = !!loaded;
    if (!was && this._tilesLoaded) this._bridge.repaint();
  }

  setTiles(tiles) {
    this.tiles = tiles.slice();
    this.spec.tiles = this.tiles;
    this.version++;
    this._emit("data", { source: this, version: this.version });
    this._bridge.sourceChanged(this, "content");
    return this;
  }

  serialize() {
    return { ...this.spec, type: "raster", tiles: this.tiles };
  }

  isLoaded() {
    return this.loaded;
  }

  _destroy() {}
}

function stubLayer(rl) {
  return { id: rl.id, type: "custom", renderingMode: "2d", render() {} };
}

// One owned layer: its style, its packed feature values, the RenderLayer the
// renderer reads and the custom layer that stands in its place.
class OwnedLayer {
  constructor(bridge, spec, source) {
    this.bridge = bridge;
    this.map = bridge.map;
    this.spec = spec;
    this.source = source;
    this.style = new LayerStyle(spec, { globalState: bridge.globalState() });
    this.values = source.kind === "geojson" ? new FeatureValues(this.style, source) : null;
    this._paint = {};
    this._layout = {};
    this._revision = -1;
    this.rl = this._renderLayer();
    const factories = bridge.factories;
    const make = spec.type === "raster" ? factories.createRasterLayer : factories.createVectorLayer;
    this.inner = (make || stubLayer)(this.rl);
    this.custom = this._custom();
  }

  _renderLayer() {
    const layer = this;
    const map = this.map;
    return {
      id: this.spec.id,
      type: this.spec.type,
      map,
      get source() {
        return layer.source;
      },
      get spec() {
        return layer.serialize();
      },
      visible: () => !layer.style.isHidden(map._camera.transform.zoom),
      paint: () => layer._paint,
      layout: () => layer._layout,
      get dataDriven() {
        return layer.values ? layer.values.dataDriven : new Set();
      },
      featureValues: () => layer.featureValues(),
      hasTransition: () => layer.style.hasTransition(),
      requestRepaint: () => map.triggerRepaint(),
    };
  }

  featureValues() {
    const v = this.values;
    if (!v) return null;
    v.sync();
    const values = v.values;
    const colorName = this.spec.type === "fill" ? "fill-color" : "line-color";
    const opacityName = this.spec.type === "fill" ? "fill-opacity" : "line-opacity";
    return {
      version: v.version,
      count: v.count,
      values,
      color: values[colorName] || null,
      opacity: values[opacityName] || null,
      width: values["line-width"] || null,
      mask: v.mask,
      dirty: v.take(),
    };
  }

  // Runs at the start of this layer's offscreen pass, once per frame.
  update() {
    const map = this.map;
    const style = this.style;
    style.update(map._camera.transform.zoom, this.bridge.frameNow(), map.style.getTransition());
    if (style.revision !== this._revision) {
      this._revision = style.revision;
      this._paint = style.uniformPaint();
      this._layout = style.uniformLayout();
    }
    if (this.values) this.values.sync();
    // As MapLibre does for its own layers: a running transition keeps the
    // style dirty, which draws the next frame and holds back "idle".
    if (style.hasTransition()) map._styleDirty = true;
  }

  _custom() {
    const layer = this;
    const inner = this.inner;
    return {
      id: this.spec.id,
      type: "custom",
      renderingMode: inner.renderingMode || "2d",
      onAdd(map, gl) {
        inner.onAdd?.(map, gl);
      },
      prerender(gl, options) {
        layer.update();
        if (!layer.rl.visible()) return;
        inner.prerender?.(gl, options);
      },
      render(gl, options) {
        if (!layer.rl.visible()) return;
        inner.render(gl, options);
      },
      onRemove(map, gl) {
        inner.onRemove?.(map, gl);
      },
    };
  }

  serialize() {
    return this.style.serialize();
  }
}

// Splits a style object into what MapLibre gets and what the bridge owns.
// Each owned layer remembers the first native layer above it, so it can be
// put back at the same place once the style has loaded.
export function splitStyle(style) {
  if (!style || typeof style !== "object" || !style.sources) return { style, sources: [], layers: [] };
  const owned = new Set();
  const nativeSources = {};
  const sources = [];
  for (const [id, spec] of Object.entries(style.sources)) {
    if (isOwnable(id, spec)) {
      owned.add(id);
      sources.push({ id, spec });
    } else {
      nativeSources[id] = spec;
    }
  }
  if (!owned.size) return { style, sources: [], layers: [] };
  const all = style.layers || [];
  const nativeLayers = [];
  const layers = [];
  for (let i = 0; i < all.length; i++) {
    const layer = all[i];
    if (typeof layer.source === "string" && owned.has(layer.source)) {
      let before;
      for (let j = i + 1; j < all.length; j++) {
        if (!(typeof all[j].source === "string" && owned.has(all[j].source))) {
          before = all[j].id;
          break;
        }
      }
      layers.push({ spec: layer, before });
    } else {
      nativeLayers.push(layer);
    }
  }
  return { style: { ...style, sources: nativeSources, layers: nativeLayers }, sources, layers };
}

export class Bridge {
  constructor(map, split, factories) {
    this.map = map;
    this.factories = factories;
    this.sources = new Map();
    this.layers = new Map();
    this.styleLoaded = false;
    this._frameNow = undefined;
    for (const { id, spec } of split.sources) this._addSource(id, spec);
    this._pendingLayers = split.layers;
    this._onStyleLoad = () => {
      this.styleLoaded = true;
      const pending = this._pendingLayers;
      this._pendingLayers = [];
      for (const { spec, before } of pending) {
        try {
          this.addLayer(spec, before);
        } catch (e) {
          this.error(e);
        }
      }
    };
    map.on("style.load", this._onStyleLoad);
    // Hit tests come from pointer hover; where a fine pointer can hover, the
    // indices are built in idle slices once the map settles, so the first
    // hover does not stall a frame on the whole build.
    this._hover = typeof matchMedia === "function" && matchMedia("(any-hover: hover) and (any-pointer: fine)").matches;
    this._indexing = false;
    this._onIdle = () => this._prebuildHitIndices();
    if (this._hover) map.on("idle", this._onIdle);
  }

  _prebuildHitIndices() {
    if (this._indexing || this._destroyed) return;
    let pending = null;
    for (const source of this.sources.values()) {
      if (source.kind !== "geojson" || !source.features().length) continue;
      const index = source.hitIndex(true);
      if (!index.ready) {
        pending = { source, index };
        break;
      }
    }
    if (!pending) return;
    this._indexing = true;
    const { source, index } = pending;
    const slice = (timeLeft) => {
      if (this._destroyed || source._hitIndex !== index) {
        this._indexing = false;
        return;
      }
      if (index.step(timeLeft)) {
        this._indexing = false;
        this._prebuildHitIndices();
        return;
      }
      schedule();
    };
    const schedule = () => {
      if (typeof requestIdleCallback === "function") {
        requestIdleCallback((deadline) => slice(() => deadline.timeRemaining()), { timeout: 1000 });
      } else {
        setTimeout(() => {
          const t0 = performance.now();
          slice(() => 4 - (performance.now() - t0));
        }, 0);
      }
    };
    schedule();
  }

  globalState() {
    return this.map.style?._globalState || {};
  }

  frameNow() {
    return this._frameNow ?? now();
  }

  setFrameNow(t) {
    this._frameNow = t;
  }

  error(err) {
    this.map.fire(new ErrorEvent(err instanceof Error ? err : new Error(String(err))));
  }

  repaint() {
    if (this.map.style?._loaded) this.map.triggerRepaint();
  }

  sourceFilter(filter) {
    return new LayerStyle({ id: "_sourcefilter", type: "fill", filter })._featureFilter;
  }

  async fetchJSON(url, controller) {
    const map = this.map;
    const req = (await map._requestManager?.transformRequest?.(url, "Source")) || { url };
    const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(req.url)?.[1];
    const protocol = scheme && config.REGISTERED_PROTOCOLS?.[scheme];
    if (protocol) {
      return (await protocol({ ...req, type: "json" }, controller)).data;
    }
    const resolved = typeof document !== "undefined" ? new URL(req.url, document.baseURI).href : req.url;
    const res = await fetch(resolved, { headers: req.headers, credentials: req.credentials, signal: controller.signal });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${resolved}`);
    return res.json();
  }

  sourceChanged(source, sourceDataType) {
    if (!this.styleLoaded) return;
    this.map.fire(new MapSourceDataEvent("data", {
      dataType: "source",
      sourceDataType,
      sourceId: source.id,
      isSourceLoaded: source.loaded,
      source: source.serialize(),
    }));
    this.repaint();
  }

  _addSource(id, spec) {
    const source = spec.type === "raster" ? new OwnedRasterSource(this, id, spec) : new OwnedGeoJSONSource(this, id, spec);
    this.sources.set(id, source);
    return source;
  }

  ownsSource(id) {
    return this.sources.has(id);
  }

  ownsLayer(id) {
    return this.layers.has(id);
  }

  // Source accessors stay empty until the style has loaded, as MapLibre's do.
  getSource(id) {
    return this.styleLoaded ? this.sources.get(id) : undefined;
  }

  getLayer(id) {
    return this.styleLoaded ? this.layers.get(id)?.style : undefined;
  }

  addSource(id, spec) {
    if (this.sources.has(id)) throw new Error(`Source "${id}" already exists.`);
    const source = this._addSource(id, spec);
    this.map.fire(new MapSourceDataEvent("data", { dataType: "source", sourceDataType: "metadata", sourceId: id, isSourceLoaded: source.loaded, source: source.serialize() }));
  }

  removeSource(id) {
    for (const layer of this.layers.values()) {
      if (layer.source.id === id) {
        this.error(new Error(`Source "${id}" cannot be removed while layer "${layer.spec.id}" is using it.`));
        return;
      }
    }
    const source = this.sources.get(id);
    source._destroy();
    this.sources.delete(id);
    this.map.fire(new MapSourceDataEvent("data", { dataType: "source", sourceDataType: "metadata", sourceId: id }));
  }

  // Adds an owned layer through MapLibre as a custom layer.
  addLayer(spec, before) {
    const source = this.sources.get(spec.source);
    if (this.layers.has(spec.id)) {
      this.error(new Error(`Layer "${spec.id}" already exists on this map.`));
      return;
    }
    const kind = source.kind === "raster" ? spec.type === "raster" : VECTOR_TYPES.has(spec.type);
    if (!kind) {
      this.error(new Error(`layers.${spec.id}: layer type "${spec.type}" cannot read source "${source.id}".`));
      return;
    }
    const layer = new OwnedLayer(this, spec, source);
    this.layers.set(spec.id, layer);
    try {
      this.map._addLayerNative(layer.custom, before);
    } catch (e) {
      this.layers.delete(spec.id);
      throw e;
    }
  }

  removeLayer(id) {
    this.layers.delete(id);
    this.map._removeLayerNative(id);
  }

  layerOrNull(id) {
    const layer = this.layers.get(id);
    if (!layer) this.error(new Error(`The layer '${id}' does not exist in the map's style.`));
    return layer;
  }

  // Reports validation errors as MapLibre does; true when there were any.
  _invalid(kind, params, options) {
    if (options?.validate === false) return false;
    const errors = validationErrors(kind, params);
    for (const message of errors) this.error(new Error(message));
    return errors.length > 0;
  }

  // Style.setPaintProperty and StyleLayer.setPaintProperty: an unknown name
  // throws (from the getter), a layout name or an invalid value is an error
  // event and changes nothing.
  setPaintProperty(id, name, value, options) {
    const layer = this.layerOrNull(id);
    if (!layer) return;
    const style = layer.style;
    if (deepEqual(style.getPaintProperty(name), value)) return;
    if (value !== null && value !== undefined && this._invalid("paintProperty", { key: `layers.${id}.paint.${name}`, layerType: style.type, objectKey: name, value }, options)) return;
    style.setPaintProperty(name, value);
    this.map.triggerRepaint();
  }

  setLayoutProperty(id, name, value, options) {
    const layer = this.layerOrNull(id);
    if (!layer) return;
    const style = layer.style;
    if (deepEqual(style.getLayoutProperty(name), value)) return;
    if (name !== "visibility") {
      if (style.hasPaintProperty(name)) {
        this.error(new Error(name + " is a PAINT property not a LAYOUT property. Use get/setPaintProperty instead?"));
        return;
      }
      if (value !== null && value !== undefined && this._invalid("layoutProperty", { key: `layers.${id}.layout.${name}`, layerType: style.type, objectKey: name, value }, options)) return;
    }
    style.setLayoutProperty(name, value);
    layer._revision = -1;
    this.map.triggerRepaint();
  }

  setFilter(id, filter, options) {
    const layer = this.layerOrNull(id);
    if (!layer) return;
    if (deepEqual(layer.style.filter, filter)) return;
    if (filter === null || filter === undefined) {
      layer.style.setFilter(undefined);
    } else {
      if (this._invalid("filter", { key: `layers.${id}.filter`, value: filter, style: this.map.getStyle() }, options)) return;
      layer.style.setFilter(filter);
    }
    this.map.triggerRepaint();
  }

  setLayerZoomRange(id, minzoom, maxzoom) {
    const layer = this.layerOrNull(id);
    if (!layer) return;
    if (minzoom != null) layer.style.minzoom = minzoom;
    if (maxzoom != null) layer.style.maxzoom = maxzoom;
    this.map.triggerRepaint();
  }

  _stateTarget(target) {
    const source = this.sources.get(target.source);
    if (!source || source.kind !== "geojson") {
      this.error(new Error(`The source '${target.source}' does not exist in the map's style.`));
      return null;
    }
    return source;
  }

  _notifyState(source, ids) {
    const indices = [];
    if (ids === null) {
      for (let i = 0; i < source.features().length; i++) indices.push(i);
    } else {
      for (const id of ids) {
        const list = source.indicesOf(id);
        if (list) indices.push(...list);
      }
    }
    if (!indices.length) return;
    for (const layer of this.layers.values()) {
      if (layer.source === source && layer.values) layer.values.stateChanged(indices);
    }
    this.map.triggerRepaint();
  }

  setFeatureState(target, state) {
    const source = this._stateTarget(target);
    if (!source) return;
    if (target.id === undefined) {
      this.error(new Error("The feature id parameter must be provided."));
      return;
    }
    if (source.setState(target.id, state)) this._notifyState(source, [target.id]);
  }

  removeFeatureState(target, key) {
    const source = this._stateTarget(target);
    if (!source) return;
    if (key && target.id === undefined) {
      this.error(new Error("A feature id is required to remove its specific state property."));
      return;
    }
    if (source.removeState(target.id, key)) this._notifyState(source, target.id === undefined ? null : [target.id]);
  }

  getFeatureState(target) {
    const source = this._stateTarget(target);
    if (!source) return undefined;
    if (target.id === undefined) {
      this.error(new Error("The feature id parameter must be provided."));
      return undefined;
    }
    return source.getState(target.id);
  }

  loaded() {
    for (const source of this.sources.values()) if (!source.loaded) return false;
    return true;
  }

  tilesLoaded() {
    for (const source of this.sources.values()) if (source.kind === "raster" && !source.loaded) return false;
    return true;
  }

  // Attributions of owned sources a visible layer reads, for the
  // AttributionControl (which only sees MapLibre's own sources).
  attributions() {
    const out = [];
    const zoom = this.map._camera.transform.zoom;
    for (const source of this.sources.values()) {
      if (!source.attribution) continue;
      for (const layer of this.layers.values()) {
        if (layer.source === source && !layer.style.isHidden(zoom)) {
          out.push(source.attribution);
          break;
        }
      }
    }
    return out;
  }

  // Hit test of owned layers at one screen point ({point}) or over a screen
  // box ({box: [a, b]}). Returns {layerId: [result features, topmost first]}.
  query(geometry, layerIds, params) {
    const map = this.map;
    const zoom = map._camera.transform.zoom;
    const extraFilter = params.filter ? this.sourceFilter(params.filter) : null;
    const out = {};
    const p = geometry.point || { x: (geometry.box[0].x + geometry.box[1].x) / 2, y: (geometry.box[0].y + geometry.box[1].y) / 2 };
    const ll = map.unproject(p);
    const m = [mercatorX(wrapLng(ll.lng)), mercatorY(ll.lat)];
    const box = geometry.box ? this._mercatorBox(geometry.box, ll) : null;
    for (const id of layerIds) {
      const layer = this.layers.get(id);
      if (!layer || !layer.values || layer.style.isHidden(zoom) || !layer.source.loaded) continue;
      const source = layer.source;
      const index = source.hitIndex();
      let found;
      if (layer.spec.type === "fill") {
        found = box ? index.inBox(...box) : index.contains(m[0], m[1]);
      } else {
        const tol = this._lineTolerance(layer, p, m);
        found = box ? index.inBox(box[0] - tol, box[1] - tol, box[2] + tol, box[3] + tol) : index.near(m[0], m[1], tol);
      }
      if (!found.length) continue;
      const features = source.features();
      const hits = [];
      for (const i of found) {
        const f = features[i];
        if (!layer.style.passesFilter(f, Math.floor(zoom))) continue;
        if (extraFilter && !extraFilter.filter({ zoom }, f)) continue;
        hits.push(f);
      }
      hits.sort((a, b) => b.index - a.index);
      if (hits.length) out[id] = hits.map((f) => this._resultFeature(layer, f));
    }
    return out;
  }

  // The mercator bounds [x0, y0, x1, y1] of the globe under a screen box,
  // from points along its edges (a point beside the globe unprojects to its
  // edge) and the poles when they are in view. x0 is in [0, 1).
  _mercatorBox([a, b], centre) {
    const map = this.map;
    const tr = map._camera.transform;
    const [l, r] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    const [t, d] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    const N = 8;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    const add = (x, y) => {
      const ll = map.unproject([x, y]);
      if (!Number.isFinite(ll.lng) || !Number.isFinite(ll.lat)) return;
      const lng = centre.lng + wrapLng(ll.lng - centre.lng);
      minLng = Math.min(minLng, lng);
      maxLng = Math.max(maxLng, lng);
      minLat = Math.min(minLat, ll.lat);
      maxLat = Math.max(maxLat, ll.lat);
    };
    for (let i = 0; i <= N; i++) {
      const fx = l + ((r - l) * i) / N;
      const fy = t + ((d - t) * i) / N;
      add(fx, t);
      add(fx, d);
      add(l, fy);
      add(r, fy);
    }
    add((l + r) / 2, (t + d) / 2);
    let full = maxLng - minLng >= 359;
    for (const lat of [90, -90]) {
      const pole = { lng: centre.lng, lat };
      if (tr.isLocationOccluded?.(pole)) continue;
      const q = map.project([pole.lng, pole.lat]);
      if (q.x < l || q.x > r || q.y < t || q.y > d) continue;
      full = true;
      if (lat > 0) maxLat = 90;
      else minLat = -90;
    }
    let x0 = full ? 0 : mercatorX(minLng);
    let x1 = full ? 1 : mercatorX(maxLng);
    const k = Math.floor(x0);
    x0 -= k;
    x1 -= k;
    return [x0, mercatorY(maxLat), x1, mercatorY(minLat)];
  }

  _lineTolerance(layer, p, m) {
    const v = layer.style.paintValues["line-width"];
    let width = 1;
    if (v && v.kind === "constant") width = v.value;
    else if (v && v.kind) {
      const widths = layer.values?.values["line-width"];
      width = 0;
      if (widths) for (let i = 0; i < widths.length; i++) if (widths[i] > width) width = widths[i];
    }
    const half = Math.max(0.5, width / 2);
    const map = this.map;
    const ll = map.unproject([p.x + half, p.y]);
    const ll2 = map.unproject([p.x, p.y + half]);
    const dx = Math.abs(mercatorX(wrapLng(ll.lng)) - m[0]);
    const dy = Math.abs(mercatorY(ll2.lat) - m[1]);
    return Math.max(Math.min(dx, 1 - dx), dy);
  }

  _resultFeature(layer, f) {
    const source = layer.source;
    const state = source.getState(f.id);
    const result = {
      type: "Feature",
      id: f.id,
      properties: { ...f.properties },
      geometry: f.geometry,
      source: source.id,
      sourceLayer: undefined,
      state,
    };
    let serialized;
    Object.defineProperty(result, "layer", {
      enumerable: true,
      configurable: true,
      get() {
        if (!serialized) {
          serialized = layer.serialize();
          serialized.paint = layer.style.evaluatedPaintFor(f, state);
          serialized.layout = layer.style.uniformLayout();
        }
        return serialized;
      },
    });
    return result;
  }

  querySourceFeatures(id, params = {}) {
    const source = this.sources.get(id);
    if (!source || source.kind !== "geojson") return [];
    const filter = params.filter ? this.sourceFilter(params.filter) : null;
    const zoom = this.map._camera.transform.zoom;
    return source.features()
      .filter((f) => !filter || filter.filter({ zoom }, f))
      .map((f) => ({ type: "Feature", id: f.id, properties: { ...f.properties }, geometry: f.geometry }));
  }

  destroy() {
    this._destroyed = true;
    this.map.off("style.load", this._onStyleLoad);
    this.map.off("idle", this._onIdle);
    // MapLibre's remove() never calls a custom layer's onRemove, so the
    // renderers release their GL objects, workers' data and fetches here,
    // while the context still exists.
    const gl = this.map.painter?.context?.gl;
    for (const layer of this.layers.values()) {
      try {
        layer.inner.onRemove?.(this.map, gl);
      } catch (e) {
        this.error(e);
      }
    }
    this.layers.clear();
    for (const source of this.sources.values()) source._destroy();
  }
}

// Returns the Map subclass that installs a bridge for the style it is given.
export function bridgeMapClass(MapLibreMap, factories) {
  return class Map extends MapLibreMap {
    constructor(options = {}) {
      const split = splitStyle(options.style);
      super(split.sources.length ? { ...options, style: split.style } : options);
      this._qg = split.sources.length ? new Bridge(this, split, factories) : null;
    }

    _render(paintStartTimeStamp) {
      this._qg?.setFrameNow(now());
      return super._render(paintStartTimeStamp);
    }

    _addLayerNative(layer, before) {
      return super.addLayer(layer, before);
    }

    _removeLayerNative(id) {
      return super.removeLayer(id);
    }

    loaded() {
      return super.loaded() && (!this._qg || this._qg.loaded());
    }

    isStyleLoaded() {
      const loaded = super.isStyleLoaded();
      return loaded && this._qg ? this._qg.loaded() : loaded;
    }

    // MapLibre's serialization skips custom layers; owned sources and layers
    // go back in at their places.
    getStyle() {
      const style = super.getStyle();
      const qg = this._qg;
      if (!style || !qg || !qg.styleLoaded) return style;
      for (const [id, source] of qg.sources) style.sources[id] = source.serialize();
      const native = new globalThis.Map(style.layers.map((l) => [l.id, l]));
      style.layers = this.style._order.map((id) => (qg.layers.has(id) ? qg.layers.get(id).serialize() : native.get(id))).filter(Boolean);
      return style;
    }

    areTilesLoaded() {
      return super.areTilesLoaded() && (!this._qg || this._qg.tilesLoaded());
    }

    isSourceLoaded(id) {
      if (this._qg?.getSource(id)) return this._qg.getSource(id).loaded;
      return super.isSourceLoaded(id);
    }

    addSource(id, source) {
      if (this._qg && isOwnable(id, source)) {
        this.style._checkLoaded();
        if (this.style.tileManagers?.[id] !== undefined) throw new Error(`Source "${id}" already exists.`);
        this._qg.addSource(id, source);
        this._update(true);
        return this;
      }
      if (this._qg?.ownsSource(id)) throw new Error(`Source "${id}" already exists.`);
      return super.addSource(id, source);
    }

    removeSource(id) {
      if (this._qg?.ownsSource(id)) {
        this._qg.removeSource(id);
        return this;
      }
      return super.removeSource(id);
    }

    getSource(id) {
      return this._qg?.getSource(id) ?? super.getSource(id);
    }

    addLayer(layer, beforeId) {
      if (this._qg && layer && typeof layer.source === "string" && this._qg.ownsSource(layer.source) && layer.type !== "custom") {
        this.style._checkLoaded();
        this._qg.addLayer(layer, beforeId);
        return this;
      }
      return super.addLayer(layer, beforeId);
    }

    removeLayer(id) {
      if (this._qg?.ownsLayer(id)) {
        this._qg.removeLayer(id);
        return this;
      }
      return super.removeLayer(id);
    }

    getLayer(id) {
      return this._qg?.getLayer(id) ?? super.getLayer(id);
    }

    setPaintProperty(layerId, name, value, options) {
      if (this._qg?.ownsLayer(layerId)) {
        this.style._checkLoaded();
        this._qg.setPaintProperty(layerId, name, value, options);
        return this;
      }
      return super.setPaintProperty(layerId, name, value, options);
    }

    getPaintProperty(layerId, name) {
      if (this._qg?.ownsLayer(layerId)) return this._qg.layers.get(layerId).style.getPaintProperty(name);
      return super.getPaintProperty(layerId, name);
    }

    setLayoutProperty(layerId, name, value, options) {
      if (this._qg?.ownsLayer(layerId)) {
        this.style._checkLoaded();
        this._qg.setLayoutProperty(layerId, name, value, options);
        return this;
      }
      return super.setLayoutProperty(layerId, name, value, options);
    }

    getLayoutProperty(layerId, name) {
      if (this._qg?.ownsLayer(layerId)) return this._qg.layers.get(layerId).style.getLayoutProperty(name);
      return super.getLayoutProperty(layerId, name);
    }

    setFilter(layerId, filter, options) {
      if (this._qg?.ownsLayer(layerId)) {
        this.style._checkLoaded();
        this._qg.setFilter(layerId, filter, options);
        return this;
      }
      return super.setFilter(layerId, filter, options);
    }

    getFilter(layerId) {
      if (this._qg?.ownsLayer(layerId)) {
        const f = this._qg.layers.get(layerId).style.filter;
        return f === undefined ? undefined : JSON.parse(JSON.stringify(f));
      }
      return super.getFilter(layerId);
    }

    setLayerZoomRange(layerId, minzoom, maxzoom) {
      if (this._qg?.ownsLayer(layerId)) {
        this._qg.setLayerZoomRange(layerId, minzoom, maxzoom);
        return this;
      }
      return super.setLayerZoomRange(layerId, minzoom, maxzoom);
    }

    setFeatureState(feature, state) {
      if (this._qg?.ownsSource(feature?.source)) {
        this.style._checkLoaded();
        this._qg.setFeatureState(feature, state);
        return this;
      }
      return super.setFeatureState(feature, state);
    }

    removeFeatureState(target, key) {
      if (this._qg?.ownsSource(target?.source)) {
        this.style._checkLoaded();
        this._qg.removeFeatureState(target, key);
        return this;
      }
      return super.removeFeatureState(target, key);
    }

    getFeatureState(feature) {
      if (this._qg?.ownsSource(feature?.source)) return this._qg.getFeatureState(feature);
      return super.getFeatureState(feature);
    }

    querySourceFeatures(sourceId, parameters) {
      if (this._qg?.ownsSource(sourceId)) return this._qg.querySourceFeatures(sourceId, parameters);
      return super.querySourceFeatures(sourceId, parameters);
    }

    queryRenderedFeatures(geometryOrOptions, options) {
      const qg = this._qg;
      if (!qg || !this.style || !qg.layers.size) return super.queryRenderedFeatures(geometryOrOptions, options);
      const isGeometry = Array.isArray(geometryOrOptions) || (geometryOrOptions && typeof geometryOrOptions.x === "number");
      const geometry = isGeometry ? geometryOrOptions : [[0, 0], [this._camera.transform.width, this._camera.transform.height]];
      const params = options || (isGeometry ? {} : geometryOrOptions) || {};
      const layers = params.layers ? [...params.layers] : null;
      const owned = layers ? layers.filter((id) => qg.ownsLayer(id)) : [...qg.layers.keys()];
      if (!owned.length) return super.queryRenderedFeatures(geometryOrOptions, options);
      if (layers) {
        for (const id of layers) {
          if (!qg.ownsLayer(id) && !this.style.getLayer(id)) {
            qg.error(new Error(`The layer '${id}' does not exist in the map's style and cannot be queried for features.`));
            return [];
          }
        }
      }
      const pt = (p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y });
      const query = typeof geometry[0] === "number" || !Array.isArray(geometry)
        ? { point: pt(geometry) }
        : { box: [pt(geometry[0]), pt(geometry[1])] };
      const ownedResults = qg.query(query, owned, params);
      const nativeIds = layers ? layers.filter((id) => !qg.ownsLayer(id)) : null;
      const native = !nativeIds || nativeIds.length
        ? super.queryRenderedFeatures(isGeometry ? geometryOrOptions : undefined, { ...params, ...(nativeIds ? { layers: nativeIds } : {}) })
        : [];
      const order = this.style._order;
      const rank = new globalThis.Map(order.map((id, i) => [id, i]));
      const all = native.map((f, i) => ({ f, r: rank.get(f.layer.id) ?? -1, i }));
      let k = native.length;
      for (const id in ownedResults) {
        for (const f of ownedResults[id]) all.push({ f, r: rank.get(id) ?? -1, i: k++ });
      }
      all.sort((a, b) => b.r - a.r || a.i - b.i);
      return all.map((e) => e.f);
    }

    remove() {
      this._qg?.destroy();
      return super.remove();
    }
  };
}
