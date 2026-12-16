import {
  CAPITALS,
  CAPITAL_RUN,
  DEFAULT_MODE,
  MAX_SCORE,
  MAX_TRIES,
  MICRO_STATES,
  MODES,
  NO_TIMER_SECONDS,
  PERFECT_WITHIN_KM,
  QUIZ_COUNTRIES,
  QUIZ_COUNTRY_BY_CODE,
  QUIZ_EXIT_MS,
  QUIZ_LANGUAGES,
  QUIZ_LANGUAGE_BY_ID,
  REGIONS,
  TRY_POINTS,
  UN_MEMBERS,
  WORLD_SIZE_KM,
  areFlagTwins,
  buildCountryIndex,
  capitalTier,
  choicePoint,
  choicePoints,
  clusterBounds,
  clusterShare,
  createCountryData,
  effectiveTimePerRound,
  formatMs,
  generateRounds,
  getMode,
  greatCircle,
  haversineKm,
  hintCircle,
  isQuizMode,
  isRegion,
  isSelectableMode,
  loadCountryData,
  lookupCountry,
  outlinePath,
  pickLanguageChoices,
  pointInCountry,
  pointsForDistance,
  polygonsOf,
  poolSize,
  primaryCluster,
  raceRounds,
  boardRounds,
  ringKm,
  ringLine,
  scoreFor,
  scoreGuess,
  scoreGuessDetailed,
  seededRng,
  simplifyRing,
  sphericalCenter,
  totalArea,
  usesPanorama
} from "./chunk-F5NYO3ED.js";

// src/globe/GlobeEngine.tsx
import {
  forwardRef,
  memo,
  useMemo,
  useEffect,
  useImperativeHandle,
  useRef
} from "react";
import {
  addProtocol,
  removeProtocol,
  AttributionControl,
  Map as MapLibreMap,
  setWorkerUrl
} from "maplibre-gl";

// src/globe/styles.ts
var LABEL_SOURCE = "openmaptiles";
var SATELLITE_STYLE = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    satellite: {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Esri, Maxar, Earthstar Geographics, and the GIS User Community"
    },
    [LABEL_SOURCE]: {
      type: "vector",
      url: "https://tiles.openfreemap.org/planet",
      // These tiles carry the full OpenMapTiles schema (roads, buildings,
      // water, …) even though only place labels are read from them, and every
      // tile costs a worker parse plus resident memory. Countries, capitals,
      // and rank≤8 cities are all present by z8, so tiles deeper than that are
      // pure overhead — beyond it the z8 tiles are overzoomed instead of
      // fetching new ones.
      maxzoom: 8,
      attribution: "&copy; OpenMapTiles &copy; OpenStreetMap contributors"
    }
  },
  layers: [
    // Under the imagery, so a tile still in flight reads as deep water rather
    // than a hole. Without it the globe has no floor: spinning at low zoom
    // punched black patches through the planet wherever the raster hadn't
    // arrived, which is the page background showing through its own map. The
    // colour is sampled from Esri's own open ocean, so a tile landing on top
    // of it is not a visible change — the gap simply stops being a gap.
    {
      id: "ocean",
      type: "background",
      paint: { "background-color": "#023647" }
    },
    { id: "satellite", type: "raster", source: "satellite" }
  ]
};
function polygonsStyle(b) {
  return {
    version: 8,
    sources: { countries: { type: "geojson", data: b.countriesUrl } },
    layers: [
      {
        id: "land",
        type: "fill",
        source: "countries",
        paint: { "fill-color": b.fill ?? "#2b3a55" }
      },
      {
        id: "land-line",
        type: "line",
        source: "countries",
        paint: { "line-color": b.line ?? "rgba(255,255,255,0.35)", "line-width": 0.6 }
      }
    ]
  };
}
function styleFor(basemap) {
  if (basemap === "satellite") return SATELLITE_STYLE;
  if ("kind" in basemap) return polygonsStyle(basemap);
  return basemap;
}

// src/globe/GlobeEngine.tsx
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
function isWeakDevice() {
  if (typeof navigator === "undefined") return false;
  const nav = navigator;
  // WebKit reports at most 4 cores on iPhone and iPad, and every Apple device
  // that runs it has more.
  const apple = /iPhone|iPad|iPod/.test(nav.userAgent) || nav.platform === "MacIntel" && nav.maxTouchPoints > 1;
  return !apple && (nav.hardwareConcurrency || 8) <= 4 || (nav.deviceMemory || 8) <= 4;
}
var RING_SOURCE = "engine-rings";
var RING_LAYER = "engine-rings";
var BACKDROP_COLOR = "#01020d";
var GlobeEngine = memo(forwardRef(
  function GlobeEngine2({
    basemap = "satellite",
    workerUrl,
    initialCenter = () => [0, 0],
    initialZoom = 1.3,
    minZoom = 1.1,
    maxZoom = 10,
    backdropClassName,
    starLayers = [],
    starPeriod = 620,
    backdrop,
    backdropColor = BACKDROP_COLOR,
    containerClassName,
    rings,
    leaving = false,
    onReady,
    onNoWebGL,
    doubleClickZoom = false,
    onWeakDevice
  }, ref) {
    const containerRef = useRef(null);
    const starRefs = useRef([]);
    const starCount = starLayers.length;
    const starSetters = useMemo(
      () => Array.from({ length: starCount }, (_, i) => (n) => {
        starRefs.current[i] = n;
      }),
      [starCount]
    );
    const mapRef = useRef(null);
    const styleReadyRef = useRef(false);
    const pendingRef = useRef(/* @__PURE__ */ new Set());
    const initRef = useRef({
      basemap,
      workerUrl,
      initialCenter,
      initialZoom,
      minZoom,
      maxZoom,
      starLayers,
      starPeriod,
      onReady,
      onNoWebGL
    });
    const ringsRef = useRef(rings);
    useEffect(() => {
      ringsRef.current = rings;
    }, [rings]);
    useEffect(() => {
      const el2 = containerRef.current;
      if (!el2) return;
      const {
        basemap: basemap2,
        workerUrl: workerUrl2,
        initialCenter: initialCenter2,
        initialZoom: initialZoom2,
        minZoom: minZoom2,
        maxZoom: maxZoom2,
        starLayers: starLayers2,
        starPeriod: starPeriod2,
        onReady: onReady2,
        onNoWebGL: onNoWebGL2
      } = initRef.current;
      if (workerUrl2) setWorkerUrl(workerUrl2);
      const weak = isWeakDevice();
      const touch = window.matchMedia?.("(pointer: coarse)").matches;
      const phone = touch && el2.clientWidth * el2.clientHeight <= 5e5;
      const native = !!window.ReactNativeWebView;
      const style = styleFor(basemap2);
      let grouped = groupSatellite(style, () => {
        if (!grouped) return;
        grouped.destroy();
        grouped = null;
        // A blocked worker or failed decode must leave the original source usable.
        const restore = () => {
          map.removeLayer("quiz-satellite");
          map.removeSource("satellite");
          map.addSource("satellite", style.sources.satellite);
          map.addLayer(style.layers.find((layer) => layer.id === "quiz-satellite"), LAND);
        };
        if (map.getLayer("quiz-satellite")) restore();
        else map.once("style.load", restore);
      });
      const build = (modest) => new MapLibreMap({
        container: el2,
        style: grouped?.style ?? style,
        center: initialCenter2(),
        zoom: initialZoom2,
        pitch: 0,
        maxPitch: 0,
        minZoom: minZoom2,
        maxZoom: maxZoom2,
        attributionControl: false,
        // Fling inertia, explicit rather than default. The stock deceleration
        // (2500 px/s²) kills a mobile fling almost on release — the planet
        // stopping dead under a finger that just threw it reads as broken.
        // Lower deceleration lets the throw glide out; the options feed the
        // shared inertia the touch pan handler uses too.
        dragPan: {
          linearity: 0.3,
          deceleration: 1400,
          maxSpeed: 1800
        },
        canvasContextAttributes: modest ? {
          alpha: true,
          antialias: false,
          powerPreference: "low-power",
          failIfMajorPerformanceCaveat: false
        } : { alpha: true },
        doubleClickZoom,
        pixelRatio: modest || (!native && (navigator.deviceMemory || 8) <= 4) ? 1 : Math.min(window.devicePixelRatio || 1, phone ? 2 : 1.5),
        // Short tile cross-fade: every in-flight fade is an extra composite
        // per tile per frame, and during a fast pan dozens are in flight at
        // once. 100ms still hides the pop; 300ms was paying triple for it.
        fadeDuration: 100,
        // Stale tile fetches are cancelled the moment a zoom leaves them
        // behind, instead of finishing downloads nothing will ever paint —
        // fast gestures otherwise queue work behind themselves.
        cancelPendingTileRequestsWhileZooming: true,
        // Camera motion always animates, whatever the OS motion setting.
        // MapLibre otherwise runs every non-essential ease at zero duration
        // under reduced motion — double-tap zoom snapping, flings stopping
        // dead — and in a game whose whole feel is the camera, that reads as
        // broken, not considerate. The setting is still honoured where it
        // matters: the ambient star animations stay suppressed (globals.css).
        reduceMotion: false,
        // Cache every zoom level the game spans (1.1–10). The default keeps
        // only ~5 levels' worth, so the wide-globe tiles loaded during the
        // intro get evicted while you're zoomed in — and a fast zoom-out then
        // shows blank planet while they refetch. With the whole range retained,
        // zooming back out re-renders from cache. Cost is modest: cache size is
        // viewport tile count × this, ~200 raster tiles (~50 MB) on a desktop.
        // Cache size is this × the viewport tile count, per source — it's the
        // main knob on resident memory. 6 still keeps the parent tiles a full
        // zoom-out needs (parents shrink geometrically, so the low-zoom levels
        // are nearly free); the default of 5 was only too small by a little.
        // Halved on a weak device: this is the main knob on resident memory, and
        // the machines that refuse a high-performance context are the ones least
        // able to hold ~50 MB of raster tiles.
        maxTileCacheZoomLevels: modest || weak ? 3 : 6
      });
      let map;
      let refused = false;
      try {
        map = build(false);
      } catch {
        el2.replaceChildren();
        try {
          refused = true;
          map = build(true);
        } catch {
          el2.replaceChildren();
          grouped?.destroy();
          const raf = requestAnimationFrame(() => onNoWebGL2?.());
          return () => cancelAnimationFrame(raf);
        }
      }
      mapRef.current = map;
      onWeakDevice?.(weak || refused);
      map.addControl(new AttributionControl({ compact: true }), "bottom-left");
      map.dragRotate.disable();
      // Browsers report a trackpad pinch as a Ctrl-wheel gesture.
      map.on("wheel", ({ originalEvent }) => {
        map.scrollZoom.setZoomRate(originalEvent.ctrlKey ? 0.02 : 0.0035);
      });
      map.touchZoomRotate.disableRotation();
      // A tap is a guess. A quick drag from that same spot must pan.
      // MapLibre 6 bundles tap-drag with pinch and has no separate public switch.
      map.touchZoomRotate._tapDragZoom.disable();
      map.touchPitch.disable();
      map.once("style.load", () => reuseWrappedTwins(map));
      map.keyboard.disableRotation();
      const hostCleanup = onReady2?.(map);
      const updateStars = () => {
        const center = map.getCenter();
        starLayers2.forEach(([, factor], i) => {
          const layer = starRefs.current[i];
          if (layer) {
            const x = (-center.lng * factor % starPeriod2 + starPeriod2) % starPeriod2;
            layer.style.transform = `translate3d(${x.toFixed(2)}px, ${(center.lat * factor).toFixed(2)}px, 0)`;
          }
        });
      };
      if (touch) {
        // Keep the stars inside the viewport without compositing three oversized layers during a drag.
        for (const layer of starRefs.current) {
          if (layer) Object.assign(layer.style, { inset: "0", willChange: "auto" });
        }
      } else {
        map.on("move", updateStars);
        updateStars();
      }
      // Sample camera motion after the intro. Resize only between gestures, since
      // changing the backing buffer during a drag clears the canvas.
      let resizeTimer;
      if (!native && touch && map.getPixelRatio() > 1) map.once("load", () => {
        let last = 0, frames = 0, slow = 0;
        const sample = () => {
          const now = performance.now();
          const elapsed = now - last;
          last = now;
          if (elapsed > 0 && elapsed < 150 && !document.hidden) {
            frames++;
            if (elapsed > 24) slow++;
          }
          if (frames >= 48 && slow < 14) frames = slow = 0;
        };
        map.on("movestart", () => {
          clearTimeout(resizeTimer);
          last = 0;
          if (map.getPixelRatio() > 1) map.on("render", sample);
        });
        map.on("moveend", () => {
          map.off("render", sample);
          if (frames < 48 || slow < 14) return;
          resizeTimer = setTimeout(() => {
            if (map.isMoving()) return;
            frames = slow = 0;
            map.setPixelRatio(map.getPixelRatio() > 1.5 ? 1.5 : 1);
            map.redraw();
          }, 250);
        });
      });
      map.on("load", () => {
        styleReadyRef.current = true;
        syncRings(map, ringsRef.current);
      });
      const pending = pendingRef.current;
      return () => {
        clearTimeout(resizeTimer);
        if (typeof hostCleanup === "function") hostCleanup();
        map.remove();
        grouped?.destroy();
        mapRef.current = null;
        styleReadyRef.current = false;
        pending.forEach((resolve) => resolve());
        pending.clear();
      };
    }, []);
    useEffect(() => {
      const map = mapRef.current;
      if (map && styleReadyRef.current) syncRings(map, rings);
    }, [rings]);
    useEffect(() => {
      const map = mapRef.current;
      if (!leaving || !map) return;
      map.easeTo({
        zoom: map.getZoom() - 1.2,
        pitch: 0,
        duration: 520,
        easing: (t) => t * t * t,
        essential: true
      });
    }, [leaving]);
    useImperativeHandle(ref, () => {
      const moved = (start) => new Promise((resolve) => {
        const map = mapRef.current;
        if (!map) return resolve();
        const done = () => {
          pendingRef.current.delete(done);
          resolve();
        };
        pendingRef.current.add(done);
        map.once("moveend", done);
        start(map);
      });
      return {
        map: () => mapRef.current,
        flyTo: (opts) => moved((m) => m.flyTo(opts)),
        easeTo: (opts) => moved((m) => m.easeTo(opts))
      };
    }, []);
    return /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsxs(
        "div",
        {
          "aria-hidden": true,
          className: backdropClassName,
          style: backdropColor ? { backgroundColor: backdropColor } : void 0,
          children: [
            starLayers.map(([className], i) => /* @__PURE__ */ jsx(
              "div",
              {
                ref: starSetters[i],
                className
              },
              className
            )),
            backdrop
          ]
        }
      ),
      /* @__PURE__ */ jsx("div", { ref: containerRef, className: containerClassName })
    ] });
  }
));
var GlobeEngine_default = GlobeEngine;
// On a globe the covering tiles give a tile a different wrap as the camera turns
// past a quarter of the planet. MapLibre then loads that tile again from scratch
// (a new worker parse and megabytes of uploads, landing as the spin settles),
// although the same tile is still in view under its old wrap. Move a loaded twin
// that is no longer wanted under its old wrap to the new one, as MapLibre already
// does for a tile it takes out of its cache.
function reuseWrappedTwins(map) {
  const managers = map.style?.tileManagers;
  const sample = managers && Object.values(managers)[0];
  const proto = sample && Object.getPrototypeOf(sample);
  const retain = proto?._updateRetainedTiles;
  if (!retain || retain.reusesTwins || !sample._inViewTiles?.getTileById) return;
  proto._updateRetainedTiles = function(idealTileIDs, zoom) {
    const tiles = this._inViewTiles;
    let ideal;
    for (const id of idealTileIDs) {
      if (tiles.getTileById(id.key)) continue;
      ideal ??= new Set(idealTileIDs.map((t) => t.key));
      const { canonical, overscaledZ } = id;
      for (const key of tiles.getAllIds()) {
        const twin = tiles.getTileById(key);
        const t = twin.tileID;
        if (ideal.has(key) || twin.state !== "loaded" || t.overscaledZ !== overscaledZ || !t.canonical.equals(canonical)) continue;
        tiles.deleteTileById(key);
        this._clearTileReloadTimer(key);
        twin.tileID = id;
        tiles.setTile(id.key, twin);
        this._setTileReloadTimer(id.key, twin);
        break;
      }
    }
    return retain.call(this, idealTileIDs, zoom);
  };
  proto._updateRetainedTiles.reusesTwins = true;
}
function syncRings(map, rings) {
  const src = map.getSource(RING_SOURCE);
  if (!rings?.length && !src) return;
  const data = {
    type: "FeatureCollection",
    features: (rings ?? []).map(
      (r) => ringLine(r.lat, r.lng, r.km, {
        id: r.id,
        color: r.color ?? "#fbbf24",
        width: r.width ?? 2.5,
        opacity: r.opacity ?? 0.9
      })
    )
  };
  if (src) {
    src.setData(data);
    return;
  }
  map.addSource(RING_SOURCE, { type: "geojson", data });
  map.addLayer({
    id: RING_LAYER,
    type: "line",
    source: RING_SOURCE,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["get", "color"],
      "line-width": ["get", "width"],
      "line-opacity": ["get", "opacity"]
    }
  });
}

// src/globe/QuizGlobe.tsx
import { useEffect as useEffect2, useLayoutEffect, useRef as useRef2, useState } from "react";
import { LngLat, LngLatBounds, Marker } from "maplibre-gl";

// src/globe/quizMath.ts
var NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
var easeInOutCubic = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
var easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);
var easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
var pitchForZoom = () => 0;
var latScale = (lat) => Math.log2(Math.cos(Math.min(Math.abs(lat), 85.05) * Math.PI / 180));
var revealFlightMs = (correct, km) => correct ? 150 : Math.round(Math.min(2400, 1e3 + km * 0.11));
var REGION_VIEW = {
  Europe: [[-11, 35], [36, 61]],
  Africa: [[-20, -36], [52, 38]],
  Asia: [[25, -11], [150, 56]],
  "North America": [[-130, 6], [-56, 62]],
  "South America": [[-82, -56], [-34, 13]],
  Oceania: [[112, -47], [190, 12]]
};
function insetsChanged(a, b, tolerance = 6) {
  if (!a || !b) return a !== b;
  return ["top", "right", "bottom", "left"].some((k) => Math.abs(a[k] - b[k]) >= tolerance);
}
function dockedInsets(hostW, hostH, cardTop, band = 56, box = 104) {
  const bottom = Math.max(0, hostH - cardTop);
  const short = (hostH - band - bottom) * 0.98 < hostW - 300;
  return { top: short ? band : box, right: 0, bottom, left: 0 };
}
function topInsets(cardBottom, gap = 12) {
  return { top: Math.max(0, cardBottom + gap), right: 0, bottom: 0, left: 0 };
}
function sideInsets(cardRight, band = 56) {
  return { top: band, right: 0, bottom: 0, left: Math.max(0, cardRight) };
}
function metricsKey(norm, pitch, w, h, pad) {
  return `${norm.toFixed(3)}|${pitch.toFixed(1)}|${w}x${h}|${pad.top},${pad.right},${pad.bottom},${pad.left}`;
}
var MetricsCache = class {
  constructor(max = 400) {
    this.max = max;
    this.map = /* @__PURE__ */ new Map();
  }
  get(key, compute) {
    let v = this.map.get(key);
    if (!v) {
      v = compute();
      if (this.map.size >= this.max) this.map.clear();
      this.map.set(key, v);
    }
    return v;
  }
  get size() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
};
function createIdSet(max = 64) {
  const ids = /* @__PURE__ */ new Set();
  return {
    has: (id) => ids.has(id),
    // True the first time an id is marked.
    mark(id) {
      if (ids.has(id)) return false;
      if (ids.size >= max) ids.delete(ids.values().next().value);
      ids.add(id);
      return true;
    }
  };
}
var HINT_PULSE_MS = 560;
var HINT_SETTLE_MS = 300;
function hintPulse(t) {
  return t >= HINT_SETTLE_MS ? null : 0.9 * easeOutCubic(Math.max(0, t) / HINT_SETTLE_MS);
}
function ringCardinals(lat, lng, km) {
  const d = km / 6371;
  const la = lat * Math.PI / 180;
  const lo = lng * Math.PI / 180;
  return [0, 90, 180, 270].map((deg) => {
    const b = deg * Math.PI / 180;
    const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
    const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    return [lo2 * 180 / Math.PI, la2 * 180 / Math.PI];
  });
}
function countUpValue(from, to, t) {
  const k = Math.min(1, Math.max(0, t));
  return Math.round(from + (to - from) * easeOutCubic(k));
}

// src/globe/QuizGlobe.tsx
import { Fragment as Fragment2, jsx as jsx2, jsxs as jsxs2 } from "react/jsx-runtime";
var LAND = "quiz-land";
var EMPTY = { type: "FeatureCollection", features: [] };
var LABEL_MS = 2200;
var ARROW_FAR_KM = 1e4;
var ARROW_PX = 22;
var AIM_STEPS = 48;
// A wrong pick's arrow. Its shaft is longer the farther away the answer is: a
// short stub for a neighbour, full length from `far` km (ARROW_FAR_KM on the
// world, half the farthest two places can be; a board passes half its own
// diagonal). 24 units draw ARROW_PX tall.
function arrowShape(km, far = ARROW_FAR_KM) {
  const w = Math.round(16 + 26 * Math.min(1, km / far));
  return {
    px: w / 24 * ARROW_PX,
    svg: `<svg viewBox="0 0 ${w} 24" aria-hidden="true"><path d="M3 10.5h${w - 14.5}V6l8 6-8 6v-4.5H3z"/></svg>`
  };
}
// The straight line between two places on a flat map, the short way round the
// world: the path a player follows when they turn a north-up globe from one to
// the other. Longitudes run on past 180 so the line has no jump.
function flatPath(from, to, steps) {
  const y = (lat) => Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * Math.PI / 360));
  const dLng = ((to[0] - from[0]) % 360 + 540) % 360 - 180;
  const y1 = y(from[1]);
  const dy = y(to[1]) - y1;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    pts.push([from[0] + f * dLng, (2 * Math.atan(Math.exp(y1 + f * dy)) - Math.PI / 2) * 180 / Math.PI]);
  }
  return pts;
}
var POLE_KEEP_MS = 3e3;
var BEAT_MS = 450;
var HIT_BEAT_MS = 200;
var REVEAL_MAX_ZOOM = 5.2;
var NEAR_MISS_KM = 1800;
// Party clients draw the same view and hint regardless of local RNG calls.
function partyRng(runId, key) {
  if (!runId) return Math.random;
  let seed = 0;
  for (const ch of runId + ":" + key) seed = Math.imul(seed, 31) + ch.charCodeAt(0) | 0;
  return seededRng(seed);
}
var START_LNGS = [-60, 15, 80, 120];
var PALETTE = {
  ocean: "#0b2231",
  // A sea that countries.json holds as a shape (sea: true). The plain globe
  // paints it as ocean. The satellite globe tints it, because the photo there
  // is dark green or black water that looks like a country nobody has found:
  // three parts of this blue over one part photo comes out as the blue of the
  // sea next to it, and the water in the photo still shows.
  sea: "#0b2231",
  land: "#2c5638",
  "land-muted": "#244237",
  hover: "#3d7a4e",
  picked: "#3a8fd6",
  answer: "#4ade80",
  flare: "#eafff0",
  few: "#fcd34d",
  missed: "#fda4af",
  "done-first": "#3f9f62",
  "done-few": "#b8952f",
  "done-missed": "#b23a49",
  wrong: "#ffb3c1",
  border: "rgba(6, 20, 12, 0.75)",
  ring: "#fda4af",
  arc: "#ffffff",
  "arc-glow": "#9fd8ff"
};
var SAT_PALETTE = {
  ...PALETTE,
  ocean: "#023647",
  sea: "rgba(25, 95, 121, 0.75)",
  land: "rgba(0,0,0,0)",
  "land-muted": "rgba(9,17,29,0.46)",
  hover: "rgba(255,255,255,0.16)",
  picked: "rgba(56,189,248,0.42)",
  answer: "rgba(52,211,153,0.6)",
  flare: "#ffffff",
  few: "rgba(251,191,36,0.6)",
  missed: "rgba(244,63,94,0.45)",
  "done-first": "rgba(52,211,153,0.45)",
  "done-few": "rgba(251,191,36,0.45)",
  "done-missed": "rgba(244,63,94,0.45)",
  wrong: "#fb7185",
  border: "rgba(255,255,255,0.45)"
};
var COUNTRY_MAXZOOM = 6;
// A 512px tile covers exactly four 256px Esri tiles one level deeper.
// Keep every source pixel, but give MapLibre a quarter as many tiles to
// track and draw during a spin. Decode and assemble them off the UI thread.
var satelliteId = 0;
var satelliteWorker = `
const requests = new Map();
onmessage = async ({ data: { id, cancel, coords, base } }) => {
  if (cancel) {
    requests.get(id)?.abort();
    return;
  }
  const controller = new AbortController();
  requests.set(id, controller);
  try {
    const [z, y, x] = coords.split("/").map(Number);
    const canvas = new OffscreenCanvas(512, 512);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("No offscreen 2D context");
    await Promise.all([0, 1, 2, 3].map(async (i) => {
      const col = i % 2, row = i >> 1;
      const url = base + [z + 1, y * 2 + row, x * 2 + col].join("/");
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw Error("Satellite tile HTTP " + response.status);
      const image = await createImageBitmap(await response.blob());
      ctx.drawImage(image, col * 256, row * 256);
      image.close();
    }));
    const image = canvas.transferToImageBitmap();
    postMessage({ id, image }, [image]);
  } catch (error) {
    if (!controller.signal.aborted) {
      controller.abort();
      postMessage({ id, error: String(error) });
    }
  } finally {
    requests.delete(id);
  }
};
`;
function groupSatellite(style, fallback) {
  const source = style.sources?.satellite;
  if (source?.tiles?.[0] !== SAT_TILES || source.maxzoom !== 11 ||
      !window.Worker || !window.createImageBitmap || !window.OffscreenCanvas?.prototype.transferToImageBitmap) return;
  const url = URL.createObjectURL(new Blob([satelliteWorker], { type: "text/javascript" }));
  let worker;
  try {
    worker = new Worker(url);
  } catch {
    return;
  } finally {
    URL.revokeObjectURL(url);
  }
  const scheme = "quizsat" + ++satelliteId;
  const prefix = scheme + "://";
  const base = SAT_TILES.split("{")[0];
  const jobs = new Map();
  let nextId = 0;
  let working = false;
  function destroy() {
    worker.terminate();
    removeProtocol(scheme);
    for (const job of jobs.values()) job.reject(new DOMException("Aborted", "AbortError"));
    jobs.clear();
  }
  worker.onerror = fallback;
  worker.onmessage = ({ data: { id, image, error } }) => {
    const job = jobs.get(id);
    if (!job) return image?.close();
    jobs.delete(id);
    if (error) {
      job.reject(Error(error));
      // Once the worker has proved it can decode images, a failed tile
      // should use MapLibre's parent tile, never reload the entire globe.
      if (!working) fallback();
    } else {
      working = true;
      job.resolve({ data: image });
    }
  };
  addProtocol(scheme, ({ url }, { signal }) => new Promise((resolve, reject) => {
    const id = ++nextId;
    jobs.set(id, { resolve, reject });
    worker.postMessage({ id, coords: url.slice(prefix.length), base });
    signal.addEventListener("abort", () => {
      if (!jobs.delete(id)) return;
      worker.postMessage({ id, cancel: true });
      reject(signal.reason);
    }, { once: true });
  }));
  const satellite = { ...source, tiles: [prefix + "{z}/{y}/{x}"], tileSize: 512, maxzoom: 10 };
  return { style: { ...style, sources: { ...style.sources, satellite } }, destroy };
}
var SAT_TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
var alphaOf = (color) => {
  const m = /^rgba\([^)]*,\s*([\d.]+)\s*\)$/.exec(color.trim());
  return m ? Number(m[1]) : 1;
};
var tierFill = (p, t) => t === "few" ? p.few : t === "missed" ? p.missed : p.answer;
var NAMES_SOURCE = "quiz-names";
var NAMES_LAYER = "quiz-names";
var CITIES_LAYER = "quiz-names-cities";
var NAME_LAYERS = [NAMES_LAYER, CITIES_LAYER];
// The names' source and layers, added the first time names are asked for
// (never in the opening style: the map's "load", which shows the globe,
// waits for every source in it, and these tiles come from another server).
function addNames(map) {
  if (map.getSource(NAMES_SOURCE)) return;
  // The page's language where the tiles have it.
  const lang = (typeof document !== "undefined" && document.documentElement.lang || "en").slice(0, 2).toLowerCase();
  const fade = (ms) => ({ duration: ms, delay: 0 });
  // Fetch detailed place tiles only when the answer view shows names.
  map.addSource(NAMES_SOURCE, { type: "vector", url: "https://tiles.openfreemap.org/planet", maxzoom: 11, attribution: "&copy; OpenMapTiles &copy; OpenStreetMap contributors" });
  const before = map.getLayer("quiz-arc-head-glow") ? "quiz-arc-head-glow" : void 0;
  for (const layer of [{
        id: NAMES_LAYER,
        type: "symbol",
        source: NAMES_SOURCE,
        "source-layer": "place",
        filter: ["==", ["get", "class"], "country"],
        layout: {
          visibility: "none",
          "text-field": ["coalesce", ["get", `name:${lang}`], ["get", "name:latin"], ["get", "name"]],
          "text-font": ["Noto Sans Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 1, ["match", ["get", "rank"], [1, 2], 12, 10], 4, ["match", ["get", "rank"], [1, 2], 16, 13], 6, 15],
          "text-max-width": 7,
          "text-padding": 4,
          "symbol-sort-key": ["get", "rank"]
        },
        paint: { "text-color": "#ffffff", "text-halo-color": "rgba(2, 8, 5, 0.95)", "text-halo-width": 2, "text-halo-blur": 0.5, "text-opacity": 0, "text-opacity-transition": fade(500) }
      }, {
        // National capitals, and the biggest other cities once zoomed in.
        id: CITIES_LAYER,
        type: "symbol",
        source: NAMES_SOURCE,
        "source-layer": "place",
        minzoom: 2.5,
        // Only capitals and the very largest cities from afar (a reveal's
        // own view stays uncluttered); each step closer adds the next size
        // down, then towns at zoom 9 and villages at zoom 11.
        filter: ["any",
          ["all", ["==", ["get", "class"], "city"], ["any",
            ["==", ["get", "capital"], 2],
            ["<=", ["get", "rank"], 2],
            ["all", [">=", ["zoom"], 5.5], ["<=", ["get", "rank"], 4]],
            ["all", [">=", ["zoom"], 6.5], ["<=", ["get", "rank"], 6]],
            [">=", ["zoom"], 8]
          ]],
          ["all", ["==", ["get", "class"], "town"], [">=", ["zoom"], 9]],
          ["all", ["==", ["get", "class"], "village"], [">=", ["zoom"], 11]]
        ],
        layout: {
          visibility: "none",
          "text-field": ["coalesce", ["get", `name:${lang}`], ["get", "name:latin"], ["get", "name"]],
          "text-font": ["Noto Sans Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 2.5, ["case", ["==", ["get", "capital"], 2], 12.5, 11.5], 6, ["case", ["==", ["get", "capital"], 2], 16, 14], 9, ["match", ["get", "class"], "village", 11, "town", 13, 17]],
          "text-anchor": "top",
          "text-offset": [0, 0.35],
          "text-max-width": 7,
          "text-padding": 3,
          "symbol-sort-key": ["case", ["==", ["get", "capital"], 2], 0, ["match", ["get", "class"], "village", 200, "town", 100, ["coalesce", ["get", "rank"], 50]]]
        },
        paint: { "text-color": "#ffffff", "text-halo-color": "rgba(2, 8, 5, 0.95)", "text-halo-width": 2, "text-halo-blur": 0.5, "text-opacity": 0, "text-opacity-transition": fade(500) }
      }]) map.addLayer(layer, before);
}
function quizStyle(url, p, sat, bordersUrl, showBorders = true, contextUrl, contextSkip) {
  const geo = { type: "geojson", data: EMPTY, maxzoom: COUNTRY_MAXZOOM };
  const fade = (ms) => ({ duration: ms, delay: 0 });
  const style = {
    version: 8,
    projection: { type: "globe" },
    ...sat ? { glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf" } : {},
    sky: { "sky-color": "rgba(0,0,0,0)", "horizon-color": "rgba(0,0,0,0)", "fog-color": "rgba(0,0,0,0)", "atmosphere-blend": 0 },
    sources: {
      // Only thin borders and fills use this geometry. Keep an 8px margin
      // across seams instead of tessellating 128px of each adjacent tile.
      countries: { type: "geojson", data: url, promoteId: "code", buffer: 8, maxzoom: COUNTRY_MAXZOOM },
      answer: geo,
      arc: geo,
      arcHead: geo,
      links: geo,
      micro: geo,
      beacon: geo,
      beaconPulse: geo,
      celebrate: geo,
      ...bordersUrl ? { borders: { type: "geojson", data: bordersUrl, maxzoom: COUNTRY_MAXZOOM } } : {},
      // A board's surroundings (the world's countries): lines only, so the
      // player still sees where the board's country sits among its neighbours.
      ...contextUrl ? { context: { type: "geojson", data: contextUrl, maxzoom: COUNTRY_MAXZOOM } } : {},
      ...sat ? { satellite: { type: "raster", tiles: [SAT_TILES], tileSize: 256, maxzoom: 11, attribution: "Esri, Maxar, Earthstar Geographics, and the GIS User Community" } } : {}
    },
    layers: [
      { id: "quiz-ocean", type: "background", paint: { "background-color": p.ocean } },
      ...sat ? [{ id: "quiz-satellite", type: "raster", source: "satellite", paint: { "raster-fade-duration": 100 } }] : [],
      { id: LAND, type: "fill", source: "countries", paint: { "fill-color": landExpr(p) } },
      { id: "quiz-micro", type: "fill", source: "micro", paint: { "fill-color": ["coalesce", ["get", "color"], "rgba(255, 255, 255, 0.45)"] } },
      { id: "quiz-answer", type: "fill", source: "answer", paint: { "fill-color": p.answer, "fill-opacity": 0, "fill-opacity-transition": fade(700) } },
      // The flash level is the layer's opacity, a uniform. Feature state holds only
      // each country's colour and its share of the brightest flash.
      { id: "quiz-flare", type: "fill", source: "countries", paint: { "fill-layer-opacity": 0, "fill-layer-opacity-transition": fade(0), "fill-color": ["let", "c", ["to-rgba", ["to-color", ["coalesce", ["feature-state", "flareColor"], "rgba(0,0,0,0)"]]], ["rgba", ["at", 0, ["var", "c"]], ["at", 1, ["var", "c"]], ["at", 2, ["var", "c"]], ["*", ["at", 3, ["var", "c"]], ["coalesce", ["feature-state", "flareScale"], 1]]]], "fill-opacity": 0, "fill-opacity-transition": fade(0) } },
      // The board's own country is left out: its outline is its states' edges.
      ...contextUrl ? [{ id: "quiz-context-borders", type: "line", source: "context", filter: ["all", ["!=", ["get", "sea"], true], ["!=", ["get", "code"], contextSkip ?? ""]], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": p.border, "line-opacity": 0.5, "line-width": sat ? ["interpolate", ["linear"], ["zoom"], 2, 1, 6, 2] : ["interpolate", ["linear"], ["zoom"], 1, 0.4, 5, 1.1] } }] : [],
      { id: "quiz-borders", type: "line", source: bordersUrl ? "borders" : "countries", filter: ["!=", ["get", "sea"], true], layout: { "line-join": "round", "line-cap": "round", visibility: showBorders ? "visible" : "none" }, paint: { "line-color": p.border, ...bordersUrl ? {} : { "line-opacity": ["case", ["boolean", ["feature-state", "muted"], false], 0.46, 1] }, "line-width": sat ? ["interpolate", ["linear"], ["zoom"], 2, 1.3, 6, 2.6] : ["interpolate", ["linear"], ["zoom"], 1, 0.5, 5, 1.4] } },
      { id: "quiz-arc-glow", type: "line", source: "arc", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": p["arc-glow"], "line-width": 9, "line-opacity": 0.22, "line-blur": 6, "line-opacity-transition": fade(400) } },
      { id: "quiz-arc", type: "line", source: "arc", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": p.arc, "line-width": 2.4, "line-dasharray": [2, 1.6], "line-opacity": 0.95, "line-opacity-transition": fade(400) } },
      { id: "quiz-links-glow", type: "line", source: "links", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": p["arc-glow"], "line-width": 8, "line-opacity": 0, "line-blur": 6, "line-opacity-transition": fade(500) } },
      { id: "quiz-links", type: "line", source: "links", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": p.arc, "line-width": 2.2, "line-dasharray": [2, 1.6], "line-opacity": 0, "line-opacity-transition": fade(500) } },
      { id: "quiz-arc-head-glow", type: "circle", source: "arcHead", paint: { "circle-radius": 12, "circle-color": p["arc-glow"], "circle-opacity": 0.4, "circle-blur": 1, "circle-pitch-alignment": "map" } },
      { id: "quiz-arc-head", type: "circle", source: "arcHead", paint: { "circle-radius": 4.5, "circle-color": p.arc, "circle-blur": 0.3, "circle-pitch-alignment": "map" } },
      { id: "quiz-celebrate", type: "line", source: "celebrate", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-opacity": ["get", "opacity"], "line-width": 2.5 } },
      // MapFinder's beacons: a soft disc on the ground, the pulse rings, the column.
      { id: "quiz-beacon-disc", type: "fill", source: "beacon", filter: ["==", ["get", "kind"], "disc"], paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "opacity"] } },
      { id: "quiz-beacon-ring", type: "line", source: "beaconPulse", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-opacity": ["get", "opacity"], "line-width": 2.5 } },
      { id: "quiz-beacon-column", type: "fill-extrusion", source: "beacon", filter: ["==", ["get", "kind"], "column"], paint: { "fill-extrusion-color": ["get", "color"], "fill-extrusion-base": ["get", "base"], "fill-extrusion-height": ["get", "height"], "fill-extrusion-opacity": 0.72, "fill-extrusion-vertical-gradient": true } }
    ]
  };
  // Hidden layers let MapLibre skip tile coverage for empty overlays on every pan.
  for (const layer of style.layers) {
    if (style.sources[layer.source] === geo) layer.layout = { ...layer.layout, visibility: "none" };
  }
  return style;
}
function landExpr(p) {
  return [
    "case",
    ["==", ["get", "sea"], true],
    p.sea,
    ["boolean", ["feature-state", "picked"], false],
    p.picked,
    // An answered country keeps its wash under the pointer: the hover wash is
    // only for land that can still be the answer.
    ["==", ["feature-state", "done"], "first"],
    p["done-first"],
    ["==", ["feature-state", "done"], "few"],
    p["done-few"],
    ["==", ["feature-state", "done"], "missed"],
    p["done-missed"],
    ["boolean", ["feature-state", "muted"], false],
    p["land-muted"],
    ["boolean", ["feature-state", "hover"], false],
    ["interpolate", ["linear"], ["number", ["feature-state", "flare"], 0], 0, ["to-color", p.hover], 1, ["to-color", p.land]],
    p.land
  ];
}
function readPalette(el2, sat) {
  const cs = getComputedStyle(el2);
  const out = { ...sat ? SAT_PALETTE : PALETTE };
  Object.keys(out).forEach((k) => {
    const v = cs.getPropertyValue(`--mf-${sat ? "sat" : "globe"}-${k}`).trim();
    if (v) out[k] = v;
  });
  return out;
}
var reducedMotion = () => false;
var fc = (features) => ({ type: "FeatureCollection", features });
var line = (coordinates) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });
var MARK_SHRINK_MS = 320;
var MARK_SCALE = 0.42;
var MARK_HOVER_PX = 20;
var distToSegment = (p, a, b) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
};
function projectAltitude(map, lat, lng, altM, p) {
  const t = map._camera.transform;
  const lo = lng * Math.PI / 180;
  const la = lat * Math.PI / 180;
  const k = 1 + altM / 63710088e-1;
  const x = Math.sin(lo) * Math.cos(la) * k;
  const y = Math.sin(la) * k;
  const z = Math.cos(lo) * Math.cos(la) * k;
  const cx = p[0] * x + p[4] * y + p[8] * z + p[12];
  const cy = p[1] * x + p[5] * y + p[9] * z + p[13];
  const cw = p[3] * x + p[7] * y + p[11] * z + p[15];
  if (!(cw > 0)) return null;
  return { x: (cx / cw * 0.5 + 0.5) * t.width, y: (0.5 - cy / cw * 0.5) * t.height };
}
var BEACON_RADIUS_KM = 60;
var BEACON_DISC_SCALE = 1.9;
var BEACON_BASE_M = 18e3;
var BEACON_HEIGHT_M = 7e5;
var BEACON_RISE_MS = 420;
var BEACON_PULSE_S = 2.2;
var BEACON_GUESS = "#22d3ee";
var BEACON_ANSWER = "#fb7185";
var BEACON_GOLD = "#fbbf24";
function discRing(lng, lat, km, steps = 48) {
  const out = [];
  const dLat = km / 111.32;
  const dLng = km / (111.32 * Math.max(0.05, Math.cos(lat * Math.PI / 180)));
  for (let i = 0; i <= steps; i++) {
    const a = i / steps * Math.PI * 2;
    out.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return out;
}
function el(tag, className, parent) {
  const n = document.createElement(tag);
  n.className = className;
  parent?.append(n);
  return n;
}
function QuizGlobe(props) {
  const {
    countriesUrl,
    pin,
    reveal,
    roundKey,
    insets,
    painted = [],
    splash = null,
    labels = [],
    stamp = null,
    hint = null,
    leaving = false,
    className = "",
    backdrop
  } = props;
  const engineRef = useRef2(null);
  const rootRef = useRef2(null);
  const [ready, setReady] = useState(false);
  const [weak, setWeak] = useState(false);
  const [tip, setTip] = useState(null);
  const tipRef = useRef2(null);
  const tipAt = useRef2({ x: 0, y: 0 });
  const placeTip = (x, y) => {
    tipAt.current = { x, y };
    const n = tipRef.current;
    const host = rootRef.current;
    if (!n || !host) return;
    const W = host.clientWidth;
    const H = host.clientHeight;
    const w = n.offsetWidth;
    const h = n.offsetHeight;
    const left = Math.max(8, Math.min(Math.max(8, W - w - 8), x - w / 2));
    let top = y - 14 - h;
    if (top < 8) top = y + 24;
    top = Math.max(8, Math.min(Math.max(8, H - h - 8), top));
    n.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  };
  useLayoutEffect(() => {
    if (tip) placeTip(tipAt.current.x, tipAt.current.y);
  }, [tip]);
  const live = useRef2(props);
  useLayoutEffect(() => {
    live.current = props;
  });
  const s = useRef2({
    map: null,
    ready: false,
    revealing: false,
    probing: false,
    insetsPending: false,
    waitingMoveEnd: null,
    home: 1.5,
    homeNorm: 1.5,
    homeCenter: null,
    // The last reveal used the pair camera (capitals): the next round pulls
    // back out to the planet, as MapFinder's does, and drops the card padding.
    lastPair: false,
    palette: PALETTE,
    pin: null,
    pole: null,
    picked: null,
    hover: null,
    painted: /* @__PURE__ */ new Map(),
    muted: /* @__PURE__ */ new Set(),
    labels: /* @__PURE__ */ new Map(),
    landed: createIdSet(),
    metrics: new MetricsCache(),
    timers: /* @__PURE__ */ new Set(),
    rafs: { arc: 0, ring: 0, beacon: 0, celebrate: 0, flare: 0 },
    glBeacons: [],
    settledBeacons: null,
    flares: [],
    drop: "a"
  }).current;
  const later = (ms, fn) => {
    const t = setTimeout(() => {
      s.timers.delete(t);
      if (s.map) fn();
    }, ms);
    s.timers.add(t);
    return t;
  };
  const cancel = (t) => {
    if (t === void 0) return;
    clearTimeout(t);
    s.timers.delete(t);
  };
  const ins = () => live.current.insets || NO_INSETS;
  const homeCamera = () => s.homeCenter ? { zoom: s.home, center: s.homeCenter } : { zoom: s.home };
  // Is this screen point on the globe? A point in the space around it
  // unprojects to the nearest place on the globe's edge, so going there and
  // back lands somewhere else.
  const onGlobe = (map, px, py) => {
    const back = map.project(map.unproject([px, py]));
    return Math.abs(back.x - px) < 1.5 && Math.abs(back.y - py) < 1.5;
  };
  const edgeDistance = (map, x, y, dx, dy) => {
    let lo = 0;
    let hi = 2e4;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (onGlobe(map, x + dx * mid, y + dy * mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const globeMetrics = (map) => {
    const p = map.project(map.getCenter());
    const c = map.getContainer();
    const pitch = map.getPitch();
    const norm = map.getZoom() - latScale(map.getCenter().lat);
    const shape = s.metrics.get(metricsKey(norm, pitch, c.clientWidth, c.clientHeight, map.getPadding()), () => {
      if (pitch < 0.5) return { dy: 0, r: edgeDistance(map, p.x, p.y, 1, 0) };
      const up = edgeDistance(map, p.x, p.y, 0, -1);
      const down = edgeDistance(map, p.x, p.y, 0, 1);
      const dy = (down - up) / 2;
      return { dy, r: edgeDistance(map, p.x, p.y + dy, 1, 0) };
    });
    return { x: p.x, y: p.y + shape.dy, r: shape.r };
  };
  const probe = (map, fn) => {
    const saved = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding() };
    s.probing = true;
    try {
      return fn();
    } finally {
      map.jumpTo(saved);
      s.probing = false;
    }
  };
  const homeZoom = (map, i) => {
    const c = map.getContainer();
    const w = c.clientWidth - i.left - i.right;
    const h = c.clientHeight - i.top - i.bottom;
    if (w <= 0 || h <= 0) return map.getZoom();
    const target = (live.current.homeFill ?? (live.current.docked ? 0.49 : 0.46)) * Math.min(w, h);
    return probe(map, () => {
      let z = map.getZoom();
      for (let k = 0; k < 4; k++) {
        map.jumpTo({ zoom: z, pitch: 0, bearing: 0 });
        const { r } = globeMetrics(map);
        if (!r || !Number.isFinite(r)) break;
        const step = Math.log2(target / r);
        z += step;
        if (Math.abs(step) < 5e-3) break;
      }
      return z;
    });
  };
  // The planet while a run waits for its first question: a step smaller than
  // home, or with a host's insets (its intro's words) the whole planet filling
  // the room they leave (a region's box would zoom past them).
  const openingZoom = (map) => Math.max(0.4, Math.min(1.55, live.current.insets ? homeZoom(map, ins()) : s.home - 0.5));
  const fitBox = (map, i, box) => {
    const c = map.getContainer();
    const W = c.clientWidth;
    const H = c.clientHeight;
    const top = Math.min(i.top, 60);
    const margin = H - top - i.bottom < 300 ? 6 : 16;
    const fw = W - i.left - i.right - 2 * margin;
    const fh = H - top - i.bottom - 2 * margin;
    if (fw <= 0 || fh <= 0) return null;
    const fcx = (i.left + W - i.right) / 2;
    const fcy = (top + H - i.bottom) / 2;
    const [[w, so], [e, n]] = box;
    const pts = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      pts.push([w + (e - w) * t, so], [w + (e - w) * t, n], [w, so + (n - so) * t], [e, so + (n - so) * t]);
    }
    return probe(map, () => {
      let center = [(w + e) / 2, (so + n) / 2];
      let zoom = map.getZoom();
      for (let k = 0; k < 8; k++) {
        map.jumpTo({ center, zoom, pitch: 0, bearing: 0, padding: i });
        const ps = pts.map((p) => map.project(p));
        const xs = ps.map((p) => p.x);
        const ys = ps.map((p) => p.y);
        const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        const step = Math.log2(Math.min(fw / (maxX - minX), fh / (maxY - minY)));
        const dx = (minX + maxX) / 2 - fcx;
        const dy = (minY + maxY) / 2 - fcy;
        const u = map.unproject([fcx + dx, fcy + dy]);
        center = [u.lng, u.lat];
        zoom += step;
        if (Math.abs(step) < 5e-3 && Math.abs(dx) < 1 && Math.abs(dy) < 1) break;
      }
      return Number.isFinite(zoom) ? { center: LngLat.convert(center), zoom } : null;
    });
  };
  const setHome = (map) => {
    const i = ins();
    let zoom = homeZoom(map, i);
    let center = null;
    // A board brings its own box (the country the player picked).
    const box = live.current.frame ?? REGION_VIEW[live.current.region ?? "all"];
    const fit = box ? fitBox(map, i, box) : null;
    if (fit) {
      zoom = Math.max(zoom, fit.zoom);
      center = fit.center;
    }
    s.home = zoom;
    s.homeCenter = center;
    s.homeNorm = zoom - latScale((center || map.getCenter()).lat);
    return zoom;
  };
  const removeMarker = (marker, outClass, ms) => {
    if (!marker) return;
    marker.getElement().classList.add(outClass);
    later(ms, () => marker.remove());
  };
  const setFeature = (id, state) => {
    try {
      s.map?.setFeatureState({ source: "countries", id }, state);
    } catch {
    }
  };
  const smoothFade = (t) => t * t * (3 - 2 * t);
  const stepFlares = (now) => {
    s.flares = s.flares.filter((f) => {
      const t = Math.max(0, now - f.t0);
      if (t >= f.up && f.atPeak) {
        const fn = f.atPeak;
        f.atPeak = void 0;
        fn();
      }
      if (t >= f.up + f.hold + f.down) {
        setFeature(f.code, { flare: 0, flareColor: "rgba(0,0,0,0)", flareScale: 1 });
        return false;
      }
      f.now = t < f.up ? f.from + (f.peak - f.from) * smoothFade(t / f.up) : t < f.up + f.hold ? f.peak : f.peak * (1 - smoothFade((t - f.up - f.hold) / f.down));
      return true;
    });
    // A feature-state change re-uploads the paint buffers of every tile the
    // country touches, for every layer on the source. Flashes started together
    // share one curve, so the brightest level goes in the layer's opacity and a
    // country's state changes only when its colour or share changes.
    const top = s.flares.reduce((max, f) => Math.max(max, f.now), 0);
    for (const f of s.flares) {
      const scale = top > 0 ? f.now / top : 1;
      const state = {};
      if (f.shownColor !== f.color) state.flareColor = f.shownColor = f.color;
      if (f.shownScale !== scale) state.flareScale = f.shownScale = scale;
      // landExpr fades the hover wash with the flash.
      if (s.hover === f.code) state.flare = f.now;
      if (Object.keys(state).length) setFeature(f.code, state);
    }
    s.map?.setPaintProperty("quiz-flare", "fill-opacity", top);
    s.rafs.flare = s.flares.length ? requestAnimationFrame(stepFlares) : 0;
    if (!s.flares.length) s.map?.setPaintProperty("quiz-flare", "fill-layer-opacity", 0);
  };
  const flareTo = (codes, color, peak, up, hold, down, atPeak) => {
    if (!codes.length) {
      atPeak?.();
      return;
    }
    const t0 = performance.now();
    codes.forEach((code, i) => {
      const old = s.flares.find((f) => f.code === code);
      s.flares = s.flares.filter((f) => f !== old);
      const waiting = old?.atPeak;
      const mine = i === 0 ? atPeak : void 0;
      const from = old?.now ?? 0;
      s.flares.push({ code, color, peak, up, hold, down, t0, from, now: from, atPeak: waiting || mine ? () => {
        waiting?.();
        mine?.();
      } : void 0 });
    });
    if (!s.rafs.flare) {
      // Zero layer opacity skips an entire globe fill and outline between
      // flashes. Changing layout visibility would reload the countries source.
      s.map?.setPaintProperty("quiz-flare", "fill-layer-opacity", 1);
      s.rafs.flare = requestAnimationFrame(stepFlares);
    }
  };
  const dimFlares = (ms) => {
    const t0 = performance.now();
    for (const f of s.flares) {
      f.atPeak?.();
      Object.assign(f, { atPeak: void 0, peak: f.now, up: 0, hold: 0, down: ms, t0 });
    }
  };
  const flash = (codes, color, peak, then) => {
    if (!s.map || !s.ready || s.revealing) {
      then?.();
      return;
    }
    flareTo(codes, color, peak, 80, 140, 420, then);
  };
  const setHover = (id) => {
    const map = s.map;
    if (!map || s.hover === id) return;
    if (s.hover != null) setFeature(s.hover, { hover: false });
    if (id != null) setFeature(id, { hover: true });
    s.hover = id;
    map.getCanvas().style.cursor = id != null ? "pointer" : "";
  };
  const [startLng] = useState(() => START_LNGS[Math.floor(partyRng(props.partyRunId, "start")() * START_LNGS.length)]);
  const [sat] = useState(() => (props.basemap ?? "satellite") === "satellite");
  const [style] = useState(() => quizStyle(countriesUrl, sat ? SAT_PALETTE : PALETTE, sat, props.bordersUrl, props.showBorders ?? true, props.contextUrl, props.contextSkip));
  const activeOverlays = useRef2(new Set()).current;
  const setOverlay = (map, id, data) => {
    const show = data.type !== "FeatureCollection" || data.features.length > 0;
    if (!show && !activeOverlays.has(id)) return;
    if (show !== activeOverlays.has(id)) {
      if (show) activeOverlays.add(id);
      else activeOverlays.delete(id);
      for (const layer of style.layers) {
        if (layer.source === id) map.setLayoutProperty(layer.id, "visibility", show ? "visible" : "none");
      }
    }
    map.getSource(id)?.setData(data);
  };
  const onReady = (map) => {
    s.map = map;
    activeOverlays.clear();
    if (typeof location !== "undefined" && location.hostname === "localhost") {
      Reflect.set(window, "__mfQuizMap", map);
    }
    map.doubleClickZoom.disable();
    // The default keyboard handler pins numeric zoom, which changes the
    // visible globe radius with latitude. Let panBy preserve that radius.
    const canvas = map.getCanvas();
    let heldKey = null;
    let panFrame = 0;
    const stopPan = () => {
      cancelAnimationFrame(panFrame);
      heldKey = null;
    };
    const releasePan = (e) => {
      if (e.key === heldKey) stopPan();
    };
    const panArrow = (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const x = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      const y = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
      if (!x && !y) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || heldKey === e.key) return;
      stopPan();
      heldKey = e.key;
      map.panBy([x * 135, y * 135], {
        duration: 180, easeId: "keyboardHandler", easing: (t) => t * (2 - t), essential: true
      }, { originalEvent: e });
      // Join the tap at its easing tail, independent of OS key repeat.
      const start = performance.now() + 120;
      let last = start;
      const glide = (now) => {
        if (now > last) {
          const t = Math.min(1, (now - start) / 900);
          const speed = 500 + 1250 * t * t * (3 - 2 * t);
          const distance = speed * Math.min(34, now - last) / 1e3;
          last = now;
          map.panBy([x * distance, y * distance], { duration: 0, essential: true }, { originalEvent: e });
        }
        if (heldKey === e.key) panFrame = requestAnimationFrame(glide);
      };
      panFrame = requestAnimationFrame(glide);
    };
    canvas.addEventListener("keydown", panArrow);
    canvas.addEventListener("keyup", releasePan);
    canvas.addEventListener("blur", stopPan);
    window.addEventListener("blur", stopPan);
    const shade = el("div", "mf-globe__shade");
    map.getCanvas().after(shade);
    const paint = () => {
      const root = rootRef.current;
      if (!root || s.probing) return;
      const m = globeMetrics(map);
      root.style.setProperty("--gx", `${m.x}px`);
      root.style.setProperty("--gy", `${m.y}px`);
      root.style.setProperty("--gr", `${m.r}px`);
      const norm = map.getZoom() - latScale(map.getCenter().lat);
      root.style.setProperty("--decor", Math.min(1, Math.max(0, (s.homeNorm + 1.4 - norm) / 1.1)).toFixed(3));
    };
    const glow = rootRef.current?.querySelector(".mf-globe__glow");
    if (getComputedStyle(shade).display !== "none" || glow && getComputedStyle(glow).display !== "none") {
      map.on("move", paint);
    }
    map.on("resize", () => {
      s.metrics.clear();
      paint();
    });
    map.once("load", () => {
      s.ready = true;
      const root = rootRef.current;
      if (root) {
        s.palette = readPalette(root, sat);
        applyPalette(map, s.palette);
      }
      map.setPadding(ins());
      const home = setHome(map);
      s.framedFor = live.current.frame ? live.current.frame.flat().join(",") : "";
      // Solo rounds supply openAt once their first question is ready. Show
      // the globe immediately, but let that question own the only turn.
      if (live.current.openAt !== void 0) {
        map.jumpTo({ center: [startLng, 18], zoom: openingZoom(map) });
      } else {
        const land = s.homeCenter ? [s.homeCenter.lng, s.homeCenter.lat] : [startLng, 18];
        map.jumpTo({ center: [land[0] - 110, 8], zoom: home - 1.8 });
        map.easeTo({ center: land, zoom: home, duration: 2600, easing: easeOutQuart, essential: true });
      }
      paint();
      setReady(true);
    });
    if (window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) {
      // Layer-bound move and leave handlers each hit-test the same polygons.
      map.on("mousemove", (e) => {
        if (map.isMoving() || !live.current.interactive || live.current.aim) return setHover(null);
        setHover(map.queryRenderedFeatures(e.point, { layers: [LAND] })[0]?.id ?? null);
      });
      map.on("mouseout", () => setHover(null));
      map.on("movestart", () => setHover(null));
    }
    let dragged = false;
    map.on("mousedown", () => {
      dragged = false;
    });
    map.on("touchstart", () => {
      dragged = false;
    });
    // A pan doesn't need a search for parent and child tiles to blend
    // on every frame. Keep the fade for pinches and restore it after inertia.
    let panning = false;
    const restoreFade = () => {
      if (!panning) return;
      panning = false;
      map.setPaintProperty("quiz-satellite", "raster-fade-duration", 100);
    };
    // A globe keeps its size by changing zoom with latitude, so a fling's
    // inertia fires zoomstart too. Only a real zoom restores the fade.
    map.on("zoomstart", (e) => {
      const type = e.originalEvent?.type;
      if (type !== "touchend" && type !== "mouseup") restoreFade();
    });
    map.on("moveend", restoreFade);
    map.on("dragstart", () => {
      if (sat && !map.isZooming()) {
        panning = true;
        map.setPaintProperty("quiz-satellite", "raster-fade-duration", 0);
      }
      dragged = true;
      live.current.onGesture?.(true);
    });
    map.on("dragend", () => live.current.onGesture?.(false));
    // MapLibre 6 queues touchend for the next draw, then starts inertia on
    // the draw after that. Process a release with no pending movement now
    // so a flick doesn't show the final drag position twice.
    const finishPan = (event) => {
      if (!panning || event.touches.length || map.isZooming()) return;
      const handlers = map._handlers;
      if (handlers?._changes?.length === 1 && !handlers._changes[0][0].panDelta) {
        handlers._applyChanges?.();
      }
    };
    const container = map.getCanvasContainer();
    container.addEventListener("touchend", finishPan);
    map.on("click", (e) => {
      if (dragged || !s.ready || !live.current.interactive) return;
      // a click in space is no pick (it would land on the globe's edge)
      if (!onGlobe(map, e.point.x, e.point.y)) return;
      const lng = (e.lngLat.lng % 360 + 540) % 360 - 180;
      const lat = e.lngLat.lat;
      const country = live.current.countries ? live.current.countries.countryAt(lat, lng)
        : map.queryRenderedFeatures(e.point, { layers: [LAND] })[0]?.id ?? null;
      live.current.onPick?.({ lat, lng, country, disc: discAt(map, lat, lng, e.point) });
    });
    return () => {
      stopPan();
      container.removeEventListener("touchend", finishPan);
      canvas.removeEventListener("keydown", panArrow);
      canvas.removeEventListener("keyup", releasePan);
      canvas.removeEventListener("blur", stopPan);
      window.removeEventListener("blur", stopPan);
      s.timers.forEach(clearTimeout);
      s.timers.clear();
      for (const id of Object.values(s.rafs)) cancelAnimationFrame(id);
      if (s.waitingMoveEnd) map.off("moveend", s.waitingMoveEnd);
      s.map = null;
      s.ready = false;
    };
  };
  const lastInsets = useRef2(null);
  const applyInsets = () => {
    const map = s.map;
    if (!map || !s.ready) return;
    if (s.revealing) {
      s.insetsPending = true;
      return;
    }
    if (map.isMoving()) {
      if (s.waitingMoveEnd) return;
      s.waitingMoveEnd = () => {
        s.waitingMoveEnd = null;
        applyInsets();
      };
      map.once("moveend", s.waitingMoveEnd);
      return;
    }
    s.insetsPending = false;
    setHome(map);
    if (live.current.openAt === null) {
      // Measured first: the measuring jumps end moves of their own.
      const zoom = openingZoom(map);
      // The first question's turn may interrupt this (it skips other moves).
      s.openingEase = true;
      map.once("moveend", () => {
        s.openingEase = false;
      });
      map.easeTo({ padding: ins(), zoom, duration: reducedMotion() ? 0 : 300, essential: true });
      return;
    }
    // The first question's turn is about to run; it brings the new padding
    // (a move now would make it skip).
    if (live.current.openAt && openedFor.current === null) return;
    map.easeTo({ padding: ins(), ...homeCamera(), duration: reducedMotion() ? 0 : 300, essential: true });
  };
  useEffect2(() => {
    if (!insets || !insetsChanged(lastInsets.current, insets)) return;
    lastInsets.current = insets;
    applyInsets();
  }, [insets?.top, insets?.right, insets?.bottom, insets?.left, ready]);
  const paintGlBeacons = (map, now) => {
    // The pulse keeps moving after the columns have reached their final size.
    let growing = false;
    const feats = s.settledBeacons === s.glBeacons ? null : [];
    const rings2 = [];
    for (const b of s.glBeacons) {
      const t = Math.max(0, now - b.born);
      const grow = easeOutCubic(Math.min(1, t / BEACON_RISE_MS));
      if (grow < 1) growing = true;
      let k = b.scale ?? 1;
      if (b.shrunk != null) {
        const u = easeOutCubic(Math.min(1, Math.max(0, now - b.shrunk) / MARK_SHRINK_MS));
        if (u < 1) growing = true;
        k = 1 + (k - 1) * u;
      }
      feats?.push({ type: "Feature", properties: { kind: "disc", color: b.color, opacity: 0.22 * grow }, geometry: { type: "Polygon", coordinates: [discRing(b.lng, b.lat, BEACON_RADIUS_KM * BEACON_DISC_SCALE * k, 28)] } });
      feats?.push({ type: "Feature", properties: { kind: "column", color: b.color, base: BEACON_BASE_M * k, height: BEACON_BASE_M * k + BEACON_HEIGHT_M * grow * k }, geometry: { type: "Polygon", coordinates: [discRing(b.lng, b.lat, BEACON_RADIUS_KM * k, 28)] } });
      const age = t / 1e3;
      if ((b.scale ?? 1) >= 1 && age <= BEACON_PULSE_S * pulseRings()) {
        const k2 = age % BEACON_PULSE_S / BEACON_PULSE_S;
        rings2.push({ type: "Feature", properties: { color: b.color, opacity: 0.55 * (1 - k2) ** 1.5 * grow }, geometry: { type: "LineString", coordinates: discRing(b.lng, b.lat, BEACON_RADIUS_KM * (1.6 + 3.2 * k2) * grow, 28) } });
      }
    }
    if (feats) {
      setOverlay(map, "beacon", fc(feats));
      if (!growing) s.settledBeacons = s.glBeacons;
    }
    setOverlay(map, "beaconPulse", fc(rings2));
    return growing || rings2.length > 0;
  };
  const pulseRings = () => weak ? 2 : 3;
  const setGlBeacon = (key, b) => {
    const map = s.map;
    s.glBeacons = s.glBeacons.filter((x) => x.key !== key);
    if (b) s.glBeacons.push({ key, ...b, born: performance.now() });
    if (!map) return;
    cancelAnimationFrame(s.rafs.beacon);
    if (reducedMotion()) {
      s.glBeacons = s.glBeacons.map((x) => ({ ...x, born: x.born - 6e4 }));
      paintGlBeacons(map, performance.now());
      return;
    }
    const step = (now) => {
      if (paintGlBeacons(map, now)) s.rafs.beacon = requestAnimationFrame(step);
    };
    s.rafs.beacon = requestAnimationFrame(step);
  };
  useEffect2(() => {
    const map = s.map;
    if (!map) return;
    const prev = s.picked;
    if (prev && prev !== pin?.country) {
      setFeature(prev, { picked: false });
      s.picked = null;
    }
    const gl = live.current.beacons === "gl";
    if (!pin) {
      removeMarker(s.pin, "mf-pin--out", 220);
      s.pin = null;
      if (gl) setGlBeacon("guess", null);
      return;
    }
    if (gl) {
      setGlBeacon("guess", { lng: pin.lng, lat: pin.lat, color: BEACON_GUESS });
      return;
    }
    s.drop = s.drop === "a" ? "b" : "a";
    if (s.pin) {
      s.pin.setLngLat([pin.lng, pin.lat]);
      s.pin.getElement().classList.remove("mf-pin--nope", "mf-pin--hit", "mf-pin--out");
    } else {
      s.pin = new Marker({ element: pinElement(live.current.pinRenderer), anchor: "bottom", opacityWhenCovered: "0" }).setLngLat([pin.lng, pin.lat]).addTo(map);
    }
    s.pin.getElement().dataset.drop = s.drop;
    const code = pin.country;
    if (code && code !== "Unknown") {
      s.picked = code;
      flash([code], s.palette.flare, 0.45, () => s.picked === code && setFeature(code, { picked: true }));
    }
  }, [pin?.lat, pin?.lng, pin?.country]);
  const mutedKey = (props.mutedCodes ?? []).join("|");
  useEffect2(() => {
    if (!ready || !s.map) return;
    const next = new Set(props.mutedCodes);
    for (const code of s.muted) if (!next.has(code)) setFeature(code, { muted: false });
    for (const code of next) if (!s.muted.has(code)) setFeature(code, { muted: true });
    s.muted = next;
  }, [mutedKey, ready]);
  const paintedKey = painted.map((p) => `${p.code}:${p.tier}`).join("|");
  useEffect2(() => {
    if (!s.map) return;
    const applied = s.painted;
    const next = new Map(painted.filter((p) => p.code).map((p) => [p.code, p.tier]));
    for (const [code2, tier2] of applied) {
      if (next.get(code2) === tier2) continue;
      try {
        s.map.removeFeatureState({ source: "countries", id: code2 }, "done");
      } catch {
      }
      applied.delete(code2);
    }
    const fresh = [];
    for (const [code2, tier2] of next) {
      if (applied.get(code2) === tier2) continue;
      applied.set(code2, tier2);
      fresh.push(code2);
    }
    if (!fresh.length) return;
    const set = () => fresh.forEach((c) => applied.has(c) && setFeature(c, { done: applied.get(c) }));
    const tier = next.get(fresh[0]);
    const wash = s.palette[`done-${tier}`];
    if (fresh.length !== 1 || !s.ready || s.revealing || !wash) {
      set();
      return;
    }
    const glow = tierFill(s.palette, tier);
    const aGlow = alphaOf(glow);
    const aWash = alphaOf(wash);
    const over = aGlow > aWash && aWash < 1 ? (1 - (1 - aGlow) / (1 - aWash)) / aGlow : 0;
    if (reveal?.stays || over <= 0.02) {
      flareTo(fresh, wash, 1, 220, 0, 0, set);
      return;
    }
    const code = fresh[0];
    flareTo(fresh, glow, 1, 70, 0, 0, () => {
      set();
      const lit = s.flares.find((x) => x.code === code);
      if (lit) Object.assign(lit, { peak: over, up: 0, hold: 90, down: 650, t0: performance.now() });
    });
  }, [paintedKey, ready]);
  const labelsKey = labels.map((l) => l.key).join("|");
  useEffect2(() => {
    const map = s.map;
    if (!map) return;
    const visible = new Set(labels.map((label) => label.key));
    for (const [key, remove] of s.labels) {
      if (visible.has(key)) continue;
      remove?.();
      s.labels.delete(key);
    }
    for (const l of labels) {
      if (s.labels.has(l.key) || !Number.isFinite(l.lat) || !Number.isFinite(l.lng)) continue;
      const node = el("div", `mf-label mf-label--${l.tone}`);
      el("span", "mf-label__text", node).textContent = l.text;
      // A wrong pick also shows the way: an arrow beside the name. It aims
      // at the answer where the answer is on the screen. When the answer is
      // round the back of the globe, it aims at the place where the flat-map
      // line to it goes over the edge, which is the way to turn the globe.
      // (The shortest path over the globe looked wrong for a far answer: it
      // can run over a pole while the player looks for it to the side.) It
      // follows the camera, because a drag moves both ends on the screen.
      let aim = null;
      if (l.toward) {
        node.classList.add("mf-label--aim");
        const arrow = el("span", "mf-label__arrow", node);
        // a board (props.frame) measures the arrow on its own scale
        const fr = live.current.frame;
        const far = fr ? Math.max(50, haversineKm(fr[0][1], fr[0][0], fr[1][1], fr[1][0]) / 2) : ARROW_FAR_KM;
        const shape = arrowShape(haversineKm(l.lat, l.lng, l.toward.lat, l.toward.lng), far);
        arrow.innerHTML = shape.svg;
        arrow.style.width = `${shape.px}px`;
        const path = flatPath([l.lng, l.lat], [l.toward.lng, l.toward.lat], AIM_STEPS).map((p) => new LngLat(p[0], p[1]));
        // The arrow sits just outside the name's box, on the side the answer
        // is: past its end for an answer to the east, over it for one to the
        // north, and so on round, so it never points back across the words.
        const words = node.firstChild;
        aim = () => {
          const tr = map._camera.transform;
          let to = path[1];
          for (let i = 1; i < path.length && !tr.isLocationOccluded(path[i]); i++) to = path[i];
          const a = map.project(path[0]);
          const b = map.project(to);
          const rad = Math.atan2(b.y - a.y, b.x - a.x);
          if (!Number.isFinite(rad)) return;
          const cx = Math.cos(rad);
          const cy = Math.sin(rad);
          const hw = words.offsetWidth / 2;
          const hh = words.offsetHeight / 2;
          const edge = Math.min(Math.abs(cx) > 1e-6 ? hw / Math.abs(cx) : Infinity, Math.abs(cy) > 1e-6 ? hh / Math.abs(cy) : Infinity);
          const out = edge + 4 + shape.px / 2;
          arrow.style.transform = `translate(-50%, -50%) translate(${(cx * out).toFixed(1)}px, ${(cy * out).toFixed(1)}px) rotate(${(rad * 180 / Math.PI).toFixed(1)}deg)`;
        };
      }
      const marker = new Marker({ element: node, anchor: l.below ? "top" : "bottom", offset: [0, l.below ? 8 : -6], opacityWhenCovered: "0" }).setLngLat([l.lng, l.lat]).addTo(map);
      if (aim) {
        aim();
        map.on("move", aim);
      }
      const remove = () => {
        if (aim) map.off("move", aim);
        removeMarker(marker, "mf-label--out", 320);
        s.labels.set(l.key, null);
      };
      const ttl = later(LABEL_MS, remove);
      s.labels.set(l.key, () => {
        cancel(ttl);
        remove();
      });
    }
  }, [labelsKey]);
  useEffect2(() => {
    if (!stamp) return;
    const p = s.palette;
    if (stamp.color) {
      if (s.map && s.ready && !s.revealing) flareTo([stamp.code], stamp.color, 0.7, 300, 0, 760);
      return;
    }
    const color = stamp.tone === "wrong" ? p.wrong : tierFill(p, stamp.tone);
    flash([stamp.code], color, stamp.tone === "wrong" ? 0.7 : 0.85);
  }, [stamp?.key]);
  useEffect2(() => {
    const map = s.map;
    if (!map || !s.ready) return;
    cancelAnimationFrame(s.rafs.ring);
    const setOpacity = (k) => {
      s.ringOpacity = k;
      map.setPaintProperty(RING_LAYER, "line-opacity", ["case", ["==", ["get", "id"], s.ringKey], k, 0]);
    };
    const t0 = performance.now();
    if (!hint) {
      if (s.ringKey == null) return;
      const from = s.ringOpacity;
      const out = (now) => {
        const k = Math.max(0, Math.min(1, (now - t0) / 200));
        setOpacity(from * (1 - k));
        if (k < 1) s.rafs.ring = requestAnimationFrame(out);
        else {
          syncRings(map, []);
          s.ringKey = null;
        }
      };
      s.rafs.ring = requestAnimationFrame(out);
      return;
    }
    // Install the layer and hide stale geometry before the next paint.
    s.ringKey = String(hint.key);
    syncRings(map, [{ id: s.ringKey, lat: hint.lat, lng: hint.lng, km: hint.km, color: s.palette.ring, width: 3 }]);
    const step = (now) => {
      const k = hintPulse(now - t0);
      setOpacity(k ?? 0.9);
      if (k != null) s.rafs.ring = requestAnimationFrame(step);
    };
    step(t0);
    // A fling may still be turning the globe: stop it, so the circle that is
    // on screen now stays there (or the pan below brings it there).
    map.stop();
    if (hint.focus) {
      // A requested hint frames the circle even when it is already visible.
      const el = map.getContainer();
      const button = rootRef.current?.closest(".mf-quiz")?.querySelector(".mf-tag--hint");
      const top = button ? Math.max(0, button.getBoundingClientRect().bottom - el.getBoundingClientRect().top) : 0;
      const size = Math.max(1, Math.min(el.clientWidth, el.clientHeight - top));
      // At zoom zero the equator spans 512 pixels. Leave room around the ring.
      const zoom = Math.log2(size * 0.56 * 40075 / (512 * 2 * hint.km)) + latScale(hint.lat);
      map.easeTo({ center: [hint.lng, hint.lat], offset: [0, top / 2], zoom, pitch: 0, duration: 900, easing: easeInOutCubic, essential: true });
      return;
    }
    if (ringInPlainView(map, hint, ins())) return;
    const nowNorm = map.getZoom() - latScale(map.getCenter().lat);
    const norm = Math.min(Math.max(nowNorm, s.homeNorm), s.homeNorm + 1.4);
    map.easeTo({ center: [hint.lng, hint.lat], zoom: norm + latScale(hint.lat), pitch: 0, duration: reducedMotion() ? 0 : 900, easing: easeInOutCubic, essential: true });
  }, [hint?.key, ready]);
  useEffect2(() => {
    const map = s.map;
    if (!map || !splash) return void 0;
    const marker = new Marker({ element: el("div", "mf-splash"), anchor: "center", opacityWhenCovered: "0" }).setLngLat([splash.lng, splash.lat]).addTo(map);
    const t = later(900, () => marker.remove());
    return () => {
      cancel(t);
      marker.remove();
    };
  }, [splash?.key]);
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready || props.overview == null) return;
    map.stop();
    setHome(map);
    map.easeTo({ ...(live.current.frame ? homeCamera() : { zoom: s.home }), pitch: 0, bearing: 0, padding: ins(), duration: reducedMotion() ? 0 : 1200, easing: easeInOutCubic, essential: true });
  }, [props.overview, ready]);
  // Country names while the host asks for them (props.names: Capitals, once
  // its answer card is up; names during a guess would give answers away).
  // The layer stays hidden (its tiles unfetched) until first asked for.
  const names = !!props.names;
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready || !sat) return void 0;
    if (names) {
      try {
        addNames(map);
      } catch {
        return void 0;
      }
      NAME_LAYERS.forEach((id) => map.setLayoutProperty(id, "visibility", "visible"));
      const t = later(reducedMotion() ? 0 : 350, () => NAME_LAYERS.forEach((id) => map.setPaintProperty(id, "text-opacity", 1)));
      return () => cancel(t);
    }
    if (!map.getLayer(NAMES_LAYER)) return void 0;
    NAME_LAYERS.forEach((id) => map.setPaintProperty(id, "text-opacity", 0));
    const t2 = later(520, () => NAME_LAYERS.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", "none")));
    return () => cancel(t2);
  }, [names, ready]);
  // props.links: [{ from: [lng, lat], to: [lng, lat] }], dashed lines like
  // the reveal's arc (a run's overview: every guess to its answer). They fade
  // in once the overview's flight is under way, and fade out before clearing.
  const linksKey = (props.links ?? []).map((l) => `${l.from.join()}>${l.to.join()}`).join("|");
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready) return void 0;
    const src = map.getSource("links");
    if (!src) return void 0;
    const show = (k) => {
      map.setPaintProperty("quiz-links", "line-opacity", 0.9 * k);
      map.setPaintProperty("quiz-links-glow", "line-opacity", 0.2 * k);
    };
    const list = props.links ?? [];
    if (!list.length) {
      show(0);
      const t2 = later(520, () => setOverlay(map, "links", EMPTY));
      return () => cancel(t2);
    }
    setOverlay(map, "links", { type: "FeatureCollection", features: list.map((l) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: greatCircle(l.from, l.to) } })) });
    const t = later(reducedMotion() ? 0 : 450, () => show(1));
    return () => cancel(t);
  }, [linksKey, ready]);
  const marksKey = (props.marks ?? []).map((m) => m.key).join("|");
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready) return;
    const now = performance.now();
    const old = new Map(s.glBeacons.filter((b) => b.key.startsWith("mark:")).map((b) => [b.key, b]));
    const handOver = old.size > 0 || props.marksOverview === false;
    s.glBeacons = [
      ...s.glBeacons.filter((b) => !b.key.startsWith("mark:")),
      ...(props.marks ?? []).map((m, i) => {
        const key = `mark:${m.key}`;
        const was = old.get(key);
        const base = { key, lng: m.lng, lat: m.lat, color: m.color, scale: MARK_SCALE };
        if (was) return { ...base, born: was.born, shrunk: was.shrunk };
        if (handOver) return { ...base, born: now - 6e4, shrunk: reducedMotion() ? now - 6e4 : now };
        return { ...base, born: now + i * 90 };
      })
    ];
    cancelAnimationFrame(s.rafs.beacon);
    const step = (t) => {
      if (paintGlBeacons(map, t)) s.rafs.beacon = requestAnimationFrame(step);
    };
    s.rafs.beacon = requestAnimationFrame(step);
    const marks = props.marksOverview === false ? [] : props.marks ?? [];
    if (marks.length) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (const m of marks) {
        const la = m.lat * Math.PI / 180;
        const lo = m.lng * Math.PI / 180;
        x += Math.cos(la) * Math.cos(lo);
        y += Math.cos(la) * Math.sin(lo);
        z += Math.sin(la);
      }
      const lng = Math.atan2(y, x) * 180 / Math.PI;
      const lat = Math.max(-50, Math.min(55, Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI));
      map.stop();
      map.easeTo({ center: [lng, lat], zoom: s.home, pitch: 0, bearing: 0, padding: ins(), duration: reducedMotion() ? 0 : 1300, easing: easeInOutCubic, essential: true });
    }
  }, [marksKey, ready]);
  const tipMarksKey = (props.marks ?? []).filter((m) => m.tip).map((m) => m.key).join("|");
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready || !tipMarksKey) return void 0;
    const topM = (BEACON_BASE_M + BEACON_HEIGHT_M) * MARK_SCALE;
    const colM = BEACON_RADIUS_KM * 1e3 * MARK_SCALE;
    const at = (pt) => {
      const marks = (live.current.marks ?? []).filter((m) => m.tip);
      const tr = map._camera.transform;
      const proj = tr.getProjectionDataForCustomLayer(true).mainMatrix;
      let best = null;
      let bestDepth = Infinity;
      for (const m of marks) {
        const ll = new LngLat(m.lng, m.lat);
        if (tr.isLocationOccluded(ll)) continue;
        const base = map.project(ll);
        const top = projectAltitude(map, m.lat, m.lng, topM, proj) ?? base;
        const degPerM = 1 / (111320 * Math.max(0.15, Math.cos(m.lat * Math.PI / 180)));
        const edge = map.project(new LngLat(m.lng + colM * degPerM, m.lat));
        const colPx = Number.isFinite(edge.x) ? Math.hypot(edge.x - base.x, edge.y - base.y) : 0;
        const depth = Math.min(
          Math.hypot(base.x - pt.x, base.y - pt.y) - Math.max(MARK_HOVER_PX, colPx * BEACON_DISC_SCALE),
          distToSegment(pt, base, top) - Math.max(MARK_HOVER_PX, colPx)
        );
        if (depth <= 0 && depth < bestDepth) {
          bestDepth = depth;
          best = m;
        }
      }
      return best;
    };
    let shown = null;
    const show = (m, pt) => {
      map.getCanvas().style.cursor = "pointer";
      placeTip(pt.x, pt.y);
      if (shown !== m.key) {
        shown = m.key;
        setTip({ key: m.key, ...m.tip });
      }
    };
    const clear = () => {
      if (shown === null) return;
      shown = null;
      map.getCanvas().style.cursor = "";
      setTip(null);
    };
    let ev = null;
    let raf = 0;
    const onMove = (e) => {
      if (map.isMoving()) {
        clear();
        return;
      }
      ev = e.point;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const pt = ev;
        ev = null;
        if (!pt) return;
        const hit = at(pt);
        if (hit) show(hit, pt);
        else clear();
      });
    };
    let touchAt = 0;
    let tapTimer = 0;
    const onTouch = () => {
      touchAt = performance.now();
    };
    const onTap = (e) => {
      if (performance.now() - touchAt > 1e3) return;
      const hit = at(e.point);
      if (!hit) return;
      show(hit, e.point);
      window.clearTimeout(tapTimer);
      tapTimer = window.setTimeout(clear, 2500);
    };
    const hoverable = window.matchMedia?.("(hover: hover)").matches ?? true;
    if (hoverable) {
      map.on("mousemove", onMove);
      map.on("mouseout", clear);
    }
    map.on("movestart", clear);
    map.on("touchstart", onTouch);
    map.on("click", onTap);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(tapTimer);
      map.off("mousemove", onMove);
      map.off("mouseout", clear);
      map.off("movestart", clear);
      map.off("touchstart", onTouch);
      map.off("click", onTap);
      clear();
    };
  }, [tipMarksKey, ready]);
  const anchorKey = props.anchor ? `${props.anchor.lat},${props.anchor.lng}` : "";
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready || !props.anchor) return void 0;
    const at = new LngLat(props.anchor.lng, props.anchor.lat);
    const report = () => {
      const p = map.project(at);
      live.current.onAnchor?.({ x: p.x, y: p.y, hidden: map._camera.transform.isLocationOccluded(at) });
    };
    report();
    map.on("move", report);
    map.on("resize", report);
    return () => {
      map.off("move", report);
      map.off("resize", report);
    };
  }, [anchorKey, ready]);
  useEffect2(() => {
    const map = s.map;
    const c = props.celebrate;
    if (!map || !ready || !c || reducedMotion()) return;
    const MS = 850;
    const mpp = 40075e3 * Math.max(0.15, Math.cos(c.lat * Math.PI / 180)) / (512 * 2 ** map.getZoom());
    const ring = (t) => ({
      type: "Feature",
      properties: { color: "#4ade80", opacity: 0.7 * (1 - t) ** 1.5 },
      geometry: { type: "LineString", coordinates: discRing(c.lng, c.lat, mpp * (14 + 66 * (1 - Math.pow(1 - t, 3))) / 1e3, 28) }
    });
    const t0 = performance.now();
    const step = (now) => {
      const src = map.getSource("celebrate");
      if (!src) return;
      const t = (now - t0) / MS;
      if (t >= 1) {
        setOverlay(map, "celebrate", EMPTY);
        return;
      }
      const f = [ring(Math.min(1, t / 0.75))];
      if (t > 0.25) f.push(ring((t - 0.25) / 0.75));
      setOverlay(map, "celebrate", fc(f));
      s.rafs.celebrate = requestAnimationFrame(step);
    };
    cancelAnimationFrame(s.rafs.celebrate);
    s.rafs.celebrate = requestAnimationFrame(step);
  }, [props.celebrate?.key, ready]);
  const discAt = (map, lat, lng, point) => {
    let best = null;
    let bestKm = Infinity;
    for (const d of live.current.discs ?? []) {
      const km = haversineKm(lat, lng, d.lat, d.lng);
      const disc = live.current.discKm ?? 35;
      const reach = d.assist ? disc * 60 / 35 : disc;
      if (km <= reach && km < bestKm) {
        best = d;
        bestKm = km;
      }
    }
    if (best) return best.code;
    let px = Infinity;
    for (const d of live.current.discs ?? []) {
      const at = new LngLat(d.lng, d.lat);
      if (map._camera.transform.isLocationOccluded(at)) continue;
      const p = map.project(at);
      const dist = Math.hypot(p.x - point.x, p.y - point.y);
      if (dist <= (d.assist ? 24 : 14) && dist < px) {
        best = d;
        px = dist;
      }
    }
    return best?.code ?? null;
  };
  const discKey = (props.discs ?? []).map((d) => `${d.code}:${d.color ?? ""}`).join("|");
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready) return;
    setOverlay(map, "micro", fc((props.discs ?? []).map((d) => ({
      type: "Feature",
      properties: { code: d.code, color: d.color ?? null },
      geometry: { type: "Polygon", coordinates: [discRing(d.lng, d.lat, props.discKm ?? 35)] }
    }))));
  }, [discKey, ready, props.discKm]);
  useEffect2(() => {
    const map = s.map;
    if (!map || !reveal) return void 0;
    if (!s.landed.mark(reveal.id)) return void 0;
    const mine = /* @__PURE__ */ new Set();
    const at = (ms, fn) => mine.add(later(ms, fn));
    if (!s.ready) {
      at(300, () => live.current.onLanded?.(reveal.id));
      return () => mine.forEach(cancel);
    }
    const p = s.palette;
    s.revealing = !reveal.stays;
    if (reveal.stays) {
      removeMarker(s.pole, "mf-pole--out", 260);
      s.pole = null;
    }
    if (!reveal.correct) setHover(null);
    const pinEl = s.pin?.getElement();
    const washed = reveal.correct && reveal.answerCodes.every((c) => s.painted.has(c));
    const own = reveal.correct && reveal.answerBeacon ? s.glBeacons.find((b) => b.key === "guess") : void 0;
    if (own) {
      own.color = BEACON_GOLD;
      s.settledBeacons = null;
    }
    const paintOverlay = (ov) => {
      const tint = (codes, color) => (live.current.countries?.features(codes ?? []) ?? []).map((f) => ({ ...f, properties: { ...f.properties, color } }));
      const guess = ov.guess ? tint(ov.guessCodes?.filter((c) => !reveal.answerCodes.includes(c)), ov.guess) : [];
      setOverlay(map, "answer", fc([...guess, ...tint(reveal.answerCodes, ov.answer)]));
      map.setPaintProperty("quiz-answer", "fill-color", ["get", "color"]);
      map.setPaintProperty("quiz-answer", "fill-opacity-transition", { duration: 700, delay: 120 });
      map.setPaintProperty("quiz-answer", "fill-opacity", 1);
    };
    if (reveal.correct) {
      if (washed) {
      } else if (reveal.overlay) paintOverlay(reveal.overlay);
      else flareTo(reveal.answerCodes, p.flare, 0.85, 120, 140, 700);
      pinEl?.classList.add("mf-pin--hit");
    } else {
      pinEl?.classList.add("mf-pin--nope");
      dimFlares(320);
    }
    const km = reveal.guess ? haversineKm(reveal.guess.lat, reveal.guess.lng, reveal.answerPoint.lat, reveal.answerPoint.lng) : 0;
    const reduce = reducedMotion();
    const pair = reveal.camera === "pair";
    const fly = revealFlightMs(reveal.correct && !pair, km);
    // A hit has no camera flight. Start the pole on the tap and keep the
    // scoring and confetti callbacks on the reveal timeline.
    const plantFlag = () => {
      if (!reveal.flagCode) return;
      s.pole = new Marker({ element: poleElement(live.current.flagUrl(reveal.flagCode, 80), reveal.correct), anchor: "bottom-left", opacityWhenCovered: "0" }).setLngLat([reveal.answerPoint.lng, reveal.answerPoint.lat]).addTo(map);
      at(620, () => {
        const flag = s.pole?.getElement().querySelector(".mf-pole__flag");
        if (!flag) return;
        const r = flag.getBoundingClientRect();
        live.current.onPlanted?.({ id: reveal.id, x: r.left + r.width / 2, y: r.top + r.height / 2 });
      });
      if (reveal.correct) s.pin?.getElement().classList.add("mf-pin--out");
      // A find that stays on the board (the race) has no next round to take
      // its flag down: the flag leaves on its own after a few seconds.
      if (reveal.stays) {
        const pole = s.pole;
        at(POLE_KEEP_MS, () => {
          removeMarker(pole, "mf-pole--out", 260);
          if (s.pole === pole) s.pole = null;
        });
      }
    };
    const plantNow = reveal.correct && !pair && reveal.flagCode && !reveal.answerBeacon;
    if (plantNow) plantFlag();
    at(reveal.correct && !pair ? HIT_BEAT_MS : BEAT_MS, () => {
      s.lastPair = pair;
      if (pair || !reveal.correct) {
        const cam = pair ? pairCamera(map, reveal, s.homeNorm) : revealCamera(map, reveal, s.homeNorm, km);
        if (reduce) map.jumpTo(cam);
        else map.flyTo({ ...cam, duration: fly, curve: 1.3, essential: true });
      }
      if ((pair ? km > 1 : !reveal.correct) && reveal.guess) {
        const path = greatCircle([reveal.guess.lng, reveal.guess.lat], [reveal.answerPoint.lng, reveal.answerPoint.lat]);
        let drawn = 0;
        map.setPaintProperty("quiz-arc", "line-opacity", 0.95);
        map.setPaintProperty("quiz-arc-glow", "line-opacity", 0.22);
        const t0 = performance.now();
        const step = (now) => {
          const k = reduce ? 1 : Math.min(1, (now - t0) / fly);
          const n = Math.max(2, Math.round(easeInOutCubic(k) * path.length));
          if (n !== drawn) {
            drawn = n;
            setOverlay(map, "arc", line(path.slice(0, n)));
            if (k < 1) setOverlay(map, "arcHead", { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: path[n - 1] } });
          }
          if (k === 1) setOverlay(map, "arcHead", EMPTY);
          if (k < 1) s.rafs.arc = requestAnimationFrame(step);
        };
        s.rafs.arc = requestAnimationFrame(step);
      }
      at(fly * 0.8, () => {
        const ov = reveal.overlay;
        if (reveal.stays || washed) {
        } else if (ov) {
          if (!reveal.correct) paintOverlay(ov);
        } else {
          setOverlay(map, "answer", fc(live.current.countries?.features(reveal.answerCodes) ?? []));
          map.setPaintProperty("quiz-answer", "fill-color", tierFill(p, reveal.tier));
          map.setPaintProperty("quiz-answer", "fill-opacity-transition", { duration: 700, delay: 0 });
          map.setPaintProperty("quiz-answer", "fill-opacity", 0.9);
        }
        if (reveal.answerBeacon && live.current.beacons === "gl") {
          if (own) return;
          setGlBeacon("answer", { lng: reveal.answerPoint.lng, lat: reveal.answerPoint.lat, color: reveal.correct ? BEACON_GOLD : BEACON_ANSWER });
          return;
        }
        if (reveal.answerBeacon) {
          s.pole = new Marker({ element: beaconElement(reveal.tier), anchor: "bottom", opacityWhenCovered: "0" }).setLngLat([reveal.answerPoint.lng, reveal.answerPoint.lat]).addTo(map);
          return;
        }
        if (!plantNow) plantFlag();
      });
      at(fly + 60, () => {
        const box = map.getContainer().getBoundingClientRect();
        const pt = map.project([reveal.answerPoint.lng, reveal.answerPoint.lat]);
        live.current.onLanded?.(reveal.id, { x: box.left + pt.x, y: box.top + pt.y });
      });
    });
    return () => mine.forEach(cancel);
  }, [reveal?.id, ready]);
  // A native standby map is hidden behind the hub. Don't animate it.
  const idle = !!props.idle && !leaving && !weak && !(typeof window !== "undefined" && window.ReactNativeWebView);
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready || !idle || reducedMotion()) return void 0;
    if ((live.current.region ?? "all") !== "all") return;
    let on = true;
    let drifting = false;
    let resume;
    const step = () => {
      if (!on || s.revealing) return;
      if (map.isMoving()) {
        map.once("moveend", () => {
          if (on) resume = setTimeout(step, 400);
        });
        return;
      }
      const c = map.getCenter();
      drifting = true;
      map.easeTo({ center: [c.lng - 24, c.lat], duration: 6e3, easing: (t) => t, essential: true });
      map.once("moveend", () => {
        drifting = false;
        if (on && !map.isMoving()) step();
      });
    };
    const hold = () => {
      clearTimeout(resume);
      resume = setTimeout(step, 2600);
    };
    map.on("mousedown", hold);
    map.on("touchstart", hold);
    map.on("wheel", hold);
    resume = setTimeout(step, 2600);
    return () => {
      on = false;
      clearTimeout(resume);
      map.off("mousedown", hold);
      map.off("touchstart", hold);
      map.off("wheel", hold);
      if (drifting) map.stop();
    };
  }, [idle, ready]);
  useEffect2(() => {
    if (leaving) setHover(null);
  }, [leaving]);
  const firstRound = useRef2(true);
  useEffect2(() => {
    if (firstRound.current) {
      firstRound.current = false;
      return;
    }
    const map = s.map;
    if (!map || !s.ready) return;
    s.revealing = false;
    cancelAnimationFrame(s.rafs.arc);
    map.setPaintProperty("quiz-answer", "fill-opacity", 0);
    map.setPaintProperty("quiz-arc", "line-opacity", 0);
    map.setPaintProperty("quiz-arc-glow", "line-opacity", 0);
    later(720, () => {
      if (s.revealing) return;
      for (const id of ["answer", "arc", "arcHead"]) setOverlay(map, id, EMPTY);
      map.setPaintProperty("quiz-arc", "line-opacity", 0.95);
      map.setPaintProperty("quiz-arc-glow", "line-opacity", 0.22);
    });
    removeMarker(s.pole, "mf-pole--out", 260);
    s.pole = null;
    if (s.glBeacons.length) setGlBeacon("answer", null);
    if (s.lastPair && live.current.marks?.length && live.current.marksOverview !== false) {
      s.lastPair = false;
    } else if (s.lastPair) {
      s.lastPair = false;
      map.easeTo({ padding: ins(), zoom: s.home, pitch: 0, bearing: 0, duration: reducedMotion() ? 0 : 1100, easing: easeInOutCubic, essential: true });
    } else if (s.insetsPending) applyInsets();
    else if (!map.isMoving()) setHome(map);
  }, [roundKey]);
  // A board's box can arrive after the map (its file loads on its own): the
  // camera then goes to it. One that was there at load is already home.
  const frameKey = props.frame ? props.frame.flat().join(",") : "";
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready || !frameKey || s.framedFor === frameKey || live.current.openAt !== void 0) return;
    s.framedFor = frameKey;
    map.stop();
    setHome(map);
    const cam = { ...homeCamera(), pitch: 0, bearing: 0, padding: ins() };
    if (reducedMotion()) map.jumpTo(cam);
    else map.easeTo({ ...cam, duration: 1400, easing: easeInOutCubic, essential: true });
  }, [frameKey, ready]);
  const openKey = props.openAt ? `${props.openId ?? ""}|${props.openAt.lat.toFixed(3)},${props.openAt.lng.toFixed(3)}` : "";
  const openedFor = useRef2(null);
  useEffect2(() => {
    const map = s.map;
    if (!map || !ready || !openKey) return;
    if (openedFor.current === openKey) return;
    const first = openedFor.current === null;
    openedFor.current = openKey;
    if (first && map.isMoving() && !s.openingEase) return;
    map.stop();
    if (!first || s.framedFor !== frameKey) {
      s.framedFor = frameKey;
      setHome(map);
    }
    const o = props.openAt;
    const rng = partyRng(props.partyRunId, openKey);
    const lat = Math.max(-40, Math.min(48, o.lat + (rng() - 0.5) * 16));
    const lng = o.lng + (rng() - 0.5) * 24;
    const target = s.homeCenter || new LngLat(lng, lat);
    const c = map.getCenter();
    const turn = Math.abs((target.lng - c.lng + 540) % 360 - 180);
    map.easeTo({
      center: target, zoom: s.home, pitch: 0, bearing: 0, padding: ins(),
      duration: 950 + 5 * turn, easing: (t) => t * t * (3 - 2 * t), essential: true
    });
  }, [openKey, ready]);
  return /* @__PURE__ */ jsxs2("div", { ref: rootRef, className: `mf-globe mf-globe--${sat ? "satellite" : "polygons"}${weak ? " mf-globe--weak" : ""}${props.interactive ? " mf-globe--play" : ""}${props.interactive && props.aim ? " mf-globe--aim" : ""}${ready ? " mf-globe--in" : ""}${leaving ? " mf-globe--leaving" : ""} ${className}`, children: [
    /* @__PURE__ */ jsx2(
      GlobeEngine_default,
      {
        ref: engineRef,
        basemap: style,
        workerUrl: props.workerUrl,
        initialCenter: () => [startLng, 18],
        initialZoom: 1,
        minZoom: 0.4,
        maxZoom: sat && props.aim ? 11 : 7,
        backdropColor: null,
        backdropClassName: "mf-space",
        starLayers: [["mf-stars mf-stars--far", 1.2], ["mf-stars mf-stars--mid", 2.6], ["mf-stars mf-stars--near", 4.4]],
        starPeriod: 620,
        backdrop: /* @__PURE__ */ jsxs2(Fragment2, { children: [
          /* @__PURE__ */ jsx2("span", { className: "mf-shooting-star" }),
          /* @__PURE__ */ jsx2("span", { className: "mf-shooting-star" }),
          /* @__PURE__ */ jsx2("span", { className: "mf-shooting-star" }),
          /* @__PURE__ */ jsx2("div", { className: "mf-globe__glow" }),
          backdrop
        ] }),
        containerClassName: "mf-globe__map",
        leaving,
        onReady,
        onNoWebGL: () => live.current.onNoWebGL?.(),
        onWeakDevice: (w) => {
          setWeak(w);
          live.current.onWeakDevice?.(w);
        }
      }
    ),
    tip && /* @__PURE__ */ jsx2("div", { ref: tipRef, className: "mf-marktip", "aria-hidden": true, children: /* @__PURE__ */ jsxs2("div", { className: "mf-plate mf-marktip__card", children: [
      /* @__PURE__ */ jsxs2("p", { className: "mf-marktip__round", children: [
        tip.roundText ?? `Round ${tip.round}`
      ] }),
      /* @__PURE__ */ jsx2("p", { className: "mf-marktip__title", children: tip.title }),
      /* @__PURE__ */ jsxs2("p", { className: `mf-marktip__score mf-num${tip.score >= tip.max ? " mf-marktip__score--max" : ""}`, children: [
        tip.score.toLocaleString(),
        /* @__PURE__ */ jsxs2("span", { className: "mf-marktip__max", children: [
          "/ ",
          tip.max.toLocaleString()
        ] })
      ] }),
      tip.detail && /* @__PURE__ */ jsx2("p", { className: "mf-marktip__detail mf-num", children: tip.detail })
    ] }) })
  ] });
}
function applyPalette(map, p) {
  map.setPaintProperty("quiz-ocean", "background-color", p.ocean);
  map.setPaintProperty(LAND, "fill-color", landExpr(p));
  map.setPaintProperty("quiz-borders", "line-color", p.border);
  if (map.getLayer("quiz-context-borders")) map.setPaintProperty("quiz-context-borders", "line-color", p.border);
  map.setPaintProperty("quiz-arc", "line-color", p.arc);
  map.setPaintProperty("quiz-arc-head", "circle-color", p.arc);
  map.setPaintProperty("quiz-arc-glow", "line-color", p["arc-glow"]);
  map.setPaintProperty("quiz-arc-head-glow", "circle-color", p["arc-glow"]);
}
// A hint's circle the player can plainly see: all of it on screen, its
// centre in the middle half of the view, and none of it under the host's
// cards or buttons (data-blocks-map). A circle at an edge, in a corner or
// under the question card counts as not seen, so the globe turns to it.
function ringInPlainView(map, h, i) {
  if (!ringOnScreen(map, h, i)) return false;
  const c = map.getContainer();
  const W = c.clientWidth;
  const H = c.clientHeight;
  const mid = map.project([h.lng, h.lat]);
  if (mid.x < W * 0.25 || mid.x > W * 0.75 || mid.y < H * 0.25 || mid.y > H * 0.75) return false;
  if (typeof document === "undefined") return true;
  const box = c.getBoundingClientRect();
  const covers = [...document.querySelectorAll("[data-blocks-map]")].map((el2) => el2.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  const pts = [...ringCardinals(h.lat, h.lng, h.km), [h.lng, h.lat]].map((p) => map.project(p));
  return !pts.some((p) => covers.some((r) => box.left + p.x >= r.left && box.left + p.x <= r.right && box.top + p.y >= r.top && box.top + p.y <= r.bottom));
}
function ringOnScreen(map, h, i) {
  const c = map.getContainer();
  return ringCardinals(h.lat, h.lng, h.km).every(([lng, lat]) => {
    const pt = map.project([lng, lat]);
    if (pt.x < i.left || pt.x > c.clientWidth - i.right || pt.y < i.top || pt.y > c.clientHeight - i.bottom) return false;
    const back = map.unproject(pt);
    return Math.abs(back.lat - lat) < 0.5 && Math.abs((back.lng - lng + 540) % 360 - 180) < 0.5;
  });
}
function revealCamera(map, reveal, homeNorm, km) {
  const capNorm = REVEAL_MAX_ZOOM - (map.getContainer().clientWidth < 640 ? 1 : 0);
  let center = [reveal.answerPoint.lng, reveal.answerPoint.lat];
  let wantNorm = homeNorm + 1;
  if (reveal.bounds) {
    const b = new LngLatBounds(reveal.bounds[0], reveal.bounds[1]);
    if (reveal.guess && km < NEAR_MISS_KM) {
      const mid = (b.getWest() + b.getEast()) / 2;
      let g = reveal.guess.lng;
      while (g - mid > 180) g -= 360;
      while (g - mid < -180) g += 360;
      b.extend([g, reveal.guess.lat]);
    }
    const cam = map.cameraForBounds(b, { padding: 48 });
    if (cam?.zoom != null && cam.center) {
      wantNorm = cam.zoom - latScale(LngLat.convert(cam.center).lat) - 1;
      center = [(b.getWest() + b.getEast()) / 2, (b.getSouth() + b.getNorth()) / 2];
    }
  }
  const norm = Math.min(capNorm, Math.max(homeNorm, wantNorm));
  return { center, zoom: norm + latScale(center[1]), pitch: pitchForZoom(norm), bearing: 0 };
}
function pairCamera(map, reveal, homeNorm) {
  const answer = [reveal.answerPoint.lng, reveal.answerPoint.lat];
  const pad = reveal.framePadding ?? { top: 96, bottom: 96, left: 72, right: 72 };
  const capNorm = REVEAL_MAX_ZOOM - (map.getContainer().clientWidth < 640 ? 1 : 0);
  const capZoom = capNorm + latScale(answer[1]);
  const perfect = !reveal.guess || haversineKm(reveal.guess.lat, reveal.guess.lng, answer[1], answer[0]) < 1;
  if (!perfect && reveal.guess) {
    const g = reveal.guess;
    const guessLng = answer[0] + (((g.lng - answer[0]) % 360 + 540) % 360 - 180);
    // Fit the same available area symmetrically. The final camera applies the offset once.
    const x = (pad.left + pad.right) / 2;
    const y = (pad.top + pad.bottom) / 2;
    const fit = map.cameraForBounds(new LngLatBounds(answer, answer).extend([guessLng, g.lat]), { padding: { left: x, right: x, top: y, bottom: y }, maxZoom: capZoom, bearing: 0 });
    if (fit?.center && fit.zoom != null) {
      const c = LngLat.convert(fit.center);
      const norm = fit.zoom - latScale(c.lat);
      const visibleDeg = 360 * map.getContainer().clientWidth / (512 * 2 ** fit.zoom);
      const offDeg = haversineKm(c.lat, c.lng, answer[1], answer[0]) / 111.32;
      if (norm >= homeNorm && offDeg <= visibleDeg / 6) {
        return { center: c.wrap(), zoom: fit.zoom, pitch: 0, bearing: 0, padding: pad };
      }
    }
  }
  return { center: answer, zoom: capZoom, pitch: pitchForZoom(capNorm), bearing: 0, padding: pad };
}
function beaconElement(tier) {
  const node = el("div", `mf-pin mf-pin--answer mf-pin--${tier ?? "first"}`);
  el("span", "mf-pin__ring", node);
  el("span", "mf-pin__img mf-pin__beacon", node);
  node.dataset.drop = "a";
  return node;
}
function pinElement(renderer) {
  const node = el("div", "mf-pin");
  el("span", "mf-pin__ring", node);
  if (typeof renderer === "string") {
    const img = el("img", "mf-pin__img", node);
    img.src = renderer;
    img.alt = "";
    img.draggable = false;
  } else if (typeof renderer === "function") {
    renderer(el("div", "mf-pin__img", node));
  } else {
    el("span", "mf-pin__img mf-pin__beacon", node);
  }
  return node;
}
function poleElement(src, hit) {
  const node = el("div", hit ? "mf-pole mf-pole--hit" : "mf-pole");
  el("span", "mf-pole__dust", node);
  el("span", "mf-pole__ring", node);
  el("span", "mf-pole__ring mf-pole__ring--late", node);
  el("span", "mf-pole__stick", node);
  const flag = el("img", "mf-pole__flag", node);
  flag.src = src;
  flag.alt = "";
  flag.draggable = false;
  return node;
}

// src/ui/motion.tsx
import { useEffect as useEffect3, useLayoutEffect as useLayoutEffect2, useRef as useRef3, useState as useState2 } from "react";
import { Fragment as Fragment3, jsx as jsx3, jsxs as jsxs3 } from "react/jsx-runtime";
var HEIGHT_MS = 400;
var reduced = () => false;
function usePresence(show, exitMs) {
  const [kept, setKept] = useState2(show);
  if (show && !kept) setKept(true);
  useEffect3(() => {
    if (show) return;
    const t = window.setTimeout(() => setKept(false), exitMs);
    return () => window.clearTimeout(t);
  }, [show, exitMs]);
  return { mounted: show || kept, leaving: !show && kept };
}
function Linger({ value, exitMs, children }) {
  const show = value != null;
  const [kept, setKept] = useState2(show ? value : null);
  if (show && value !== kept) setKept(value);
  useEffect3(() => {
    if (show) return;
    const t = window.setTimeout(() => setKept(null), exitMs);
    return () => window.clearTimeout(t);
  }, [show, exitMs]);
  const shown = show ? value : kept;
  if (shown == null) return null;
  return /* @__PURE__ */ jsx3(Fragment3, { children: children(shown, !show) });
}
function Swap({ id, children, ms = 240, className = "", animateHeight = false }) {
  const [cur, setCur] = useState2({ id, node: children });
  const [out, setOut] = useState2(null);
  if (cur.id !== id) {
    setOut(cur.node != null ? cur : null);
    setCur({ id, node: children });
  } else if (cur.node !== children) {
    setCur({ id, node: children });
  }
  useEffect3(() => {
    if (!out) return;
    const t = window.setTimeout(() => setOut(null), ms);
    return () => window.clearTimeout(t);
  }, [out, ms]);
  const boxRef = useRef3(null);
  const settled = useRef3(null);
  const easing = useRef3(false);
  useLayoutEffect2(() => {
    const box = boxRef.current;
    if (!animateHeight || !box) return;
    settled.current = box.offsetHeight;
    const ro = new ResizeObserver(() => {
      if (!easing.current) settled.current = box.offsetHeight;
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [animateHeight]);
  useLayoutEffect2(() => {
    const box = boxRef.current;
    if (!animateHeight || !box) return;
    const from = settled.current;
    const to = box.offsetHeight;
    if (from == null || Math.abs(from - to) < 2 || reduced()) {
      settled.current = to;
      return;
    }
    easing.current = true;
    box.style.transition = "none";
    box.style.overflow = "clip";
    box.style.height = `${from}px`;
    void box.offsetHeight;
    box.style.transition = `height ${HEIGHT_MS}ms cubic-bezier(0.33, 1, 0.68, 1)`;
    box.style.height = `${to}px`;
    const release2 = (h) => {
      box.style.transition = "";
      box.style.overflow = "";
      box.style.height = "";
      easing.current = false;
      settled.current = h;
    };
    const t = window.setTimeout(() => release2(to), HEIGHT_MS + 30);
    return () => {
      window.clearTimeout(t);
      if (easing.current) release2(box.offsetHeight);
    };
  }, [id]);
  return /* @__PURE__ */ jsxs3("div", { ref: boxRef, className: `mf-swap ${className}`, children: [
    out && out.id !== id && /* @__PURE__ */ jsx3("div", { className: "mf-swap__out", "aria-hidden": true, inert: true, children: out.node }, out.id),
    /* @__PURE__ */ jsx3("div", { className: "mf-swap__in", children }, id)
  ] });
}
function useCountUp(target, ms = 1100) {
  const [value, setValue] = useState2(target);
  const shown = useRef3(target);
  useEffect3(() => {
    const from = shown.current;
    if (from === target || reduced()) {
      shown.current = target;
      setValue(target);
      return;
    }
    let raf = 0;
    let lastPaint = 0;
    const t0 = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      shown.current = countUpValue(from, target, t);
      if (t >= 1 || now - lastPaint >= 33) {
        lastPaint = now;
        setValue(shown.current);
      }
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}
function popPoints(root, points, x, y, gold = points === 5e3) {
  const ghost = document.createElement("div");
  ghost.className = gold ? "mf-ghost mf-ghost--gold" : "mf-ghost";
  ghost.style.left = `${x}px`;
  ghost.style.top = `${y}px`;
  const inner = document.createElement("span");
  inner.textContent = `+${points.toLocaleString()}`;
  ghost.append(inner);
  root.append(ghost);
  const flight = inner.animate(
    [
      { transform: "translateY(6px) scale(.85)", opacity: 0 },
      { transform: "translateY(0) scale(1)", opacity: 1, offset: 0.2 },
      { opacity: 1, offset: 0.6 },
      { transform: "translateY(-22px) scale(1)", opacity: 0 }
    ],
    { duration: reduced() ? 600 : 800, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" }
  );
  flight.onfinish = () => ghost.remove();
  return { ghost, flight };
}
function bumpChip(target) {
  if (!target || reduced()) return;
  target.animate(
    [{ transform: "scale(1)" }, { transform: "scale(1.15)", offset: 0.35 }, { transform: "scale(1)" }],
    { duration: 500, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
  );
}

// src/ui/ClothFlag.tsx
import { useLayoutEffect as useLayoutEffect3, useRef as useRef4, useState as useState3 } from "react";
import { flushSync } from "react-dom";
import { Fragment as Fragment4, jsx as jsx4, jsxs as jsxs4 } from "react/jsx-runtime";
function ClothFlag({ src, alt, className = "", waveKey = 0, delay = 0, onAspect }) {
  const imgRef = useRef4(null);
  const [rect, setRect] = useState3(null);
  const onAspectRef = useRef4(onAspect);
  useLayoutEffect3(() => {
    onAspectRef.current = onAspect;
  });
  useLayoutEffect3(() => {
    const img = imgRef.current;
    if (!img) return;
    const measure = () => {
      if (img.complete && img.naturalWidth) onAspectRef.current?.(img.naturalWidth / img.naturalHeight);
      if (!img.complete || !img.naturalWidth || !img.offsetWidth) return;
      const next = { x: img.offsetLeft, y: img.offsetTop, w: img.offsetWidth, h: img.offsetHeight };
      setRect((p) => p && p.x === next.x && p.y === next.y && p.w === next.w && p.h === next.h ? p : next);
    };
    measure();
    img.addEventListener("load", measure);
    const ro = new ResizeObserver(() => flushSync(measure));
    ro.observe(img);
    if (img.parentElement) ro.observe(img.parentElement);
    return () => {
      img.removeEventListener("load", measure);
      ro.disconnect();
    };
  }, [src]);
  const cloth = rect && rect.w > 0;
  const n = cloth ? Math.max(10, Math.min(24, Math.round(rect.w / 18))) : 0;
  const stripW = cloth ? rect.w / n : 0;
  const box = rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : void 0;
  return /* @__PURE__ */ jsxs4(Fragment4, { children: [
    /* @__PURE__ */ jsx4("img", { ref: imgRef, className: `${className}${cloth ? " mf-cloth__base" : ""}`, src, alt, draggable: false }),
    cloth && /* @__PURE__ */ jsx4("div", { className: "mf-cloth__plate", "aria-hidden": true, style: box }),
    cloth && /* @__PURE__ */ jsx4(
      "div",
      {
        className: `mf-cloth${waveKey ? "" : " mf-cloth--enter"}`,
        "aria-hidden": true,
        style: { ...box, "--flag": `url("${src}")`, "--d": `${delay}ms` },
        children: Array.from({ length: n }, (_, i) => /* @__PURE__ */ jsx4(
          "span",
          {
            className: "mf-cloth__strip",
            style: {
              width: Math.ceil(stripW) + 1,
              left: Math.floor(i * stripW),
              "--i": i,
              // The hoist barely moves; the fly end swings most.
              "--a": (0.2 + 0.8 * i / (n - 1)).toFixed(3),
              "--bw": `${rect.w}px`,
              "--bh": `${rect.h}px`,
              "--bx": `${-Math.floor(i * stripW)}px`
            }
          },
          i
        ))
      },
      `${src}:${waveKey}`
    )
  ] });
}

// src/ui/confetti.ts
var FALLBACK = ["#4ade80", "#ffffff"];
var cache = /* @__PURE__ */ new Map();
function read(img) {
  const w = 20;
  const h = 14;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx2 = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx2) return FALLBACK;
  ctx2.drawImage(img, 0, 0, w, h);
  const { data } = ctx2.getImageData(0, 0, w, h);
  const buckets = /* @__PURE__ */ new Map();
  let seen = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    seen++;
    const key = data[i] >> 5 << 6 | data[i + 1] >> 5 << 3 | data[i + 2] >> 5;
    const b = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    b.n++;
    b.r += data[i];
    b.g += data[i + 1];
    b.b += data[i + 2];
    buckets.set(key, b);
  }
  const colors = [...buckets.values()].filter((b) => b.n >= seen * 0.06).sort((a, b) => b.n - a.n).slice(0, 4).map((b) => {
    let [r, g, bl] = [b.r / b.n, b.g / b.n, b.b / b.n];
    if (0.299 * r + 0.587 * g + 0.114 * bl < 40) [r, g, bl] = [74, 74, 74];
    return `#${[r, g, bl].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
  });
  return colors.length ? colors : FALLBACK;
}
function flagPalette(src) {
  if (typeof window === "undefined" || !src) return Promise.resolve(FALLBACK);
  let p = cache.get(src);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          resolve(read(img));
        } catch {
          resolve(FALLBACK);
        }
      };
      img.onerror = () => resolve(FALLBACK);
      img.src = src;
    });
    cache.set(src, p);
  }
  return p;
}
function createConfetti(canvas) {
  let fire = null;
  return {
    async fire(colors, x, y) {
      try {
        if (!fire) {
          const mod = await import("canvas-confetti");
          fire = mod.default.create(canvas, { resize: true, useWorker: true, disableForReducedMotion: false });
        }
        const phone = window.innerWidth <= 600;
        const count = Math.round(60 * (phone ? 0.6 : 1));
        for (const angle of [62, 118]) {
          fire({
            particleCount: Math.round(count / 2),
            angle,
            spread: 55,
            startVelocity: phone ? 24 : 30,
            gravity: 0.9,
            decay: 0.91,
            ticks: 230,
            scalar: phone ? 1.2 : 1.6,
            shapes: ["square"],
            colors,
            origin: { x: x / window.innerWidth, y: y / window.innerHeight }
          });
        }
      } catch {
      }
    },
    reset: () => fire?.reset()
  };
}

// src/ui/tones.ts
import { useEffect as useEffect4, useState as useState4 } from "react";
var IDLE_MS = 2e3;
var ctx = null;
var users = 0;
var volume = 1;
var idleTimer = 0;
var tickTimer = 0;
function armIdle(ms) {
  window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    if (ctx && ctx.state === "running" && !tickTimer) void ctx.suspend().catch(() => {
    });
  }, ms);
}
function audio() {
  if (volume <= 0 || users === 0 || typeof window === "undefined") return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC({ latencyHint: "interactive" });
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => {
    });
    armIdle(IDLE_MS);
    return ctx;
  } catch {
    return null;
  }
}
function tone(c, { at = 0, freq, to, dur, gain, type = "sine" }) {
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur * 0.8);
  const peak = Math.max(2e-4, gain * volume);
  g.gain.setValueAtTime(1e-4, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 6e-3);
  g.gain.exponentialRampToValueAtTime(1e-4, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
var onPress = () => {
  audio();
};
var onVisibility = () => {
  if (document.visibilityState !== "hidden" || !ctx) return;
  window.clearTimeout(idleTimer);
  if (ctx.state === "running") void ctx.suspend().catch(() => {
  });
};
var onButtonDown = (e) => {
  if (e instanceof PointerEvent && e.button !== 0) return;
  if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ") return;
  const el2 = e.target?.closest?.('button, [role="button"]');
  if (!el2 || el2.disabled || !el2.closest(".mf-quiz")) return;
  el2.setAttribute("data-no-click-sfx", "");
  TONES.click();
};
function acquire() {
  users += 1;
  if (users > 1 || typeof window === "undefined") return;
  window.addEventListener("pointerdown", onPress, { capture: true, passive: true });
  window.addEventListener("keydown", onPress, { capture: true, passive: true });
  document.addEventListener("pointerdown", onButtonDown, true);
  document.addEventListener("keydown", onButtonDown, true);
  document.addEventListener("visibilitychange", onVisibility);
}
function release() {
  users = Math.max(0, users - 1);
  if (users > 0 || typeof window === "undefined") return;
  window.removeEventListener("pointerdown", onPress, true);
  window.removeEventListener("keydown", onPress, true);
  document.removeEventListener("pointerdown", onButtonDown, true);
  document.removeEventListener("keydown", onButtonDown, true);
  document.removeEventListener("visibilitychange", onVisibility);
  window.clearTimeout(idleTimer);
  window.clearInterval(tickTimer);
  tickTimer = 0;
  const c = ctx;
  ctx = null;
  if (c) void c.close().catch(() => {
  });
}
var TONES = {
  click() {
    const c = audio();
    if (c) tone(c, { freq: 700, to: 380, dur: 0.07, gain: 0.12 });
  },
  success(big = false, lift = 0) {
    const c = audio();
    if (!c) return;
    const k = 1 + Math.min(0.25, Math.max(0, lift) * 0.03);
    const notes = big ? [660, 880, 1320] : [587, 784];
    notes.forEach((f, i) => tone(c, { at: i * 0.07, freq: f * k, dur: 0.22, gain: 0.1, type: "triangle" }));
  },
  miss() {
    const c = audio();
    if (c) tone(c, { freq: 220, to: 140, dur: 0.16, gain: 0.12, type: "triangle" });
  },
  tickStart() {
    if (typeof window === "undefined" || tickTimer) return;
    const tick = () => {
      const c = audio();
      if (c) tone(c, { freq: 1250, dur: 0.035, gain: 0.05, type: "square" });
    };
    tick();
    tickTimer = window.setInterval(tick, 1e3);
  },
  tickStop() {
    if (typeof window === "undefined") return;
    window.clearInterval(tickTimer);
    tickTimer = 0;
  }
};
function useTones(hostVolume = 1) {
  const [tones] = useState4(() => TONES);
  useEffect4(() => {
    acquire();
    return release;
  }, []);
  useEffect4(() => {
    volume = Math.max(0, Math.min(1, hostVolume));
    if (volume <= 0) TONES.tickStop();
  }, [hostVolume]);
  return tones;
}

// src/modes/QuizFind.tsx
import { useEffect as useEffect7, useLayoutEffect as useLayoutEffect6, useMemo as useMemo4, useRef as useRef7, useState as useState7 } from "react";

// src/modes/logic.ts
function tierOfAttempt(attempt, hinted = false) {
  if (attempt === 1 && !hinted) return "first";
  return attempt <= MAX_TRIES ? "few" : "missed";
}
var tierOfRow = (row) => row.points >= 5e3 ? "first" : row.points > 0 ? "few" : "missed";
function tierOfResult(r) {
  if (!r) return null;
  if (!r.correct) return "missed";
  return r.points >= 5e3 ? "first" : "few";
}
function isHit(row) {
  if (!row) return false;
  return row.choices ? row.points > 0 : row.points === 5e3;
}
function railState(row) {
  if (!row) return "empty";
  if (isHit(row)) return "hit";
  return row.points > 0 ? "few" : "miss";
}
function trailingHits(rows) {
  let n = 0;
  for (let i = rows.length - 1; i >= 0 && isHit(rows[i]); i--) n++;
  return n;
}
function mpStreak(hits, round) {
  let n = 0;
  for (let r = round; r >= 1 && hits[r]; r--) n++;
  return n;
}
var streakBurst = (hit, streak) => hit && streak >= 5 && streak % 5 === 0;
function mpCorrect({
  serverCorrect,
  points,
  input,
  choice,
  answerLang,
  pinCountry,
  answerCountry
}) {
  if (typeof serverCorrect === "boolean") return serverCorrect;
  if (input === "choice") return choice != null && choice === answerLang;
  return points > 0 && !!pinCountry && pinCountry === answerCountry;
}
var CRITICAL_MS = 5e3;
function deadlineState(deadline, now) {
  if (deadline == null) return { critical: false, over: false, nextChangeMs: null };
  const left = deadline - now;
  if (left <= 0) return { critical: true, over: true, nextChangeMs: null };
  if (left <= CRITICAL_MS) return { critical: true, over: false, nextChangeMs: left };
  return { critical: false, over: false, nextChangeMs: left - CRITICAL_MS };
}
function clockSeconds(leftMs) {
  return Math.max(0, Math.ceil(leftMs / 1e3));
}
function nextDigitMs(leftMs) {
  if (leftMs <= 0) return null;
  return leftMs % 1e3 || 1e3;
}
function isSubmitted(serverFinal, submittedFor, roundKey) {
  return !!serverFinal || submittedFor === roundKey;
}
function choiceState({ choice, correct, picked, revealed }) {
  if (!revealed) return picked === choice ? "picked" : "idle";
  if (choice === correct) return "correct";
  if (picked === choice) return "wrong";
  return "dim";
}
function guessRate(hit, run, points = 0) {
  if (hit) return Math.min(1.4, 1.2 + 0.04 * Math.min(Math.max(run - 1, 0), 5));
  return 0.85 + 0.35 * (points / 5e3);
}

// src/modes/parts.tsx
import { useEffect as useEffect5, useLayoutEffect as useLayoutEffect4, useMemo as useMemo2, useRef as useRef5, useState as useState5 } from "react";
import { Fragment as Fragment5, jsx as jsx5, jsxs as jsxs5 } from "react/jsx-runtime";
var reducedMotion2 = () => false;
var countryCache = /* @__PURE__ */ new Map();
function useCountries(url, attempt = 0, onError) {
  const [data, setData] = useState5(null);
  useEffect5(() => {
    if (!url) return void 0;
    let on = true;
    let p = countryCache.get(url);
    if (!p) {
      p = loadCountryData(url);
      countryCache.set(url, p);
      p.catch(() => countryCache.delete(url));
    }
    p.then((d) => {
      if (on) setData({ url, data: d });
    }).catch(() => {
      if (on) onError?.(true);
    });
    return () => {
      on = false;
    };
  }, [url, attempt, onError]);
  return data?.url === url ? data?.data : null;
}
function partyRound(mp) {
  if (!mp) return null;
  const gd = mp.state;
  const starting = gd.state === "getready" && gd.curRound === 1;
  const revealed = gd.state === "end" || gd.state === "getready" && gd.curRound > 1;
  const round = Math.min(gd.rounds, gd.curRound - (gd.state === "getready" && revealed ? 1 : 0));
  const location = starting ? null : gd.locations?.[round - 1] ?? null;
  const me = gd.players?.find((player) => player.id === mp.myId);
  const guesses = revealed ? gd.roundHistory?.find((row) => row.round === round)?.players : null;
  const previous = guesses?.[mp.myId];
  const points = revealed && gd.roundPoints?.round === round ? gd.roundPoints.points?.[mp.myId] : previous?.points;
  const correct = revealed && gd.roundPoints?.round === round ? gd.roundPoints.correct?.[mp.myId] : void 0;
  const deadline = gd.state === "guess" && gd.timePerRound > 0 && Number.isFinite(gd.nextEvtTime) ? gd.nextEvtTime : null;
  const timed = gd.timePerRound > 0 && (gd.timePerRound !== NO_TIMER_MS || deadline !== null && deadline - Date.now() - (mp.timeOffset ?? 0) <= 120e3);
  return { gd, me, guesses, previous, starting, revealed, round, location, points, correct, deadline, timed, key: `${gd.gameId}:${gd.runId}:${round}` };
}
function partyGuessMarks(mp, round, t) {
  return Object.entries(round.guesses ?? {}).flatMap(([id, guess]) => {
    if (id === mp.myId || !Number.isFinite(guess.lat) || !Number.isFinite(guess.long)) return [];
    return [{
      key: `${round.key}:${id}`,
      lat: guess.lat,
      lng: guess.long,
      color: "#94a3b8",
      tip: { round: round.round, roundText: t("roundNumber", { round: round.round }), title: guess.username, score: guess.points, max: 5e3 }
    }];
  });
}
function usePartyPin(mp, round, countries) {
  const [sent, setSent] = useState5(null);
  useEffect5(() => {
    if (mp?.blocked) setSent(null);
  }, [mp?.blocked]);
  const live = !mp?.blocked && sent?.key === round?.key ? sent : null;
  const me = round?.me;
  const previous = round?.previous;
  const coords = previous ? [previous.lat, previous.long] : me?.latLong ?? me?.guess;
  const hasPin = Array.isArray(coords) && Number.isFinite(coords[0]) && Number.isFinite(coords[1]);
  const serverPin = hasPin ? { lat: coords[0], lng: coords[1], country: countries?.countryAt(coords[0], coords[1]) ?? null } : null;
  const pin = round?.revealed && previous ? serverPin : live?.pin ?? serverPin;
  const final = !!me?.final || !!live?.final;
  const guessing = !!me && !mp?.blocked && round?.gd.state === "guess" && !final;
  const canSend = () => guessing && (round.deadline == null || Date.now() + (mp.timeOffset ?? 0) < round.deadline);
  const place = (next, lock = false) => {
    if (!canSend() || !next) return false;
    if (mp.send({ type: "place", latLong: [next.lat, next.lng], final: lock, round: round.round }) !== true) return false;
    setSent({ key: round.key, pin: next, final: lock });
    return true;
  };
  return { pin, final, guessing, canSend, place, submit: () => place(pin, true) };
}
function partyCountdown(mp, round, t) {
  const text = withSlot(t("gameStartingIn", { t: SLOT }), /* @__PURE__ */ jsx5(Clock, { deadline: round.gd.nextEvtTime, offset: mp.timeOffset, suffix: "" }));
  return mp.renderBanner ? mp.renderBanner(text) : /* @__PURE__ */ jsx5("div", { className: "mf-banner mf-display", role: "status", children: text });
}
function usePartyEnd(ended, hasResult, landed) {
  const played = useRef5(!ended);
  const [done, setDone] = useState5(false);
  useEffect5(() => {
    if (!ended || !landed || !played.current) return;
    const timer = setTimeout(() => setDone(true), 1800);
    return () => clearTimeout(timer);
  }, [ended, landed]);
  return ended && (!played.current || !hasResult || done);
}
var shapeCache = /* @__PURE__ */ new Map();
var shapeDone = /* @__PURE__ */ new Map();
function loadShapes(url) {
  let p = shapeCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`shapes.json ${r.status}`);
      return r.json();
    });
    p.then((f) => shapeDone.set(url, f), () => shapeCache.delete(url));
    shapeCache.set(url, p);
  }
  return p;
}
// One cache per source: the kit's own English facts ("kit"), or a host's
// loader (countryFacts: code -> facts in the host's language, the same count
// and order as the English, so a round picks the same fact).
var factsBy = /* @__PURE__ */ new Map();
function useCountryFact(code, roundKey, enabled, hostFacts) {
  const src = hostFacts || "kit";
  const [loaded, bump] = useState5(0);
  useEffect5(() => {
    if (!enabled) return void 0;
    let e = factsBy.get(src);
    if (e?.data) return void 0;
    if (!e) {
      e = { data: null, load: null };
      factsBy.set(src, e);
    }
    if (!e.load) {
      const entry = e;
      entry.load = (hostFacts ? Promise.resolve().then(() => hostFacts()) : import("./countryFacts-HAHHIWTO.js").then((m) => m.default ?? m)).then((d) => {
        entry.data = d || {};
      }).catch(() => {
        entry.load = null;
      });
    }
    let live = true;
    e.load?.then(() => {
      if (live) bump((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [enabled, src]);
  return useMemo2(() => {
    const data = enabled && code ? factsBy.get(src)?.data : null;
    if (!data) return null;
    const list = data[code];
    if (!list?.length) return null;
    let h = 0;
    for (let i = 0; i < roundKey.length; i++) h = h * 31 + roundKey.charCodeAt(i) | 0;
    return list[Math.abs(h) % list.length];
  }, [enabled, code, roundKey, loaded, src]);
}
function useShapes(url, want, attempt = 0, onError) {
  const [shapes, setShapes] = useState5(() => url ? shapeDone.get(url)?.shapes ?? null : null);
  useEffect5(() => {
    if (!url || !want) return void 0;
    let on = true;
    loadShapes(url).then((f) => {
      if (on) setShapes(f.shapes);
    }).catch(() => {
      if (on) onError?.(true);
    });
    return () => {
      on = false;
    };
  }, [url, want, attempt, onError]);
  return shapes;
}
var dnCache = /* @__PURE__ */ new Map();
function displayNames(lang, type) {
  const key = `${type}:${lang}`;
  if (!dnCache.has(key)) {
    try {
      dnCache.set(key, new Intl.DisplayNames([lang], { type }));
    } catch {
      dnCache.set(key, null);
    }
  }
  return dnCache.get(key) ?? null;
}
function defaultCountryName(code, lang = "en") {
  try {
    return displayNames(lang, "region")?.of(code) || code;
  } catch {
    return code;
  }
}
function languageName(code, lang = "en") {
  if (!code) return "";
  const fallback = QUIZ_LANGUAGE_BY_ID[code]?.name ?? code;
  let name = null;
  try {
    name = displayNames(lang, "language")?.of(code) ?? null;
  } catch {
    name = null;
  }
  if (!name || name === code) return fallback;
  return name.charAt(0).toLocaleUpperCase(lang) + name.slice(1);
}
var SLOT = "";
function withSlot(sentence, node) {
  const [before, after = ""] = String(sentence).split(SLOT);
  return /* @__PURE__ */ jsxs5(Fragment5, { children: [
    before,
    node,
    after
  ] });
}
// The host's text for `key`, or the English where the host has none (a host
// t returns the key itself then), with each {{var}} filled in.
function say(t, key, english, vars) {
  const s = t ? t(key, vars) : null;
  if (s && s !== key) return s;
  let out = english;
  for (const k in vars || {}) out = out.split(`{{${k}}}`).join(String(vars[k]));
  return out;
}
var DOCK_QUERY = "(max-width: 639px)";
var COMPACT_QUERY = "(max-width: 639px), (max-height: 520px)";
function useDocked(query = DOCK_QUERY) {
  const [docked, setDocked] = useState5(false);
  useLayoutEffect4(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return void 0;
    const on = () => setDocked(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return docked;
}
function CountUp({ value, ms = 700, from: start }) {
  const ref = useRef5(null);
  const shown = useRef5(start ?? value);
  useEffect5(() => {
    const el2 = ref.current;
    const from = shown.current;
    const paint = (v) => {
      shown.current = v;
      if (el2) el2.textContent = Math.round(v).toLocaleString();
    };
    if (from === value || reducedMotion2()) {
      paint(value);
      return void 0;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      paint(countUpValue(from, value, k));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return /* @__PURE__ */ jsx5("span", { ref, children: (start ?? value).toLocaleString() });
}
function useCardInsets(cardRef, docked, place = "auto") {
  const [insets, setInsets] = useState5(null);
  useLayoutEffect4(() => {
    const el2 = cardRef.current;
    if (!el2) return void 0;
    let last = null;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const host = el2.offsetParent || document.body;
      const next = place === "top" ? topInsets(el2.offsetTop + el2.offsetHeight) : docked ? dockedInsets(host.clientWidth, host.clientHeight, el2.offsetTop) : sideInsets(el2.offsetLeft + el2.offsetWidth);
      if (last && !insetsChanged(last, next)) return;
      last = next;
      setInsets(next);
    };
    const queue = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    const ro = new ResizeObserver(queue);
    ro.observe(el2);
    window.addEventListener("resize", queue);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", queue);
      cancelAnimationFrame(raf);
    };
  }, [cardRef, docked, place]);
  return insets;
}
function useDeadline(deadline, offset = 0) {
  const [state, setState] = useState5(() => deadlineState(deadline, Date.now() + offset));
  useEffect5(() => {
    let t;
    const step = () => {
      const next = deadlineState(deadline, Date.now() + offset);
      setState((prev) => prev.critical === next.critical && prev.over === next.over ? prev : next);
      if (next.nextChangeMs != null) t = setTimeout(step, next.nextChangeMs + 5);
    };
    step();
    return () => clearTimeout(t);
  }, [deadline, offset]);
  return state;
}
function Clock({ deadline, offset = 0, suffix = "s" }) {
  const ref = useRef5(null);
  useEffect5(() => {
    let t;
    const tick = () => {
      const left = deadline - Date.now() - offset;
      if (ref.current) ref.current.textContent = `${clockSeconds(left)}${suffix}`;
      const wait = nextDigitMs(left);
      if (wait != null) t = setTimeout(tick, wait + 5);
    };
    tick();
    return () => clearTimeout(t);
  }, [deadline, offset, suffix]);
  return /* @__PURE__ */ jsx5("span", { ref, className: "mf-num" });
}
function isTypingTarget(target) {
  const el2 = target;
  if (!el2 || !el2.tagName) return false;
  return /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el2.tagName) || el2.isContentEditable;
}
function useKeys(keys, handler) {
  const list = keys.join("|");
  useEffect5(() => {
    const ks = list.split("|");
    const onKey = (e) => {
      if (!ks.includes(e.key) || isTypingTarget(e.target)) return;
      if (e.repeat) {
        e.preventDefault();
        return;
      }
      if (handler.current?.() !== false) e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [list, handler]);
}
function useConfetti(canvasRef) {
  const ref = useRef5(null);
  useEffect5(() => () => ref.current?.reset(), []);
  return (colors, x, y) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!ref.current) ref.current = createConfetti(canvas);
    ref.current.fire(colors, x, y);
  };
}
function QuizChip({ t, round, total, points, deadline = null, offset = 0, timed = false, critical = false, chipRef }) {
  return /* @__PURE__ */ jsxs5("div", { ref: chipRef, className: `mf-chip mf-quiz-chip${timed ? " mf-quiz-chip--timed" : ""}${critical ? " mf-chip--critical" : ""}`, children: [
    /* @__PURE__ */ jsx5("span", { className: "mf-quiz-chip__round", children: t("round", { r: round, mr: total }) }, round),
    /* @__PURE__ */ jsxs5("span", { className: "mf-quiz-chip__row", children: [
      timed && // Kept while stopped (hidden), so the chip never changes width.
      /* @__PURE__ */ jsxs5("span", { className: "mf-quiz-chip__clock", style: deadline ? void 0 : { visibility: "hidden" }, children: [
        deadline ? /* @__PURE__ */ jsx5(Clock, { deadline, offset }) : /* @__PURE__ */ jsx5("span", { className: "mf-num", children: "0s" }),
        " \xB7 "
      ] }),
      /* @__PURE__ */ jsx5("span", { className: "mf-num", children: /* @__PURE__ */ jsx5(CountUp, { value: points }) }),
      " ",
      t("points")
    ] })
  ] });
}
function QuizRail({ rows, total, flagUrl }) {
  return /* @__PURE__ */ jsx5("ol", { className: "mf-rail", "aria-hidden": true, children: Array.from({ length: total }, (_, i) => {
    const row = rows[i];
    return /* @__PURE__ */ jsxs5("li", { className: `mf-rail__slot mf-rail__slot--${railState(row)}`, children: [
      /* @__PURE__ */ jsx5("span", { className: "mf-rail__dot" }),
      row?.country && /* @__PURE__ */ jsx5("img", { className: "mf-rail__flag", src: flagUrl(row.country, 80), alt: "", draggable: false })
    ] }, i);
  }) });
}
function Outline({ shape, alt, className }) {
  if (!shape) return /* @__PURE__ */ jsx5("div", { className });
  return /* @__PURE__ */ jsx5("svg", { className, viewBox: shape.viewBox, role: "img", "aria-label": alt, children: /* @__PURE__ */ jsx5("path", { d: shape.d, fillRule: "evenodd" }) });
}
function ModeStimulus({ location: location2, t, flagUrl, shapes, waveKey = 0, revealed = false }) {
  const spec = getMode(location2?.mode);
  if (!spec || !location2) return null;
  return /* @__PURE__ */ jsxs5("div", { className: `mf-stim mf-stim--${spec.stimulus}`, children: [
    spec.stimulus === "flag" && /* @__PURE__ */ jsx5(ClothFlag, { className: "mf-stim__flag", src: flagUrl(location2.country, 640), alt: t("quizFlagAlt"), waveKey, delay: waveKey ? 60 : 420 }),
    spec.stimulus === "outline" && /* @__PURE__ */ jsx5(Outline, { className: "mf-stim__outline", shape: shapes?.[location2.country], alt: t("quizShapeAlt") }),
    spec.stimulus === "text" && /* @__PURE__ */ jsx5("p", { className: "mf-stim__text", lang: location2.lang, dir: "auto", children: location2.text }),
    spec.stimulus === "image" && location2.image?.url && // eslint-disable-next-line @next/next/no-img-element
    /* @__PURE__ */ jsx5("img", { className: "mf-stim__image", src: location2.image.url, alt: "", draggable: false }),
    revealed && spec.stimulus === "image" && location2.image?.credit && /* @__PURE__ */ jsxs5("p", { className: "mf-stim__credit", children: [
      location2.image.credit,
      location2.image.license ? `, ${location2.image.license}` : ""
    ] })
  ] });
}
function ChoiceButtons({ choices, correct, picked, revealed, disabled, labelFor, onPick }) {
  const locked = !!disabled || picked != null || revealed;
  return /* @__PURE__ */ jsx5("div", { className: "mf-choices", children: choices.map((id) => /* @__PURE__ */ jsx5(
    "button",
    {
      type: "button",
      className: `mf-button mf-choice mf-choice--${choiceState({ choice: id, correct, picked, revealed })}`,
      disabled: locked,
      onClick: () => {
        if (!locked) onPick(id);
      },
      "data-no-click-sfx": "",
      children: labelFor(id)
    },
    id
  )) });
}
function ResultPoints({ points, t }) {
  const perfect = points === 5e3;
  if (perfect) {
    return /* @__PURE__ */ jsxs5("p", { className: "mf-result__points mf-perfect", children: [
      /* @__PURE__ */ jsx5("span", { className: "mf-perfect__word", children: t("perfectLabel") }),
      " ",
      /* @__PURE__ */ jsx5("span", { className: "mf-perfect__num", children: "5k" })
    ] });
  }
  return /* @__PURE__ */ jsxs5("p", { className: "mf-result__points", children: [
    /* @__PURE__ */ jsxs5("span", { className: "mf-result__num mf-num", children: [
      /* @__PURE__ */ jsx5("span", { className: "mf-result__numEnd", "aria-hidden": true, children: points.toLocaleString() }),
      /* @__PURE__ */ jsx5(CountUp, { value: points, ms: 1100 })
    ] }),
    /* @__PURE__ */ jsx5("span", { className: "mf-result__word", children: t("points") })
  ] });
}
function QuizRoundTag({ round, flagUrl, shapes, countryName, lang }) {
  const spec = getMode(round.mode);
  if (!spec) return null;
  const answer = spec.target === "language" ? languageName(round.lang, lang) : countryName(round.country || "");
  const shape = spec.stimulus === "outline" ? shapes?.[round.country || ""] : null;
  return /* @__PURE__ */ jsxs5("span", { className: "mf-roundtag", children: [
    (spec.stimulus === "flag" || spec.id === "capitals") && round.country && /* @__PURE__ */ jsx5("img", { className: "mf-thumb", src: flagUrl(round.country, 40), alt: "" }),
    shape && /* @__PURE__ */ jsx5("svg", { className: "mf-thumb", viewBox: shape.viewBox, "aria-hidden": true, children: /* @__PURE__ */ jsx5("path", { d: shape.d, fillRule: "evenodd", fill: "currentColor" }) }),
    spec.stimulus === "text" && round.text && /* @__PURE__ */ jsx5("span", { className: "mf-thumb mf-thumb--text", lang: round.lang, dir: "auto", children: round.text.slice(0, 24) }),
    /* @__PURE__ */ jsx5("span", { className: "mf-roundtag__answer", children: answer })
  ] });
}
var ENTER_MS = 520;
function useQuizEnter() {
  const [delay] = useState5(() => {
    if (typeof document === "undefined") return 0;
    const prev = document.querySelector(".mf-quiz");
    if (!prev) return 0;
    const fade = prev.getAnimations?.().find((a) => a.animationName === "mfQuizEnter");
    return fade ? Math.min(ENTER_MS, Number(fade.currentTime ?? ENTER_MS)) : ENTER_MS;
  });
  return delay > 0 ? { animationDelay: `-${Math.round(delay)}ms` } : void 0;
}
// One warm line for a run, by its share of the most it could score.
function summaryLine(total, rounds, t) {
  const k = rounds > 0 ? total / (rounds * 5e3) : 0;
  const [key, en] = k >= 0.9 ? ["quizSummaryAmazing", "Amazing! You really know your way around."] : k >= 0.7 ? ["quizSummaryGreat", "Great run! Most of those were close."] : k >= 0.45 ? ["quizSummaryNice", "Nice work. A few more and you'll nail it."] : ["quizSummaryTry", "Good try! Every game makes the next one easier."];
  // the host's own words where it has them
  const own = t ? t(key) : key;
  return own && own !== key ? own : en;
}
var summaryTone = (p) => p === 5e3 ? "perfect" : p >= 3500 ? "first" : p >= 1500 ? "few" : "missed";
function QuizSummary({ renderResults, history, total, best, t, onPlayAgain, onExit, tag, onRow, activeRow = null, onAllRounds }) {
  return /* @__PURE__ */ jsx5("div", { className: "mf-summary", children: /* @__PURE__ */ jsxs5("div", { className: "mf-plate mf-summary__card", children: renderResults ? renderResults({
    score: total, best, history, tag, onRow, play: onPlayAgain
  }) : [
    /* @__PURE__ */ jsxs5("div", { className: "mf-summary__head", children: [
      /* @__PURE__ */ jsx5("p", { className: `mf-summary__total mf-num${total > 0 && total >= best ? " mf-summary__total--best" : ""}`, children: /* @__PURE__ */ jsx5(CountUp, { value: total, from: 0, ms: 1100 }) }),
      total > 0 && total >= best && /* @__PURE__ */ jsx5("span", { className: "mf-recap__badge", children: t("quizNewBest") })
    ] }),
    /* @__PURE__ */ jsxs5("p", { className: "mf-summary__of", children: [
      "/ ",
      (history.length * 5e3).toLocaleString(),
      " ",
      /* @__PURE__ */ jsx5("span", { className: "mf-summary__best", children: t("quizBest", { score: best.toLocaleString() }) })
    ] }),
    /* @__PURE__ */ jsx5("p", { className: "mf-summary__line", children: summaryLine(total, history.length, t) }),
    /* @__PURE__ */ jsx5("div", { className: "mf-summary__bar", "aria-hidden": true, children: history.map((row, i) => /* @__PURE__ */ jsx5("span", { className: `mf-summary__seg mf-summary__round--${summaryTone(row.points)}`, style: { "--i": i } }, i)) }),
    /* @__PURE__ */ jsx5("ol", { className: "mf-summary__rounds", children: history.map((row, i) => /* @__PURE__ */ jsx5("li", { style: { "--i": i }, className: `mf-summary__round mf-summary__round--${summaryTone(row.points)}${activeRow === i ? " mf-summary__round--active" : ""}${onRow ? " mf-summary__round--link" : ""}`, children: onRow ? /* @__PURE__ */ jsxs5("button", { type: "button", className: "mf-summary__rowbtn", "aria-pressed": activeRow === i, onClick: () => activeRow === i && onAllRounds ? onAllRounds() : onRow(i), children: [
      /* @__PURE__ */ jsx5("span", { className: "mf-summary__n mf-num", children: i + 1 }),
      tag(row),
      /* @__PURE__ */ jsx5("span", { className: "mf-summary__pts mf-num", children: row.points.toLocaleString() })
    ] }) : /* @__PURE__ */ jsxs5(Fragment5, { children: [
      /* @__PURE__ */ jsx5("span", { className: "mf-summary__n mf-num", children: i + 1 }),
      tag(row),
      /* @__PURE__ */ jsx5("span", { className: "mf-summary__pts mf-num", children: row.points.toLocaleString() })
    ] }) }, i)) }),
    /* @__PURE__ */ jsxs5("div", { className: "mf-summary__actions", children: [
      onExit && /* @__PURE__ */ jsx5("button", { type: "button", className: "mf-btn mf-btn--secondary", onClick: onExit, children: t("quizModes") }),
      /* @__PURE__ */ jsx5("button", { type: "button", className: "mf-btn mf-btn--primary", onClick: onPlayAgain, autoFocus: true, children: t("playAgain") })
    ] })
  ] }) });
}

// src/modes/rows.ts
function roundRow(loc, f) {
  const out = {
    lat: loc.lat,
    long: loc.long,
    ...f,
    mode: loc.mode,
    country: loc.country,
    lang: loc.lang,
    text: loc.text,
    choices: loc.choices,
    spokenIn: loc.spokenIn,
    label: loc.label,
    image: loc.image
  };
  for (const k of Object.keys(out)) if (out[k] === void 0) delete out[k];
  return out;
}
function preloadRound(loc, flagUrl) {
  if (typeof window === "undefined" || !loc || !isQuizMode(loc.mode)) return;
  const spec = getMode(loc.mode);
  const srcs = spec?.stimulus === "flag" ? [flagUrl(loc.country, 640), flagUrl(loc.country, 80)] : spec?.stimulus === "image" ? [loc.image?.url] : [];
  for (const src of srcs) {
    if (!src) continue;
    const img = new Image();
    img.src = src;
    img.decode?.().catch(() => {
    });
  }
}

// src/modes/QuizRace.tsx
import { useEffect as useEffect6, useLayoutEffect as useLayoutEffect5, useMemo as useMemo3, useRef as useRef6, useState as useState6 } from "react";
import { Fragment as Fragment6, jsx as jsx6, jsxs as jsxs6 } from "react/jsx-runtime";
var HINT_WRONGS = 3;
var HINT_BULB = /* @__PURE__ */ jsx6("svg", { viewBox: "0 0 24 24", "aria-hidden": true, children: /* @__PURE__ */ jsx6("path", { d: "M9 21c0 .55.45 1 1 1h4c.55 0 1-.45 1-1v-1H9v1zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7z" }) });
var ISLAND_KM = 35;
var LABEL_KEEP_MS = 3e3;
// A name on the globe where the player picked. Every round that names a pick
// uses this one function (the race and the tries rounds). Older names leave
// after LABEL_KEEP_MS. `toward`: the answer's place, for a wrong pick; the
// globe then draws the arrow that points the way to it.
function pushLabel(setLabels, { lat, lng, code, text, tone: tone2, below = false, toward = null }) {
  const now = Date.now();
  setLabels((prev) => [...prev.filter((l) => now - Number(l.key.split(":")[0]) < LABEL_KEEP_MS), { key: `${now}:${code}`, lat, lng, text, tone: tone2, below, toward }]);
}
var WASH = {
  first: "rgba(74, 222, 128, 0.62)",
  few: "rgba(251, 191, 36, 0.58)",
  missed: "rgba(244, 63, 94, 0.58)"
};
function poolCodes(mode, region, micro, level = "all") {
  try {
    return raceRounds({ mode, region, micro, level }).map((r) => r.country);
  } catch {
    return [];
  }
}
function Stopwatch({ startedAt }) {
  const ref = useRef6(null);
  useEffect6(() => {
    let t = 0;
    const tick = () => {
      const ms = Math.max(0, performance.now() - startedAt);
      if (ref.current) ref.current.textContent = formatMs(ms);
      t = window.setTimeout(tick, 1e3 - ms % 1e3 + 8);
    };
    tick();
    return () => window.clearTimeout(t);
  }, [startedAt]);
  return /* @__PURE__ */ jsx6("span", { ref, className: "mf-num", children: "0:00" });
}
function raceSecs(ms) {
  return ms < 6e4 ? `${(ms / 1e3).toFixed(ms < 1e4 ? 1 : 0)}s` : formatMs(ms);
}
// The end screen's detail, for this run's own countries only: each tier's
// countries in the order they were found, and the time a find took on average.
function raceDetail(all, codes) {
  const mine = new Set(codes);
  const run = all.filter((f) => mine.has(f.code));
  const groups = { first: [], few: [], missed: [] };
  for (const f of run) groups[f.tier]?.push(f);
  const timed = run.filter((f) => f.took > 0);
  const avg = timed.length ? timed.reduce((n, f) => n + f.took, 0) / timed.length : 0;
  return { groups, review: [...groups.missed, ...groups.few], avg };
}
// The tier the end screen opens on: what needs work first.
function openTier(d) {
  return d.groups.missed.length ? "missed" : d.groups.few.length ? "few" : "first";
}
function FindStimulus({ spec, shown, runKey, shapes, t, flagUrl, found }) {
  return /* @__PURE__ */ jsxs6(Fragment6, { children: [
    /* @__PURE__ */ jsx6("div", { className: "mf-find__stim", children: /* @__PURE__ */ jsx6(Swap, { id: shown ? `${runKey}:${shown.country}` : "none", ms: 300, children: shown && (spec.stimulus === "flag" ? /* @__PURE__ */ jsx6(ClothFlag, { className: "mf-find__flag", src: flagUrl(shown.country, 640), alt: t("quizFlagAlt"), waveKey: found ? 1 : 0, delay: found ? 60 : 420 }, shown.country) : /* @__PURE__ */ jsx6(Outline, { className: "mf-find__outline", shape: shapes?.[shown.country], alt: t("quizShapeAlt") }, shown.country)) }) }),
    /* @__PURE__ */ jsx6("h2", { className: "mf-find__ask", children: t(`quiz${spec.id[0].toUpperCase()}${spec.id.slice(1)}Prompt`) })
  ] });
}
// `devRounds` (dev tools only): a short run, so the end screens can be reached quickly.
function devCut(n, list) {
  return n > 0 ? list.slice(0, n) : list;
}
function QuizRace(props) {
  const {
    mode,
    region = "all",
    islands = false,
    level = "all",
    lang = "en",
    t,
    volume: volume2 = 1,
    leaving = false,
    standby = false,
    flagUrl,
    countriesUrl,
    workerUrl,
    basemap,
    bordersUrl,
    readBest,
    saveBest,
    onRunEnd,
    onExit,
    onPlayAgain,
    party
  } = props;
  const tones = useTones(volume2);
  const enterStyle = useQuizEnter();
  const spec = getMode(mode);
  // A board mode (the states of one country) plays the host's own shape file
  // for the region. Its features carry their code, names, place and rank, so
  // the pool, the order and the names all come from the file.
  const isBoard = spec?.pool === "board";
  const shapesSrc = isBoard ? props.boardUrl?.(region) : countriesUrl;
  const [loadAttempt, setLoadAttempt] = useState6(0);
  const [loadError, setLoadError] = useState6(false);
  const countries = useCountries(shapesSrc, loadAttempt, party ? setLoadError : void 0);
  const outline = spec?.pool === "shapes";
  const shapes = useShapes(props.shapesUrl, outline, loadAttempt, setLoadError);
  const loaded = !!countries && (!outline || !!shapes);
  const boardData = isBoard && countries?.data.board === region ? countries.data : null;
  const name = (code2) => {
    const own = isBoard ? pool.get(code2) : null;
    if (own) return own.names?.[lang.slice(0, 2)] || own.name || code2;
    return props.countryName ? props.countryName(code2) : defaultCountryName(code2, lang);
  };
  // Flags: every country has one; a board's units have them only when its
  // file says so.
  const flags = !isBoard || boardData?.flags === true;
  const en = lang.startsWith("en");
  const [phase, setPhase] = useState6("run");
  const [soloBoard, setBoard] = useState6(null);
  const [soloOrder, setOrder] = useState6([]);
  const [idx, setIdx] = useState6(0);
  const [found, setFound] = useState6([]);
  const [wrongs, setWrongs] = useState6([]);
  const [hinted, setHinted] = useState6(false);
  const [hint, setHint] = useState6(null);
  const [labels, setLabels] = useState6([]);
  const [stamp, setStamp] = useState6(null);
  const [splash, setSplash] = useState6(null);
  const [toast, setToast] = useState6(null);
  const [reveal, setReveal] = useState6(null);
  const canvasRef = useRef6(null);
  const fire = useConfetti(canvasRef);
  const [startedAt, setStartedAt] = useState6(0);
  const [recap, setRecap] = useState6(null);
  const [shownTier, setShownTier] = useState6(null);
  const [runKey, setRunKey] = useState6(0);
  const [reconcileKey, setReconcileKey] = useState6(0);
  const streakRef = useRef6(0);
  const lastAtRef = useRef6(0);
  const sentRef = useRef6(0);
  const snapshotRef = useRef6(party?.snapshotVersion);
  const pool = useMemo3(() => {
    if (!isBoard) return new Map(raceRounds({ mode, region: "all", micro: true }).map((r) => [r.country, r]));
    const m = /* @__PURE__ */ new Map();
    for (const f of boardData?.features ?? []) {
      const p = f.properties;
      if (p?.code && !m.has(p.code)) m.set(p.code, { country: p.code, lat: p.lat, long: p.long, rank: p.rank, name: p.name, names: p.names, tiny: !!p.tiny });
    }
    return m;
  }, [mode, isBoard, boardData]);
  const partyOrder = useMemo3(() => party?.order.map((target) => pool.get(target)), [party?.order, pool]);
  const partyReady = loaded && !!partyOrder?.length && partyOrder.every((r) => r && (!outline || shapes[r.country]));
  const mutedCodes = useMemo3(() => {
    if (!isBoard || !partyReady || partyOrder.length >= pool.size) return void 0;
    const active = new Set(partyOrder.map((target) => target.country));
    return [...pool.keys()].filter((code) => !active.has(code));
  }, [isBoard, partyReady, partyOrder, pool]);
  const order = party ? partyReady ? partyOrder : [] : soloOrder;
  const board = party ? partyReady ? { islands } : null : soloBoard;
  const code = phase === "run" && (!party || party.playing) ? order[idx]?.country ?? null : null;
  useLayoutEffect5(() => {
    if (!party || !partyReady) return;
    const fresh = snapshotRef.current !== party.snapshotVersion;
    snapshotRef.current = party.snapshotVersion;
    if (party.confirmed === sentRef.current || !fresh && !party.blocked && !party.ended && party.confirmed < sentRef.current) return;
    sentRef.current = party.confirmed;
    setIdx(party.confirmed);
    setFound((prev) => order.slice(0, party.confirmed).map(({ country }, i) => prev[i]?.code === country ? prev[i] : { code: country, tier: "first" }));
    setWrongs([]);
    setHinted(false);
    setHint(null);
    setLabels([]);
    setReveal(null);
    setStamp(null);
    setSplash(null);
    setToast(null);
    setReconcileKey((n) => n + 1);
    streakRef.current = 0;
  }, [partyReady, party?.confirmed, party?.snapshotVersion, party?.blocked, party?.ended]);
  // The targets too small to tap get a disc: the island states of the
  // world, a board's own tiny units.
  const islandSet = useMemo3(() => {
    if (isBoard) return new Set([...pool.values()].filter((v) => v.tiny).map((v) => v.country));
    const main = new Set(poolCodes(mode, "all", false));
    return new Set([...pool.keys()].filter((c) => !main.has(c)));
  }, [mode, pool, isBoard]);
  const discKm = boardData?.discKm ?? ISLAND_KM;
  // A hint's ring on a board of small states is no wider than a few of them.
  const hintMin = boardData?.frame ? Math.min(220, Math.max(25, haversineKm(boardData.frame[0][1], boardData.frame[0][0], boardData.frame[1][1], boardData.frame[1][0]) * 0.06)) : void 0;
  // Facts in the host's language (countryFacts), else in English only; never
  // on a board.
  const factsOn = (en || !!props.countryFacts) && !isBoard && !outline;
  const fact = useCountryFact(code, `${runKey}:${idx}`, factsOn, en ? null : props.countryFacts);
  useEffect6(() => {
    if (!flags) return;
    for (const r of [order[idx + 1], order[idx + 2]]) {
      if (!r) continue;
      for (const w of [80, 160]) {
        const img = new Image();
        img.src = flagUrl(r.country, w);
      }
    }
  }, [order, idx, flags]);
  const start = (b) => {
    const keep = new Set(b.codes);
    const exclude = [...pool.keys()].filter((c) => !keep.has(c));
    const list = devCut(props.devRounds, isBoard ? boardRounds([...pool.values()].map((v) => ({ code: v.country, lat: v.lat, long: v.long, rank: v.rank })), { mode, exclude }) : raceRounds({ mode, region: "all", micro: b.islands, exclude }));
    setBoard(b);
    setOrder(list);
    setIdx(0);
    setFound(b.kept ?? []);
    setWrongs([]);
    setHinted(false);
    setHint(null);
    setLabels([]);
    setToast(null);
    setRecap(null);
    streakRef.current = 0;
    lastAtRef.current = b.carryMs ?? 0;
    setRunKey((k) => k + 1);
    setStartedAt(performance.now() - (b.carryMs ?? 0));
    setPhase("run");
  };
  const startRef = useRef6(start);
  useLayoutEffect5(() => {
    startRef.current = start;
  });
  // The whole board, from zero. A host's board is always scored (each
  // country keeps its own best); it has no islands option and no levels.
  const wholeBoard = () => isBoard ? { codes: [...pool.keys()], islands: false, level: "all", scored: true, fixing: false } : { codes: poolCodes(mode, region, islands, level), islands, level, scored: region === "all", fixing: false };
  useEffect6(() => {
    // A board starts when its file has arrived.
    if (party || standby || isBoard && !pool.size) return;
    startRef.current(wholeBoard());
  }, [mode, region, islands, level, standby, isBoard, pool.size, !!party]);
  useEffect6(() => {
    if (!loaded || party) return;
    lastAtRef.current = 0;
    setStartedAt(performance.now());
  }, [loaded, !!party]);
  const label = (lat, lng, c, tone2, below = false, toward = null) => pushLabel(setLabels, { lat, lng, code: c, text: name(c), tone: tone2, below, toward });
  const ringFor = (c, key) => {
    const at = pool.get(c);
    if (!at) return null;
    return hintCircle(key, countries?.bounds(c), at.lat, at.long, partyRng(party?.runId, c), hintMin);
  };
  const finish = (all, b, stoppedAt = performance.now()) => {
    const elapsedMs = stoppedAt - startedAt;
    // Counts and mistakes are this run's own countries: a fix-mistakes run
    // also carries the board's earlier finds (b.kept).
    const mine = new Set(b.codes);
    const run = all.filter((f) => mine.has(f.code));
    const count = (tier) => run.filter((f) => f.tier === tier).length;
    const lv = b.level ?? "all";
    // The best's board: the country of a host's board, else islands or the level.
    const board = isBoard ? region : b.islands ? "islands" : lv;
    const prev = b.scored ? readBest?.(mode, board) ?? 0 : 0;
    const newBest = b.scored && (prev <= 0 || elapsedMs < prev);
    if (b.scored) saveBest?.(mode, Math.round(elapsedMs), board);
    const mistakes = run.filter((f) => f.tier !== "first").map((f) => f.code);
    setRecap({ ...b, elapsedMs, first: count("first"), few: count("few"), hinted: count("missed"), mistakes, all, detail: raceDetail(all, b.codes), newBest, best: newBest ? elapsedMs : prev });
    setShownTier(null);
    if (!b.fixing && !props.hideAccountUi) {
      props.postRun?.({ spec, region, history: [], race: { elapsedMs: Math.round(elapsedMs), count: run.length, first: count("first"), islands: !!b.islands } });
    }
    onRunEnd?.({ mode, region, level: lv, board, scored: !!b.scored, history: [], total: Math.round(elapsedMs), best: newBest ? Math.round(elapsedMs) : prev });
    setPhase("recap");
  };
  const onPick = (p) => {
    if (phase !== "run" || !code || !board || leaving) return;
    if (party && (!party.canPick() || sentRef.current !== idx)) return;
    const key = Date.now();
    const poly = p.country;
    const picked = poly && poly === code ? poly : p.disc ?? poly;
    if (!picked) {
      setSplash({ key, lat: p.lat, lng: p.lng });
      const near = [...islandSet].find((c) => {
        const at2 = pool.get(c);
        return haversineKm(p.lat, p.lng, at2.lat, at2.long) <= discKm;
      });
      if (near) label(p.lat, p.lng, near, "found");
      return;
    }
    const earlier = found.find((f) => f.code === picked);
    if (earlier && picked !== code) {
      label(p.lat, p.lng, picked, earlier.tier);
      return;
    }
    if (picked !== code) {
      const goal = pool.get(code);
      label(p.lat, p.lng, picked, "wrong", false, goal ? { lat: goal.lat, lng: goal.long } : null);
      setStamp({ key, code: picked, tone: "wrong", color: "rgba(220, 38, 38, 0.6)" });
      tones.miss();
      streakRef.current = 0;
      if (wrongs.includes(picked)) return;
      const tried = [...wrongs, picked];
      setWrongs(tried);
      if (!party && tried.length >= HINT_WRONGS && !hint) setHint(ringFor(code, key));
      return;
    }
    if (party) {
      if (!party.sendPick(idx, code)) return;
      sentRef.current = idx + 1;
    }
    const tier = hinted || wrongs.length >= HINT_WRONGS ? "missed" : wrongs.length > 0 ? "few" : "first";
    streakRef.current = tier === "first" ? streakRef.current + 1 : 0;
    const at = party ? 0 : performance.now() - startedAt;
    const took = Math.max(0, at - lastAtRef.current);
    lastAtRef.current = at;
    const all = [...found, { code, tier, took, tries: wrongs.length }];
    setFound(all);
    const shown = tier === "missed" ? "first" : tier;
    const spot = pool.get(code);
    const point = flags ? { lat: p.lat, lng: p.lng } : { lat: spot.lat, lng: spot.long };
    setReveal({
      id: `${runKey}:${reconcileKey}:${idx}`,
      correct: true,
      tier: shown,
      flagCode: flags ? code : null,
      answerCodes: [code],
      answerPoint: point,
      guess: { lat: p.lat, lng: p.lng },
      bounds: countries?.bounds(code) ?? null,
      stays: true
    });
    label(point.lat, point.lng, code, shown, true);
    tones.success(tier === "first", tier === "first" ? streakRef.current - 1 : 0);
    setToast({ key: idx, tier, streak: streakRef.current });
    setWrongs([]);
    setHinted(false);
    setHint(null);
    if (!party && idx + 1 >= order.length) finish(all, board);
    else setIdx(idx + 1);
  };
  const onLanded = (id, at) => {
    const flag = reveal?.flagCode;
    if (id !== reveal?.id || !at || flags && !flag) return;
    // No flag to take colours from: the confetti keeps its own.
    if (streakBurst(streakRef.current > 0, streakRef.current)) flagPalette(flag ? flagUrl(flag, 80) : null).then((colors) => fire(colors, at.x, at.y));
  };
  const askHint = () => {
    if (party || phase !== "run" || !code || hinted || hint || leaving) return;
    setHinted(true);
    const ring = ringFor(code, Date.now());
    if (ring) setHint({ ...ring, focus: true });
  };
  if (!spec) return null;
  const painted = found.map((f) => ({ code: f.code, tier: f.tier }));
  const doneTier = new Map(found.map((f) => [f.code, f.tier]));
  const discs = board?.islands || isBoard ? order.flatMap((r) => {
    if (!islandSet.has(r.country)) return [];
    const tier = doneTier.get(r.country);
    return [{ code: r.country, lat: r.lat, lng: r.long, color: tier ? WASH[tier] : void 0, assist: r.country === code }];
  }) : void 0;
  const first = order[0] ?? null;
  const chip = (f, note) => /* @__PURE__ */ jsxs6("li", { className: `mf-recap__chip mf-recap__chip--${f.tier}`, children: [
    flags && /* @__PURE__ */ jsx6("img", { className: "mf-recap__flag", src: flagUrl(f.code, 40), alt: "", draggable: false, onError: (e) => {
      e.currentTarget.style.visibility = "hidden";
    } }),
    /* @__PURE__ */ jsx6("span", { className: "mf-recap__cname", children: name(f.code) }),
    note && /* @__PURE__ */ jsx6("span", { className: "mf-recap__cnote mf-num", children: note })
  ] }, f.code);
  const tries = (f) => f.tier === "missed" ? say(t, "quizRaceNeedsWork", "Needs work") : f.tries === 1 ? say(t, "quizRaceWrongPick", "1 wrong pick") : say(t, "quizRaceWrongPicks", "{{n}} wrong picks", { n: f.tries });
  const detail = recap?.detail;
  // The chosen tier's countries, under the tiles that choose it. A first try
  // shows its time; the others show their wrong picks.
  const tierShown = detail ? shownTier ?? openTier(detail) : null;
  const shownList = tierShown ? detail.groups[tierShown] : [];
  const detailBlock = detail && shownList.length > 0 && /* @__PURE__ */ jsx6("ul", { className: "mf-recap__chips", children: shownList.map((f) => chip(f, f.tier === "first" ? raceSecs(f.took) : tries(f))) }, tierShown);
  // Restart: the whole board again from zero, in a new order.
  const practice = () => {
    const wrongSet = new Set(recap.mistakes);
    restart({ codes: recap.mistakes, islands: recap.islands, level: recap.level ?? "all", scored: false, fixing: true, kept: recap.all.filter((f) => !wrongSet.has(f.code)), carryMs: recap.elapsedMs });
  };
  const fresh = () => isBoard ? wholeBoard() : { codes: poolCodes(mode, region, recap.islands, recap.level ?? "all"), islands: recap.islands, level: recap.level ?? "all", scored: region === "all", fixing: false };
  const restart = (b) => {
    if (leaving) return;
    if (onPlayAgain) onPlayAgain(() => start(b));
    else start(b);
  };
  return /* @__PURE__ */ jsxs6("div", { style: enterStyle, className: `mf-quiz mf-quiz--map mf-quiz--find mf-quiz--race${leaving ? " mf-quiz--leaving" : ""}`, children: [
    /* @__PURE__ */ jsx6(
      QuizGlobe,
      {
        partyRunId: party?.runId,
        countriesUrl: shapesSrc,
        countries,
        // a board: the world's countries are the lines around it, and its
        // own box is the first view
        contextUrl: isBoard ? countriesUrl : void 0,
        contextSkip: isBoard ? region : void 0,
        frame: boardData?.frame,
        discKm: boardData?.discKm,
        flagUrl,
        workerUrl,
        basemap,
        bordersUrl,
        idle: standby,
        region,
        leaving,
        roundKey: `${runKey}:${reconcileKey}:${phase}`,
        insets: props.insets ?? null,
        homeFill: 0.48,
        openAt: first ? { lat: first.lat, lng: first.long } : null,
        openId: runKey,
        reveal,
        interactive: phase === "run" && !leaving && !standby && (!party || partyReady && party.playing && !party.blocked && !!code),
        painted: props.renderResults && phase === "recap" ? [] : painted,
        mutedCodes,
        labels,
        stamp,
        hint,
        splash,
        discs: props.renderResults && (phase === "recap" || phase === "done") ? undefined : discs,
        overview: phase === "recap" || party?.ended ? `recap-${runKey}` : null,
        onPick,
        onLanded
      }
    ),
    /* @__PURE__ */ jsx6("canvas", { ref: canvasRef, className: "mf-confetti", "aria-hidden": true }),
    party?.renderStatus(idx, party.order.length),
    party?.playing && !loaded && !loadError && /* @__PURE__ */ jsx6("div", { className: "mf-banner mf-display", role: "status", children: t("loading") }),
    party?.playing && (loadError || loaded && !partyReady) && /* @__PURE__ */ jsxs6("section", { "data-blocks-map": "", className: "mf-plate mf-card mf-find mf-find--named", children: [t("error"), " ", /* @__PURE__ */ jsx6("button", { type: "button", className: "mf-btn mf-btn--secondary", onClick: () => {
      countryCache.delete(shapesSrc);
      setLoadError(false);
      setLoadAttempt((n) => n + 1);
    }, children: t("retry") })] }),
    !party && phase === "run" && code && /* @__PURE__ */ jsx6("div", { className: "mf-quiz__chip", children: /* @__PURE__ */ jsxs6("div", { className: "mf-chip mf-quiz-chip", children: [
      /* @__PURE__ */ jsxs6("span", { className: "mf-quiz-chip__count mf-num", children: [
        idx + 1,
        " / ",
        order.length
      ] }),
      /* @__PURE__ */ jsx6("span", { className: "mf-quiz-chip__row mf-num", children: loaded ? /* @__PURE__ */ jsx6(Stopwatch, { startedAt }) : "0:00" })
    ] }) }),
    phase === "run" && code && /* @__PURE__ */ jsxs6("section", { "data-blocks-map": "", className: `mf-plate mf-card mf-find${outline ? "" : " mf-find--named"}`, "aria-live": "polite", children: [
      !party && /* @__PURE__ */ jsxs6("button", { type: "button", className: "mf-tag mf-tag--hint", disabled: hinted || !!hint, onClick: askHint, children: [HINT_BULB, en ? "Hint" : t("hint")] }),
      outline ? /* @__PURE__ */ jsx6(FindStimulus, { spec, shown: order[idx], runKey, shapes, t }) :
      /* @__PURE__ */ jsx6(Swap, { id: `${runKey}:${idx}`, className: "mf-race-prompt", animateHeight: true, ms: 340, children: /* @__PURE__ */ jsxs6(Fragment6, { children: [
      /* @__PURE__ */ jsxs6("p", { className: "mf-find__heading", children: [
        withSlot(
          en ? `Find ${SLOT}` : t("quizCountriesFind", { country: SLOT }),
          /* @__PURE__ */ jsx6("b", { className: "mf-find__target", children: name(code) }, `name-${runKey}:${code}`)
        ),
        flags && "\xA0",
        flags && /* @__PURE__ */ jsx6(
          "img",
          {
            ref: (el2) => {
              if (el2?.complete) el2.style.opacity = "1";
            },
            className: "mf-find__inlineflag",
            src: flagUrl(code, 80),
            srcSet: `${flagUrl(code, 160)} 2x`,
            alt: "",
            draggable: false,
            onLoad: (e) => {
              e.currentTarget.style.opacity = "1";
            },
            onError: (e) => {
              e.currentTarget.style.visibility = "hidden";
            }
          },
          `flag-${runKey}:${code}`
        )
      ] }),
      factsOn && /* @__PURE__ */ jsx6("p", { className: "mf-find__fact mf-find__fact--slot", children: fact && /* @__PURE__ */ jsxs6("span", { className: "mf-find__factin", children: [
        /* @__PURE__ */ jsx6("b", { className: "mf-find__factlead", children: say(t, "quizDidYouKnow", "Did you know?") }),
        " ",
        fact
      ] }, `fact-${runKey}:${idx}`) }),
      ] }) }),
      /* @__PURE__ */ jsx6("div", { className: "mf-statbar", "aria-hidden": true, children: /* @__PURE__ */ jsx6("div", { className: "mf-statbar__fill", style: { transform: `scaleX(${idx / Math.max(1, order.length)})` } }) }),
      toast && /* @__PURE__ */ jsx6("div", { className: "mf-praise", role: "status", children: /* @__PURE__ */ jsxs6("span", { className: `mf-praise__chip mf-praise__chip--${toast.tier !== "first" ? "found" : toast.streak >= 2 ? "streak" : "first"}`, children: [
        toast.tier === "first" && toast.streak >= 2 && /* @__PURE__ */ jsx6("svg", { className: "mf-praise__flame", viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": true, children: /* @__PURE__ */ jsx6("path", { d: "M12 2c.5 3-1.5 4.8-3 6.5C7.4 10.3 6 12 6 14.5A6 6 0 0 0 12 21a6 6 0 0 0 6-6.5c0-2.2-1-3.8-2-5-.3 1.6-1.2 2.6-2.3 3 .6-3.5-.2-7.4-1.7-10.5z" }) }),
        toast.tier === "missed" ? en ? "That's the one!" : t("quizThatsTheOne") : toast.tier === "few" ? say(t, "quizRaceFoundIt", "Found it!") : toast.streak >= 2 ? toast.streak >= 5 ? say(t, "quizRaceOnFire", "On fire! {{n}} in a row!", { n: toast.streak }) : say(t, "quizRaceInARow", "{{n}} in a row!", { n: toast.streak }) : say(t, "quizRaceFirstTry", "First try!")
      ] }) }, toast.key)
    ] }),
    phase === "recap" && recap && /* @__PURE__ */ jsx6("div", { className: "mf-recapdock", children: /* @__PURE__ */ jsxs6("div", { className: "mf-plate mf-recap", children: props.renderResults ? props.renderResults({
      time: formatMs(recap.elapsedMs, true), first: recap.first, count: recap.codes.length,
      fixing: recap.fixing, newBest: recap.newBest, play: () => restart(fresh()),
      practice: recap.mistakes.length ? practice : undefined,
      rows: () => recap.all.filter((f) => recap.codes.includes(f.code)).map((f) => ({
        code: f.code, name: name(f.code), tier: f.tier, time: raceSecs(f.took)
      }))
    }) : [
      recap.fixing ? /* @__PURE__ */ jsxs6(Fragment6, { children: [
        /* @__PURE__ */ jsx6("p", { className: `mf-recap__time${recap.mistakes.length === 0 ? " mf-recap__time--good" : ""}`, children: say(t, "quizRaceFixScore", "{{found}} of {{total}}", { found: recap.first, total: recap.codes.length }) }),
        /* @__PURE__ */ jsxs6("p", { className: "mf-recap__sub", children: [
          recap.first === recap.codes.length ? say(t, "quizRaceFixAll", "Straight back, every one of them. The whole board took {{time}}.", { time: formatMs(recap.elapsedMs, true) }) : say(t, "quizRaceFixSome", "Found first try this time. The whole board took {{time}}.", { time: formatMs(recap.elapsedMs, true) }),
          recap.mistakes.length > 0 && /* @__PURE__ */ jsxs6("span", { className: "mf-recap__quiet", children: [
            " ",
            recap.mistakes.length === 1 ? say(t, "quizRaceNotStickingOne", "One is still not sticking.") : say(t, "quizRaceNotSticking", "{{n}} are still not sticking.", { n: recap.mistakes.length })
          ] })
        ] }),
        detail?.review.length > 0 && /* @__PURE__ */ jsxs6("div", { className: "mf-recap__group", children: [
          /* @__PURE__ */ jsx6("p", { className: "mf-recap__h", children: say(t, "quizRaceReviewHeading", "Still worth another look") }),
          /* @__PURE__ */ jsx6("ul", { className: "mf-recap__chips", children: detail.review.map((f) => chip(f, tries(f))) })
        ] })
      ] }) : /* @__PURE__ */ jsxs6(Fragment6, { children: [
        /* @__PURE__ */ jsxs6("div", { className: "mf-recap__head", children: [
          /* @__PURE__ */ jsx6("p", { className: `mf-recap__time${recap.newBest ? " mf-recap__time--best" : ""}`, children: formatMs(recap.elapsedMs, true) }),
          recap.newBest && /* @__PURE__ */ jsx6("span", { className: "mf-recap__badge", children: say(t, "quizNewBest", "New best!") })
        ] }),
        /* @__PURE__ */ jsxs6("p", { className: "mf-recap__sub", children: [
          // A board's line is its own string (quiz<Mode>All<Region>: "All 13
          // provinces and territories."), the board file's words in English.
          isBoard ? say(t, `quiz${mode[0].toUpperCase()}${mode.slice(1)}All${region}`, `All ${recap.codes.length} ${boardData?.units ?? "states"}.`, { n: recap.codes.length }) : recap.scored ? (recap.level ?? "all") === "all" ? recap.islands ? say(t, "quizRaceAllCountriesIslands", "All {{n}} countries, islands and all.", { n: recap.codes.length }) : say(t, "quizRaceAllCountries", "All {{n}} countries.", { n: recap.codes.length }) : `All ${recap.codes.length}${{ easy: " Easy", medium: " Medium" }[recap.level] ?? ""} countries${recap.islands ? ", islands and all" : ""}.` : region !== "all" ? say(t, "quizRaceRegionCountries", `${recap.codes.length} ${region} ${recap.codes.length === 1 ? "country" : "countries"}.`, { n: recap.codes.length, region: say(t, `continent${region.replace(/ /g, "")}`, region) }) : `${recap.codes.length} ${recap.codes.length === 1 ? "country" : "countries"}.`,
          detail?.avg > 0 && " ",
          detail?.avg > 0 && (isBoard ? say(t, "quizRaceAvgEach", `About ${raceSecs(detail.avg)} a ${boardData?.unit ?? "state"}.`, { time: raceSecs(detail.avg) }) : say(t, "quizRaceAvgCountry", "About {{time}} a country.", { time: raceSecs(detail.avg) })),
          recap.scored && !recap.newBest && recap.best > 0 && /* @__PURE__ */ jsxs6("span", { className: "mf-recap__quiet", children: [
            " ",
            say(t, "quizRaceYourBest", "Your best is {{time}}.", { time: formatMs(recap.best) })
          ] })
        ] }),
        /* @__PURE__ */ jsx6("div", { className: "mf-recap__bar", children: [["first", recap.first], ["few", recap.few], ["missed", recap.hinted]].map(([tier, n]) => /* @__PURE__ */ jsx6("button", { type: "button", tabIndex: -1, "aria-hidden": true, disabled: n === 0, onClick: () => setShownTier(tier), className: `mf-recap__seg mf-recap__seg--${tier}${tierShown === tier ? " is-on" : ""}`, style: { width: `${n / Math.max(1, recap.codes.length) * 100}%` } }, tier)) }),
        /* @__PURE__ */ jsx6("div", { className: "mf-recap__tiles", children: [["first", recap.first, say(t, "quizRaceTierFirst", "First try")], ["few", recap.few, say(t, "quizRaceTierFew", "A guess or two")], ["missed", recap.hinted, say(t, "quizRaceNeedsWork", "Needs work")]].map(([tier, n, text]) => /* @__PURE__ */ jsxs6("button", { type: "button", "aria-pressed": tierShown === tier, disabled: n === 0, onClick: () => setShownTier(tier), className: `mf-recap__tile mf-recap__tile--${tier}`, children: [
          /* @__PURE__ */ jsx6("p", { className: "mf-recap__n mf-num", children: n }),
          /* @__PURE__ */ jsxs6("p", { className: "mf-recap__label", children: [
            /* @__PURE__ */ jsx6("span", { className: "mf-recap__dot" }),
            text
          ] })
        ] }, tier)) }),
        detailBlock
      ] }),
      /* @__PURE__ */ jsxs6("div", { className: "mf-recap__actions", children: [
        recap.mistakes.length > 0 && /* @__PURE__ */ jsxs6("button", { type: "button", className: "mf-btn mf-btn--primary", autoFocus: true, onClick: practice, children: [
          recap.mistakes.length === 1 ? say(t, "quizRaceFixMistake", "Fix 1 mistake") : say(t, "quizRaceFixMistakes", "Fix {{n}} mistakes", { n: recap.mistakes.length })
        ] }),
        /* @__PURE__ */ jsxs6("div", { className: "mf-recap__row", children: [
          /* @__PURE__ */ jsx6("button", { type: "button", className: "mf-btn mf-btn--secondary", onClick: () => onExit?.(), children: en ? "Quizzes" : t("quizModes") }),
          /* @__PURE__ */ jsx6(
            "button",
            {
              type: "button",
              className: `mf-btn ${recap.mistakes.length > 0 ? "mf-btn--secondary" : "mf-btn--primary"}`,
              onClick: () => restart(fresh()),
              children: en ? "Restart" : t("quizRestart")
            }
          )
        ] })
      ] })
    ] }) })
  ] });
}

// src/modes/QuizFind.tsx
import { Fragment as Fragment7, jsx as jsx7, jsxs as jsxs7 } from "react/jsx-runtime";
var EMPTY2 = [];
var NEXT_MS = 750;
var LAND_FALLBACK_MS = 4500;
function QuizFind(props) {
  if (getMode(props.mode)?.race) return /* @__PURE__ */ jsx7(QuizRace, { ...props });
  return /* @__PURE__ */ jsx7(QuizFindRound, { ...props });
}
function QuizFindRound(props) {
  const {
    mode,
    region = "all",
    lang = "en",
    t,
    volume: volume2 = 1,
    leaving = false,
    standby = false,
    flagUrl,
    countriesUrl,
    shapesUrl,
    workerUrl,
    pinRenderer,
    basemap,
    bordersUrl,
    readBest,
    saveBest,
    postRun,
    onRoundEnd,
    onRunEnd,
    onExit,
    onPlayAgain,
    beforeNextRound,
    hideAccountUi
  } = props;
  const tones = useTones(volume2);
  const enterStyle = useQuizEnter();
  const spec = getMode(mode);
  const name = (code) => props.countryName ? props.countryName(code) : defaultCountryName(code, lang);
  const countries = useCountries(countriesUrl);
  const shapes = useShapes(shapesUrl, spec?.stimulus === "outline");
  const docked = useDocked();
  const compact = useDocked(COMPACT_QUERY);
  const [rounds, setRounds] = useState7(EMPTY2);
  const [idx, setIdx] = useState7(0);
  const [history, setHistory] = useState7(EMPTY2);
  const [phase, setPhase] = useState7("loading");
  const [wrong, setWrong] = useState7(EMPTY2);
  const [hint, setHint] = useState7(null);
  const [note, setNote] = useState7(null);
  const [labels, setLabels] = useState7(EMPTY2);
  const [stamp, setStamp] = useState7(null);
  const [splash, setSplash] = useState7(null);
  const [found, setFound] = useState7(null);
  const [landedId, setLandedId] = useState7(null);
  const [chipFor, setChipFor] = useState7(null);
  const [runKey, setRunKey] = useState7(0);
  const [best, setBest] = useState7(0);
  const [hintFor, setHintFor] = useState7(null);
  const [toast, setToast] = useState7(null);
  const startRef = useRef7(0);
  const rootRef = useRef7(null);
  const cardRef = useRef7(null);
  const chipRef = useRef7(null);
  const canvasRef = useRef7(null);
  const landedAtRef = useRef7(null);
  const fire = useConfetti(canvasRef);
  const round = rounds[idx] || null;
  const roundId = `${runKey}:${idx}`;
  const usedHint = hintFor === roundId;
  const hintable = !!spec?.hint;
  const hintRing = useMemo4(
    () => usedHint && round ? hintCircle(`hint:${roundId}`, countries?.bounds(round.country), round.lat, round.long) : null,
    [usedHint, roundId, round, countries]
  );
  const fact = useCountryFact(round?.country, roundId, !!spec?.showName && (lang.startsWith("en") || !!props.countryFacts), lang.startsWith("en") ? null : props.countryFacts);
  const start = () => {
    if (!spec) return;
    const list = generateRounds({ mode: spec.id, count: props.devRounds > 0 ? props.devRounds : spec.defaultRounds, region });
    setRounds(list);
    setIdx(0);
    setHistory(EMPTY2);
    setWrong(EMPTY2);
    setHint(null);
    setNote(null);
    setFound(null);
    setLabels(EMPTY2);
    setToast(null);
    setRunKey((k) => k + 1);
    setBest(readBest?.(spec.id) ?? 0);
    startRef.current = Date.now();
    setPhase("guess");
    preloadRound(list[0], flagUrl);
    preloadRound(list[1], flagUrl);
  };
  const startRef2 = useRef7(start);
  useLayoutEffect6(() => {
    startRef2.current = start;
  });
  useEffect7(() => {
    if (!standby) startRef2.current();
  }, [spec?.id, region, standby]);
  const say = (tone2, words) => {
    setToast(null);
    setNote({ key: Date.now(), tone: tone2, text: words });
  };
  const label = (pick, code, tone2, below = false, toward = null) => pushLabel(setLabels, { lat: pick.lat, lng: pick.lng, code, text: name(code), tone: tone2, below, toward });
  const onPick = (p) => {
    if (phase !== "guess" || !round || leaving || !spec) return;
    const key = Date.now();
    const poly = p.country;
    const code = poly && poly === round.country ? poly : p.disc ?? poly;
    if (!code) {
      setSplash({ lat: p.lat, lng: p.lng, key });
      return;
    }
    const pick = { lat: p.lat, lng: p.lng, country: code };
    const earlier = code !== round.country && history.find((h) => h.country === code);
    if (earlier) {
      label(pick, code, tierOfRow(earlier));
      return;
    }
    const answerAt = { lat: round.lat, lng: round.long };
    if (wrong.includes(code)) {
      label(pick, code, "wrong", false, answerAt);
      setStamp({ key, code, tone: "wrong" });
      return;
    }
    const attempt = hint ? MAX_TRIES + 1 : wrong.length + 1;
    const r = scoreGuessDetailed({ mode: spec.id, location: round, guess: pick, countryIndex: countries?.index ?? null, attempt, usedHint });
    if (!r.correct) {
      label(pick, code, "wrong", false, answerAt);
      setStamp({ key, code, tone: "wrong" });
      tones.miss();
      if (hint) return;
      const tried = [...wrong, code];
      setWrong(tried);
      if (tried.length >= MAX_TRIES) {
        setHint({ key, lat: round.lat, lng: round.long, km: ringKm(countries?.bounds(round.country), round.lat, round.long) });
        say("missed", t("quizInCircle"));
      } else {
        say("wrong", tried.length === MAX_TRIES - 1 ? t("quizOneMoreTry") : t("quizNotQuite"));
      }
      return;
    }
    const tier = tierOfAttempt(attempt, usedHint);
    const row = roundRow(round, {
      guessLat: p.lat,
      guessLong: p.lng,
      points: r.points,
      timeTaken: Math.round((Date.now() - startRef.current) / 1e3),
      xpEarned: Math.min(Math.floor(r.points / 50), spec.maxXpPerRound),
      tries: Math.min(attempt, MAX_TRIES),
      guessCountry: code,
      usedHint
    });
    const rows = [...history, row];
    setHistory(rows);
    onRoundEnd?.(row, idx);
    label(pick, code, "found", true);
    let run = 0;
    for (let i = rows.length - 1; i >= 0 && isHit(rows[i]); i--) run++;
    setNote(null);
    setToast({ key: roundId, tier, run });
    tones.success(tier === "first", tier === "first" ? run - 1 : 0);
    setHint(null);
    setFound({ id: roundId, code, lat: p.lat, lng: p.lng, tier, points: r.points, run });
    setPhase("reveal");
  };
  const reveal = useMemo4(() => {
    if (!found || !round) return null;
    return {
      id: found.id,
      answerCodes: [round.country],
      answerPoint: { lat: found.lat, lng: found.lng },
      bounds: countries?.bounds(round.country) ?? null,
      guess: { lat: found.lat, lng: found.lng },
      correct: true,
      // The landing is green for every find; the board keeps how it went.
      tier: found.tier === "missed" ? "first" : found.tier,
      flagCode: round.country
    };
  }, [found?.id]);
  const liveFound = useRef7(null);
  useLayoutEffect6(() => {
    liveFound.current = found?.id ?? null;
  });
  const burst = async (f, x, y) => {
    if (!streakBurst(f.tier === "first", f.run)) return;
    const colors = await flagPalette(flagUrl(f.code, 80));
    if (liveFound.current !== f.id) return;
    fire(colors, x, y);
  };
  const goNextRef = useRef7(null);
  const goneRef = useRef7(null);
  useEffect7(() => {
    if (!found || landedId !== found.id) return void 0;
    const from = landedAtRef.current;
    if (from) burst(found, from.x, from.y);
    let pop = null;
    if (found.points) bumpChip(chipRef.current);
    if (found.points && from && rootRef.current && !reducedMotion2()) {
      const r = rootRef.current.getBoundingClientRect();
      pop = popPoints(rootRef.current, found.points, from.x - r.left, from.y - r.top - 28);
    }
    const tm = setTimeout(() => goNextRef.current?.(), NEXT_MS);
    return () => {
      clearTimeout(tm);
      pop?.flight.cancel();
      pop?.ghost.remove();
    };
  }, [landedId]);
  const goNext = () => {
    if (!found || goneRef.current === found.id || !spec) return;
    goneRef.current = found.id;
    setChipFor(found.id);
    if (idx + 1 >= rounds.length) {
      const total2 = history.reduce((s, h) => s + h.points, 0);
      saveBest?.(spec.id, total2);
      if (!hideAccountUi) postRun?.({ spec, region, history });
      onRunEnd?.({ mode: spec.id, region, history, total: total2, best: Math.max(best, total2) });
      setPhase("done");
      return;
    }
    const next = idx + 1;
    const go = () => {
      setIdx(next);
      setWrong(EMPTY2);
      setFound(null);
      setNote(null);
      startRef.current = Date.now();
      setPhase("guess");
      preloadRound(rounds[next + 1], flagUrl);
    };
    if (beforeNextRound) beforeNextRound(next, go);
    else go();
  };
  useLayoutEffect6(() => {
    goNextRef.current = goNext;
  });
  const keyRef = useRef7(null);
  useLayoutEffect6(() => {
    keyRef.current = () => {
      if (phase !== "reveal" || leaving) return false;
      goNextRef.current?.();
      return true;
    };
  });
  useKeys([" ", "Enter"], keyRef);
  const skipReveal = (e) => {
    if (phase !== "reveal" || leaving) return;
    e.stopPropagation();
    e.preventDefault();
    goNextRef.current?.();
  };
  useEffect7(() => {
    if (!found) return void 0;
    const id = found.id;
    const tm = setTimeout(() => setLandedId(id), LAND_FALLBACK_MS);
    return () => clearTimeout(tm);
  }, [found?.id]);
  if (!spec) return null;
  const score = history.reduce((s, h) => s + h.points, 0);
  const chipScore = found && chipFor !== found.id && landedId !== found.id ? score - found.points : score;
  const painted = props.renderResults && phase === "done" ? [] : history.map((h) => ({ code: h.country || "", tier: tierOfRow(h) }));
  const doneTier = new Map(history.map((h) => [h.country || "", tierOfRow(h)]));
  const discs = spec.target === "country" ? MICRO_STATES.flatMap((code) => {
    const c = CAPITALS[code];
    if (!c) return [];
    const tier = doneTier.get(code);
    const color = tier === "first" ? "rgba(74, 222, 128, 0.62)" : tier === "few" ? "rgba(251, 191, 36, 0.58)" : tier === "missed" ? "rgba(244, 63, 94, 0.58)" : void 0;
    return [{ code, lat: c[4], lng: c[5], color, assist: round?.country === code }];
  }) : void 0;
  const shown = round || rounds[rounds.length - 1] || null;
  const total = rounds.length || spec.defaultRounds;
  const showName = !!spec.showName || spec.stimulus === "text";
  const restart = () => {
    if (leaving) return;
    if (onPlayAgain) onPlayAgain(start);
    else start();
  };
  return /* @__PURE__ */ jsxs7("div", { style: enterStyle, ref: rootRef, className: `mf-quiz mf-quiz--map mf-quiz--find${leaving ? " mf-quiz--leaving" : ""}`, onClickCapture: skipReveal, children: [
    /* @__PURE__ */ jsx7(
      QuizGlobe,
      {
        countriesUrl,
        countries,
        flagUrl,
        pinRenderer,
        workerUrl,
        basemap,
        bordersUrl,
        idle: standby,
        region,
        docked: compact,
        leaving,
        roundKey: roundId,
        insets: props.insets ?? null,
        homeFill: 0.48,
        discs: props.renderResults && (phase === "recap" || phase === "done") ? undefined : discs,
        openAt: rounds[0] ? { lat: rounds[0].lat, lng: rounds[0].long } : null,
        reveal,
        interactive: phase === "guess" && !leaving,
        painted,
        labels,
        stamp,
        hint: hint || (found ? null : hintRing),
        splash,
        onPick,
        onLanded: (id, at) => {
          landedAtRef.current = at || null;
          setLandedId(String(id));
        }
      }
    ),
    /* @__PURE__ */ jsx7("canvas", { ref: canvasRef, className: "mf-confetti", "aria-hidden": true }),
    !standby && /* @__PURE__ */ jsx7("div", { className: `mf-quiz__chip${phase === "done" ? " mf-quiz__chip--gone" : ""}`, children: /* @__PURE__ */ jsx7(QuizChip, { t, round: Math.min(idx + 1, total), total, points: chipScore, chipRef }) }),
    !standby && /* @__PURE__ */ jsxs7("section", { ref: cardRef, "data-blocks-map": "", className: `mf-plate mf-card mf-find${showName ? " mf-find--named" : ""}${phase === "done" ? " mf-card--gone" : ""}`, "aria-live": "polite", children: [
      hintable && // A tab on the card's edge, so asking for help costs the card no
      // height; the ::after widens the tap target to 44px.
      /* @__PURE__ */ jsxs7("button", { type: "button", className: "mf-tag mf-tag--hint", disabled: phase !== "guess" || usedHint || !!hint, onClick: () => {
        if (leaving) return;
        setHintFor(roundId);
        say("missed", t("quizInCircle"));
      }, children: [HINT_BULB, t("hint")] }),
      showName ? shown && /* @__PURE__ */ jsxs7("p", { className: "mf-find__heading", children: [
        withSlot(
          t("quizCountriesFind", { country: SLOT }),
          /* @__PURE__ */ jsxs7("b", { className: "mf-find__target", children: [
            name(shown.country),
            /* @__PURE__ */ jsx7("svg", { className: "mf-underline", viewBox: "0 0 100 10", preserveAspectRatio: "none", "aria-hidden": true, children: /* @__PURE__ */ jsx7("path", { d: "M2 6 Q 50 1 98 6", pathLength: "1" }) })
          ] }, `name-${runKey}:${shown.country}`)
        ),
        spec.stimulus === "flag" && /* @__PURE__ */ jsxs7(Fragment7, { children: [
          "\xA0",
          /* @__PURE__ */ jsx7(
            "img",
            {
              ref: (el2) => {
                if (el2?.complete) el2.style.opacity = "1";
              },
              className: "mf-find__inlineflag",
              src: flagUrl(shown.country, 80),
              srcSet: `${flagUrl(shown.country, 160)} 2x`,
              alt: "",
              draggable: false,
              onLoad: (e) => {
                e.currentTarget.style.opacity = "1";
              },
              onError: (e) => {
                e.currentTarget.style.visibility = "hidden";
              }
            },
            `flag-${runKey}:${shown.country}`
          )
        ] })
      ] }) : /* @__PURE__ */ jsx7(FindStimulus, { spec, shown, runKey, shapes, t, flagUrl, found }),
      fact && /* @__PURE__ */ jsxs7("p", { className: "mf-find__fact", children: [
        /* @__PURE__ */ jsx7("b", { className: "mf-find__factlead", children: say(t, "quizDidYouKnow", "Did you know?") }),
        " ",
        fact
      ] }, `fact-${roundId}`),
      /* @__PURE__ */ jsx7("div", { className: "mf-statbar", "aria-hidden": true, children: /* @__PURE__ */ jsx7("div", { className: "mf-statbar__fill", style: { transform: `scaleX(${history.length / total})` } }) }),
      note && /* @__PURE__ */ jsx7("div", { className: "mf-praise mf-praise--note", role: "status", children: /* @__PURE__ */ jsx7("span", { className: "mf-praise__chip mf-praise__chip--note", children: note.text }) }, note.key),
      toast && /* @__PURE__ */ jsx7("div", { className: "mf-praise", role: "status", children: /* @__PURE__ */ jsx7("span", { className: `mf-praise__chip mf-praise__chip--${toast.tier !== "first" ? "found" : toast.run >= 2 ? "streak" : "first"}`, children: toast.tier === "missed" ? t("quizThatsTheOne") : toast.tier === "few" ? t("quizThereItIs") : toast.run >= 2 ? t("quizSpotOnRun", { n: toast.run }) : t("quizSpotOn") }) }, toast.key)
    ] }),
    phase === "done" && /* @__PURE__ */ jsx7(
      QuizSummary,
      {
        renderResults: props.renderResults,
        history,
        total: score,
        best: Math.max(best, score),
        t,
        onPlayAgain: restart,
        onExit,
        tag: (row) => /* @__PURE__ */ jsx7(QuizRoundTag, { round: row, flagUrl, shapes, countryName: name, lang })
      }
    )
  ] });
}

// src/modes/QuizCapitals.tsx
import { useEffect as useEffect8, useLayoutEffect as useLayoutEffect7, useMemo as useMemo5, useRef as useRef8, useState as useState8 } from "react";
import { Fragment as Fragment8, jsx as jsx8, jsxs as jsxs8 } from "react/jsx-runtime";
var EMPTY3 = [];
var LAND_FALLBACK_MS2 = 4500;
var CARD_OUT_MS = 420;
var capitalFacts = null;
var capitalFactsLoad = null;
function loadCapitalFacts() {
  if (capitalFacts) return Promise.resolve(capitalFacts);
  capitalFactsLoad ?? (capitalFactsLoad = import("./capitalFacts-E63EVYTG.js").then((m) => {
    capitalFacts = m.default ?? m;
    return capitalFacts;
  }));
  return capitalFactsLoad;
}
// Compact, in the player's language ("1.2M", "1,2 Mio.", "1,2 млн").
function formatPopulation(n, lang = "en") {
  try {
    return new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: n >= 1e6 && n < 1e7 ? 1 : 0 }).format(n);
  } catch {
    if (n >= 1e6) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M`;
    if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
    return String(n);
  }
}
function quipFor(points, km, guessed, rightCountry, guessedName, t) {
  if (points >= 5e3) return say(t, "quizCapitalsPerfect", "Perfect. That is exactly it.");
  if (points >= 4200) return say(t, "quizCapitalsSoClose", "So close. Almost exactly right.");
  if (rightCountry) return points >= 2500 ? say(t, "quizCapitalsRightNear", "Right country, and not far off.") : say(t, "quizCapitalsRightCountry", "Right country. The capital is somewhere else.");
  if (!guessed) {
    if (km > 8e3) return say(t, "quizCapitalsOpenOcean", "That one landed in the open ocean.");
    return points >= 2e3 ? say(t, "quizCapitalsOffshore", "Just offshore. Very close.") : say(t, "quizCapitalsAtSea", "That spot is out at sea.");
  }
  const where = { country: guessedName ?? "there" };
  if (points >= 2500) return say(t, "quizCapitalsGuessedNear", "You guessed {{country}}. Not far off.", where);
  if (points >= 1200) return say(t, "quizCapitalsGuessedRegion", "You guessed {{country}}. The right part of the world.", where);
  if (km > 12e3) return say(t, "quizCapitalsGuessedFar", "You guessed {{country}}. About as far away as you can get.", where);
  return say(t, "quizCapitalsGuessedMiss", "You guessed {{country}}. Not this time.", where);
}
function capitalsOverlay(points, guessed) {
  return {
    answer: points >= 5e3 ? "rgba(251, 191, 36, 0.32)" : "rgba(244, 63, 94, 0.32)",
    guess: "rgba(34, 211, 238, 0.15)",
    guessCodes: guessed ? [guessed] : []
  };
}
function usesMiles(lang) {
  const l = lang.includes("-") ? lang : typeof navigator !== "undefined" && navigator.language || lang;
  return /^en-(US|GB)$/i.test(l);
}
function QuizCapitals(props) {
  const {
    mode,
    region = "all",
    lang = "en",
    t,
    volume: volume2 = 1,
    leaving = false,
    standby = false,
    flagUrl,
    countriesUrl,
    workerUrl,
    basemap,
    bordersUrl,
    readBest,
    saveBest,
    postRun,
    onRoundEnd,
    onRunEnd,
    onExit,
    onPlayAgain,
    beforeNextRound,
    hideAccountUi,
    cityIntel,
    mp
  } = props;
  const tones = useTones(volume2);
  const enterStyle = useQuizEnter();
  const spec = getMode(mode);
  const en = lang.startsWith("en");
  const roundLabel = (r, mr) => en ? `Round ${r} of ${mr}` : t("round", { r, mr });
  const name = (code) => props.countryName ? props.countryName(code) : defaultCountryName(code, lang);
  const countries = useCountries(countriesUrl);
  const party = partyRound(mp);
  const partyPin = usePartyPin(mp, party, countries);
  const partyClock = useDeadline(party?.deadline ?? null, mp?.timeOffset ?? 0);
  const narrow = useDocked("(max-width: 639px)");
  const compact = useDocked(COMPACT_QUERY);
  const [rounds, setRounds] = useState8(EMPTY3);
  const [soloIndex, setIdx] = useState8(0);
  const [history, setHistory] = useState8(EMPTY3);
  const [soloPhase, setPhase] = useState8("guess");
  const [runKey, setRunKey] = useState8(0);
  const [best, setBest] = useState8(0);
  const [soloPin, setPin] = useState8(null);
  const [soloResult, setResult] = useState8(null);
  const [landedId, setLandedId] = useState8(null);
  const [intel, setIntel] = useState8(null);
  const startRef = useRef8(0);
  const cardRef = useRef8(null);
  const floatRef = useRef8(null);
  const [focusRow, setFocusRow] = useState8(null);
  const [overviewN, setOverviewN] = useState8(0);
  const intelCache = useRef8({});
  const idx = party ? party.round - 1 : soloIndex;
  const phase = party ? party.revealed ? "reveal" : party.starting ? "countdown" : "guess" : soloPhase;
  const pin = party ? partyPin.pin : soloPin;
  const round = party ? party.location : rounds[idx] || null;
  const roundId = party ? party.key : `${runKey}:${idx}`;
  const result = party ? party.revealed && round && party.points != null ? {
    id: roundId,
    lat: pin?.lat,
    lng: pin?.lng,
    km: pin ? haversineKm(pin.lat, pin.lng, round.lat, round.long) : null,
    points: party.points,
    guessed: pin?.country,
    tier: party.points >= 4200 ? "first" : party.points >= 2500 ? "few" : "missed",
    side: pin && ((pin.lng - round.long) % 360 + 540) % 360 - 180 >= 0 ? "west" : "east"
  } : null : soloResult;
  // A capital's name in the host's language (capitalName), else the kit's
  // English; the card's sentences are the host's too.
  const capitalOf = (c, text) => props.capitalName?.(c) || text || CAPITALS[c]?.[1] || "";
  const capital = round ? capitalOf(round.country, round.text) : "";
  const [askPre, askPost = ""] = say(t, "quizCapitalsFind", "Where is {{capital}}?").split("{{capital}}");
  const [ofPre, ofPost = ""] = say(t, "quizCapitalsOf", "The capital of {{country}}.").split("{{country}}");
  const start = () => {
    if (!spec || mp) return;
    const list = generateRounds({ mode: spec.id, count: props.devRounds > 0 ? props.devRounds : spec.defaultRounds, region });
    setRounds(list);
    setIdx(0);
    setHistory(EMPTY3);
    setPin(null);
    setResult(null);
    setLandedId(null);
    setRunKey((k) => k + 1);
    setFocusRow(null);
    setBest(readBest?.(spec.id) ?? 0);
    startRef.current = Date.now();
    setPhase("guess");
    preloadRound(list[0], flagUrl);
  };
  const startRef2 = useRef8(start);
  useLayoutEffect7(() => {
    startRef2.current = start;
  });
  useEffect8(() => {
    if (!standby && !mp) startRef2.current();
  }, [spec?.id, region, standby, !!mp]);
  useEffect8(() => {
    if (party?.gd.state === "getready") preloadRound(party.gd.locations?.[party.gd.curRound - 1], flagUrl);
  }, [party?.gd.state, party?.gd.curRound]);
  useEffect8(() => {
    if (!round) return void 0;
    let live = true;
    const key = roundId;
    // (the English name: the host may look the city up by it)
    const place = { code: round.country, capital: round.text || CAPITALS[round.country]?.[1] || "", country: name(round.country) };
    const fromHost = cityIntel ? cityIntel(place).catch(() => null) : Promise.resolve(null);
    Promise.all([fromHost, loadCapitalFacts().catch(() => null)]).then(([host, facts2]) => {
      if (!live) return;
      const entry = CAPITALS[round.country];
      const list = entry ? facts2?.[`${entry[0]}|${entry[1]}`.toLowerCase()] : void 0;
      const own = list?.length ? list[Math.floor(Math.random() * list.length)] : null;
      const data = { ...host, fact: host?.fact ?? own };
      intelCache.current[key] = data;
      setIntel({ key, data });
      if (host?.image) {
        const img = new Image();
        img.src = host.image;
      }
    });
    return () => {
      live = false;
    };
  }, [roundId]);
  // The room the bottom sheet takes on a phone. Its photo is hidden on a
  // short one (quiz-kit.css: 639px wide or less and 700px tall or less), so
  // the card is shorter there and the camera keeps less room for it.
  const sheetRoom = (H) => Math.min(H > 700 ? 440 : 360, Math.max(0, H - 96 - 120));
  const framePadding = (side = "east") => {
    const W = typeof window === "undefined" ? 1280 : window.innerWidth;
    const H = typeof window === "undefined" ? 800 : window.innerHeight;
    const sheet = sheetRoom(H);
    if (narrow) return { top: 96, bottom: sheet + 24, left: 48, right: 48 };
    const slot = Math.min(W * 0.76, 320) + 56;
    if (compact) return { top: Math.min(72, Math.max(24, (H - 120) / 2)), bottom: 24, left: slot, right: 48 };
    const vpad = Math.max(24, Math.min(200, (H - 120) / 2));
    return side === "east" ? { top: vpad, bottom: vpad, left: 72, right: 72 + slot } : { top: vpad, bottom: vpad, left: 72 + slot, right: 72 };
  };
  const onPick = (p) => {
    if (phase !== "guess" || !round || leaving || !spec) return;
    if (party) {
      if (partyPin.place({ lat: p.lat, lng: p.lng, country: countries ? p.country : null })) tones.click();
      return;
    }
    const r = scoreGuessDetailed({ mode: spec.id, location: round, guess: { lat: p.lat, lng: p.lng } });
    const km = r.distKm ?? 0;
    const guessed = p.country;
    const tier = r.points >= 4200 ? "first" : r.points >= 2500 ? "few" : "missed";
    const row = roundRow(round, {
      guessLat: p.lat,
      guessLong: p.lng,
      points: r.points,
      timeTaken: Math.round((Date.now() - startRef.current) / 1e3),
      xpEarned: Math.min(Math.floor(r.points / 50), spec.maxXpPerRound),
      guessCountry: guessed ?? void 0
    });
    setHistory((h) => [...h, row]);
    onRoundEnd?.(row, idx);
    tones.click();
    setPin({ lat: p.lat, lng: p.lng, country: null });
    const dl = ((p.lng - round.long) % 360 + 540) % 360 - 180;
    setResult({ id: roundId, lat: p.lat, lng: p.lng, km, points: r.points, guessed, tier, side: dl < 0 ? "east" : "west" });
    setPhase("reveal");
  };
  const reveal = useMemo5(() => {
    if (!result || !round) return null;
    return {
      id: result.id,
      correct: result.points >= 5e3,
      // The answer's country in MapFinder's rose, green only for a perfect.
      tier: result.points >= 5e3 ? "first" : "missed",
      guess: result.km === null ? null : { lat: result.lat, lng: result.lng },
      answerPoint: { lat: round.lat, lng: round.long },
      answerCodes: [round.country],
      camera: "pair",
      framePadding: framePadding(result.side),
      answerBeacon: true,
      overlay: capitalsOverlay(result.points, result.guessed)
    };
  }, [result?.id]);
  const recapReveal = useMemo5(() => {
    if (!focusRow) return null;
    const row = history[focusRow.i];
    if (!row) return null;
    const W = typeof window === "undefined" ? 1280 : window.innerWidth;
    const H = typeof window === "undefined" ? 800 : window.innerHeight;
    const pad = narrow ? { top: 72, bottom: sheetRoom(H) + 24, left: 40, right: 40 } : { top: 120, bottom: 120, left: Math.min(W * 0.5, 21 * 16 + 80), right: 80 };
    return {
      id: `recap:${focusRow.n}`,
      correct: row.points >= 5e3,
      tier: row.points >= 5e3 ? "first" : "missed",
      guess: row.guessLat != null && row.guessLong != null ? { lat: row.guessLat, lng: row.guessLong } : null,
      answerPoint: { lat: row.lat, lng: row.long },
      answerCodes: row.country ? [row.country] : [],
      overlay: capitalsOverlay(row.points, row.guessCountry ?? null),
      camera: "pair",
      framePadding: pad,
      answerBeacon: true
    };
  }, [focusRow?.n]);
  useEffect8(() => {
    if (!result) return void 0;
    const id = result.id;
    const tm = setTimeout(() => setLandedId(id), LAND_FALLBACK_MS2);
    return () => clearTimeout(tm);
  }, [result?.id]);
  const landed = !!result && landedId === result.id;
  const partyEnded = usePartyEnd(party?.gd.state === "end", !!result, landed);
  useEffect8(() => {
    if (!landed || !result) return;
    if (result.points >= 3500) tones.success(result.points >= 4800);
    else if (result.points < 1e3) tones.miss();
  }, [landed]);
  const [closing, setClosing] = useState8(false);
  const closeRef = useRef8(0);
  useEffect8(() => () => window.clearTimeout(closeRef.current), []);
  const goNext = () => {
    if (!result || !landed || !spec || closing) return;
    setClosing(true);
    closeRef.current = window.setTimeout(moveOn, reducedMotion2() ? 0 : CARD_OUT_MS);
  };
  const moveOn = () => {
    setClosing(false);
    if (!spec) return;
    if (idx + 1 >= rounds.length) {
      const total2 = history.reduce((s, h) => s + h.points, 0);
      saveBest?.(spec.id, total2);
      if (!hideAccountUi) postRun?.({ spec, region, history });
      onRunEnd?.({ mode: spec.id, region, history, total: total2, best: Math.max(best, total2) });
      setPhase("done");
      return;
    }
    const next = idx + 1;
    const go = () => {
      setIdx(next);
      setPin(null);
      setResult(null);
      startRef.current = Date.now();
      setPhase("guess");
      preloadRound(rounds[next + 1], flagUrl);
    };
    if (beforeNextRound) beforeNextRound(next, go);
    else go();
  };
  const keyRef = useRef8(null);
  useLayoutEffect7(() => {
    keyRef.current = () => {
      if (party) return !leaving && partyPin.submit();
      if (phase !== "reveal" || !landed || leaving) return false;
      goNext();
      return true;
    };
  });
  useKeys([" ", "Enter"], keyRef);
  // A window that changes while a card shows (a rotation, a split screen)
  // can change the card's dock. The floating card is placed with a transform
  // React does not know about; a sheet or a side card must not keep it.
  useLayoutEffect7(() => {
    const el2 = floatRef.current;
    if (el2 && (narrow || compact)) {
      el2.style.transform = "";
      el2.style.opacity = "";
    }
  }, [narrow, compact]);
  if (!spec) return null;
  const score = party ? party.me?.score ?? 0 : history.reduce((s, h) => s + h.points, 0);
  const total = party ? party.gd.rounds : rounds.length || spec.defaultRounds;
  const hard = round ? capitalTier(round.country) === "hard" : false;
  const restart = () => {
    if (leaving) return;
    if (onPlayAgain) onPlayAgain(start);
    else start();
  };
  const facts = intel && intel.key === roundId ? intel.data : null;
  const placeCard = (p) => {
    const el2 = floatRef.current;
    if (!el2 || !result) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const w = el2.offsetWidth;
    const h = el2.offsetHeight;
    const gap = 40;
    let x = result.side === "east" ? p.x + gap : p.x - gap - w;
    x = Math.max(12, Math.min(W - w - 12, x));
    // The card keeps under the host's top bar (--mf-band), or inside the
    // host's own limits where it gives them (--mf-float-top and
    // --mf-float-bottom, in px: an app's status bar and home indicator).
    const cs = getComputedStyle(el2);
    const px = (prop, d) => {
      const v = cs.getPropertyValue(prop).trim();
      return v.endsWith("px") ? parseFloat(v) : d;
    };
    const top = px("--mf-float-top", px("--mf-band", 56) + 8);
    const y = Math.max(top, Math.min(H - h - px("--mf-float-bottom", 12), p.y - h / 2));
    el2.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    el2.style.opacity = p.hidden ? "0.15" : "";
  };
  const recapMarks = history.flatMap((h, i) => {
    const out = [];
    const mi = usesMiles(lang);
    const off = h.guessLat != null && h.guessLong != null ? haversineKm(h.guessLat, h.guessLong, h.lat, h.long) : null;
    const d = off == null ? null : off < 1 ? "<1" : Math.round(mi ? off / 1.609344 : off).toLocaleString();
    const detail = d == null ? void 0 : mi ? say(t, "quizMiOff", "{{d}} mi off", { d }) : say(t, "quizKmOff", "{{d}} km off", { d });
    const tip = (title) => ({ round: i + 1, roundText: say(t, "roundNumber", "Round {{round}}", { round: i + 1 }), title, score: h.points, max: 5e3, detail });
    if (h.guessLat != null && h.guessLong != null && h.points < 5e3) out.push({ key: `g${i}`, lat: h.guessLat, lng: h.guessLong, color: "#22d3ee", tip: tip(say(t, "quizYourGuess", "Your guess")) });
    out.push({ key: `a${i}`, lat: h.lat, lng: h.long, color: h.points >= 5e3 ? "#fbbf24" : "#fb7185", tip: tip(h.label ?? (h.country ? name(h.country) : "")) });
    return out;
  });
  const ahead = closing && idx + 1 < total;
  const playMarks = recapMarks.filter((m) => Number(m.key.slice(1)) < (ahead ? idx + 1 : idx)).map(({ tip: _tip, ...m }) => m);
  const dock = narrow ? "sheet" : compact ? "side" : "float";
  const floating = dock === "float" && !!result && landed && phase === "reveal";
  const miles = usesMiles(lang);
  const last = idx + 1 >= total;
  // A round's card: its photo, verdict, capital, country, fact and score.
  // The live round and a picked round on the end screen both draw it.
  const factsParts = (round, result, facts, capital) => [
      facts?.image && /* @__PURE__ */ jsx8("div", { className: "mf-facts__photo", children: /* @__PURE__ */ jsx8(
        "img",
        {
          src: facts.image,
          alt: capital,
          draggable: false,
          ref: (img) => {
            if (img?.complete) img.style.opacity = "1";
          },
          onLoad: (e) => {
            e.currentTarget.style.opacity = "1";
          },
          onError: (e) => {
            e.currentTarget.parentElement?.remove();
          }
        }
      ) }),
      /* @__PURE__ */ jsxs8("div", { className: "mf-facts__body", children: [
        /* @__PURE__ */ jsx8("span", { className: `mf-facts__verdict mf-facts__verdict--${result.points >= 5e3 ? "perfect" : result.tier}`, children: result.km === null ? t("quizNoAnswer") : quipFor(result.points, result.km, result.guessed, result.guessed === round.country, result.guessed ? name(result.guessed) : null, t) }),
        /* @__PURE__ */ jsx8("h2", { className: "mf-facts__title", children: facts?.title || capital }),
        /* @__PURE__ */ jsxs8("p", { className: "mf-facts__country", children: [
          /* @__PURE__ */ jsx8(
            "img",
            {
              className: "mf-facts__flag",
              src: flagUrl(round.country, 40),
              srcSet: `${flagUrl(round.country, 80)} 2x`,
              alt: "",
              draggable: false,
              onError: (e) => {
                e.currentTarget.style.visibility = "hidden";
              }
            }
          ),
          /* @__PURE__ */ jsxs8("span", { children: [
            name(round.country),
            facts?.population ? /* @__PURE__ */ jsxs8(Fragment8, { children: [
              /* @__PURE__ */ jsx8("span", { className: "mf-facts__dot", children: "\xB7" }),
              say(t, "quizCapitalsPeople", "{{n}} people", { n: formatPopulation(facts.population, lang) })
            ] }) : null
          ] })
        ] }),
        facts?.fact && /* @__PURE__ */ jsxs8("p", { className: "mf-facts__fact", children: [
          /* @__PURE__ */ jsx8("b", { className: "mf-find__factlead", children: say(t, "quizDidYouKnow", "Did you know?") }),
          " ",
          facts.fact
        ] }),
        /* @__PURE__ */ jsxs8("div", { className: "mf-facts__score", children: [
          /* @__PURE__ */ jsxs8("div", { className: "mf-facts__scoreRow", children: [
            /* @__PURE__ */ jsx8("p", { className: `mf-facts__points${result.points >= 5e3 ? " mf-facts__points--perfect" : ""}`, children: /* @__PURE__ */ jsx8("span", { className: "mf-facts__num", children: /* @__PURE__ */ jsx8(CountUp, { value: result.points, ms: 1100 }) }) }),
            result.km !== null && /* @__PURE__ */ jsx8("p", { className: "mf-facts__km mf-num", children: (() => {
              const d = miles ? result.km * 0.621371 : result.km;
              const n = d < 1 ? "<1" : Math.round(d).toLocaleString();
              return miles ? say(t, "quizMiOff", "{{d}} mi off", { d: n }) : say(t, "quizKmOff", "{{d}} km off", { d: n });
            })() })
          ] }),
          /* @__PURE__ */ jsx8("div", { className: "mf-statbar", "aria-hidden": true, children: /* @__PURE__ */ jsx8("div", { className: "mf-statbar__fill mf-facts__bar", style: { transform: `scaleX(${result.points / 5e3})`, background: result.points >= 5e3 ? "var(--mf-gold)" : void 0 } }) })
        ] })
      ] })
  ];
  // The end screen's picked round: its card in place of the list. Back puts
  // the list (and every round's line) back; the arrows step through rounds.
  const reviewCard = () => {
    const i = focusRow.i;
    const row = history[i];
    if (!row) return null;
    const km = row.guessLat != null && row.guessLong != null ? haversineKm(row.guessLat, row.guessLong, row.lat, row.long) : 0;
    const res = { points: row.points, km, guessed: row.guessCountry ?? null, tier: row.points >= 4200 ? "first" : row.points >= 2500 ? "few" : "missed" };
    const cap = capitalOf(row.country, row.text);
    const fx = intelCache.current[`${runKey}:${i}`] ?? null;
    const go = (j, from) => setFocusRow({ i: j, n: Date.now(), from });
    const atStart = i === 0;
    const atEnd = i >= history.length - 1;
    const from = focusRow.from;
    // The pressed arrow keeps the focus; at an end it goes to the other one.
    const focusPrev = from === "prev" ? !atStart : from === "next" && atEnd && !atStart;
    const focusNext = from === "next" ? !atEnd : from === "prev" && atStart && !atEnd;
    const back = () => {
      setFocusRow(null);
      setOverviewN((n) => n + 1);
      // the list shows again: the keyboard goes back to this round's row
      requestAnimationFrame(() => document.querySelectorAll(".mf-summary__rowbtn")[i]?.focus());
    };
    return /* @__PURE__ */ jsx8("div", { className: "mf-summary", children: /* @__PURE__ */ jsxs8("div", { "data-blocks-map": "", className: "mf-plate mf-facts__card mf-summary__review", children: [
      ...factsParts({ country: row.country }, res, fx, cap),
      /* @__PURE__ */ jsxs8("div", { className: "mf-facts__foot", children: [
        /* @__PURE__ */ jsx8("button", { type: "button", className: "mf-btn mf-btn--secondary mf-summary__back", onClick: back, autoFocus: !focusPrev && !focusNext, children: en ? "Back" : t("back") }),
        /* @__PURE__ */ jsxs8("div", { className: "mf-summary__step", children: [
          /* @__PURE__ */ jsx8("button", { type: "button", className: "mf-summary__arrow", "aria-label": say(t, "quizPreviousRound", "Previous round"), disabled: atStart, autoFocus: focusPrev, onClick: () => go(i - 1, "prev"), children: "\u2039" }),
          /* @__PURE__ */ jsx8("span", { className: "mf-facts__run mf-num", children: roundLabel(i + 1, history.length) }),
          /* @__PURE__ */ jsx8("button", { type: "button", className: "mf-summary__arrow", "aria-label": en ? "Next round" : t("nextRound"), disabled: atEnd, autoFocus: focusNext, onClick: () => go(i + 1, "next"), children: "\u203a" })
        ] })
      ] })
    ] }, `review-${i}`) });
  };
  return /* @__PURE__ */ jsxs8("div", { style: enterStyle, className: `mf-quiz mf-quiz--map mf-quiz--capitals${party ? " mf-quiz--mp" : ""}${leaving ? " mf-quiz--leaving" : ""}`, children: [
    /* @__PURE__ */ jsx8(
      QuizGlobe,
      {
        partyRunId: mp?.state?.runId,
        countriesUrl,
        countries,
        flagUrl,
        workerUrl,
        basemap,
        bordersUrl,
        idle: standby,
        region,
        docked: compact,
        leaving,
        roundKey: phase === "done" ? `${runKey}:done:${overviewN}` : ahead ? `${runKey}:${idx + 1}` : roundId,
        insets: props.insets ?? null,
        showBorders: false,
        aim: true,
        beacons: "gl",
        homeFill: 0.48,
        openAt: rounds[0] ? { lat: rounds[0].lat, lng: rounds[0].long } : null,
        pin: phase === "done" ? recapReveal?.guess ? { ...recapReveal.guess, country: null } : null : ahead ? null : pin,
        marks: party ? partyGuessMarks(mp, party, t) : phase !== "done" ? playMarks : focusRow ? void 0 : recapMarks,
        marksOverview: !party && phase === "done",
        names: phase === "reveal" && landed && !closing || phase === "done" && !!focusRow,
        links: phase === "done" && !focusRow ? history.filter((h) => h.guessLat != null && h.guessLong != null && h.points < 5e3).map((h) => ({ from: [h.guessLong, h.guessLat], to: [h.long, h.lat] })) : EMPTY3,
        reveal: phase === "done" ? recapReveal : reveal,
        interactive: phase === "guess" && !leaving && !standby && (!party || partyPin.guessing && !partyClock.over),
        onPick,
        onLanded: (id) => setLandedId(String(id)),
        anchor: floating && round ? { lat: round.lat, lng: round.long } : null,
        onAnchor: placeCard,
        onGesture: (on) => floatRef.current?.classList.toggle("mf-facts--ghost", on)
      }
    ),
    !standby && !partyEnded && /* @__PURE__ */ jsx8("div", { className: `mf-quiz__chip${phase === "done" ? " mf-quiz__chip--gone" : ""}`, children: /* @__PURE__ */ jsx8(QuizChip, { t, round: Math.min(idx + 1, total), total, points: result && !landed ? score - result.points : score, deadline: party?.deadline, offset: mp?.timeOffset, timed: party?.timed, critical: partyClock.critical }) }),
    round && phase !== "done" && /* @__PURE__ */ jsxs8(
      "section",
      {
        "data-blocks-map": phase === "guess" ? "" : void 0,
        className: `mf-plate mf-card mf-mission${idx === 0 ? " mf-mission--first" : ""}${phase !== "guess" ? " mf-mission--out" : ""}`,
        "aria-live": "polite",
        children: [
          hard && /* @__PURE__ */ jsx8("span", { className: "mf-tag mf-tag--hard mf-mission__hard", children: say(t, "quizCapitalsHard", "Hard") }),
          /* @__PURE__ */ jsxs8("p", { className: "mf-find__heading mf-mission__ask", children: [
            /* @__PURE__ */ jsx8("span", { className: "mf-mission__word", style: { animationDelay: "120ms" }, children: askPre.trim() }),
            /\s$/.test(askPre) ? " " : "",
            /* @__PURE__ */ jsxs8("b", { className: "mf-find__target mf-mission__word", style: { animationDelay: "220ms" }, children: [
              capital,
              /* @__PURE__ */ jsx8("svg", { className: "mf-underline", viewBox: "0 0 100 10", preserveAspectRatio: "none", "aria-hidden": true, children: /* @__PURE__ */ jsx8("path", { d: "M2 7 Q 30 2 52 5 T 98 4", pathLength: "1" }) })
            ] }),
            /* @__PURE__ */ jsx8("span", { className: "mf-mission__word", style: { animationDelay: "260ms" }, children: askPost })
          ] }),
          /* @__PURE__ */ jsxs8("p", { className: "mf-mission__sub", children: [
            /* @__PURE__ */ jsx8("span", { children: ofPre.trim() }),
            /\s$/.test(ofPre) ? " " : "",
            /* @__PURE__ */ jsxs8("span", { className: "mf-mission__country", children: [
              name(round.country),
              ofPost
            ] }),
            " ",
            /* @__PURE__ */ jsx8("span", { children: say(t, "quizCapitalsTap", "Tap where you think it is!") })
          ] }),
          party && phase === "guess" && (partyPin.final ? /* @__PURE__ */ jsxs8(Fragment8, { children: [
            /* @__PURE__ */ jsx8("p", { className: "mf-panel__waiting", children: t("waiting") }),
            mp.renderWaiting?.()
          ] }) : /* @__PURE__ */ jsx8("button", { type: "button", className: "mf-button mf-button--go mf-guess wg-quiz-party-guess", disabled: !pin || !partyPin.guessing || partyClock.over, onClick: partyPin.submit, children: t("guess") })),
          party && phase === "guess" && mp.renderLivePlayers?.(),
          party && phase === "guess" && mp.renderControls?.()
        ]
      },
      `mission-${roundId}`
    ),
    result && landed && round && phase === "reveal" && !partyEnded && /* @__PURE__ */ jsx8("div", { ref: floatRef, className: `mf-facts mf-facts--${dock}${closing ? " mf-facts--out" : ""}`, style: dock === "float" ? { opacity: 0 } : void 0, children: /* @__PURE__ */ jsxs8("div", { ref: cardRef, "data-blocks-map": "", className: "mf-plate mf-facts__card", children: [
      ...factsParts(round, result, facts, capital),
      /* @__PURE__ */ jsxs8("div", { className: "mf-facts__foot", children: [
        /* @__PURE__ */ jsx8("span", { className: "mf-facts__run mf-num", children: roundLabel(idx + 1, total) }),
        !party && /* @__PURE__ */ jsx8("button", { type: "button", className: "mf-button mf-facts__next", "data-no-click-sfx": "", onClick: goNext, autoFocus: true, children: en ? last ? "See results" : "Next round" : last ? t("viewResults") : t("nextRound") })
      ] })
    ] }) }),
    party?.starting && partyCountdown(mp, party, t),
    partyEnded && mp.renderEnd?.(),
    phase === "done" && focusRow && reviewCard(),
    phase === "done" && /* @__PURE__ */ jsx8("div", { style: focusRow ? { visibility: "hidden" } : void 0, children: /* @__PURE__ */ jsx8(
      QuizSummary,
      {
        renderResults: props.renderResults,
        history,
        total: score,
        best: Math.max(best, score),
        t,
        onPlayAgain: restart,
        onExit,
        tag: (row) => /* @__PURE__ */ jsx8(QuizRoundTag, { round: props.capitalName ? { ...row, text: capitalOf(row.country, row.text) } : row, flagUrl, shapes: null, countryName: name, lang }),
        onRow: (i) => setFocusRow({ i, n: Date.now() }),
        activeRow: focusRow?.i ?? null,
        onAllRounds: () => {
          setFocusRow(null);
          setOverviewN((n) => n + 1);
        }
      }
    ) })
  ] });
}

// src/modes/QuizGame.tsx
import { useEffect as useEffect9, useLayoutEffect as useLayoutEffect8, useMemo as useMemo6, useRef as useRef9, useState as useState9 } from "react";
import { Fragment as Fragment9, jsx as jsx9, jsxs as jsxs9 } from "react/jsx-runtime";
var EMPTY4 = [];
var NO_TIMER_MS = NO_TIMER_SECONDS * 1e3;
var BOARD_LAND_MS = 650;
var LAND_FALLBACK_MS3 = 4500;
var COLLECT_MS = 520;
var RAIL_SLOT_PX = 36;
var BOARD_CONFETTI = ["#4ade80", "#2e7042", "#ffd700", "#ffffff", "#86efac"];
function QuizResult({ answer, native, nativeLang, result, note, noteTone, landed, t }) {
  const headline = result.correct ? answer : t("incorrectCountryWas", { country: answer });
  return /* @__PURE__ */ jsxs9("div", { className: `mf-result mf-result--${tierOfResult(result)}${result.correct ? " mf-result--correct" : ""}${landed ? " is-landed" : ""}`, children: [
    /* @__PURE__ */ jsx9("p", { className: `mf-result__note${noteTone}`, children: note }),
    /* @__PURE__ */ jsxs9("div", { className: "mf-result__more", children: [
      /* @__PURE__ */ jsx9("p", { className: `mf-result__answer mf-display${headline.length > 18 ? " mf-result__answer--long" : ""}`, children: headline }),
      native && /* @__PURE__ */ jsx9("p", { className: "mf-result__native", lang: nativeLang, children: native }),
      landed ? /* @__PURE__ */ jsx9(ResultPoints, { points: result.points, t }) : /* @__PURE__ */ jsx9("p", { className: "mf-result__points", "aria-hidden": true, children: /* @__PURE__ */ jsx9("span", { className: "mf-result__num", children: "0" }) })
    ] })
  ] });
}
function QuizGame(props) {
  if ((props.mp?.state.mode ?? props.mode) === "capitals") return /* @__PURE__ */ jsx9(QuizCapitals, { ...props, mode: "capitals" });
  return /* @__PURE__ */ jsx9(QuizGameRound, { ...props });
}
function QuizGameRound(props) {
  const {
    mode,
    region = "all",
    lang = "en",
    t,
    volume: volume2 = 1,
    leaving = false,
    flagUrl,
    countriesUrl,
    shapesUrl,
    workerUrl,
    pinRenderer,
    readBest,
    saveBest,
    postRun,
    onRoundEnd,
    onRunEnd,
    onExit,
    onPlayAgain,
    beforeNextRound,
    hideAccountUi,
    mp: mpIn
  } = props;
  const tones = useTones(volume2);
  const enterStyle = useQuizEnter();
  const gd = mpIn?.state ?? null;
  const mp = !!(gd && isQuizMode(gd.mode)) && !!mpIn;
  const spec = getMode(mp ? gd.mode : mode);
  const party = partyRound(mp ? mpIn : null);
  const me = party?.me;
  const offset = mpIn?.timeOffset ?? 0;
  const name = (code) => props.countryName ? props.countryName(code) : defaultCountryName(code, lang);
  const countries = useCountries(spec?.input === "choice" ? null : countriesUrl);
  const partyPin = usePartyPin(mp ? mpIn : null, party, countries);
  const shapes = useShapes(shapesUrl, spec?.stimulus === "outline");
  const docked = useDocked();
  const compact = useDocked(COMPACT_QUERY);
  const [rounds, setRounds] = useState9(EMPTY4);
  const [roundIdx, setRoundIdx] = useState9(0);
  const [history, setHistory] = useState9(EMPTY4);
  const [spPhase, setSpPhase] = useState9("loading");
  const [spResult, setSpResult] = useState9(null);
  const [spDeadline, setSpDeadline] = useState9(null);
  const [runNo, setRunNo] = useState9(0);
  const [best, setBest] = useState9(0);
  const roundStartRef = useRef9(0);
  const [soloPin, setPin] = useState9(null);
  const [choice, setChoice] = useState9(null);
  const [resetKey, setResetKey] = useState9(0);
  const [landedId, setLandedId] = useState9(null);
  const [collecting, setCollecting] = useState9(false);
  const [hintFor, setHintFor] = useState9(null);
  const [submittedFor, setSubmittedFor] = useState9(null);
  const [mpHits, setMpHits] = useState9({ game: "", hits: {} });
  const rootRef = useRef9(null);
  const panelRef = useRef9(null);
  const chipRef = useRef9(null);
  const canvasRef = useRef9(null);
  const collectTimer = useRef9(void 0);
  useEffect9(() => () => clearTimeout(collectTimer.current), []);
  const fire = useConfetti(canvasRef);
  const isChoice = spec?.input === "choice";
  const board = isChoice;
  const insets = useCardInsets(panelRef, docked);
  const total = mp ? gd.rounds : rounds.length;
  const spRound = rounds[roundIdx] || null;
  const location2 = mp ? party.location : spRound;
  const pin = mp ? partyPin.pin : soloPin;
  const final = mp && (partyPin.final || isChoice && isSubmitted(me?.final, submittedFor, party.key));
  const guessing = mp ? partyPin.guessing && !final : spPhase === "guess";
  const revealed = mp ? party.revealed : spPhase === "reveal" || spPhase === "done";
  const roundNumber = mp ? party.round : roundIdx + 1;
  const roundKey = mp ? party.key : `sp:${runNo}:${roundIdx}`;
  const usedHint = !mp && hintFor === roundKey;
  const hintable = !mp && !!spec?.hint && !isChoice;
  const startSp = () => {
    if (!spec || mp) return;
    const list = generateRounds({ mode: spec.id, count: props.devRounds > 0 ? props.devRounds : spec.defaultRounds, region });
    setRunNo((n) => n + 1);
    setRounds(list);
    setRoundIdx(0);
    setHistory(EMPTY4);
    setSpResult(null);
    setPin(null);
    setChoice(null);
    setResetKey((k) => k + 1);
    setBest(readBest?.(spec.id) ?? 0);
    roundStartRef.current = Date.now();
    setSpDeadline(spec.timerRequired ? roundStartRef.current + spec.defaultTimePerRound * 1e3 : null);
    setSpPhase("guess");
    preloadRound(list[0], flagUrl);
    preloadRound(list[1], flagUrl);
  };
  const startRef = useRef9(startSp);
  useLayoutEffect8(() => {
    startRef.current = startSp;
  });
  useEffect9(() => {
    if (!mp) startRef.current();
  }, [spec?.id, region, mp]);
  const spTimeMs = !mp && spec?.timerRequired ? spec.defaultTimePerRound * 1e3 : 0;
  const submitSp = (choiceId) => {
    if (spPhase !== "guess" || !spRound || leaving || !spec) return;
    const timeTakenMs = Date.now() - roundStartRef.current;
    const r = scoreGuessDetailed({
      mode: spec.id,
      location: spRound,
      guess: spec.input === "map" && pin ? { lat: pin.lat, lng: pin.lng, country: pin.country ?? void 0 } : null,
      choice: choiceId,
      maxDist: 2e4,
      timeTakenMs,
      timePerRoundMs: spTimeMs,
      usedHint,
      countryIndex: countries?.index ?? null
    });
    const row = roundRow(spRound, {
      guessLat: pin?.lat ?? null,
      guessLong: pin?.lng ?? null,
      points: r.points,
      timeTaken: Math.round(timeTakenMs / 1e3),
      xpEarned: Math.min(Math.floor(r.points / 50), spec.maxXpPerRound),
      guessCountry: pin?.country ?? void 0,
      choice: choiceId ?? void 0,
      usedHint
    });
    setHistory((prev) => [...prev, row]);
    onRoundEnd?.(row, roundIdx);
    setSpResult({ points: r.points, correct: r.correct, guessCountry: pin?.country ?? null, choice: choiceId });
    setSpDeadline(null);
    setSpPhase("reveal");
    const run = r.correct ? trailingHits(history) + 1 : 0;
    if (r.correct) tones.success(true, run - 1);
    else tones.miss();
  };
  const aimCollect = (slotIdx) => {
    const panel = panelRef.current;
    if (!panel || reducedMotion2()) return false;
    const box = panel.querySelector(".mf-panel__stim");
    const flag = box?.querySelector(".mf-swap__in img");
    const slot = panel.querySelectorAll(".mf-rail__slot")[slotIdx];
    if (!box || !flag || !slot) return false;
    const b = box.getBoundingClientRect();
    const fr = flag.getBoundingClientRect();
    const sr = slot.getBoundingClientRect();
    if (!fr.width || !sr.width) return false;
    panel.style.setProperty("--cx", `${sr.left + sr.width / 2 - (b.left + b.width / 2)}px`);
    panel.style.setProperty("--cy", `${sr.top + sr.height / 2 - (b.top + b.height / 2)}px`);
    panel.style.setProperty("--cs", String(RAIL_SLOT_PX / fr.width));
    return true;
  };
  const finishSp = () => {
    if (!spec) return;
    const totalPts = history.reduce((s, h) => s + h.points, 0);
    saveBest?.(spec.id, totalPts);
    if (!hideAccountUi) postRun?.({ spec, region, history });
    onRunEnd?.({ mode: spec.id, region, history, total: totalPts, best: Math.max(best, totalPts) });
    setSpPhase("done");
  };
  const nextSp = () => {
    if (spPhase !== "reveal" || leaving || !spec) return;
    if (roundIdx + 1 >= rounds.length) {
      finishSp();
      return;
    }
    const next = roundIdx + 1;
    const go = () => {
      if (aimCollect(roundIdx)) {
        setCollecting(true);
        clearTimeout(collectTimer.current);
        collectTimer.current = setTimeout(() => setCollecting(false), COLLECT_MS);
      }
      setRoundIdx(next);
      setPin(null);
      setChoice(null);
      setSpResult(null);
      setResetKey((k) => k + 1);
      roundStartRef.current = Date.now();
      setSpDeadline(spTimeMs ? roundStartRef.current + spTimeMs : null);
      setSpPhase("guess");
      preloadRound(rounds[next + 1], flagUrl);
    };
    if (beforeNextRound) beforeNextRound(next, go);
    else go();
  };
  const sendFinal = () => {
    if (mp) partyPin.submit();
  };
  const sendChoiceMp = (id) => {
    if (!mp || !partyPin.canSend() || final) return;
    if (mpIn.send({ type: "place", choice: id, final: true, round: party.round }) === true) setSubmittedFor(party.key);
  };
  const mpGuessKey = mp ? `${party.key}:${gd.state === "guess"}` : null;
  const [seenGuessKey, setSeenGuessKey] = useState9(mpGuessKey);
  if (mpGuessKey !== seenGuessKey) {
    setSeenGuessKey(mpGuessKey);
    if (mp && gd.state === "guess") {
      setPin(null);
      setChoice(null);
      setResetKey((k) => k + 1);
    }
  }
  useEffect9(() => {
    if (mp && gd.state === "getready") preloadRound(gd.locations?.[gd.curRound - 1], flagUrl);
  }, [mp, gd?.state, gd?.curRound]);
  useEffect9(() => {
    if (mpIn?.blocked) {
      setHintFor(null);
      setSubmittedFor(null);
    }
  }, [mpIn?.blocked]);
  const onPick = (p) => {
    const code = p.country;
    const pick = { lat: p.lat, lng: p.lng, country: code || "Unknown" };
    if (code) new Image().src = flagUrl(code, 80);
    if (mp) {
      if (!partyPin.place(pick)) return;
    } else setPin(pick);
    tones.click();
  };
  const onChoice = (id) => {
    setChoice(id);
    if (mp) sendChoiceMp(id);
    else submitSp(id);
  };
  const onGuess = () => mp ? sendFinal() : submitSp(null);
  const onHint = () => {
    if (!hintable || !guessing || usedHint || leaving) return;
    setHintFor(roundKey);
  };
  const hintRing = useMemo6(
    () => usedHint && location2 ? hintCircle(`hint:${roundKey}`, countries?.bounds(location2.country), location2.lat, location2.long, partyRng(gd?.runId, location2.country)) : null,
    [usedHint, roundKey, location2, countries]
  );
  const mpPoints = party?.points;
  const myChoice = mp ? me?.choice ?? choice : choice;
  const result = mp ? revealed && location2 && mpPoints != null ? {
    points: mpPoints ?? 0,
    correct: mpCorrect({
      serverCorrect: party.correct,
      points: mpPoints ?? 0,
      input: spec?.input ?? "map",
      choice: myChoice,
      answerLang: location2.lang,
      pinCountry: pin?.country,
      answerCountry: location2.country
    }),
    guessCountry: pin?.country ?? null,
    choice: myChoice
  } : null : spResult;
  const hit = !!result?.correct && (board || result.points >= 5e3);
  const revealId = revealed && location2 && result ? `${roundKey}:reveal` : null;
  const landed = !!revealId && landedId === revealId;
  const mpEnded = usePartyEnd(mp && gd.state === "end", !!result, landed);
  const reveal = useMemo6(() => {
    if (!revealId || !location2) return null;
    return {
      id: revealId,
      answerCodes: location2.spokenIn?.length ? location2.spokenIn : [location2.country],
      answerPoint: result?.correct && pin && spec?.input === "map" && spec.stimulus === "flag" ? { lat: pin.lat, lng: pin.lng } : { lat: location2.lat, lng: location2.long },
      bounds: countries?.bounds(location2.country) ?? null,
      guess: pin && spec?.input === "map" ? { lat: pin.lat, lng: pin.lng } : null,
      correct: !!result?.correct,
      tier: tierOfResult(result) ?? void 0,
      flagCode: spec?.stimulus === "flag" ? location2.country : null
    };
  }, [revealId]);
  useEffect9(() => {
    if (!revealId) return void 0;
    const tm = setTimeout(() => setLandedId(revealId), board ? BOARD_LAND_MS : LAND_FALLBACK_MS3);
    return () => clearTimeout(tm);
  }, [revealId, board]);
  const mpGame = mp ? `${gd.gameId}:${gd.runId}` : "";
  if (mp && revealId && result && (mpHits.game !== mpGame || mpHits.hits[roundNumber] !== hit)) {
    const hits = mpHits.game === mpGame ? mpHits.hits : {};
    setMpHits({ game: mpGame, hits: { ...hits, [roundNumber]: hit } });
  }
  const doneRows = !mp && result ? history : history.slice(0, roundIdx);
  const streak = mp ? mpHits.game === mpGame ? mpStreak(mpHits.hits, roundNumber) : 0 : trailingHits(doneRows);
  const score = mp ? me?.score ?? 0 : history.reduce((s, h) => s + h.points, 0);
  const scoreBefore = result ? score - (result.points || 0) : score;
  const passedBest = !mp && best > 0 && !!result && scoreBefore <= best && score > best;
  const live = useRef9({ revealId, hit, streak, code: location2?.country });
  useLayoutEffect8(() => {
    live.current = { revealId, hit, streak, code: location2?.country };
  });
  const burst = async (id, x, y, palette) => {
    const now = live.current;
    if (id !== now.revealId || !streakBurst(now.hit, now.streak)) return;
    const colors = palette || await flagPalette(now.code ? flagUrl(now.code, 80) : null);
    if (live.current.revealId !== id) return;
    fire(colors, x, y);
  };
  useEffect9(() => {
    if (!board || !landed || !result?.correct || !revealId) return;
    const btn = rootRef.current?.querySelector(".mf-choice--correct");
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    burst(revealId, r.left + r.width / 2, r.top + r.height / 2, BOARD_CONFETTI);
  }, [board, landed]);
  useEffect9(() => {
    if (!(mp && revealed && mpPoints != null)) return;
    if (hit) tones.success(true, streak - 1);
    else tones.miss();
  }, [mp && revealed]);
  useLayoutEffect8(() => {
    const panel = panelRef.current;
    if (!board || mp || !panel || !rounds.length) return void 0;
    const measure = () => {
      const bubble = panel.querySelector(".mf-stim__text");
      const host = bubble?.parentElement;
      if (!host || !bubble) return;
      const probe = bubble.cloneNode(false);
      probe.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;width:${bubble.offsetWidth}px;min-height:0`;
      host.append(probe);
      let max = 0;
      for (const r of rounds) {
        probe.textContent = r.text || "";
        probe.lang = r.lang || "";
        max = Math.max(max, probe.offsetHeight);
      }
      probe.remove();
      if (max) panel.style.setProperty("--board-text-h", `${Math.ceil(max)}px`);
    };
    measure();
    document.fonts?.ready.then(measure);
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [board, mp, rounds]);
  const keyRef = useRef9(null);
  useLayoutEffect8(() => {
    keyRef.current = () => {
      if (leaving) return false;
      if (guessing && !isChoice && pin) {
        onGuess();
        return true;
      }
      if (!mp && spPhase === "reveal" && landed) {
        tones.click();
        nextSp();
        return true;
      }
      return false;
    };
  });
  useKeys([" "], keyRef);
  const timed = mp ? party.timed : !!spTimeMs;
  const deadline = mp ? party.deadline : spDeadline;
  const dl = useDeadline(deadline, mp ? offset : 0);
  const mpStartingRound1 = party?.starting;
  useEffect9(() => {
    if (!mp && dl.over && spPhase === "guess") submitSp(null);
  }, [dl.over]);
  const critical = dl.critical && guessing && !pin;
  const ticking = dl.critical && !dl.over && (mp ? gd.state === "guess" : spPhase === "guess");
  useEffect9(() => {
    if (!ticking) return void 0;
    tones.tickStart();
    return () => tones.tickStop();
  }, [ticking]);
  const chipScore = result && !landed ? Math.max(0, score - (result.points || 0)) : score;
  useEffect9(() => {
    if (!landed || !result || !revealId) return void 0;
    const points = result.points || 0;
    const root = rootRef.current;
    if (!points || !root || reducedMotion2()) return void 0;
    bumpChip(chipRef.current);
    const from = root.querySelector(".mf-result.is-landed .mf-result__points");
    if (!from) return void 0;
    const fr = from.getBoundingClientRect();
    const rr = root.getBoundingClientRect();
    const { ghost, flight } = popPoints(root, points, fr.left + fr.width / 2 - rr.left, fr.top + fr.height / 2 - rr.top);
    return () => {
      flight.cancel();
      ghost.remove();
    };
  }, [landed]);
  if (!spec) return null;
  const showResult = !!result && landed;
  let note = null;
  let noteTone = "";
  if (result && location2) {
    const clicked = result.guessCountry && result.guessCountry !== "Unknown" ? result.guessCountry : null;
    if (passedBest) {
      note = t("quizNewBest");
      noteTone = " mf-result__note--best";
    } else if (result.correct) {
      note = spec.target === "country" && streak >= 2 ? withSlot(t("onCountryStreak", { streak: SLOT }), /* @__PURE__ */ jsx9("b", { className: "mf-result__streak", children: streak })) : t("quizCorrect");
    } else if (isChoice) note = result.choice ? t("quizYouPicked", { language: languageName(result.choice, lang) }) : t("quizNoAnswer");
    else if (clicked) {
      const twin = spec.stimulus === "flag" && areFlagTwins(clicked, location2.country);
      note = withSlot(
        t(twin ? "quizTwinFlag" : "quizYouClicked", { country: SLOT }),
        // eslint-disable-next-line @next/next/no-img-element
        /* @__PURE__ */ jsxs9(Fragment9, { children: [
          /* @__PURE__ */ jsx9("span", { className: "mf-result__flag", children: /* @__PURE__ */ jsx9("img", { src: flagUrl(clicked, 80), alt: "", draggable: false }) }),
          name(clicked)
        ] })
      );
    } else if (pin) note = t("quizMissedOcean");
    else note = t("quizNoAnswer");
  }
  const isLang = spec.target === "language";
  const answer = location2 ? isLang ? languageName(location2.lang, lang) : location2.label || name(location2.country) : "";
  const nativeRaw = location2 && isLang ? languageName(location2.lang, location2.lang) : null;
  const native = nativeRaw && nativeRaw.toLocaleLowerCase() !== answer.toLocaleLowerCase() ? nativeRaw : null;
  const nextLabel = roundIdx + 1 >= rounds.length ? t("viewResults") : t("nextRound");
  const showText = !!result && (landed || !board);
  let textNode = null;
  if (location2 && !mpStartingRound1 && result && showText) {
    textNode = board ? /* @__PURE__ */ jsxs9("div", { className: `mf-result mf-result--board is-landed${result.correct ? " mf-result--correct" : ""}`, children: [
      /* @__PURE__ */ jsxs9("div", { className: "mf-result__name", children: [
        /* @__PURE__ */ jsx9("p", { className: "mf-result__answer mf-display", children: answer }),
        native && /* @__PURE__ */ jsx9("p", { className: "mf-result__native", lang: location2.lang, children: native })
      ] }),
      /* @__PURE__ */ jsx9(ResultPoints, { points: result.points, t }),
      !mp && /* @__PURE__ */ jsx9("button", { type: "button", className: "mf-button mf-button--go mf-next", onClick: nextSp, children: nextLabel })
    ] }) : /* @__PURE__ */ jsx9(QuizResult, { answer, native, nativeLang: location2.lang, result, note, noteTone, landed, t });
  } else if (location2 && !mpStartingRound1) {
    textNode = /* @__PURE__ */ jsx9("p", { className: "mf-panel__prompt", children: spec.id === "countries" && location2 ? t("quizCountriesFind", { country: name(location2.country) }) : t(`quiz${spec.id[0].toUpperCase()}${spec.id.slice(1)}Prompt`) });
  }
  let actionKey = "none";
  let actionNode = null;
  if (location2 && !mpStartingRound1) {
    if (isChoice && location2.choices) {
      actionKey = `choices:${roundKey}`;
      actionNode = /* @__PURE__ */ jsx9(
        ChoiceButtons,
        {
          choices: location2.choices,
          correct: location2.lang,
          picked: myChoice,
          revealed,
          disabled: !guessing,
          labelFor: (id) => languageName(id, lang),
          onPick: onChoice
        }
      );
    } else if (showResult && !mp) {
      actionKey = `next:${roundKey}`;
      actionNode = /* @__PURE__ */ jsx9("button", { type: "button", className: "mf-button mf-button--go mf-next", onClick: nextSp, children: nextLabel });
    } else if (mp && final && (gd.state === "guess" || !showResult)) {
      actionKey = `waiting:${roundKey}`;
      actionNode = /* @__PURE__ */ jsxs9(Fragment9, { children: [
        /* @__PURE__ */ jsx9("p", { className: "mf-panel__waiting", children: t("waiting") }),
        gd.state === "guess" && mpIn.renderWaiting?.()
      ] });
    } else if (mp ? gd.state === "guess" : spPhase === "guess") {
      actionKey = `guess:${roundKey}`;
      actionNode = /* @__PURE__ */ jsxs9("div", { className: "mf-actions", children: [
        hintable && // Always mounted (greyed once used), so the row never reflows.
        /* @__PURE__ */ jsx9("button", { type: "button", className: "mf-button mf-hint", disabled: !guessing || usedHint || dl.over, onClick: onHint, children: t("hint") }),
        /* @__PURE__ */ jsx9(
          "button",
          {
            type: "button",
            className: `mf-button mf-button--go mf-guess${pin && guessing ? " mf-guess--ready" : ""}`,
            disabled: !pin || !guessing || dl.over,
            onClick: onGuess,
            "data-no-click-sfx": !mp || void 0,
            children: t("guess")
          }
        )
      ] });
    }
  }
  const restart = () => {
    if (leaving) return;
    if (onPlayAgain) onPlayAgain(startSp);
    else startSp();
  };
  return /* @__PURE__ */ jsxs9("div", { style: enterStyle, ref: rootRef, className: `mf-quiz mf-quiz--${spec.input}${board ? " mf-quiz--board" : ""}${mp ? " mf-quiz--mp" : ""}${leaving ? " mf-quiz--leaving" : ""}`, children: [
    board && /* @__PURE__ */ jsxs9("div", { className: "mf-space mf-space--board", "aria-hidden": true, children: [
      /* @__PURE__ */ jsx9("div", { className: "mf-stars mf-stars--far" }),
      /* @__PURE__ */ jsx9("div", { className: "mf-stars mf-stars--mid" }),
      /* @__PURE__ */ jsx9("div", { className: "mf-stars mf-stars--near" })
    ] }),
    !board && /* @__PURE__ */ jsx9(
      QuizGlobe,
      {
        partyRunId: gd?.runId,
        countriesUrl,
        countries,
        flagUrl,
        pinRenderer,
        workerUrl,
        basemap: props.basemap,
        bordersUrl: props.bordersUrl,
        idle: false,
        region: mp ? gd.region || "all" : region,
        docked: compact,
        leaving,
        pin: spec.input === "map" ? pin : null,
        reveal,
        roundKey: resetKey,
        insets,
        interactive: guessing && !isChoice && !leaving && !dl.over,
        aim: spec.target === "point",
        onPick,
        onLanded: (id) => setLandedId(String(id)),
        onPlanted: ({ id, x, y }) => burst(String(id), x, y),
        hint: revealed ? null : hintRing,
        marks: party ? partyGuessMarks(mpIn, party, t) : void 0,
        marksOverview: false
      }
    ),
    /* @__PURE__ */ jsx9("canvas", { ref: canvasRef, className: "mf-confetti", "aria-hidden": true }),
    total > 0 && !mpEnded && !board && /* @__PURE__ */ jsx9("div", { className: "mf-quiz__chip", children: /* @__PURE__ */ jsx9(
      QuizChip,
      {
        t,
        round: roundNumber,
        total,
        points: chipScore,
        deadline,
        offset: mp ? offset : 0,
        timed,
        critical,
        chipRef
      }
    ) }),
    /* @__PURE__ */ jsxs9("section", { ref: panelRef, "data-blocks-map": "", className: `mf-plate mf-card mf-panel${collecting ? " mf-panel--collect" : ""}${(!mp && spPhase === "done" || mpStartingRound1 || mpEnded) ? " mf-card--gone" : ""}`, children: [
      board && total > 0 && !mpEnded && /* @__PURE__ */ jsxs9("div", { className: "mf-find__chips mf-panel__chips", children: [
        /* @__PURE__ */ jsxs9("span", { className: "mf-tag mf-num", children: [
          roundNumber,
          " / ",
          total
        ] }),
        timed && /* @__PURE__ */ jsx9("span", { className: `mf-tag mf-num${critical ? " mf-tag--critical" : ""}`, children: deadline ? /* @__PURE__ */ jsx9(Clock, { deadline, offset: mp ? offset : 0 }) : "0s" }),
        /* @__PURE__ */ jsxs9("span", { ref: chipRef, className: "mf-tag mf-num", children: [
          /* @__PURE__ */ jsx9(CountUp, { value: chipScore }),
          " ",
          t("points")
        ] })
      ] }),
      !mp && total > 0 && !board && /* @__PURE__ */ jsx9(QuizRail, { rows: history.slice(0, roundIdx), total, flagUrl }),
      /* @__PURE__ */ jsx9("div", { className: "mf-panel__stim", children: /* @__PURE__ */ jsx9(Swap, { id: `stim:${roundKey}`, ms: 500, children: location2 && !mpStartingRound1 ? /* @__PURE__ */ jsx9(ModeStimulus, { location: location2, t, flagUrl, shapes, revealed, waveKey: showResult && result.correct ? 1 : 0 }) : null }) }),
      /* @__PURE__ */ jsx9("div", { className: "mf-panel__text", children: /* @__PURE__ */ jsx9(Swap, { id: showText ? `result:${roundKey}` : `prompt:${roundKey}`, children: textNode }) }),
      /* @__PURE__ */ jsx9("div", { className: "mf-panel__action", children: /* @__PURE__ */ jsx9(Swap, { id: actionKey, children: actionNode }) }),
      mp && gd.state === "guess" && mpIn.renderLivePlayers?.(),
      mp && gd.state === "guess" && mpIn.renderControls?.(),
      mp && gd.teamGame && mpIn.renderTeamBar?.(),
      mp && showResult && !mpEnded && mpIn.renderPlayers && /* @__PURE__ */ jsx9("div", { className: "mf-panel__players", children: mpIn.renderPlayers() })
    ] }),
    mpStartingRound1 && partyCountdown(mpIn, party, t),
    !mp && spPhase === "done" && /* @__PURE__ */ jsx9(
      QuizSummary,
      {
        renderResults: props.renderResults,
        history,
        total: score,
        best: Math.max(best, score),
        t,
        onPlayAgain: restart,
        onExit,
        tag: (row) => /* @__PURE__ */ jsx9(QuizRoundTag, { round: row, flagUrl, shapes, countryName: name, lang })
      }
    ),
    mpEnded && mpIn.renderEnd?.()
  ] });
}
export {
  CAPITALS,
  CAPITAL_RUN,
  CRITICAL_MS,
  ChoiceButtons,
  Clock,
  ClothFlag,
  DEFAULT_MODE,
  DOCK_QUERY,
  GlobeEngine_default as GlobeEngine,
  HINT_PULSE_MS,
  HINT_SETTLE_MS,
  LABEL_SOURCE,
  Linger,
  MAX_SCORE,
  MAX_TRIES,
  MICRO_STATES,
  MODES,
  MetricsCache,
  ModeStimulus,
  NO_INSETS,
  NO_TIMER_SECONDS,
  Outline,
  PERFECT_WITHIN_KM,
  QUIZ_COUNTRIES,
  QUIZ_COUNTRY_BY_CODE,
  QUIZ_EXIT_MS,
  QUIZ_LANGUAGES,
  QUIZ_LANGUAGE_BY_ID,
  QuizCapitals,
  QuizChip,
  QuizFind,
  QuizGame,
  QuizGlobe,
  QuizRace,
  QuizRail,
  QuizRoundTag,
  QuizSummary,
  REGIONS,
  REGION_VIEW,
  RING_LAYER,
  RING_SOURCE,
  ResultPoints,
  SATELLITE_STYLE,
  Swap,
  TONES,
  TRY_POINTS,
  UN_MEMBERS,
  WORLD_SIZE_KM,
  areFlagTwins,
  buildCountryIndex,
  bumpChip,
  capitalTier,
  choicePoint,
  choicePoints,
  choiceState,
  clockSeconds,
  clusterBounds,
  clusterShare,
  countUpValue,
  createConfetti,
  createCountryData,
  createIdSet,
  deadlineState,
  defaultCountryName,
  haversineKm as distanceKm,
  dockedInsets,
  easeInOutCubic,
  easeOutCubic,
  easeOutQuart,
  effectiveTimePerRound,
  flagPalette,
  formatMs,
  generateRounds,
  getMode,
  greatCircle,
  guessRate,
  haversineKm,
  hintCircle,
  hintPulse,
  insetsChanged,
  isHit,
  isQuizMode,
  isRegion,
  isSelectableMode,
  isSubmitted,
  languageName,
  latScale,
  loadCountryData,
  loadShapes,
  lookupCountry,
  metricsKey,
  mpCorrect,
  mpStreak,
  nextDigitMs,
  outlinePath,
  pickLanguageChoices,
  pitchForZoom,
  pointInCountry,
  pointsForDistance,
  polygonsOf,
  polygonsStyle,
  poolSize,
  popPoints,
  preloadRound,
  primaryCluster,
  raceRounds,
  boardRounds,
  railState,
  revealFlightMs,
  ringCardinals,
  ringKm,
  ringLine,
  roundRow,
  scoreFor,
  scoreGuess,
  scoreGuessDetailed,
  seededRng,
  sideInsets,
  simplifyRing,
  sphericalCenter,
  streakBurst,
  styleFor,
  tierOfAttempt,
  tierOfResult,
  tierOfRow,
  topInsets,
  totalArea,
  trailingHits,
  useCountUp,
  usePresence,
  useTones,
  usesPanorama
};
