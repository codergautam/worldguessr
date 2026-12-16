// Paint, layout and filter evaluation for the layers the bridge owns, following
// MapLibre's own evaluation chain (src/style/properties.ts): a property value
// is normalized into an expression, a new value transitions from whatever the
// previous chain evaluates to at the moment the next frame applies it, and the
// "possibly evaluated" result is either a constant or a per-feature expression.
// Per-feature results are kept in packed arrays that a renderer uploads to a
// texture; a feature-state change rewrites only the features it names.

import { Color, featureFilter, interpolates, latest, normalizePropertyExpression, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";

export function easeCubicInOut(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const t2 = t * t;
  const t3 = t2 * t;
  return 4 * (t < 0.5 ? t3 : 3 * (t - t2) + t3 - 0.75);
}

// MapLibre's util.extend: copies every enumerable key, undefined values included.
function extend(dest, ...sources) {
  for (const src of sources) {
    for (const k in src) dest[k] = src[k];
  }
  return dest;
}

function clone(v) {
  if (Array.isArray(v)) return v.map(clone);
  if (v && typeof v === "object" && !(v instanceof Color)) {
    const out = {};
    for (const k in v) out[k] = clone(v[k]);
    return out;
  }
  return v;
}

export function deepEqual(a, b) {
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (typeof a === "object" && a !== null && b !== null) {
    if (typeof b !== "object") return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const k of keys) if (!deepEqual(a[k], b[k])) return false;
    return true;
  }
  return a === b;
}

// MapLibre's setter validation (validate_style.ts): the messages of errors
// (not warnings) for a paint or layout value or a filter.
export function validationErrors(kind, params) {
  return validateStyleMin[kind]({ styleSpec: latest, ...params })
    .filter((e) => e.severity !== "warning")
    .map((e) => e.message);
}

const TRANSITION_SUFFIX = "-transition";
const isDataDrivenSpec = (spec) => spec["property-type"] === "data-driven" || spec["property-type"] === "cross-faded-data-driven";

class PropertyValue {
  constructor(name, spec, value, rootKey, globalState) {
    this.name = name;
    this.spec = spec;
    this.value = value;
    this.expression = normalizePropertyExpression(value === undefined ? spec.default : value, rootKey, spec, globalState);
  }

  isDataDriven() {
    return this.expression.kind === "source" || this.expression.kind === "composite";
  }
}

// The "possibly evaluated" value: a constant, or the expression for a
// data-driven property (kind "source" or "composite").
function possiblyEvaluate(pv, params) {
  const expr = pv.expression;
  if (!isDataDrivenSpec(pv.spec)) return expr.evaluate(params);
  if (expr.kind === "constant" || expr.kind === "camera") {
    return { kind: "constant", value: expr.evaluate(params, null, {}) };
  }
  return expr;
}

function isNonInterpolableArrayChange(a, b) {
  const len = (v) => (Array.isArray(v) ? v.length : Array.isArray(v?.values) ? v.values.length : undefined);
  const la = len(a);
  const lb = len(b);
  return la !== undefined && lb !== undefined && la !== lb;
}

function interpolateValue(spec, a, b, t) {
  const fn = interpolates[spec.type];
  if (!isDataDrivenSpec(spec)) {
    if (isNonInterpolableArrayChange(a, b)) return b;
    return fn ? fn(a, b, t) : a;
  }
  if (a.kind !== "constant" || b.kind !== "constant") return a;
  if (a.value === undefined || b.value === undefined) return { kind: "constant", value: undefined };
  if (isNonInterpolableArrayChange(a.value, b.value)) return b;
  return fn ? { kind: "constant", value: fn(a.value, b.value, t) } : a;
}

class TransitioningValue {
  constructor(value, prior, transition, now) {
    this.value = value;
    this.prior = null;
    this.begin = now + transition.delay || 0;
    this.end = this.begin + transition.duration || 0;
    if (value.spec.transition && (transition.delay || transition.duration)) this.prior = prior;
  }

  possiblyEvaluate(params) {
    const now = params.now || 0;
    const finalValue = possiblyEvaluate(this.value, params);
    const prior = this.prior;
    if (!prior) return finalValue;
    if (now > this.end) {
      this.prior = null;
      return finalValue;
    }
    if (this.value.isDataDriven()) {
      this.prior = null;
      return finalValue;
    }
    if (now < this.begin) return prior.possiblyEvaluate(params);
    const t = (now - this.begin) / (this.end - this.begin);
    return interpolateValue(this.value.spec, prior.possiblyEvaluate(params), finalValue, easeCubicInOut(t));
  }
}

// Colours leave as straight (not premultiplied) RGBA floats in 0..1.
function straight(c) {
  return c.a === 0 ? [0, 0, 0, 0] : [c.r / c.a, c.g / c.a, c.b / c.a, c.a];
}

function outValue(v) {
  if (v instanceof Color) return straight(v);
  return v;
}

const GEOMETRY_TYPE = { Point: 1, MultiPoint: 1, LineString: 2, MultiLineString: 2, Polygon: 3, MultiPolygon: 3 };
export const geometryTypeCode = (type) => GEOMETRY_TYPE[type] || 0;

// One owned layer's style: the transitionable paint, the layout, the filter
// and the zoom range, evaluated the way MapLibre's StyleLayer is.
export class LayerStyle {
  constructor(spec, { globalState = {} } = {}) {
    this.id = spec.id;
    this.type = spec.type;
    this.source = spec.source;
    this.sourceLayer = spec["source-layer"];
    this.metadata = spec.metadata;
    this.minzoom = spec.minzoom;
    this.maxzoom = spec.maxzoom;
    this._globalState = globalState;
    this._paintSpecs = latest["paint_" + spec.type] || {};
    this._layoutSpecs = latest["layout_" + spec.type] || {};
    this._paint = {};
    this._transitioning = {};
    for (const name in this._paintSpecs) {
      const value = new PropertyValue(name, this._paintSpecs[name], undefined, `layers[${this.id}].paint.${name}`, globalState);
      this._paint[name] = { value, transition: undefined };
    }
    this._layout = {};
    for (const name in this._layoutSpecs) {
      if (name === "visibility") continue;
      this._layout[name] = new PropertyValue(name, this._layoutSpecs[name], undefined, `layers[${this.id}].layout.${name}`, globalState);
    }
    this.visibility = "visible";
    this.setFilter(spec.filter);
    for (const name in spec.paint || {}) this.setPaintProperty(name, spec.paint[name]);
    for (const name in spec.layout || {}) this.setLayoutProperty(name, spec.layout[name]);
    for (const name in this._paint) this._transitioning[name] = new TransitioningValue(this._paint[name].value, null, {}, 0);
    this._pendingPaint = false;
    this._lastZoom = NaN;
    this._hasTransition = false;
    this.paintValues = {};
    this.layoutValues = {};
    this.revision = 0;
  }

  hasPaintProperty(name) {
    return name in this._paintSpecs || (name.endsWith(TRANSITION_SUFFIX) && name.slice(0, -TRANSITION_SUFFIX.length) in this._paintSpecs);
  }

  hasLayoutProperty(name) {
    return name === "visibility" || name in this._layoutSpecs;
  }

  // Throws like MapLibre's validation would refuse the value; the caller
  // reports it as an error event.
  setPaintProperty(name, value) {
    if (name.endsWith(TRANSITION_SUFFIX)) {
      const base = name.slice(0, -TRANSITION_SUFFIX.length);
      if (!(base in this._paintSpecs)) throw new Error(`layers.${this.id}: unknown property "${name}"`);
      this._paint[base].transition = clone(value) || undefined;
      return;
    }
    const spec = this._paintSpecs[name];
    if (!spec) throw new Error(`layers.${this.id}: unknown property "${name}"`);
    const pv = new PropertyValue(name, spec, value === null ? undefined : clone(value), `layers[${this.id}].paint.${name}`, this._globalState);
    this._paint[name].value = pv;
    this._pendingPaint = true;
  }

  // An unknown name throws, as MapLibre's getter does.
  getPaintProperty(name) {
    if (name.endsWith(TRANSITION_SUFFIX)) {
      const base = name.slice(0, -TRANSITION_SUFFIX.length);
      if (base === "visibility" || base in this._layoutSpecs) throw new Error(name + " is a LAYOUT property not a PAINT property. Use get/setLayoutProperty instead?");
      if (!(base in this._paint)) throw new TypeError(`layers.${this.id}: unknown paint property "${name}"`);
      return clone(this._paint[base].transition);
    }
    if (name === "visibility" || name in this._layoutSpecs) throw new Error(name + " is a LAYOUT property not a PAINT property. Use get/setLayoutProperty instead?");
    if (!(name in this._paint)) throw new TypeError(`layers.${this.id}: unknown paint property "${name}"`);
    return clone(this._paint[name].value.value);
  }

  setLayoutProperty(name, value) {
    if (name === "visibility") {
      this.visibility = value === "none" ? "none" : "visible";
      this._layoutValue = value;
      return;
    }
    const spec = this._layoutSpecs[name];
    if (!spec) throw new Error(`layers.${this.id}: unknown property "${name}"`);
    this._layout[name] = new PropertyValue(name, spec, value === null ? undefined : clone(value), `layers[${this.id}].layout.${name}`, this._globalState);
    this._lastZoom = NaN;
  }

  getLayoutProperty(name) {
    if (name === "visibility") return this._layoutValue;
    if (!(name in this._layout)) throw new TypeError(`layers.${this.id}: unknown layout property "${name}"`);
    return clone(this._layout[name].value);
  }

  setFilter(filter) {
    this._featureFilter = featureFilter(filter, `layers[${this.id}].filter`, this._globalState);
    this.filter = clone(filter);
    this.filterUsesZoom = filter !== undefined && filter !== null && JSON.stringify(filter).includes("\"zoom\"");
    this.filterRevision = (this.filterRevision || 0) + 1;
  }

  passesFilter(feature, zoom) {
    return this._featureFilter.filter({ zoom }, feature);
  }

  isHidden(zoom) {
    if (this.minzoom && zoom < this.minzoom) return true;
    if (this.maxzoom && zoom >= this.maxzoom) return true;
    return this.visibility === "none";
  }

  hasTransition() {
    return this._hasTransition;
  }

  // The layer as StyleLayer.serialize() returns it.
  serialize() {
    const s = this;
    const out = { id: s.id, type: s.type, source: s.source };
    if (s.sourceLayer !== undefined) out["source-layer"] = s.sourceLayer;
    if (s.metadata !== undefined) out.metadata = s.metadata;
    if (s.minzoom !== undefined) out.minzoom = s.minzoom;
    if (s.maxzoom !== undefined) out.maxzoom = s.maxzoom;
    if (s.filter !== undefined) out.filter = clone(s.filter);
    const layout = {};
    for (const name of Object.keys(s._layout)) {
      const v = s.getLayoutProperty(name);
      if (v !== undefined) layout[name] = v;
    }
    if (s.getLayoutProperty("visibility") !== undefined) layout.visibility = s.getLayoutProperty("visibility");
    if (Object.keys(layout).length) out.layout = layout;
    const paint = {};
    for (const name of Object.keys(s._paint)) {
      const v = s.getPaintProperty(name);
      if (v !== undefined) paint[name] = v;
      const t = s.getPaintProperty(name + "-transition");
      if (t !== undefined) paint[name + "-transition"] = t;
    }
    if (Object.keys(paint).length) out.paint = paint;
    return out;
  }

  // Runs once per frame. `now` is MapLibre's frame clock and `transition` the
  // style-wide default ({duration: 300, delay: 0} unless the style sets one).
  // Returns true when the evaluated values changed.
  update(zoom, now, transition) {
    if (this._pendingPaint) {
      this._pendingPaint = false;
      for (const name in this._paint) {
        const tv = this._paint[name];
        const prior = this._transitioning[name];
        if (prior.value === tv.value) continue;
        this._transitioning[name] = new TransitioningValue(tv.value, prior, extend({}, transition, tv.transition), now);
      }
    } else if (zoom === this._lastZoom && !this._hasTransition) {
      return false;
    }
    this._lastZoom = zoom;
    const params = { zoom, now };
    const paint = {};
    let running = false;
    for (const name in this._transitioning) {
      const tr = this._transitioning[name];
      paint[name] = tr.possiblyEvaluate(params);
      if (tr.prior) running = true;
    }
    // FillStyleLayer.recalculate: an unset outline colour follows fill-color.
    if (this.type === "fill") {
      const outline = paint["fill-outline-color"];
      if (outline.kind === "constant" && outline.value === undefined) paint["fill-outline-color"] = paint["fill-color"];
    }
    this._hasTransition = running;
    const layout = {};
    for (const name in this._layout) layout[name] = possiblyEvaluate(this._layout[name], params);
    this.paintValues = paint;
    this.layoutValues = layout;
    this.revision++;
    return true;
  }

  // Data-constant results for the current frame, ready for uniforms. A
  // data-driven property that is not constant right now reads null here.
  uniformPaint() {
    const out = {};
    for (const name in this.paintValues) {
      const v = this.paintValues[name];
      if (isDataDrivenSpec(this._paintSpecs[name])) out[name] = v.kind === "constant" ? outValue(v.value) : null;
      else out[name] = outValue(v);
    }
    return out;
  }

  uniformLayout() {
    const out = { visibility: this.visibility };
    for (const name in this.layoutValues) {
      const v = this.layoutValues[name];
      out[name] = v && v.kind ? (v.kind === "constant" ? v.value : null) : v;
    }
    return out;
  }

  // Data-driven paint properties whose value depends on the feature right
  // now, with their expressions.
  activeDataDriven() {
    if (this._activeRevision === this.revision) return this._active;
    const out = [];
    for (const name in this.paintValues) {
      if (!isDataDrivenSpec(this._paintSpecs[name])) continue;
      const v = this.paintValues[name];
      if (v.kind === "source" || v.kind === "composite") out.push({ name, expression: v, spec: this._paintSpecs[name] });
    }
    this._active = out;
    this._activeRevision = this.revision;
    return out;
  }

  // Paint evaluated for one feature, as queryRenderedFeatures reports it.
  evaluatedPaintFor(feature, state) {
    const out = {};
    for (const name in this.paintValues) {
      const v = this.paintValues[name];
      let r;
      if (!isDataDrivenSpec(this._paintSpecs[name])) r = v;
      else r = v.kind === "constant" ? v.value : v.evaluate({ zoom: this._lastZoom }, feature, state || {});
      if (r !== undefined) out[name] = r instanceof Color ? r.toString() : r;
    }
    return out;
  }
}

// Packed per-feature values of one layer over one source. Arrays are indexed
// by the source's feature index; colours take four floats (straight RGBA).
export class FeatureValues {
  constructor(style, source) {
    this.style = style;
    this.source = source;
    this.version = 0;
    this.count = 0;
    this.values = {};
    this.mask = new Uint8Array(0);
    this.dataDriven = new Set();
    this._dataVersion = -1;
    this._filterRevision = -1;
    this._maskZoom = NaN;
    this._compositeZoom = NaN;
    this._dirtyLo = Infinity;
    this._dirtyHi = 0;
    this._active = [];
    this._pendingState = new Set();
  }

  _markDirty(lo, hi) {
    if (lo < this._dirtyLo) this._dirtyLo = lo;
    if (hi > this._dirtyHi) this._dirtyHi = hi;
  }

  // Brings the arrays up to date with the layer's current frame. Work is done
  // only when the data, the filter or the set of data-driven expressions
  // changed (or the zoom, for zoom-dependent filters and composite values).
  sync() {
    const style = this.style;
    const source = this.source;
    const zoom = style._lastZoom;
    const active = style.activeDataDriven();
    let full = false;
    if (source.version !== this._dataVersion) full = true;
    else if (active !== this._active && (active.length !== this._active.length || active.some((a, i) => a.name !== this._active[i].name || a.expression !== this._active[i].expression))) full = true;
    const maskZoom = Math.floor(zoom);
    const remask = full || style.filterRevision !== this._filterRevision || (style.filterUsesZoom && maskZoom !== this._maskZoom);
    const composite = !full && active.some((a) => a.expression.kind === "composite") && zoom !== this._compositeZoom;
    if (full) this._pendingState.clear();
    else this._applyState();
    if (!full && !remask && !composite) return;

    const features = source.features();
    const n = features.length;
    if (full) {
      this._dataVersion = source.version;
      this._active = active;
      const values = {};
      for (const a of active) {
        // A property that shares another's expression (an unset
        // fill-outline-color follows fill-color) shares its array too.
        const twin = active.find((b) => b !== a && b.expression === a.expression && values[b.name]);
        a.alias = !!twin;
        values[a.name] = twin ? values[twin.name] : new Float32Array(a.spec.type === "color" ? 4 * n : n);
      }
      this.values = values;
      this.dataDriven = new Set(active.map((a) => a.name));
      for (let i = 0; i < n; i++) this._evaluate(features[i], i, null);
      this.count = n;
      this._markDirty(0, n);
      this.version++;
      this._compositeZoom = zoom;
    } else if (composite) {
      let changed = false;
      for (let i = 0; i < n; i++) changed = this._evaluate(features[i], i, null, true) || changed;
      this._compositeZoom = zoom;
      if (changed) this.version++;
    }
    if (remask) {
      this._filterRevision = style.filterRevision;
      this._maskZoom = maskZoom;
      const mask = this.mask.length === n ? this.mask : new Uint8Array(n);
      let changed = mask !== this.mask;
      for (let i = 0; i < n; i++) {
        const m = style.passesFilter(features[i], maskZoom) ? 1 : 0;
        if (mask[i] !== m) {
          mask[i] = m;
          changed = true;
          this._markDirty(i, i + 1);
        }
      }
      if (mask !== this.mask) this._markDirty(0, n);
      this.mask = mask;
      if (changed && !full) this.version++;
    }
  }

  // Evaluates the active data-driven properties for one feature into the
  // arrays; returns true if any value changed.
  _evaluate(feature, i, onlyState, markDirty) {
    const state = this.source.stateOf(feature.id);
    const globals = { zoom: this.style._lastZoom };
    let changed = false;
    for (const a of this._active) {
      if (a.alias || (onlyState && !a.expression.isStateDependent)) continue;
      const arr = this.values[a.name];
      const r = a.expression.evaluate(globals, feature, state);
      if (a.spec.type === "color") {
        const c = r instanceof Color ? r : Color.transparent;
        const s = straight(c);
        const o = 4 * i;
        if (arr[o] !== Math.fround(s[0]) || arr[o + 1] !== Math.fround(s[1]) || arr[o + 2] !== Math.fround(s[2]) || arr[o + 3] !== Math.fround(s[3])) {
          arr[o] = s[0];
          arr[o + 1] = s[1];
          arr[o + 2] = s[2];
          arr[o + 3] = s[3];
          changed = true;
        }
      } else {
        const v = typeof r === "number" ? r : 0;
        if (arr[i] !== Math.fround(v)) {
          arr[i] = v;
          changed = true;
        }
      }
    }
    if (changed && markDirty) this._markDirty(i, i + 1);
    return changed;
  }

  // A feature-state change on the source: the features with that id are
  // re-evaluated (only the state-dependent properties) at the next sync, so
  // several changes to one feature within a frame cost one evaluation.
  stateChanged(indices) {
    if (this._dataVersion !== this.source.version) return;
    if (!this._active.some((a) => a.expression.isStateDependent)) return;
    for (const i of indices) this._pendingState.add(i);
  }

  _applyState() {
    const pending = this._pendingState;
    if (!pending.size) return;
    const features = this.source.features();
    let changed = false;
    for (const i of pending) if (i < features.length) changed = this._evaluate(features[i], i, true, true) || changed;
    pending.clear();
    if (changed) this.version++;
  }

  // Returns the packed arrays. `dirty` is the [lo, hi) feature range changed
  // since the previous call, or null when nothing changed.
  take() {
    const dirty = this._dirtyHi > this._dirtyLo ? [this._dirtyLo, this._dirtyHi] : null;
    this._dirtyLo = Infinity;
    this._dirtyHi = 0;
    return dirty;
  }
}
