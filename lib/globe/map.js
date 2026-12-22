// WorldGuessr's globe: one WebGL2 canvas with its own camera, gestures, style
// layers and markers. Its public surface is the set of map calls the quiz kit
// makes (camera moves, projection, sources and layers with expression-driven
// paint, feature state, events), so the kit runs on it unchanged.

import { Evented } from './evented.js';
import { Camera, latScale, wrapLng } from './camera.js';
import { LngLat, LngLatBounds, Point } from './geo.js';
import { compile, parseColor, featureKey, LayerProps } from './style.js';
import { TileLayer } from './render/tiles.js';
import { Sky } from './render/sky.js';
import { CoverLines } from './render/coverlines.js';
import { FillMesh, programFor as fillProgram } from './render/fills.js';
import { LineMesh, programFor as lineProgram } from './render/lines.js';
import { CircleMesh, programFor as circleProgram } from './render/circles.js';
import { ExtrusionMesh, programFor as extrusionProgram } from './render/extrusions.js';
import { VectorSource, SymbolRenderer } from './render/symbols.js';
import { buildFillSteps } from './geometry.js';
import { job, schedule, cancel, runFor } from './background.js';

const PI = Math.PI;
const RAD = PI / 180;
// The built-in Map, which this module's Map class shadows.
const JsMap = globalThis.Map;
const CLICK_TOLERANCE = 3;
const LABEL_COLLISION_FADE_MS = 120;
const LABEL_HORIZON_FADE_PX = 5;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// CSS the canvas and its container need wherever the globe is used.
let cssInjected = false;
function injectCss() {
  if (cssInjected || typeof document === 'undefined') return;
  cssInjected = true;
  const style = document.createElement('style');
  style.textContent = '.wg-globe{overflow:hidden;-webkit-tap-highlight-color:transparent}'
    + '.wg-globe__canvases{position:absolute;top:0;right:0;bottom:0;left:0;touch-action:none;-webkit-user-select:none;user-select:none;cursor:grab}'
    + '.wg-globe__canvases.wg-globe--grabbing{cursor:grabbing}'
    + '.wg-globe__canvas{position:absolute;left:0;top:0;outline:none}';
  document.head.appendChild(style);
}

// Cubic bezier easing through (x1, y1) and (x2, y2).
export function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x;
      if (Math.abs(err) < 1e-6) break;
      const d = (3 * ax * t + 2 * bx) * t + cx;
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0, hi = 1;
    for (let i = 0; Math.abs(sx(t) - x) > 1e-6 && i < 30; i++) {
      if (sx(t) < x) lo = t; else hi = t;
      t = (lo + hi) / 2;
    }
    return ((ay * t + by) * t + cy) * t;
  };
}
const defaultEasing = bezier(0.25, 0.1, 0.25, 1);

class Toggle {
  constructor() { this._enabled = true; }
  enable() { this._enabled = true; }
  disable() { this._enabled = false; }
  isEnabled() { return this._enabled; }
}

export class Map extends Evented {
  constructor(options = {}) {
    super();
    // The kit catches a failed construction and retries or gives up quietly,
    // so the reason is logged here.
    try {
      this._init(options);
    } catch (e) {
      console.error('Globe failed to start:', e);
      // The kit immediately retries with a smaller drawing buffer. Only
      // report failure if that attempt also left the container empty.
      const el = this._container;
      requestAnimationFrame(() => {
        if (el?.isConnected && !el.firstChild) this._reportFailure();
      });
      throw e;
    }
  }

  _init(options) {
    injectCss();
    const container = typeof options.container === 'string' ? document.getElementById(options.container) : options.container;
    if (!container) throw Error('Map container not found');
    this._container = container;
    this._pixelRatio = options.pixelRatio || window.devicePixelRatio || 1;
    this._markers = new Set();
    this._sources = new JsMap();
    this._sourceRequests = new AbortController();
    this._layers = [];
    this._loaded = false;
    this._styleLoaded = false;
    this._removed = false;

    // Handlers the kit configures. Rotation and pitch never apply.
    this.dragPan = new Toggle();
    this.keyboard = new Toggle();
    this.doubleClickZoom = new Toggle();
    if (options.doubleClickZoom === false) this.doubleClickZoom.disable();
    this.touchZoomRotate = new Toggle();
    const scroll = new Toggle();
    scroll._trackpadRate = 1 / 100;
    scroll._wheelRate = 1 / 450;
    scroll.setZoomRate = (r) => { scroll._trackpadRate = r; };
    this.scrollZoom = scroll;

    const cam = (this._camera = new Camera());
    cam.minZoom = options.minZoom ?? 0;
    cam.maxZoom = options.maxZoom ?? 22;
    // the kit reads these through the camera's transform
    const self = this;
    cam.transform = {
      isLocationOccluded: (ll) => { const p = LngLat.convert(ll); return cam.occluded(p.lng, p.lat); },
      getProjectionDataForCustomLayer: () => ({ mainMatrix: self._matrix || cam.matrix() }),
      get width() { return cam.width; },
      get height() { return cam.height; },
    };

    container.classList.add('wg-globe');
    const canvases = (this._canvasContainer = document.createElement('div'));
    canvases.className = 'wg-globe__canvases';
    const canvas = (this._canvas = document.createElement('canvas'));
    canvas.className = 'wg-globe__canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'Map');
    canvas.setAttribute('role', 'region');
    canvases.appendChild(canvas);
    container.appendChild(canvases);

    const attrs = options.canvasContextAttributes || {};
    // Opaque and without multisampling: the sky is drawn in the canvas, and
    // every edge is smoothed in its shader.
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: attrs.powerPreference || 'high-performance',
      failIfMajorPerformanceCaveat: attrs.failIfMajorPerformanceCaveat ?? false,
    });
    if (!gl) {
      canvases.remove();
      throw Error('Failed to initialize WebGL');
    }
    this._gl = gl;
    this._initRenderer();
    canvas.addEventListener('webglcontextlost', (e) => {
      if (this._removed) return;
      e.preventDefault();
      this._lost = true;
      canvases.style.pointerEvents = 'none';
      this._releaseRenderer();
      this._restoreTimer = setTimeout(() => this._reportFailure(), 10000);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      if (this._removed) return;
      clearTimeout(this._restoreTimer);
      // Keep the camera, sources, feature state and kit's current round.
      // WebGL restored the same context object, but none of its resources.
      try {
        this._initRenderer();
      } catch (e) {
        console.error('Globe failed to recover:', e);
        this._reportFailure();
        return;
      }
      this._lost = false;
      canvases.style.pointerEvents = '';
      this.triggerRepaint();
    });

    this._resize(false);
    const c = LngLat.convert(options.center || [0, 0]);
    cam.setCenter(c.lng, c.lat);
    cam.setZoom(options.zoom ?? 0);

    this._readTheme();
    this._initInput();
    this._resizeObserver = new ResizeObserver(() => {
      if (this._resize(true)) this._render(performance.now());
    });
    this._resizeObserver.observe(container);

    if (options.style) this._setStyle(options.style);
    this._frame = 0;
    this.triggerRepaint();
  }

  _reportFailure() {
    this._container.dispatchEvent(new Event('wg-globe-error', { bubbles: true }));
  }

  _initRenderer() {
    const gl = this._gl;
    this._tiles = new TileLayer(gl);
    this._sky = new Sky(gl);
    this._cover = new CoverLines(gl);
    this._cover.onBuilt = () => this.triggerRepaint();
    this._coverSource = null;
    this._symbols = new SymbolRenderer(gl);
    // Layer shaders compile between frames while the globe loads, not in
    // the frame their layer first appears.
    this._warm = job((function* () {
      for (const prepare of [fillProgram, lineProgram, circleProgram, extrusionProgram]) { prepare(gl); yield; }
    })(), () => {});
    schedule(this._warm);
  }

  _releaseRenderer() {
    cancel(this._warm);
    for (const l of this._layers) this._dropLayerMesh(l);
    this._tiles.destroy();
    this._cover.destroy();
    this._symbols.destroy();
  }

  // ---- DOM, sizing --------------------------------------------------------

  getContainer() { return this._container; }
  getCanvas() { return this._canvas; }
  getCanvasContainer() { return this._canvasContainer; }
  getPixelRatio() { return this._pixelRatio; }

  setPixelRatio(r) {
    this._pixelRatio = r || window.devicePixelRatio || 1;
    this._resize(true);
    this.triggerRepaint();
  }

  // Returns whether the size changed.
  _resize(fire) {
    const w = this._container.clientWidth || 1, h = this._container.clientHeight || 1;
    const cam = this._camera;
    const pw = Math.round(w * this._pixelRatio), ph = Math.round(h * this._pixelRatio);
    if (cam.width === w && cam.height === h && this._canvas.width === pw && this._canvas.height === ph) return false;
    cam.width = w;
    cam.height = h;
    this._canvas.width = pw;
    this._canvas.height = ph;
    this._canvas.style.width = w + 'px';
    this._canvas.style.height = h + 'px';
    cam.clampNorm();
    if (fire) {
      this.fire('resize');
      this._fireMove(null, false, true);
    }
    return true;
  }

  // Colours the kit's theme sets as CSS variables on the page.
  _readTheme() {
    const cs = getComputedStyle(this._container);
    const space = parseColor((cs.getPropertyValue('--mf-space-bg') || '').trim() || '#01020d');
    this._space = space && space.a > 0 ? [space.r, space.g, space.b] : [1 / 255, 2 / 255, 13 / 255];
    const glow = (cs.getPropertyValue('--mf-glow-rgb') || '125 190 255').trim().split(/[\s,]+/).map(Number);
    this._glow = glow.length >= 3 && glow.every(Number.isFinite) ? glow.slice(0, 3).map((v) => v / 255) : [125 / 255, 190 / 255, 1];
  }

  remove() {
    if (this._removed) return;
    this._removed = true;
    this._sourceRequests.abort();
    for (const src of this._sources.values()) clearTimeout(src.retryTimer);
    cancelAnimationFrame(this._raf);
    clearTimeout(this._wakeTimer);
    this._resizeObserver.disconnect();
    clearTimeout(this._restoreTimer);
    this._teardownInput();
    for (const m of [...this._markers]) m.remove();
    if (!this._lost) this._releaseRenderer();
    const lose = this._gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    this._canvasContainer.remove();
    this._container.classList.remove('wg-globe');
    this.fire('remove');
  }

  loaded() { return this._loaded; }

  // ---- camera ---------------------------------------------------------------

  getCenter() { return new LngLat(this._camera.lng, this._camera.lat); }
  getZoom() { return this._camera.zoom; }
  getPitch() { return 0; }
  getBearing() { return 0; }
  getPadding() { return { ...this._camera.padding }; }
  isMoving() { return !!(this._gesture || this._inertia || this._zoomCoast || this._anim || this._wheel); }
  isZooming() { return !!this._zooming; }

  setPadding(p) {
    this._camera.padding = normPadding(p, this._camera.padding);
    this._fireMove(null, false, true);
    return this;
  }

  setCenter(center, eventData) { return this.jumpTo({ center }, eventData); }
  setZoom(zoom, eventData) { return this.jumpTo({ zoom }, eventData); }

  project(lngLat) {
    const p = LngLat.convert(lngLat);
    const s = this._camera.project(p.lng, p.lat);
    return new Point(s.x, s.y);
  }

  unproject(point) {
    const p = Point.convert(point);
    const u = this._camera.unproject(p.x, p.y);
    return new LngLat(u.lng, u.lat);
  }

  // Applies a camera target at once, firing the move events synchronously.
  jumpTo(o = {}, eventData) {
    this.stop();
    const cam = this._camera, z0 = cam.zoom;
    if (o.padding) cam.padding = normPadding(o.padding, cam.padding);
    if (o.center) { const c = LngLat.convert(o.center); cam.setCenter(c.lng, c.lat); }
    if (o.zoom !== undefined) cam.setZoom(o.zoom);
    else cam.clampNorm();
    const zoomed = Math.abs(cam.zoom - z0) > 1e-9;
    this.fire('movestart', eventData);
    if (zoomed) this.fire('zoomstart', eventData);
    this._fireMove(eventData, zoomed);
    if (zoomed) this.fire('zoomend', eventData);
    this.fire('moveend', eventData);
    return this;
  }

  // The camera target an easeTo would end at.
  _target(o) {
    const cam = this._camera;
    const padding = o.padding ? normPadding(o.padding, cam.padding) : { ...cam.padding };
    let lng = cam.lng, lat = cam.lat;
    if (o.center) { const c = LngLat.convert(o.center); lng = c.lng; lat = c.lat; }
    const zoom = o.zoom !== undefined ? clamp(o.zoom, cam.minZoomAt(lat), cam.maxZoom) : null;
    let norm = zoom !== null ? zoom - latScale(lat) : cam.norm;
    if (zoom === null) norm = clamp(norm + latScale(lat), cam.minZoomAt(lat), cam.maxZoom) - latScale(lat);
    if (o.offset) {
      // the center lands this far from the padded middle: move the camera
      // the opposite way by the offset at the target scale
      const off = Point.convert(o.offset), r = (512 * Math.pow(2, norm)) / (2 * PI);
      lat = clamp(lat + off.y / r / RAD, -85, 85);
      lng -= off.x / (r * Math.max(0.05, Math.cos(lat * RAD))) / RAD;
    }
    return { lng, lat, norm, padding };
  }

  easeTo(o = {}, eventData) {
    const duration = o.duration ?? 500;
    if (duration <= 0) {
      const t = this._target(o);
      return this.jumpTo({ center: [t.lng, t.lat], zoom: t.norm + latScale(t.lat), padding: t.padding }, eventData);
    }
    this.stop();
    const cam = this._camera, to = this._target(o);
    const from = { lng: cam.lng, lat: cam.lat, norm: cam.norm, padding: { ...cam.padding } };
    let dl = wrapLng(to.lng - from.lng);
    const easing = o.easing || defaultEasing;
    const zooming = Math.abs(to.norm + latScale(to.lat) - cam.zoom) > 1e-6;
    this._startAnim({
      duration, easing, eventData, zooming,
      step: (k) => {
        cam.lng = wrapLng(from.lng + dl * k);
        cam.lat = from.lat + (to.lat - from.lat) * k;
        cam.norm = from.norm + (to.norm - from.norm) * k;
        cam.padding = lerpPadding(from.padding, to.padding, k);
      },
    });
    return this;
  }

  // Van Wijk and Nuij's smooth zoom-and-pan path along the great circle.
  flyTo(o = {}, eventData) {
    const cam = this._camera, to = this._target(o);
    const from = { lng: cam.lng, lat: cam.lat, norm: cam.norm, padding: { ...cam.padding } };
    const a = Camera.world(from.lng, from.lat), b = Camera.world(to.lng, to.lat);
    const angle = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));
    const rho = o.curve ?? 1.42, rho2 = rho * rho;
    const p = to.padding;
    const w0 = Math.max(cam.width - p.left - p.right, cam.height - p.top - p.bottom, 1);
    const r0 = (512 * Math.pow(2, from.norm)) / (2 * PI);
    const u1 = angle * r0;
    const w1 = w0 / Math.pow(2, to.norm - from.norm);
    let S, wAt, uAt;
    const r = (end) => {
      const w = end ? w1 : w0;
      const bb = (w1 * w1 - w0 * w0 + (end ? -1 : 1) * rho2 * rho2 * u1 * u1) / (2 * w * rho2 * u1);
      return Math.log(Math.sqrt(bb * bb + 1) - bb);
    };
    if (u1 < 1e-3 || !Number.isFinite(r(false)) || !Number.isFinite(r(true))) {
      const k = w1 < w0 ? -1 : 1;
      S = Math.abs(Math.log(w1 / w0)) / rho;
      uAt = () => 0;
      wAt = (s) => w0 * Math.exp(k * rho * s);
    } else {
      const ra = r(false);
      S = (r(true) - ra) / rho;
      wAt = (s) => (w0 * Math.cosh(ra)) / Math.cosh(rho * s + ra);
      uAt = (s) => ((w0 * ((Math.cosh(ra) * Math.tanh(rho * s + ra)) - Math.sinh(ra))) / rho2);
    }
    let duration = o.duration;
    if (duration === undefined) duration = ((1000 * S) / (o.speed ?? 1.2)) || 0;
    if (o.maxDuration && duration > o.maxDuration) duration = 0;
    if (!(duration > 0) || !Number.isFinite(S)) return this.easeTo({ ...o, duration: 0 }, eventData);
    this.stop();
    const easing = o.easing || defaultEasing;
    this._startAnim({
      duration, easing, eventData, zooming: true,
      step: (k) => {
        const s = k * S;
        const f = u1 > 1e-3 ? clamp(uAt(s) / u1, 0, 1) : k;
        const [lng, lat] = slerp(a, b, angle, k >= 1 ? 1 : f);
        cam.lng = lng;
        cam.lat = lat;
        cam.norm = k >= 1 ? to.norm : from.norm + Math.log2(w0 / wAt(s));
        cam.padding = lerpPadding(from.padding, to.padding, k);
      },
    });
    return this;
  }

  panBy(offset, o = {}, eventData) {
    const off = Point.convert(offset);
    const [cx, cy] = this._camera.centerPoint();
    const target = this._camera.unproject(cx + off.x, cy + off.y);
    return this.easeTo({ ...o, center: [target.lng, target.lat] }, eventData);
  }

  // Ends any camera animation, inertia or wheel zoom, firing their end events.
  stop() {
    if (this._anim) {
      const a = this._anim;
      this._anim = null;
      this._endMove(a.eventData, a.zooming);
    }
    this._stopInertia();
    if (this._zoomCoast) {
      const c = this._zoomCoast;
      this._zoomCoast = null;
      this._endMove({ originalEvent: c.event }, true);
    }
    if (this._wheel) {
      const w = this._wheel;
      this._wheel = null;
      clearTimeout(w.timer);
      this._endMove(null, true);
    }
    return this;
  }

  _startAnim(anim) {
    anim.start = performance.now();
    this._anim = anim;
    this._zooming = anim.zooming || this._zooming;
    this.fire('movestart', anim.eventData);
    if (anim.zooming) this.fire('zoomstart', anim.eventData);
    this.triggerRepaint();
  }

  _stepAnim(now) {
    const a = this._anim;
    if (!a) return;
    const t = clamp((now - a.start) / a.duration, 0, 1);
    a.step(t >= 1 ? 1 : a.easing(t));
    this._camera.clampNorm();
    this._fireMove(a.eventData, a.zooming);
    if (t >= 1 && this._anim === a) {
      this._anim = null;
      this._endMove(a.eventData, a.zooming);
    }
  }

  _endMove(eventData, zooming) {
    if (zooming) {
      this._zooming = false;
      this.fire('zoomend', eventData);
    }
    if (!this.isMoving()) this.fire('moveend', eventData);
    this._updateMarkers(false);
  }

  _fireMove(eventData, zooming, quiet = false) {
    this._updateMarkers(!quiet);
    this.triggerRepaint();
    if (quiet) return;
    this.fire('move', eventData);
    if (zooming) this.fire('zoom', eventData);
  }

  cameraForBounds(bounds, o = {}) {
    const b = LngLatBounds.convert(bounds);
    const cam = this._camera;
    const p = normPadding(typeof o.padding === 'number' ? o.padding : o.padding || 0, { top: 0, right: 0, bottom: 0, left: 0 });
    let w = b.getWest(), e = b.getEast();
    if (e < w) e += 360;
    const lng = wrapLng((w + e) / 2), lat = (b.getSouth() + b.getNorth()) / 2;
    const widthRad = (e - w) * RAD * Math.cos(lat * RAD), heightRad = (b.getNorth() - b.getSouth()) * RAD;
    const fw = Math.max(1, cam.width - p.left - p.right), fh = Math.max(1, cam.height - p.top - p.bottom);
    const r = Math.min(widthRad > 1e-9 ? fw / widthRad : Infinity, heightRad > 1e-9 ? fh / heightRad : Infinity);
    let zoom = Number.isFinite(r) ? Math.log2((r * 2 * PI) / 512) + latScale(lat) : cam.maxZoom;
    zoom = Math.min(zoom, o.maxZoom ?? cam.maxZoom, cam.maxZoom);
    zoom = Math.max(zoom, cam.minZoomAt(lat));
    // padding shifts the center the way the framed area is off-middle
    const dx = (p.left - p.right) / 2, dy = (p.top - p.bottom) / 2;
    const rz = (512 * Math.pow(2, zoom - latScale(lat))) / (2 * PI);
    const clat = clamp(lat + dy / rz / RAD, -85, 85);
    const clng = lng - dx / (rz * Math.max(0.05, Math.cos(lat * RAD))) / RAD;
    return { center: new LngLat(wrapLng(clng), clat), zoom, bearing: 0, pitch: 0 };
  }

  // ---- gestures -------------------------------------------------------------

  _initInput() {
    const el = this._canvasContainer, canvas = this._canvas;
    this._fingers = new JsMap();
    this._samples = [];
    this._applied = null;
    const point = (e) => {
      const r = el.getBoundingClientRect();
      return new Point(e.clientX - r.left, e.clientY - r.top);
    };
    this._pointOf = point;
    const mapEvent = (e, p = point(e)) => ({ originalEvent: e, point: p, lngLat: this.unproject(p) });
    const L = (this._domListeners = []);
    const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); L.push([target, type, fn, opts]); };

    // An interrupted pinch can lose gestureend when the window loses focus.
    let pinchScale = 0;
    on(window, 'blur', () => { pinchScale = 0; });
    const touchPoints = (e) => {
      // Keep single-finger taps clickable, but claim a pinch before the page zooms.
      if (e.touches.length > 1 && e.cancelable) e.preventDefault();
      const r = el.getBoundingClientRect();
      for (const t of e.changedTouches) if (this._fingers.has(t.identifier) || e.type === 'touchstart') this._fingers.set(t.identifier, { x: t.clientX - r.left, y: t.clientY - r.top });
    };
    on(el, 'touchstart', (e) => {
      this._touchAt = performance.now();
      touchPoints(e);
      // the gesture's first touch (two fingers can land in one event)
      const fresh = this._fingers.size === e.changedTouches.length;
      if (fresh) {
        const f = this._fingers.values().next().value;
        this._down = { x: f.x, y: f.y };
        // a touch that stops a visibly spinning or zooming globe only stops it
        this._tapOk = !this._spinning();
      }
      // nothing in a gesture that ever had two fingers is a tap
      if (this._fingers.size > 1) this._tapOk = false;
      this.fire('touchstart', { originalEvent: e, point: new Point(this._down.x, this._down.y), lngLat: this.unproject(this._down) });
      if (!this.dragPan.isEnabled()) return;
      if (fresh || !this._gesture) this._press(e.timeStamp, 'touch');
      else this._restartSamples(e.timeStamp);
    }, { passive: false });
    on(el, 'touchmove', (e) => {
      if (!this._gesture || this._gesture.kind !== 'touch') return;
      touchPoints(e);
      this._sample(e.timeStamp, e);
    }, { passive: false });
    const touchEnd = (e) => {
      this._touchAt = performance.now();
      const was = this._fingers.size;
      for (const t of e.changedTouches) this._fingers.delete(t.identifier);
      if (this._fingers.size < 2) pinchScale = 0;
      this.fire(e.type, { originalEvent: e });
      if (!this._gesture || this._gesture.kind !== 'touch') return;
      if (was >= 2 && this._fingers.size < 2) this._startZoomCoast(e);
      if (this._fingers.size) { this._restartSamples(e.timeStamp); return; }
      this._endGesture(e);
    };
    on(el, 'touchend', touchEnd, { passive: true });
    on(el, 'touchcancel', touchEnd, { passive: true });

    // Safari and WebViews follow a tap with mouse events; the touch handlers
    // already saw it, and these would reset what they decided.
    const fromTouch = () => performance.now() - (this._touchAt ?? -1e9) < 1000;
    on(el, 'mousedown', (e) => {
      if (fromTouch()) return;
      const p = point(e);
      this._down = p;
      this._tapOk = !this._spinning();
      this.fire('mousedown', mapEvent(e, p));
      if (e.button !== 0 || !this.dragPan.isEnabled()) return;
      canvas.focus({ preventScroll: true });
      el.classList.add('wg-globe--grabbing');
      this._fingers.clear();
      this._fingers.set('mouse', { x: p.x, y: p.y });
      this._press(e.timeStamp, 'mouse');
    });
    on(window, 'mousemove', (e) => {
      if (this._gesture && this._gesture.kind === 'mouse') {
        const p = point(e);
        this._fingers.set('mouse', { x: p.x, y: p.y });
        this._sample(e.timeStamp, e);
      }
    });
    on(window, 'mouseup', (e) => {
      el.classList.remove('wg-globe--grabbing');
      if (!this._gesture || this._gesture.kind !== 'mouse') return;
      this._fingers.clear();
      this._endGesture(e);
      this.fire('mouseup', mapEvent(e));
    });
    on(el, 'mousemove', (e) => {
      this._hover = e;
      if (!this._gesture) this.fire('mousemove', mapEvent(e));
    });
    on(el, 'mouseout', (e) => {
      if (el.contains(e.relatedTarget)) return;
      this._hover = null;
      this.fire('mouseout', mapEvent(e));
    });
    // Hover is only read while the globe is still, so once a move settles the
    // place under a resting mouse counts again without the mouse moving.
    this.on('moveend', () => {
      if (this._hover && !this._gesture && !this.isMoving()) this.fire('mousemove', mapEvent(this._hover));
    });
    on(el, 'click', (e) => {
      const p = point(e);
      if (this._down && Math.hypot(p.x - this._down.x, p.y - this._down.y) > CLICK_TOLERANCE) return;
      if (this._dragged || !this._tapOk) return;
      this.fire('click', mapEvent(e, p));
    });
    on(el, 'dblclick', (e) => {
      if (this.doubleClickZoom.isEnabled()) {
        const p = point(e);
        this._zoomEase(e.shiftKey ? -1 : 1, p, e);
      }
      this.fire('dblclick', mapEvent(e));
    });
    // Safari reports cumulative pinch scale. On touchscreens the fingers
    // already drive the camera; on trackpads ignore duplicate Ctrl-wheel events.
    on(el, 'gesturestart', (e) => {
      e.preventDefault();
      pinchScale = e.scale;
    });
    on(el, 'gesturechange', (e) => {
      e.preventDefault();
      if (!pinchScale || e.scale <= 0) return;
      const ratio = e.scale / pinchScale;
      pinchScale = e.scale;
      if (ratio !== 1 && !this._fingers.size) this._onWheel(e, ratio);
    });
    on(el, 'gestureend', (e) => {
      e.preventDefault();
      pinchScale = 0;
    });
    on(el, 'wheel', (e) => {
      e.preventDefault();
      if (!e.ctrlKey || !pinchScale) this._onWheel(e);
    }, { passive: false });
    on(el, 'keydown', (e) => {
      if (!this.keyboard.isEnabled() || e.altKey || e.ctrlKey || e.metaKey) return;
      const [cx, cy] = this._camera.centerPoint();
      if (e.key === '+' || e.key === '=') this._zoomEase(e.shiftKey ? 2 : 1, new Point(cx, cy), e);
      else if (e.key === '-' || e.key === '_') this._zoomEase(e.shiftKey ? -2 : -1, new Point(cx, cy), e);
    });
    on(el, 'contextmenu', (e) => this.fire('contextmenu', mapEvent(e)));
  }

  _teardownInput() {
    for (const [t, type, fn, opts] of this._domListeners) t.removeEventListener(type, fn, opts);
    this._domListeners = [];
  }

  _zoomEase(levels, p, e) {
    const cam = this._camera;
    const to = clamp(cam.zoom + levels, cam.minZoomAt(cam.lat), cam.maxZoom);
    const [cx, cy] = cam.centerPoint();
    const at = cam.unproject(p.x, p.y);
    // keep the point under the cursor: aim the center so `at` ends at p
    this.easeTo({ zoom: to, center: [at.lng, at.lat], offset: [p.x - cx, p.y - cy], duration: 300 }, { originalEvent: e });
  }

  // A gesture is a list of timestamped states: [x, y] for one finger,
  // [distance, midX, midY] for two. Each frame applies the change from the
  // last applied state to the state one input interval before now.
  _state() {
    const [a, b] = this._fingers.values();
    return b ? [Math.hypot(a.x - b.x, a.y - b.y), (a.x + b.x) / 2, (a.y + b.y) / 2] : [a.x, a.y];
  }

  // A press takes over from whatever was moving the camera. As in MapLibre
  // the move carries on into the gesture rather than ending first, so no
  // moveend fires at the press, and a drag continues it without a second
  // movestart. A press that never drags ends the interrupted move on release.
  _press(time, kind) {
    const interrupted = this.isMoving();
    this._beginGesture(time, kind);
    this._gesture.interrupted = interrupted;
    this.stop();
  }

  _beginGesture(time, kind) {
    this._dragged = false;
    this._zoomHistory = [];
    // only this gesture's own zoom holds back its fling
    this._lastZoomAt = 0;
    this._gesture = { kind, active: false, start: this._state(), zoomed: false, event: null };
    this._restartSamples(time);
  }

  _restartSamples(time) {
    if (!this._fingers.size) { this._samples = []; this._applied = null; return; }
    const v = this._state();
    this._samples = [{ time, v }];
    this._applied = v;
    if (this._gesture) this._gesture.fingers = this._fingers.size;
  }

  _sample(time, e) {
    const g = this._gesture;
    if (!g || !this._applied || this._fingers.size > 2) return;
    const v = this._state();
    this._samples.push({ time, v });
    if (this._samples.length > 8) this._samples.shift();
    g.event = e;
    if (!g.active) {
      const moved = v.length === 2 ? Math.hypot(v[0] - g.start[0], v[1] - g.start[1]) : Infinity;
      if (moved <= CLICK_TOLERANCE && v.length === 2) return;
      g.active = true;
      this._dragged = true;
      if (!g.interrupted) this.fire('movestart', { originalEvent: e });
      this.fire('dragstart', { originalEvent: e });
    }
    this.triggerRepaint();
  }

  _resampled() {
    const s = this._samples, n = s.length, newest = s[n - 1];
    if (n < 2) return newest.v;
    const interval = clamp(newest.time - s[n - 2].time, 6, 25);
    const target = performance.now() - interval - 4;
    if (target >= newest.time) return newest.v;
    let i = n - 1;
    while (i > 0 && s[i - 1].time > target) i--;
    if (i === 0) return s[0].v;
    const a = s[i - 1], b = s[i], f = (target - a.time) / (b.time - a.time);
    return a.v.map((x, j) => x + (b.v[j] - x) * f);
  }

  _stepGesture() {
    const g = this._gesture;
    if (!g || !g.active || !this._applied || !this._samples.length) return;
    const p = this._resampled(), a = this._applied;
    if (p.length !== a.length) { this._applied = p; return; }
    let zoomed = false;
    if (p.length === 2) this._panBy(p[0] - a[0], p[1] - a[1]);
    else {
      this._panBy(p[1] - a[1], p[2] - a[2]);
      if (a[0] > 0 && p[0] > 0 && this.touchZoomRotate.isEnabled()) {
        const dz = Math.log2(p[0] / a[0]);
        if (Math.abs(dz) > 1e-6) {
          if (!this._zooming) { this._zooming = true; this.fire('zoomstart', { originalEvent: g.event }); }
          zoomed = true;
          this._zoomAround(dz, p[1], p[2]);
          this._lastZoomAt = performance.now();
          this._zoomHistory.push({ t: this._lastZoomAt, dz, x: p[1], y: p[2] });
          if (this._zoomHistory.length > 30) this._zoomHistory.shift();
        }
      }
    }
    this._applied = p;
    this._fireMove({ originalEvent: g.event }, zoomed);
    this.fire('drag', { originalEvent: g.event });
  }

  _endGesture(e) {
    const g = this._gesture;
    this._gesture = null;
    if (!g || !g.active) {
      this._samples = [];
      this._applied = null;
      if (g && g.interrupted && !this.isMoving()) this.fire('moveend', { originalEvent: e });
      return;
    }
    const v = this._velocity();
    this._samples = [];
    this._applied = null;
    this.fire('dragend', { originalEvent: e });
    const cam = this._camera, k = cam.radius();
    const inertia = { vlng: 0, vlat: 0 };
    // A finger still sliding as a pinch ends is not a throw: right after a
    // zoom only the zoom carries on.
    if (v && performance.now() - (this._lastZoomAt || 0) > 160) {
      // one finger, or a pinch's midpoint
      const i = v.first.v.length === 2 ? 0 : 1;
      inertia.vlng = (-(v.last.v[i] - v.first.v[i]) / (k * Math.max(0.15, Math.cos(cam.lat * RAD))) / v.dt) / RAD;
      inertia.vlat = ((v.last.v[i + 1] - v.first.v[i + 1]) / k / v.dt) / RAD;
    }
    this._zoomHistory = [];
    const wasZooming = this._zooming;
    if (Math.hypot(inertia.vlng, inertia.vlat) * RAD * k > 20) {
      inertia.event = e;
      inertia.last = performance.now();
      this._inertia = inertia;
      // a globe keeps its size by changing zoom with latitude, so a fling's
      // inertia is a zoom too
      if (!this._zooming) { this._zooming = true; this.fire('zoomstart', { originalEvent: e }); }
      this.triggerRepaint();
      return;
    }
    // a pinch's zoom still coasting ends the move when it settles
    if (this._zoomCoast) return;
    if (wasZooming) { this._zooming = false; this.fire('zoomend', { originalEvent: e }); }
    this.fire('moveend', { originalEvent: e });
    this._updateMarkers(false);
  }

  // A pinch's zoom carries on from the moment it ends (its fingers rarely
  // lift together), at its speed over its last 60ms as MapLibre measures it
  // (a pinch slows as it ends, so a longer average would kick), settling
  // quickly, while a finger left on the screen keeps panning.
  _startZoomCoast(e) {
    const now = performance.now();
    const h = (this._zoomHistory || []).filter((z) => now - z.t <= 160);
    this._zoomHistory = [];
    let i = Math.max(0, h.length - 2);
    while (i > 0 && h[i - 1].t >= now - 60) i--;
    const recent = h.slice(i);
    if (recent.length < 2) return;
    const span = (now - recent[0].t) / 1000;
    const v = clamp(recent.slice(1).reduce((sum, z) => sum + z.dz, 0) / span, -12, 12);
    if (Math.abs(v) < 0.05) return;
    const last = recent[recent.length - 1];
    this._zoomCoast = { v, anchor: { x: last.x, y: last.y }, last: now, event: e };
    if (!this._zooming) { this._zooming = true; this.fire('zoomstart', { originalEvent: e }); }
    this.triggerRepaint();
  }

  _stepZoomCoast(now) {
    const c = this._zoomCoast;
    if (!c) return;
    const dt = Math.min(64, now - c.last);
    c.last = now;
    this._lastZoomAt = now;
    this._zoomAround((c.v * dt) / 1000, c.anchor.x, c.anchor.y);
    c.v *= Math.exp(-dt / 120);
    this._fireMove({ originalEvent: c.event }, true);
    if (Math.abs(c.v) < 0.05) {
      this._zoomCoast = null;
      if (this._gesture) { this._zooming = false; this.fire('zoomend', { originalEvent: c.event }); }
      else this._endMove({ originalEvent: c.event }, true);
    }
  }

  // A fling or a pinch's zoom still moving fast enough that a tap is meant
  // to stop it; its slow settling tail does not count, so a tap aimed at a
  // country then still picks it.
  _spinning() {
    const f = this._inertia, c = this._zoomCoast, cam = this._camera;
    if (f && Math.hypot(f.vlng * Math.cos(cam.lat * RAD), f.vlat) * RAD * cam.radius() > 120) return true;
    return !!c && Math.abs(c.v) > 0.6;
  }

  // Velocity of each state value over the last 80ms, per second.
  _velocity() {
    const s = this._samples, last = s[s.length - 1];
    if (!last || performance.now() - last.time > 60) return null;
    let first = last;
    for (let i = s.length - 1; i >= 0 && last.time - s[i].time <= 80; i--) first = s[i];
    const dt = (last.time - first.time) / 1000;
    return dt > 0.01 ? { first, last, dt } : null;
  }

  _stepInertia(now) {
    const f = this._inertia;
    if (!f) return;
    const dt = Math.min(64, now - f.last);
    f.last = now;
    const cam = this._camera;
    cam.lng = wrapLng(cam.lng + (f.vlng * dt) / 1000);
    cam.lat = clamp(cam.lat + (f.vlat * dt) / 1000, -85, 85);
    cam.clampNorm();
    f.vlng *= Math.exp(-dt / 350);
    f.vlat *= Math.exp(-dt / 350);
    this._fireMove({ originalEvent: f.event }, true);
    const speed = Math.hypot(f.vlng * Math.cos(cam.lat * RAD), f.vlat) * RAD * cam.radius();
    if (speed < 4) {
      this._inertia = null;
      this._endMove({ originalEvent: f.event }, true);
    }
  }

  _stopInertia() {
    if (!this._inertia) return;
    const f = this._inertia;
    this._inertia = null;
    this._endMove({ originalEvent: f.event }, true);
  }

  // Drags the globe by a screen distance (CSS px), keeping its size.
  _panBy(dx, dy) {
    const cam = this._camera, k = cam.radius();
    const lat = clamp(cam.lat + dy / k / RAD, -85, 85);
    cam.lng = wrapLng(cam.lng - dx / (k * Math.max(0.15, Math.cos(lat * RAD))) / RAD);
    cam.lat = lat;
    cam.clampNorm();
  }

  // Zooms by dz levels keeping the place under the screen point (ax, ay)
  // there, as MapLibre's globe does: exact near the middle of the planet,
  // blending into a gentler move toward the place near its edge, far from
  // the center, off the planet or when the planet is small, where keeping
  // the place exactly would spin the globe.
  _zoomAround(dz, ax, ay) {
    const cam = this._camera, z0 = cam.zoom;
    const loc = cam.unproject(ax, ay);
    cam.setZoom(z0 + dz);
    const actual = cam.zoom - z0;
    if (!actual) return;
    const D = cam.distance(), s = cam.scale(), [cx, cy] = cam.centerPoint();
    const dx = (ax - cx) / s, dy = -(ay - cy) / s, len = Math.hypot(dx, dy, 1);
    // closest approach of the ray to the planet's center, in planet radii
    const ray = (D * Math.hypot(dx, dy)) / len;
    const ramp = (v, a, b) => clamp((v - a) / (b - a), 0, 1);
    const horizon = ramp(ray, 0.95, 0.999);
    const far = Math.exp(-Math.max(ray - 1.3, 0) * 0.5);
    const small = 1 + (0.25 - 1) * ramp(cam.radius() / Math.min(cam.width, cam.height), 0.9, 0.5);
    const slowing = Math.min(far, 1 + (small - 1) * horizon);
    const dLngRaw = wrapLng(loc.lng - cam.lng);
    const factor = (1 - Math.pow(2, -actual)) * slowing;
    let lng = cam.lng + (dLngRaw / (Math.abs(dLngRaw / 180) + 1)) * factor;
    let lat = cam.lat + (loc.lat - cam.lat) * factor;
    const blend = Math.pow(Math.max(ramp(Math.abs(dLngRaw), 45, 85), horizon), 0.25);
    const exact = blend < 1 && this._centerKeeping(loc, dx / len, dy / len, -1 / len, D);
    if (exact) {
      lng = exact.lng + wrapLng(lng - exact.lng) * blend;
      lat = exact.lat + (lat - exact.lat) * blend;
    }
    if (actual < 0) {
      // Zooming out with most of the planet in view, keeping the place under
      // the fingers would turn the globe tens of degrees per level, which
      // reads as a fling: the planet shrinks in place instead.
      const disc = s / Math.sqrt(D * D - 1) / Math.min(cam.width, cam.height);
      const keep = ramp(disc, 0.5, 1.5);
      lng = cam.lng + wrapLng(lng - cam.lng) * keep;
      lat = cam.lat + (lat - cam.lat) * keep;
    }
    cam.setCenter(lng, lat);
    cam.clampNorm();
  }

  // The view center that puts `loc` where the camera-space ray (rx, ry, rz)
  // from the camera at distance D meets the planet, or null.
  _centerKeeping(loc, rx, ry, rz, D) {
    const b = D * rz, disc = b * b - (D * D - 1);
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    const qx = t * rx, qy = t * ry, qz = D + t * rz;
    const R = Math.hypot(qy, qz), sy = Math.sin(loc.lat * RAD);
    if (R < 1e-9 || Math.abs(sy) > R) return null;
    const phi = Math.atan2(qz, qy), a = Math.acos(sy / R), cur = this._camera.lat * RAD;
    const la = [phi + a, phi - a].map((v) => Math.atan2(Math.sin(v), Math.cos(v)))
      .reduce((p, v) => (Math.abs(v - cur) < Math.abs(p - cur) ? v : p));
    if (Math.abs(la) > 85 * RAD) return null;
    const rzc = -qy * Math.sin(la) + qz * Math.cos(la);
    return { lng: wrapLng(loc.lng - Math.atan2(qx, rzc) / RAD), lat: la / RAD };
  }

  // Trackpad scrolls and pinches zoom at once; mouse wheel ticks ease over
  // 200ms. Most browsers send a trackpad pinch as a Ctrl-wheel.
  _onWheel(e, pinchRatio) {
    this.fire('wheel', { originalEvent: e });
    if (!this.scrollZoom.isEnabled() || this._gesture) return;
    if (pinchRatio) return this._wheelZoom(e, 'trackpad', Math.log2(pinchRatio));
    let value = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    if (e.shiftKey && value) value /= 4;
    if (!value) return;
    const w = this._wheel;
    let type = w && performance.now() - w.lastTime < 400 ? w.type : null;
    if (e.ctrlKey || (value % 4.000244140625 !== 0 && Math.abs(value) < 4)) type = 'trackpad';
    else if (value % 4.000244140625 === 0) type = 'wheel';
    else if (!type) type = Math.abs(value) >= 100 && Number.isInteger(value) ? 'wheel' : 'trackpad';
    const rate = type === 'wheel' ? this.scrollZoom._wheelRate : this.scrollZoom._trackpadRate;
    let scale = 2 / (1 + Math.exp(-Math.abs(value * rate)));
    if (value > 0 && scale !== 0) scale = 1 / scale;
    this._wheelZoom(e, type, Math.log2(scale));
  }

  _wheelZoom(e, type, dz) {
    const now = performance.now();
    if (this._anim || this._inertia) this.stop();
    if (!this._wheel) {
      this._wheel = { type, lastTime: now, pending: 0, anchor: null, timer: 0 };
      this._zooming = true;
      this.fire('movestart', { originalEvent: e });
      this.fire('zoomstart', { originalEvent: e });
    }
    const wh = this._wheel;
    wh.type = type;
    wh.lastTime = now;
    wh.event = e;
    wh.anchor = this._pointOf(e);
    if (type === 'trackpad') {
      this._zoomAround(dz, wh.anchor.x, wh.anchor.y);
      this._fireMove({ originalEvent: e }, true);
    } else {
      wh.pending += dz;
      this.triggerRepaint();
    }
    clearTimeout(wh.timer);
    wh.timer = setTimeout(() => {
      if (this._wheel !== wh || Math.abs(wh.pending) > 1e-4) return;
      this._wheel = null;
      this._endMove({ originalEvent: wh.event }, true);
    }, 200);
  }

  _stepWheel(now) {
    const w = this._wheel;
    if (!w || Math.abs(w.pending) < 1e-4) return;
    const dt = Math.min(64, now - (w.stepTime || now - 16));
    w.stepTime = now;
    const part = w.pending * Math.min(1, dt / 70);
    w.pending -= part;
    if (Math.abs(w.pending) < 1e-4) w.pending = 0;
    this._zoomAround(part, w.anchor.x, w.anchor.y);
    this._fireMove({ originalEvent: w.event }, true);
    if (!w.pending) {
      clearTimeout(w.timer);
      w.timer = setTimeout(() => {
        if (this._wheel !== w || w.pending) return;
        this._wheel = null;
        this._endMove({ originalEvent: w.event }, true);
      }, 120);
    }
  }

  // ---- style ------------------------------------------------------------------

  _setStyle(style) {
    for (const [id, spec] of Object.entries(style.sources || {})) this.addSource(id, spec);
    for (const layer of style.layers || []) this.addLayer(layer);
    // the style is applied at once; listeners attached right after
    // construction still hear about it
    setTimeout(() => {
      if (this._removed) return;
      this._styleLoaded = true;
      this.fire('style.load');
      this.fire('styledata', { dataType: 'style' });
      this.triggerRepaint();
    }, 0);
  }

  addSource(id, spec) {
    if (this._sources.has(id)) throw Error(`There is already a source with ID "${id}"`);
    const map = this;
    const src = {
      id, spec, type: spec.type, promoteId: typeof spec.promoteId === 'string' ? spec.promoteId : null,
      features: [], ids: new JsMap(), state: new JsMap(), version: 0, stateVersion: 0, loaded: spec.type !== 'geojson',
      setData(data) { map._setSourceData(src, data); return src; },
      getData: () => Promise.resolve({ type: 'FeatureCollection', features: src.features }),
    };
    this._sources.set(id, src);
    if (spec.type === 'geojson') this._setSourceData(src, spec.data);
    if (spec.type === 'vector') src.vector = new VectorSource(spec, () => this.triggerRepaint(), this._sourceRequests.signal);
    this.triggerRepaint();
    return this;
  }

  getSource(id) { return this._sources.get(id); }

  _setSourceData(src, data) {
    const token = (src.token = (src.token || 0) + 1);
    clearTimeout(src.retryTimer);
    src.retryTimer = null;
    if (typeof data === 'string') {
      src.loaded = false;
      fetch(data, { signal: this._sourceRequests.signal }).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }).then((json) => {
        if (src.token !== token || this._removed) return;
        src.retryDelay = 0;
        this._applySourceData(src, json);
        this.triggerRepaint();
      }).catch((err) => {
        if (this._removed || src.token !== token) return;
        this.fire('error', { error: err, sourceId: src.id });
        // A failed fetch would otherwise leave the map unloaded, repainting
        // every frame forever. Retry with backoff; the render loop idles on
        // this source while the retry waits.
        src.retryDelay = Math.min(30000, (src.retryDelay || 500) * 2);
        src.retryTimer = setTimeout(() => {
          src.retryTimer = null;
          if (src.token === token && !this._removed) this._setSourceData(src, data);
        }, src.retryDelay);
      });
      return;
    }
    this._applySourceData(src, data);
  }

  _applySourceData(src, data) {
    const features = toFeatures(data);
    src.features = features;
    src.ids = new JsMap();
    features.forEach((f, i) => {
      const id = featureKey(f, src.promoteId);
      if (id !== undefined && id !== null) src.ids.set(id, i);
      f.__bbox = bbox(f.geometry);
    });
    src.version++;
    src.loaded = true;
    if (this._coverSource === src.id) this._coverSource = null;
    this.fire('sourcedata', { sourceId: src.id, isSourceLoaded: true, dataType: 'source' });
    this.triggerRepaint();
  }

  addLayer(spec, beforeId) {
    if (this._layers.some((l) => l.id === spec.id)) throw Error(`Layer "${spec.id}" already exists`);
    const layer = {
      id: spec.id, type: spec.type, source: spec.source, spec,
      filter: spec.filter ? compile(spec.filter, 'boolean') : null,
      minzoom: spec.minzoom ?? 0, maxzoom: spec.maxzoom ?? 24,
      props: new LayerProps(spec.type, spec.paint || {}, spec.layout || {}, performance.now()),
      version: 0, mesh: null, meshVersion: -1, styleKey: '',
    };
    const i = beforeId ? this._layers.findIndex((l) => l.id === beforeId) : -1;
    if (i >= 0) this._layers.splice(i, 0, layer); else this._layers.push(layer);
    this.triggerRepaint();
    return this;
  }

  getLayer(id) {
    const l = this._layers.find((x) => x.id === id);
    return l ? Object.assign(l.spec, { id: l.id, type: l.type, source: l.source }) : undefined;
  }

  setPaintProperty(id, name, value) {
    const l = this._layers.find((x) => x.id === id);
    if (!l) return this;
    l.props.setPaint(name, value, performance.now());
    l.version++;
    this.triggerRepaint();
    return this;
  }

  setLayoutProperty(id, name, value) {
    const l = this._layers.find((x) => x.id === id);
    if (!l) return this;
    l.props.setLayout(name, value);
    l.version++;
    this.triggerRepaint();
    return this;
  }

  setFeatureState(target, state) {
    const src = this._sources.get(target.source);
    if (!src || target.id === undefined || target.id === null) return;
    const prev = src.state.get(target.id) || {};
    src.state.set(target.id, { ...prev, ...state });
    src.stateVersion++;
    this.triggerRepaint();
  }

  removeFeatureState(target, key) {
    const src = this._sources.get(target.source);
    if (!src) return;
    if (target.id === undefined) src.state.clear();
    else if (key === undefined) src.state.delete(target.id);
    else {
      const s = src.state.get(target.id);
      if (s) { const next = { ...s }; delete next[key]; src.state.set(target.id, next); }
    }
    src.stateVersion++;
    this.triggerRepaint();
  }

  // Features of fill layers under a screen point, topmost layer first.
  queryRenderedFeatures(point, o = {}) {
    if (point && !Array.isArray(point) && typeof point === 'object' && !('x' in point)) { o = point; point = null; }
    if (!point) return [];
    const p = Point.convert(point);
    const u = this._camera.unproject(p.x, p.y), back = this._camera.project(u.lng, u.lat);
    if (Math.hypot(back.x - p.x, back.y - p.y) > 1.5) return [];
    const zoom = this._camera.styleZoom, out = [];
    const layers = this._layers.filter((l) => l.type === 'fill' && (!o.layers || o.layers.includes(l.id)));
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i], src = this._sources.get(l.source);
      if (!src || l.props.layout('visibility', { zoom }) === 'none') continue;
      for (const f of src.features) {
        if (!f.geometry || !inBbox(f.__bbox, u.lng, u.lat) || !inPolygon(f.geometry, u.lng, u.lat)) continue;
        const id = featureKey(f, src.promoteId);
        if (l.filter && !l.filter.evaluate({ zoom, properties: f.properties || {}, state: src.state.get(id), id })) continue;
        out.push({ type: 'Feature', id, properties: f.properties || {}, geometry: f.geometry, layer: l.spec, source: l.source, state: src.state.get(id) || {} });
      }
    }
    return out;
  }

  // ---- frame ------------------------------------------------------------------

  triggerRepaint() {
    if (this._removed || this._raf) return;
    this._raf = requestAnimationFrame((now) => {
      this._raf = 0;
      this._render(now);
    });
  }

  redraw() {
    this._render(performance.now());
    return this;
  }

  _updateMarkers(moving) {
    for (const m of this._markers) m._update(moving);
  }

  // The kit's root holds the decor fade it computes for the planet's halo
  // and shade, and the classes that switch them and the shooting stars.
  _decor() {
    const root = this._root || (this._root = this._container.closest('.mf-globe'));
    if (!root) return { decor: 1, in: true, shooting: false };
    const v = parseFloat(root.style.getPropertyValue('--decor'));
    const big = window.matchMedia('(min-width: 640px) and (min-height: 561px)').matches;
    const cl = root.classList;
    return { decor: Number.isFinite(v) ? v : 1, in: cl.contains('mf-globe--in'), shooting: big && !cl.contains('mf-globe--play') && !cl.contains('mf-globe--weak') };
  }

  _render(now) {
    if (this._removed || this._lost) return;
    const gl = this._gl, cam = this._camera;
    this._stepAnim(now);
    this._stepGesture();
    this._stepInertia(now);
    this._stepZoomCoast(now);
    this._stepWheel(now);

    const D = cam.distance(), s = cam.scale();
    const [cx, cy] = cam.centerPoint();
    const matrix = cam.matrix();
    this._matrix = matrix;
    const W = cam.width, H = cam.height;
    // the farthest screen corner from the center, as a view angle
    const tx = Math.max(cx, W - cx) / s, ty = Math.max(cy, H - cy) / s;
    const v = {
      now, W, H, dpr: this._pixelRatio, D, s, cx, cy, radius: cam.radius(),
      lon: cam.lng * RAD, lat: cam.lat * RAD, lng: cam.lng, latDeg: cam.lat, zoom: cam.styleZoom,
      matrix: new Float32Array(matrix), proj: new Float32Array(projOnly(cam)),
      globeR: s * Math.tan(Math.asin(1 / D)),
      reach: viewAngle(D, Math.hypot(tx, ty)) * 1.05 + 1e-4,
    };

    const zoom = v.zoom;
    const visible = (l) => l.props.layout('visibility', { zoom }) !== 'none' && zoom >= l.minzoom && zoom < l.maxzoom;
    let busy = false;

    // the one dense line layer drawn as coverage, under which earlier layers blend it
    let coverIndex = -1, border = null;
    for (let i = 0; i < this._layers.length; i++) {
      const l = this._layers[i];
      if (l.type !== 'line' || !visible(l) || !this._coverable(l)) continue;
      coverIndex = i;
      border = this._drawCoverage(l, v);
      break;
    }

    const raster = this._layers.find((l) => l.type === 'raster' && visible(l));
    if (raster) this._tiles.update(v);
    const labels = this._placeLabels(v, visible);

    gl.viewport(0, 0, this._canvas.width, this._canvas.height);
    gl.clearColor(this._space[0], this._space[1], this._space[2], 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const dec = this._decor();
    this._sky.draw(v, { space: this._space, glow: this._glow, glowAlpha: dec.in ? dec.decor : 0, shooting: dec.shooting });

    const bg = this._layers.find((l) => l.type === 'background' && visible(l));
    const sea = bg ? l2rgb(bg.props.paint('background-color', { zoom }, now)) : [0.04, 0.09, 0.16];
    // the planet's surface is drawn first and writes the depth that hides the far side
    this._tiles.draw(v, { base: true, imagery: false, sea, opacity: 1, fade: 0, border });

    for (let i = 0; i < this._layers.length; i++) {
      const l = this._layers[i];
      if (!visible(l) || i === coverIndex) continue;
      const under = coverIndex >= 0 && i < coverIndex ? border : null;
      if (l.props.isTransitioning(now)) busy = true;
      if (l.type === 'raster') {
        const fade = l.props.paint('raster-fade-duration', { zoom }, now);
        busy = this._tiles.draw(v, { base: false, imagery: true, sea, opacity: l.props.paint('raster-opacity', { zoom }, now), fade, border: under }) || busy;
      } else if (l.type === 'fill') this._drawFill(l, v, under);
      else if (l.type === 'line') this._drawLine(l, v);
      else if (l.type === 'circle') this._drawCircle(l, v);
      else if (l.type === 'fill-extrusion') this._drawExtrusion(l, v);
      else if (l.type === 'symbol' && labels.has(l)) this._symbols.draw(v, labels.get(l), l.props.paint('text-opacity', { zoom }, now));
    }
    this._sky.drawShade(v, dec.decor);

    if (raster && this._tiles.busy()) busy = true;
    this.fire('render');

    // shapes and borders building between frames count as loading, so they
    // don't appear after the globe shows
    if (!this._loaded && this._styleLoaded && [...this._sources.values()].every((x) => x.loaded) && (!raster || this._tiles.canDisplay(now))
      && !this._cover.pending() && !this._layers.some((x) => x.meshJob)) {
      this._loaded = true;
      this.fire('load');
    }

    const moving = this.isMoving();
    clearTimeout(this._wakeTimer);
    // Loading cannot finish while a source waits on a retry; its success
    // repaints, so don't spin frames for it meanwhile.
    const loadPending = !this._loaded && ![...this._sources.values()].some((x) => x.retryTimer);
    if (moving || busy || v.labelsFading || loadPending) this.triggerRepaint();
    else {
      const star = dec.shooting ? this._sky.nextShootingStar(now) : Infinity;
      const wait = Math.min(star, raster ? this._tiles.nextRetry - now : Infinity);
      if (wait <= 0) this.triggerRepaint();
      else if (Number.isFinite(wait)) this._wakeTimer = setTimeout(() => this.triggerRepaint(), wait);
    }
  }

  // Polygon borders in one colour and one width are drawn as coverage.
  _coverable(l) {
    const src = this._sources.get(l.source);
    if (!src || !src.features.length) return false;
    const g = src.features.find((f) => f.geometry)?.geometry;
    if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return false;
    const p = l.props;
    return !p.isFeatureDependent('line-color') && !p.isFeatureDependent('line-width') && !l.spec.paint?.['line-dasharray'];
  }

  _drawCoverage(l, v) {
    const src = this._sources.get(l.source);
    const zoom = v.zoom;
    if (this._coverSource !== l.source || this._coverLayer !== l || this._coverVersion !== src.version) {
      const filter = l.filter;
      this._cover.setFeatures(src.features, (f) => !filter || filter.evaluate({ zoom, properties: f.properties || {}, id: featureKey(f, src.promoteId) }));
      this._coverSource = l.source;
      this._coverLayer = l;
      this._coverVersion = src.version;
      this._coverKey = '';
    }
    const color = l.props.paint('line-color', { zoom }, v.now);
    const key = src.stateVersion + ':' + l.version + ':' + (l.props.isTransitioning(v.now) ? v.now : '') + ':' + (l.props.isFeatureDependent('line-opacity') ? '' : zoom);
    if (key !== this._coverKey) {
      this._coverKey = key;
      this._cover.setOpacity((i) => {
        const f = src.features[i], id = featureKey(f, src.promoteId);
        const ctx = { zoom, properties: f.properties || {}, state: src.state.get(id), id };
        return (color ? color.a : 1) * l.props.paint('line-opacity', ctx, v.now);
      });
    }
    const width = l.props.paint('line-width', { zoom }, v.now);
    const tex = this._cover.draw(v, width);
    return tex ? { tex, color: color ? [color.r, color.g, color.b] : [0, 0, 0] } : null;
  }

  _mesh(l, Kind) {
    const src = this._sources.get(l.source);
    if (!src || !src.loaded) return null;
    if (l.meshVersion === src.version) return l.mesh;
    if (l.meshJob && l.meshJob.version === src.version) return null;
    this._dropLayerMesh(l);
    if (!src.features.length) return null;
    const version = src.version, count = src.features.length;
    const done = (mesh) => {
      l.mesh = mesh;
      l.meshVersion = version;
      l.meshJob = null;
      l.styleKey = '';
    };
    if (Kind !== FillMesh) { done(new Kind(this._gl, src.features)); return l.mesh; }
    // Shapes build between frames; a small set finishes here at once.
    l.meshJob = job(buildFillSteps(src.features), (m) => { done(new FillMesh(this._gl, m, count)); this.triggerRepaint(); });
    l.meshJob.version = version;
    if (!runFor(l.meshJob, 4)) schedule(l.meshJob);
    return l.mesh;
  }

  _styleKey(l, src, v) {
    const p = l.props;
    return src.stateVersion + ':' + l.version + ':' + (p.isTransitioning(v.now) ? v.now : '') + ':' + (l.zoomKey ? v.zoom : '');
  }

  _drawFill(l, v, border) {
    const mesh = this._mesh(l, FillMesh);
    if (!mesh) return;
    const src = this._sources.get(l.source), zoom = v.zoom;
    l.zoomKey = true;
    const key = this._styleKey(l, src, v);
    if (key !== l.styleKey) {
      l.styleKey = key;
      mesh.setColors((i) => {
        const f = src.features[i], id = featureKey(f, src.promoteId);
        const ctx = { zoom, properties: f.properties || {}, state: src.state.get(id), id };
        if (l.filter && !l.filter.evaluate(ctx)) return null;
        const c = l.props.paint('fill-color', ctx, v.now);
        if (!c) return null;
        return [c.r, c.g, c.b, c.a * l.props.paint('fill-opacity', ctx, v.now)];
      });
    }
    mesh.draw(v, l.props.paint('fill-layer-opacity', { zoom }, v.now) ?? 1, border);
  }

  _drawLine(l, v) {
    const mesh = this._mesh(l, LineMesh);
    if (!mesh) return;
    const src = this._sources.get(l.source), zoom = v.zoom;
    l.zoomKey = true;
    const key = this._styleKey(l, src, v);
    if (key !== l.styleKey) {
      l.styleKey = key;
      mesh.setStyle((i) => {
        const f = src.features[i], id = featureKey(f, src.promoteId);
        const ctx = { zoom, properties: f.properties || {}, state: src.state.get(id), id };
        if (l.filter && !l.filter.evaluate(ctx)) return null;
        const c = l.props.paint('line-color', ctx, v.now);
        if (!c) return null;
        return { color: [c.r, c.g, c.b, c.a * l.props.paint('line-opacity', ctx, v.now)], width: l.props.paint('line-width', ctx, v.now) };
      });
    }
    const dash = l.props.paint('line-dasharray', { zoom }, v.now);
    mesh.draw(v, { opacity: 1, blur: l.props.paint('line-blur', { zoom }, v.now) || 0, dash: Array.isArray(dash) && dash.length >= 2 ? dash : null });
  }

  // Labels of the visible symbol layers, placed top layer first and by sort
  // key, skipping any that would overlap one already placed.
  _placeLabels(v, visible) {
    const layers = this._layers.filter((l) => l.type === 'symbol' && visible(l) && l.props.paint('text-opacity', { zoom: v.zoom }, v.now) > 0);
    if (!layers.length) return new JsMap();
    this._symbols.beginFrame();
    const out = this._placeLayers(v, layers);
    if (!this._symbols.full) return out;
    // the atlas filled up: start it over and place the frame again, so no
    // label goes missing for a frame
    this._symbols.beginFrame();
    return this._placeLayers(v, layers);
  }

  _placeLayers(v, layers) {
    const out = new JsMap();
    const cam = this._camera, dpr = v.dpr, zoom = v.zoom, placed = [];
    const hit = (b) => placed.some((p) => b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1]);
    for (let li = layers.length - 1; li >= 0; li--) {
      const l = layers[li], src = this._sources.get(l.source);
      if (!src || !src.vector) continue;
      const p = l.props, quads = [];
      const items = this._labelItems(l, src.vector, v);
      const color = cssColor(p.paint('text-color', { zoom }, v.now)), halo = cssColor(p.paint('text-halo-color', { zoom }, v.now));
      const haloWidth = p.paint('text-halo-width', { zoom }, v.now) || 0;
      const style = { color, halo, haloWidth };
      for (const it of items) {
        if (cam.occluded(it.pt.lng, it.pt.lat)) continue;
        const s = cam.project(it.pt.lng, it.pt.lat);
        if (s.x < -50 || s.y < -50 || s.x > v.W + 50 || s.y > v.H + 50) continue;
        it.ctx.zoom = zoom;
        const size = p.layout('text-size', it.ctx);
        // rasterised at the whole size above and drawn scaled, so a zoom
        // rasterises each label again only when it passes a whole size
        const raster = Math.ceil(size);
        const g = this._symbols.label(it.text, raster, style, p.layout('text-max-width', it.ctx) || 10, dpr);
        if (!g) continue;
        const k = size / raster;
        const anchor = p.layout('text-anchor', it.ctx) || 'center';
        const off = p.layout('text-offset', it.ctx) || [0, 0];
        const w = (g.w * k) / dpr, h = (g.h * k) / dpr;
        let x = s.x + off[0] * size - w / 2, y = s.y + off[1] * size - h / 2;
        if (anchor.includes('top')) y = s.y + off[1] * size - (haloWidth + 2);
        if (anchor.includes('bottom')) y = s.y + off[1] * size - h + (haloWidth + 2);
        if (anchor.includes('left')) x = s.x + off[0] * size;
        if (anchor.includes('right')) x = s.x + off[0] * size - w;
        const pad = p.layout('text-padding', it.ctx) || 0;
        const box = [x + haloWidth - pad, y + haloWidth - pad, x + w - haloWidth + pad, y + h - haloWidth + pad];
        const target = hit(box) ? 0 : 1;
        if (target) placed.push(box);
        // Outgoing labels finish fading without blocking the new placement.
        const elapsed = it.collisionTarget === target ? Math.max(0, v.now - it.collisionTime) : 0;
        const step = elapsed / LABEL_COLLISION_FADE_MS;
        const previous = it.collisionOpacity ?? target;
        const opacity = target ? Math.min(1, previous + step) : Math.max(0, previous - step);
        it.collisionTime = v.now;
        it.collisionTarget = target;
        it.collisionOpacity = opacity;
        if (opacity !== target) v.labelsFading = true;

        // Fade before the label's anchor crosses behind the planet.
        const edge = v.globeR - Math.hypot(s.x - v.cx, s.y - v.cy);
        const horizon = clamp(edge / LABEL_HORIZON_FADE_PX, 0, 1);
        if (!opacity || !horizon) continue;
        quads.push({ x: Math.round(x * dpr), y: Math.round(y * dpr), w: g.w * k, h: g.h * k, g, opacity: opacity * horizon });
      }
      out.set(l, quads);
    }
    return out;
  }

  // The layer's named points in the view, by sort key. Each tile's points
  // are filtered and named once per zoom band, and the sorted list is
  // reused while the view keeps the same tiles.
  _labelItems(l, vector, v) {
    const zoom = v.zoom, p = l.props;
    const band = zoomBand(l, zoom);
    const entries = vector.cover(v);
    const memo = l.labelMemo;
    if (memo && memo.band === band && memo.entries.length === entries.length && memo.entries.every((e, i) => e.points === entries[i].points)) return memo.items;
    const tiles = (l.labelTiles ||= new JsMap());
    if (tiles.size > 2048) tiles.clear();
    const items = [];
    for (const e of entries) {
      let c = tiles.get(e.key);
      if (!c || c.points !== e.points || c.band !== band) {
        c = { points: e.points, band, items: [] };
        for (const pt of e.points) {
          const ctx = { zoom, properties: pt.properties, id: undefined };
          if (l.filter && !l.filter.evaluate(ctx)) continue;
          const text = p.layout('text-field', ctx);
          if (!text) continue;
          c.items.push({ pt, ctx, text: String(text), key: p.layout('symbol-sort-key', ctx) ?? 0 });
        }
        tiles.set(e.key, c);
      }
      for (const it of c.items) items.push(it);
    }
    items.sort((a, b) => a.key - b.key);
    l.labelMemo = { band, entries, items };
    return items;
  }

  _featureStyle(l, v, fn) {
    const src = this._sources.get(l.source), zoom = v.zoom;
    return (i) => {
      const f = src.features[i], id = featureKey(f, src.promoteId);
      const ctx = { zoom, properties: f.properties || {}, state: src.state.get(id), id };
      if (l.filter && !l.filter.evaluate(ctx)) return null;
      return fn(ctx);
    };
  }

  _drawCircle(l, v) {
    const mesh = this._mesh(l, CircleMesh);
    if (!mesh) return;
    const src = this._sources.get(l.source), p = l.props, now = v.now;
    l.zoomKey = true;
    const key = this._styleKey(l, src, v);
    if (key !== l.styleKey) {
      l.styleKey = key;
      mesh.setStyle(this._featureStyle(l, v, (ctx) => {
        const c = p.paint('circle-color', ctx, now);
        if (!c) return null;
        return { color: [c.r, c.g, c.b, c.a * p.paint('circle-opacity', ctx, now)], radius: p.paint('circle-radius', ctx, now), blur: p.paint('circle-blur', ctx, now) };
      }));
    }
    mesh.draw(v);
  }

  _drawExtrusion(l, v) {
    const mesh = this._mesh(l, ExtrusionMesh);
    if (!mesh) return;
    const src = this._sources.get(l.source), p = l.props, now = v.now;
    l.zoomKey = true;
    const key = this._styleKey(l, src, v);
    if (key !== l.styleKey) {
      l.styleKey = key;
      mesh.setStyle(this._featureStyle(l, v, (ctx) => {
        const c = p.paint('fill-extrusion-color', ctx, now);
        if (!c) return null;
        return { color: [c.r, c.g, c.b], base: p.paint('fill-extrusion-base', ctx, now), height: p.paint('fill-extrusion-height', ctx, now), gradient: p.paint('fill-extrusion-vertical-gradient', ctx, now) !== false };
      }));
    }
    mesh.draw(v, p.paint('fill-extrusion-opacity', { zoom: v.zoom }, now));
  }

  _dropLayerMesh(l) {
    if (l.meshJob) cancel(l.meshJob);
    l.meshJob = null;
    if (l.mesh) l.mesh.destroy();
    l.mesh = null;
    l.meshVersion = -1;
  }
}

function cssColor(c) {
  return c ? `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})` : 'rgba(0,0,0,0)';
}

// A symbol layer's filter, name and sort key give the same result between
// the fixed zooms its filter compares zoom with (the kit's "from zoom 8"
// rules); any other use of zoom keys the exact zoom.
function zoomBand(l, zoom) {
  const p = l.props;
  if (l.zoomStops === undefined) l.zoomStops = l.filter && l.filter.zoomDependent ? zoomStops(l.spec.filter) : [];
  const stops = l.zoomStops;
  if (!stops || p.isZoomDependent('text-field') || p.isZoomDependent('symbol-sort-key')) return l.version + ':' + zoom;
  let a = 0, b = 0;
  for (const s of stops) {
    if (s < zoom) a++;
    if (s <= zoom) b++;
  }
  return l.version + ':' + a + ':' + b;
}

const COMPARE = new Set(['<', '<=', '>', '>=', '==', '!=']);

// The numbers an expression compares zoom with, or null when zoom enters
// it any other way.
function zoomStops(expr) {
  const stops = [];
  let other = false;
  const isZoom = (e) => Array.isArray(e) && e.length === 1 && e[0] === 'zoom';
  const walk = (e) => {
    if (!Array.isArray(e)) return;
    if (isZoom(e)) { other = true; return; }
    if (COMPARE.has(e[0]) && e.length === 3) {
      if (isZoom(e[1]) && typeof e[2] === 'number') { stops.push(e[2]); return; }
      if (isZoom(e[2]) && typeof e[1] === 'number') { stops.push(e[1]); return; }
    }
    for (const x of e) walk(x);
  };
  walk(expr);
  return other ? null : stops;
}

function l2rgb(c) {
  return c ? [c.r, c.g, c.b] : [0, 0, 0];
}

// The projection part of the camera matrix (camera space to clip).
function projOnly(cam) {
  const D = cam.distance();
  const near = Math.max(1e-6, (D - 1) * 0.5), far = D + 1;
  const f = 1 / Math.tan(18.4349488229 * RAD), aspect = cam.width / cam.height, nf = 1 / (near - far);
  const [cx, cy] = cam.centerPoint();
  const ox = (2 * (cx - cam.width / 2)) / cam.width, oy = (-2 * (cy - cam.height / 2)) / cam.height;
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, -ox, -oy, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}

// Angle from the view center to where a ray `t` (tangent of its angle off
// the axis) meets the sphere, or to the horizon if it misses.
function viewAngle(D, t) {
  const a = t * t + 1, b = -2 * D, c = D * D - 1;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Math.acos(1 / D);
  const k = (-b - Math.sqrt(disc)) / (2 * a);
  return Math.acos(Math.min(1, D - k));
}

function normPadding(p, prev) {
  if (typeof p === 'number') return { top: p, right: p, bottom: p, left: p };
  return { top: p.top ?? prev.top, right: p.right ?? prev.right, bottom: p.bottom ?? prev.bottom, left: p.left ?? prev.left };
}

function lerpPadding(a, b, k) {
  return { top: a.top + (b.top - a.top) * k, right: a.right + (b.right - a.right) * k, bottom: a.bottom + (b.bottom - a.bottom) * k, left: a.left + (b.left - a.left) * k };
}

function slerp(a, b, angle, t) {
  let p;
  if (angle < 1e-9) p = a;
  else {
    const s = Math.sin(angle), ka = Math.sin((1 - t) * angle) / s, kb = Math.sin(t * angle) / s;
    p = [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
  }
  return [Math.atan2(p[0], p[2]) / RAD, Math.asin(clamp(p[1], -1, 1)) / RAD];
}

function toFeatures(data) {
  if (!data) return [];
  if (data.type === 'FeatureCollection') return data.features || [];
  if (data.type === 'Feature') return [data];
  if (data.type) return [{ type: 'Feature', properties: {}, geometry: data }];
  return [];
}

function bbox(g) {
  if (!g) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const walk = (c) => {
    if (typeof c[0] === 'number') { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); return; }
    for (const x of c) walk(x);
  };
  if (g.coordinates) walk(g.coordinates);
  return [w, s, e, n];
}

function inBbox(b, lng, lat) {
  if (!b || lat < b[1] || lat > b[3]) return false;
  return (lng >= b[0] && lng <= b[2]) || (lng + 360 >= b[0] && lng + 360 <= b[2]) || (lng - 360 >= b[0] && lng - 360 <= b[2]);
}

// Even-odd point in polygon, in plain lon/lat (as the kit's own country test).
function inPolygon(g, lng, lat) {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const test = (x) => polys.some((rings) => {
    let inside = false;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > lat) !== (yj > lat) && x < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    return inside;
  });
  return test(lng) || test(lng + 360) || test(lng - 360);
}
