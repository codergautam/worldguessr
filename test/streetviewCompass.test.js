import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../components/streetview/customStreetView.js', import.meta.url), 'utf8');
const engineSource = source.slice(0, source.indexOf('const CustomStreetView'))
  .replace(/^import .*;\r?$/gm, '')
  + '\n;globalThis.__createEngine = createEngine;';

function webglStub() {
  return {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    UNPACK_ALIGNMENT: 0x0cf5,
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    createProgram: () => ({}),
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    detachShader() {},
    deleteShader() {},
    useProgram() {},
    getUniformLocation: () => ({}),
    getAttribLocation: () => 0,
    enableVertexAttribArray() {},
    uniform1i() {},
    uniform1f() {},
    disable() {},
    clearColor() {},
    pixelStorei() {},
    getExtension: () => null,
    viewport() {},
    deleteBuffer() {},
    deleteProgram() {},
  };
}

function createHarness() {
  const rafCallbacks = new Map();
  const windowListeners = {};
  const canvasListeners = {};
  let nextRafId = 0;
  let now = 0;
  const gl = webglStub();
  const classes = new Set();
  const canvas = {
    clientWidth: 800,
    clientHeight: 450,
    width: 0,
    height: 0,
    isConnected: true,
    getContext: () => gl,
    addEventListener: (name, listener) => { canvasListeners[name] = listener; },
    removeEventListener: (name) => { delete canvasListeners[name]; },
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        if (force) classes.add(name);
        else classes.delete(name);
      },
    },
  };
  const windowStub = {
    innerWidth: 800,
    innerHeight: 450,
    devicePixelRatio: 1,
    addEventListener: (name, listener) => { windowListeners[name] = listener; },
    removeEventListener: (name) => { delete windowListeners[name]; },
  };
  const context = vm.createContext({
    Loader: class {},
    window: windowStub,
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    requestAnimationFrame: (callback) => {
      const id = ++nextRafId;
      rafCallbacks.set(id, callback);
      return id;
    },
    cancelAnimationFrame: (id) => rafCallbacks.delete(id),
    setTimeout,
    clearTimeout,
    console,
  });
  vm.runInContext(engineSource, context);
  const engine = context.__createEngine(
    canvas,
    () => {},
    () => false,
    null,
    null,
    () => {},
    'google',
    () => false,
  );

  function step(frames = 1) {
    for (let i = 0; i < frames; i++) {
      now += 1000 / 60;
      const callbacks = [...rafCallbacks.values()];
      rafCallbacks.clear();
      for (const callback of callbacks) callback(now);
    }
  }
  const keyDown = (key) => windowListeners.keydown({ key, target: null, preventDefault() {} });
  const keyUp = (key) => windowListeners.keyup({ key });
  function poseCamera() {
    keyDown('ArrowRight');
    keyDown('ArrowDown');
    step(20);
    keyUp('ArrowRight');
    keyUp('ArrowDown');
    step(1);
    return engine.getNavFrame();
  }
  step(1);
  return { engine, step, poseCamera };
}

function compassClickHarness() {
  const start = source.indexOf('  const compassClickAtRef = useRef(-Infinity);');
  const end = source.indexOf('\n\n  useEffect(() => {', start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const calls = [];
  let now = 10000;
  const context = vm.createContext({
    useRef: (initial) => ({ current: initial }),
    engineRef: {
      current: {
        faceNorth: () => calls.push('north'),
        faceNorthDown: () => calls.push('down'),
      },
    },
    Date: { now: () => now },
  });
  vm.runInContext(
    source.slice(start, end) + '\n;globalThis.__clickCompassFace = clickCompassFace;',
    context,
  );
  return {
    click: context.__clickCompassFace,
    calls,
    advance: (ms) => { now += ms; },
  };
}

describe('street view compass click behavior', () => {
  it('keeps clicks more than 400ms apart as independent north resets', () => {
    const harness = compassClickHarness();
    harness.click({ detail: 0 });
    harness.advance(450);
    harness.click({ detail: 0 });
    expect(harness.calls).toEqual(['north', 'north']);
  });

  it('treats a rapid second click as the north-and-down action', () => {
    const harness = compassClickHarness();
    harness.click({ detail: 0 });
    harness.advance(150);
    harness.click({ detail: 0 });
    expect(harness.calls).toEqual(['north', 'down']);
  });

  it('honors the browser double-click detail even after a longer gap', () => {
    const harness = compassClickHarness();
    harness.click({ detail: 1 });
    harness.advance(1000);
    harness.click({ detail: 2 });
    expect(harness.calls).toEqual(['north', 'down']);
  });
});

describe('the mobile street view embed', () => {
  it('ships the regenerated compass north-and-down action', () => {
    const page = readFileSync(new URL('../mobile/src/generated/svEmbedHtml.ts', import.meta.url), 'utf8');
    expect(page).toContain('faceNorthDown');
    expect(page).toContain('double-click to look down at the road');
  });
});

describe('street view compass camera easing', () => {
  it('resetting north leaves the current pitch unchanged', () => {
    const harness = createHarness();
    const posed = harness.poseCamera();
    expect(Math.abs(posed.yaw)).toBeGreaterThan(0.2);
    expect(posed.pitch).toBeLessThan(-0.2);

    harness.engine.faceNorth();
    harness.step(90);
    const settled = harness.engine.getNavFrame();
    expect(settled.yaw).toBeCloseTo(0, 3);
    expect(settled.pitch).toBeCloseTo(posed.pitch, 8);
    harness.engine.destroy();
  });

  it('the double-click action eases north and down to the road', () => {
    const harness = createHarness();
    const posed = harness.poseCamera();
    expect(posed.pitch).toBeGreaterThan(-1.535);

    harness.engine.faceNorthDown();
    harness.step(120);
    const settled = harness.engine.getNavFrame();
    expect(settled.yaw).toBeCloseTo(0, 3);
    expect(settled.pitch).toBeCloseTo(-1.535, 5);
    harness.engine.destroy();
  });
});
