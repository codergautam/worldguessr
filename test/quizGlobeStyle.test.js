// lib/quizGlobe/style.js against MapLibre's own evaluation: the same layer
// specs go through MapLibre's StyleLayer (its TypeScript source, as shipped in
// the maplibre-gl package) and through LayerStyle/FeatureValues, and every
// evaluated paint value, transition step, filter result and per-feature value
// must agree.
import { describe, expect, test, vi } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";

// The style spec is a dependency of maplibre-gl only; resolve it from there for
// style.js and for MapLibre's source alike.
vi.mock("@maplibre/maplibre-gl-style-spec", async () => {
  const { createRequire: cr } = await import("module");
  const p = await import("path");
  const f = await import("fs");
  const req = cr(import.meta.url);
  const dir = f.realpathSync(p.dirname(req.resolve("maplibre-gl/package.json")));
  return import(p.join(dir, "../@maplibre/maplibre-gl-style-spec/dist/index.mjs"));
});

// MapLibre's StyleLayer from its TypeScript source, bundled with esbuild (the
// copy embed/build.mjs uses). Its classes declare fields without initializers
// after super(), so they need TypeScript's useDefineForClassFields: false, which
// the test runner's own transform does not apply to node_modules.
const require = createRequire(import.meta.url);
const mlDir = fs.realpathSync(path.dirname(require.resolve("maplibre-gl/package.json")));
const esbuild = createRequire(path.resolve("embed/build.mjs"))("esbuild");
const bundle = await esbuild.build({
  stdin: {
    contents: 'export { createStyleLayer } from "./src/style/create_style_layer.ts"; export { EvaluationParameters } from "./src/style/evaluation_parameters.ts"; export { ZoomHistory } from "./src/style/zoom_history.ts";',
    resolveDir: mlDir,
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "neutral",
  mainFields: ["module", "main"],
  loader: { ".glsl": "text" },
  tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
  logLevel: "error",
});
const refFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "qg-style-")), "maplibre-style.mjs");
fs.writeFileSync(refFile, bundle.outputFiles[0].text);
const { createStyleLayer, EvaluationParameters, ZoomHistory } = await import(pathToFileURL(refFile).href);
const { LayerStyle, FeatureValues } = await import("../lib/quizGlobe/style.js");

const STYLE_TRANSITION = { duration: 300, delay: 0 };

// Drives a MapLibre StyleLayer the way Map._render and Style.update do.
class Reference {
  constructor(spec) {
    this.layer = createStyleLayer(spec, {});
    this.history = new ZoomHistory();
    this.pending = false;
  }

  set(name, value) {
    if (name.endsWith("-transition")) this.layer.setPaintProperty(name, value);
    else {
      this.layer.setPaintProperty(name, value);
      this.pending = true;
    }
  }

  frame(zoom, now) {
    if (this.pending) {
      this.layer.updateTransitions({ now, transition: STYLE_TRANSITION });
      this.pending = false;
    }
    this.history.update(zoom, now);
    this.layer.recalculate(new EvaluationParameters(zoom, { now, transition: STYLE_TRANSITION, zoomHistory: this.history }), []);
  }

  value(name, feature, state) {
    return this.layer.paint.get(name).evaluate ? this.layer.paint.get(name).evaluate(feature, state || {}) : this.layer.paint.get(name);
  }
}

class Mine {
  constructor(spec, source) {
    this.style = new LayerStyle(spec);
    this.values = source ? new FeatureValues(this.style, source) : null;
  }

  set(name, value) {
    this.style.setPaintProperty(name, value);
  }

  frame(zoom, now) {
    this.style.update(zoom, now, STYLE_TRANSITION);
    this.values?.sync();
  }
}

const straight = (c) => (c.a === 0 ? [0, 0, 0, 0] : [c.r / c.a, c.g / c.a, c.b / c.a, c.a]);

function expectValue(mine, ref, label) {
  if (ref && typeof ref === "object" && "r" in ref) {
    expect(mine, label).toHaveLength(4);
    straight(ref).forEach((v, i) => expect(mine[i], `${label}[${i}]`).toBeCloseTo(v, 6));
  } else if (Array.isArray(ref)) {
    expect(mine, label).toEqual(ref);
  } else if (typeof ref === "number") {
    expect(mine, label).toBeCloseTo(ref, 9);
  } else {
    expect(mine, label).toEqual(ref);
  }
}

function compareUniform(mine, ref, names, label) {
  const paint = mine.style.uniformPaint();
  for (const name of names) {
    const r = ref.layer.paint.get(name);
    const refValue = r && typeof r.constantOr === "function" ? r.constantOr(undefined) : r;
    expectValue(paint[name], refValue, `${label} ${name}`);
  }
}

function fakeSource(features) {
  const states = new Map();
  return {
    version: 1,
    features: () => features,
    stateOf: (id) => states.get(String(id)) || {},
    setState(id, s) {
      states.set(String(id), { ...(states.get(String(id)) || {}), ...s });
    },
  };
}

const PALETTE = {
  sea: "rgba(30, 90, 140, 0.35)", picked: "rgba(250, 204, 21, 0.55)", "done-first": "rgba(34, 197, 94, 0.5)",
  "done-few": "rgba(234, 179, 8, 0.5)", "done-missed": "rgba(239, 68, 68, 0.5)", "land-muted": "rgba(0, 0, 0, 0.25)",
  hover: "rgba(255, 255, 255, 0.28)", land: "rgba(255, 255, 255, 0)", border: "rgba(255, 255, 255, 0.85)",
};

// The kit's land fill (landExpr in @mapfinder/quiz-kit).
const landExpr = (p) => [
  "case",
  ["==", ["get", "sea"], true], p.sea,
  ["boolean", ["feature-state", "picked"], false], p.picked,
  ["==", ["feature-state", "done"], "first"], p["done-first"],
  ["==", ["feature-state", "done"], "few"], p["done-few"],
  ["==", ["feature-state", "done"], "missed"], p["done-missed"],
  ["boolean", ["feature-state", "muted"], false], p["land-muted"],
  ["boolean", ["feature-state", "hover"], false],
  ["interpolate", ["linear"], ["number", ["feature-state", "flare"], 0], 0, ["to-color", p.hover], 1, ["to-color", p.land]],
  p.land,
];

const FEATURES = ["FR", "DE", "ES", "IT", "PL", null, "SEA1", "CA"].map((code, index) => ({
  index,
  id: code,
  type: 3,
  properties: { code, sea: code === "SEA1" || code === null ? true : undefined, name: "n" + index },
  geometry: null,
}));

const STATES = [
  {},
  { hover: true },
  { hover: true, flare: 0.3 },
  { hover: true, flare: 1 },
  { picked: true },
  { done: "first" },
  { done: "few", hover: true },
  { done: "missed" },
  { muted: true },
  { muted: false, hover: false },
];

describe("zoom-dependent and constant paint", () => {
  const specs = [
    { id: "b", type: "line", source: "s", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": PALETTE.border, "line-width": ["interpolate", ["linear"], ["zoom"], 2, 1.3, 6, 2.6] } },
    { id: "c", type: "line", source: "s", paint: { "line-color": "#abcdef", "line-opacity": 0.5, "line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.4, 5, 1.1] } },
    { id: "s", type: "line", source: "s", paint: { "line-width": ["step", ["zoom"], 1, 3, 2, 5, 4], "line-blur": ["interpolate", ["exponential", 1.7], ["zoom"], 0, 0, 8, 3] } },
    { id: "a", type: "fill", source: "s", paint: { "fill-color": "hsl(200, 50%, 40%)", "fill-opacity": ["interpolate", ["cubic-bezier", 0.4, 0, 0.6, 1], ["zoom"], 1, 0, 4, 1] } },
    { id: "r", type: "raster", source: "sat", paint: { "raster-fade-duration": 100, "raster-opacity": ["interpolate", ["linear"], ["zoom"], 0, 0.5, 10, 1] } },
  ];
  for (const spec of specs) {
    test(`${spec.id} (${spec.type}) at a sweep of zooms`, () => {
      const ref = new Reference(spec);
      const mine = new Mine(spec);
      const names = Object.keys(mine.style._paintSpecs).filter((n) => !/pattern|dasharray|gradient/.test(n));
      for (const zoom of [0, 0.5, 1, 1.37, 2, 2.5, 3, 3.99, 4, 5.5, 6, 7.25, 10, 14]) {
        ref.frame(zoom, 1000);
        mine.frame(zoom, 1000);
        compareUniform(mine, ref, names, `z${zoom}`);
      }
    });
  }

  test("an unset fill-outline-color follows fill-color", () => {
    const spec = { id: "o", type: "fill", source: "s", paint: { "fill-color": "rgba(10, 20, 30, 0.5)" } };
    const ref = new Reference(spec);
    const mine = new Mine(spec);
    ref.frame(3, 0);
    mine.frame(3, 0);
    compareUniform(mine, ref, ["fill-outline-color", "fill-color"], "outline");
  });

  test("layout values", () => {
    const spec = { id: "b", type: "line", source: "s", layout: { "line-join": "round", "line-cap": "round", visibility: "none" } };
    const mine = new Mine(spec);
    mine.frame(2, 0);
    expect(mine.style.uniformLayout()).toMatchObject({ "line-join": "round", "line-cap": "round", visibility: "none" });
    expect(mine.style.isHidden(2)).toBe(true);
    mine.style.setLayoutProperty("visibility", "visible");
    expect(mine.style.isHidden(2)).toBe(false);
  });

  test("minzoom and maxzoom hide the layer as MapLibre does", () => {
    const spec = { id: "z", type: "fill", source: "s", minzoom: 2.5, maxzoom: 6 };
    const ref = createStyleLayer(spec, {});
    const mine = new LayerStyle(spec);
    for (const zoom of [0, 2.4, 2.5, 3, 5.99, 6, 8]) expect(mine.isHidden(zoom), `z${zoom}`).toBe(ref.isHidden(zoom));
  });
});

describe("transitions", () => {
  const timeline = (ref, mine, names, times, zoom = 2) => {
    for (const t of times) {
      ref.frame(zoom, t);
      mine.frame(zoom, t);
      compareUniform(mine, ref, names, `t${t}`);
      expect(mine.style.hasTransition(), `t${t} running`).toBe(ref.layer.hasTransition());
    }
  };

  test("explicit duration (the kit's quiz-answer fade)", () => {
    const spec = { id: "a", type: "fill", source: "s", paint: { "fill-color": "#22c55e", "fill-opacity": 0, "fill-opacity-transition": { duration: 700, delay: 0 } } };
    const ref = new Reference(spec);
    const mine = new Mine(spec);
    timeline(ref, mine, ["fill-opacity"], [0, 16]);
    ref.set("fill-opacity", 1);
    mine.set("fill-opacity", 1);
    timeline(ref, mine, ["fill-opacity"], [100, 116, 200, 350, 449.9, 450, 650, 799, 800, 801, 900]);
  });

  test("the style's default 300 ms, a delay, and a retarget mid-way", () => {
    const spec = { id: "l", type: "line", source: "s", paint: { "line-color": "#ff0000", "line-opacity": 0.2 } };
    const ref = new Reference(spec);
    const mine = new Mine(spec);
    timeline(ref, mine, ["line-color", "line-opacity"], [0]);
    for (const m of [ref, mine]) {
      m.set("line-color", "rgba(0, 0, 255, 0.5)");
      m.set("line-opacity", 0.9);
    }
    timeline(ref, mine, ["line-color", "line-opacity"], [10, 60, 160, 200]);
    for (const m of [ref, mine]) {
      m.set("line-opacity-transition", { duration: 500, delay: 100 });
      m.set("line-opacity", 0);
    }
    timeline(ref, mine, ["line-color", "line-opacity"], [210, 250, 309, 310, 311, 400, 500, 700, 809, 810, 811, 1000]);
  });

  test("zero duration is instant (the kit's flare layer opacity)", () => {
    const spec = { id: "f", type: "fill", source: "s", paint: { "fill-layer-opacity": 0, "fill-layer-opacity-transition": { duration: 0, delay: 0 }, "fill-opacity": 0, "fill-opacity-transition": { duration: 0, delay: 0 } } };
    const ref = new Reference(spec);
    const mine = new Mine(spec);
    timeline(ref, mine, ["fill-layer-opacity", "fill-opacity"], [0]);
    let t = 16;
    for (const v of [1, 0.2, 0.5, 0.75, 0]) {
      for (const m of [ref, mine]) {
        m.set("fill-layer-opacity", v > 0 ? 1 : 0);
        m.set("fill-opacity", v);
      }
      timeline(ref, mine, ["fill-layer-opacity", "fill-opacity"], [t]);
      t += 16;
    }
  });

  test("zoom changes during a transition", () => {
    const spec = { id: "z", type: "line", source: "s", paint: { "line-width": ["interpolate", ["linear"], ["zoom"], 1, 1, 5, 5], "line-width-transition": { duration: 400, delay: 0 } } };
    const ref = new Reference(spec);
    const mine = new Mine(spec);
    ref.frame(1, 0);
    mine.frame(1, 0);
    for (const m of [ref, mine]) m.set("line-width", ["interpolate", ["linear"], ["zoom"], 1, 3, 5, 9]);
    for (const [zoom, t] of [[1, 20], [1.5, 100], [2.2, 180], [3, 300], [4, 420], [4, 500]]) {
      ref.frame(zoom, t);
      mine.frame(zoom, t);
      compareUniform(mine, ref, ["line-width"], `z${zoom} t${t}`);
    }
  });

  test("a constant to data-driven change snaps, data-driven to constant holds the prior until it ends", () => {
    const spec = { id: "d", type: "fill", source: "s", paint: { "fill-opacity": 0.3, "fill-opacity-transition": { duration: 300, delay: 0 } } };
    const ref = new Reference(spec);
    const source = fakeSource(FEATURES);
    const mine = new Mine(spec, source);
    ref.frame(2, 0);
    mine.frame(2, 0);
    const dd = ["coalesce", ["feature-state", "flare"], 0.6];
    for (const m of [ref, mine]) m.set("fill-opacity", dd);
    ref.frame(2, 50);
    mine.frame(2, 50);
    expect(ref.layer.paint.get("fill-opacity").isConstant()).toBe(false);
    expect([...mine.values.dataDriven]).toEqual(["fill-opacity"]);
    for (const m of [ref, mine]) m.set("fill-opacity", 0.9);
    for (const t of [60, 200, 361, 362]) {
      ref.frame(2, t);
      mine.frame(2, t);
      const r = ref.layer.paint.get("fill-opacity");
      expect(mine.values.dataDriven.has("fill-opacity"), `t${t}`).toBe(!r.isConstant());
      if (r.isConstant()) expect(mine.style.uniformPaint()["fill-opacity"]).toBeCloseTo(r.constantOr(0), 9);
    }
  });
});

describe("data-driven values and feature state", () => {
  const compareFeatures = (ref, mine, source, label) => {
    const fv = mine.values;
    expect(fv.dataDriven.size, label).toBeGreaterThan(0);
    for (const f of source.features()) {
      const state = source.stateOf(f.id);
      for (const name of fv.dataDriven) {
        const r = ref.value(name, f, state);
        const arr = fv.values[name];
        if (r && typeof r === "object" && "r" in r) {
          straight(r).forEach((v, k) => expect(arr[4 * f.index + k], `${label} ${name} #${f.index}[${k}]`).toBeCloseTo(v, 6));
        } else {
          expect(arr[f.index], `${label} ${name} #${f.index}`).toBeCloseTo(r, 6);
        }
      }
    }
  };

  test("the kit's land fill over every state combination", () => {
    const spec = { id: "quiz-land", type: "fill", source: "countries", paint: { "fill-color": landExpr(PALETTE) } };
    const source = fakeSource(FEATURES);
    const ref = new Reference(spec);
    const mine = new Mine(spec, source);
    ref.frame(2, 0);
    mine.frame(2, 0);
    compareFeatures(ref, mine, source, "initial");
    for (const [k, state] of STATES.entries()) {
      for (const f of FEATURES) if (f.id) source.setState(f.id, state);
      mine.values.stateChanged(FEATURES.map((f) => f.index));
      mine.values.sync();
      compareFeatures(ref, mine, source, `state${k}`);
    }
  });

  test("the stock and handoff flare layers, and the borders' muted opacity", () => {
    const specs = [
      { id: "quiz-flare", type: "fill", source: "countries", paint: { "fill-layer-opacity": 0, "fill-color": ["to-color", ["coalesce", ["feature-state", "flareColor"], "rgba(0,0,0,0)"]], "fill-opacity": ["coalesce", ["feature-state", "flare"], 0] } },
      { id: "quiz-flare2", type: "fill", source: "countries", paint: { "fill-color": ["let", "c", ["to-rgba", ["to-color", ["coalesce", ["feature-state", "flareColor"], "rgba(0,0,0,0)"]]], ["rgba", ["at", 0, ["var", "c"]], ["at", 1, ["var", "c"]], ["at", 2, ["var", "c"]], ["*", ["at", 3, ["var", "c"]], ["coalesce", ["feature-state", "flareScale"], 1]]]], "fill-opacity": 0 } },
      { id: "quiz-borders", type: "line", source: "countries", filter: ["!=", ["get", "sea"], true], paint: { "line-color": PALETTE.border, "line-opacity": ["case", ["boolean", ["feature-state", "muted"], false], 0.46, 1] } },
      { id: "quiz-micro", type: "fill", source: "micro", paint: { "fill-color": ["coalesce", ["get", "color"], "rgba(255, 255, 255, 0.45)"] } },
    ];
    for (const spec of specs) {
      const source = fakeSource(FEATURES.map((f, i) => ({ ...f, properties: { ...f.properties, color: i % 3 === 0 ? "#123456" : undefined } })));
      const ref = new Reference(spec);
      const mine = new Mine(spec, source);
      ref.frame(3, 0);
      mine.frame(3, 0);
      compareFeatures(ref, mine, source, spec.id);
      const flashes = [{ flare: 0.4, flareColor: "#ef4444" }, { flare: 1, flareColor: "rgba(34,197,94,0.8)", flareScale: 0.5 }, { muted: true }, { flare: 0, flareColor: "rgba(0,0,0,0)", flareScale: 1 }];
      for (const [k, s] of flashes.entries()) {
        source.setState("DE", s);
        source.setState("CA", s);
        mine.values.stateChanged([1, 7]);
        mine.values.sync();
        compareFeatures(ref, mine, source, `${spec.id} flash${k}`);
      }
    }
  });

  test("filter mask matches MapLibre's feature filter", () => {
    const filters = [
      ["!=", ["get", "sea"], true],
      ["all", ["!=", ["get", "sea"], true], ["!=", ["get", "code"], "FR"]],
      ["==", "$type", "Polygon"],
      ["in", "code", "FR", "DE"],
      ["all", [">=", ["zoom"], 3], ["has", "code"]],
    ];
    for (const filter of filters) {
      const spec = { id: "f", type: "line", source: "s", filter };
      const source = fakeSource(FEATURES);
      const ref = createStyleLayer(spec, {});
      for (const zoom of [2, 3.5]) {
        const mine = new Mine(spec, source);
        mine.frame(zoom, 0);
        for (const f of FEATURES) {
          const z = Math.floor(zoom);
          expect(mine.values.mask[f.index], `${JSON.stringify(filter)} z${zoom} #${f.index}`).toBe(ref._featureFilter.filter(new EvaluationParameters(z), f) ? 1 : 0);
        }
      }
    }
  });

  test("a feature-state change evaluates only the features it names, and only state-dependent properties", () => {
    const spec = { id: "quiz-land", type: "fill", source: "countries", paint: { "fill-color": landExpr(PALETTE), "fill-opacity": ["case", ["has", "name"], 1, 0.5] } };
    const many = Array.from({ length: 5000 }, (_, index) => ({ index, id: "C" + index, type: 3, properties: { name: "x" }, geometry: null }));
    const source = fakeSource(many);
    const mine = new Mine(spec, source);
    mine.frame(2, 0);
    const fv = mine.values;
    let calls = 0;
    for (const expression of new Set(fv._active.map((a) => a.expression))) {
      const a = { expression };
      const orig = a.expression.evaluate.bind(a.expression);
      a.expression.evaluate = (...args) => {
        calls++;
        return orig(...args);
      };
    }
    fv.take();
    const v0 = fv.version;
    source.setState("C42", { hover: true });
    fv.stateChanged([42]);
    expect(calls).toBe(0);
    // Several changes to one feature before the frame cost one evaluation.
    source.setState("C42", { flare: 0.5 });
    fv.stateChanged([42]);
    fv.sync();
    expect(calls).toBe(1);
    expect(fv.version).toBe(v0 + 1);
    expect(fv.take()).toEqual([42, 43]);
    // A per-frame flash on three countries: three evaluations a frame.
    calls = 0;
    for (let frame = 1; frame <= 60; frame++) {
      for (const i of [7, 1200, 4999]) {
        source.setState("C" + i, { hover: true, flare: frame / 60 });
      }
      fv.stateChanged([7, 1200, 4999]);
      mine.frame(2, frame * 16);
    }
    expect(calls).toBe(180);
    expect(fv.take()).toEqual([7, 5000]);
    // A state change that leaves every value as it was keeps the version.
    const v1 = fv.version;
    source.setState("C42", { unrelated: 1 });
    fv.stateChanged([42]);
    fv.sync();
    expect(fv.version).toBe(v1);
    expect(fv.take()).toBeNull();
  });

  test("a constant paint change animates without touching per-feature values", () => {
    const spec = { id: "quiz-flare", type: "fill", source: "countries", paint: { "fill-color": ["to-color", ["coalesce", ["feature-state", "flareColor"], "rgba(0,0,0,0)"]], "fill-opacity": 0, "fill-opacity-transition": { duration: 0, delay: 0 } } };
    const source = fakeSource(FEATURES);
    const mine = new Mine(spec, source);
    mine.frame(2, 0);
    mine.values.take();
    const v0 = mine.values.version;
    for (let f = 1; f < 30; f++) {
      mine.set("fill-opacity", f / 30);
      mine.frame(2, f * 16);
      expect(mine.style.uniformPaint()["fill-opacity"]).toBeCloseTo(f / 30, 9);
    }
    expect(mine.values.version).toBe(v0);
    expect(mine.values.take()).toBeNull();
  });
});
