// Page init script (runs before any page script). Reads window.__qgCfg:
//   clock: "virtual" | "real"
//     virtual: performance.now, Date.now, requestAnimationFrame, setTimeout and
//     setInterval run on a clock only the harness advances (__qg.frame(dt),
//     __qg.advance(ms)), so animation and gesture timing is identical across
//     runs and builds. CSS animations and transitions are driven from it too. Network, workers and MessageChannel stay real.
//   seed: Math.random is a seeded generator (default seed 12345).
//   gl: true  wraps WebGL(2) contexts and counts draws and upload bytes per frame.
// Also counts input events that reach the window (__qg.inputs) so the harness
// can wait until each dispatched event has been handled.
(() => {
  const cfg = window.__qgCfg || {};
  const realNow = performance.now.bind(performance);
  const realRaf = window.requestAnimationFrame.bind(window);
  const qg = (window.__qg = { cfg, inputs: 0, frames: 0, errors: [], realNow });
  // Resolves after the browser's next real rendering update, which is when
  // animation events (animationend, transitionend) are dispatched.
  qg.realFrame = () => new Promise((resolve) => realRaf(() => resolve()));

  // Seeded Math.random so rounds are drawn in the same order in every run.
  let seed = (cfg.seed ?? 12345) >>> 0;
  qg.reseed = (v) => { seed = (v ?? cfg.seed ?? 12345) >>> 0; };
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let x = seed;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };

  window.addEventListener("error", (e) => qg.errors.push(String(e.message || e)));
  window.addEventListener("unhandledrejection", (e) => qg.errors.push("unhandled: " + String(e.reason && (e.reason.stack || e.reason))));
  for (const type of ["touchstart", "touchmove", "touchend", "touchcancel", "mousedown", "mousemove", "mouseup", "wheel", "keydown", "keyup"]) {
    window.addEventListener(type, () => { qg.inputs++; }, { capture: true, passive: true });
  }

  // GL counters: totals since the last __qg.takeGl(), split by inside/outside rAF.
  const zero = () => ({ draws: 0, prims: 0, bufferData: 0, bufferDataBytes: 0, bufferSubData: 0, bufferSubDataBytes: 0, texImage: 0, texImageBytes: 0, texSubImage: 0, texSubImageBytes: 0, programs: 0, useProgram: 0, uniforms: 0 });
  let gl = zero();
  qg.takeGl = () => { const g = gl; gl = zero(); return g; };
  let inRaf = 0;
  let rafMs = 0;
  qg.takeRafMs = () => { const v = rafMs; rafMs = 0; return v; };

  if (cfg.gl) {
    const srcBytes = (s, w, h) => {
      if (!s) return 0;
      if (s.byteLength !== undefined) return s.byteLength;
      const W = s.width || s.videoWidth || w || 0;
      const H = s.height || s.videoHeight || h || 0;
      return W * H * 4;
    };
    const wrapProto = (proto) => {
      if (!proto || proto.__qg) return;
      proto.__qg = true;
      const wrap = (name, fn) => {
        const orig = proto[name];
        if (!orig) return;
        proto[name] = function () { try { fn(arguments); } catch (e) {} return orig.apply(this, arguments); };
      };
      wrap("drawElements", (a) => { gl.draws++; gl.prims += a[1]; });
      wrap("drawArrays", (a) => { gl.draws++; gl.prims += a[2]; });
      wrap("drawElementsInstanced", (a) => { gl.draws++; gl.prims += a[1] * a[4]; });
      wrap("drawArraysInstanced", (a) => { gl.draws++; gl.prims += a[2] * a[3]; });
      wrap("bufferData", (a) => { gl.bufferData++; gl.bufferDataBytes += typeof a[1] === "number" ? a[1] : (a[1] && a[1].byteLength) || 0; });
      wrap("bufferSubData", (a) => { gl.bufferSubData++; gl.bufferSubDataBytes += a[4] ? a[4] * (a[2].BYTES_PER_ELEMENT || 1) : (a[2] && a[2].byteLength) || 0; });
      wrap("texImage2D", (a) => {
        gl.texImage++;
        gl.texImageBytes += a.length >= 8 ? (a[8] && a[8].byteLength) || a[3] * a[4] * 4 : srcBytes(a[a.length - 1]);
      });
      wrap("texSubImage2D", (a) => {
        gl.texSubImage++;
        gl.texSubImageBytes += a.length >= 8 ? (a[8] && a[8].byteLength) || a[4] * a[5] * 4 : srcBytes(a[a.length - 1]);
      });
      wrap("linkProgram", () => { gl.programs++; });
      wrap("useProgram", () => { gl.useProgram++; });
      for (const n of ["uniform1f", "uniform2f", "uniform3f", "uniform4f", "uniform1i", "uniform1fv", "uniform2fv", "uniform3fv", "uniform4fv", "uniformMatrix4fv", "uniformMatrix3fv", "uniformMatrix2fv"]) wrap(n, () => { gl.uniforms++; });
    };
    if (window.WebGL2RenderingContext) wrapProto(WebGL2RenderingContext.prototype);
    if (window.WebGLRenderingContext) wrapProto(WebGLRenderingContext.prototype);
  }

  if (cfg.clock !== "virtual") {
    // Real clock: only measure time spent inside rAF callbacks.
    window.requestAnimationFrame = (cb) => realRaf((ts) => {
      const s = realNow();
      inRaf++;
      try { return cb(ts); } finally { inRaf--; rafMs += realNow() - s; }
    });
    qg.now = realNow;
    return;
  }

  const DATE0 = Date.UTC(2026, 0, 15, 12, 0, 0);
  let t = 1000;
  let seq = 0;
  const timers = new Map();
  let rafQueue = new Map();

  performance.now = () => t;
  Date.now = () => DATE0 + Math.round(t);
  const RealDate = Date;
  window.Date = new Proxy(RealDate, {
    construct(target, args) { return args.length ? new target(...args) : new target(DATE0 + Math.round(t)); },
    apply(target, self, args) { return new target(DATE0 + Math.round(t)).toString(); },
  });

  window.requestAnimationFrame = (cb) => { const id = ++seq; rafQueue.set(id, cb); return id; };
  window.cancelAnimationFrame = (id) => { rafQueue.delete(id); };
  const addTimer = (fn, ms, args, repeat) => {
    const id = ++seq;
    const delay = Math.max(0, Number(ms) || 0);
    timers.set(id, { id, fn, args, due: t + delay, delay: repeat ? Math.max(1, delay) : 0, repeat });
    return id;
  };
  window.setTimeout = (fn, ms, ...args) => addTimer(fn, ms, args, false);
  window.setInterval = (fn, ms, ...args) => addTimer(fn, ms, args, true);
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };

  const run = (fn, args) => {
    try { typeof fn === "function" ? fn(...args) : (0, eval)(String(fn)); } catch (e) { qg.errors.push(String(e && (e.stack || e))); }
  };
  // Fire timers due up to `until`, in due order; each runs at its own time.
  const fireTimers = (until) => {
    for (;;) {
      let next = null;
      for (const tm of timers.values()) if (tm.due <= until && (!next || tm.due < next.due || (tm.due === next.due && tm.id < next.id))) next = tm;
      if (!next) break;
      t = Math.max(t, next.due);
      if (next.repeat) next.due += next.delay; else timers.delete(next.id);
      run(next.fn, next.args || []);
    }
    t = Math.max(t, until);
  };
  qg.now = () => t;
  qg.advance = (ms) => fireTimers(t + ms);
  // One frame: timers up to now+dt, then every queued rAF callback with the
  // new time. Returns the main-thread ms the rAF callbacks took (real clock).
  qg.frame = (dt = 1000 / 60) => {
    fireTimers(t + dt);
    const q = rafQueue;
    rafQueue = new Map();
    const s = realNow();
    inRaf++;
    for (const cb of q.values()) run(cb, [t]);
    inRaf--;
    const ms = realNow() - s;
    rafMs += ms;
    qg.frames++;
    syncAnimations();
    return ms;
  };
  // CSS animations and transitions (Web Animations) follow the virtual clock:
  // each is paused when first seen and its currentTime set from virtual time.
  const anims = new WeakMap();
  const syncAnimations = () => {
    if (!document.getAnimations) return;
    for (const a of document.getAnimations()) {
      let rec = anims.get(a);
      if (!rec) {
        rec = { born: t, base: a.currentTime || 0 };
        anims.set(a, rec);
        try { a.pause(); } catch (e) {}
      }
      try { a.currentTime = rec.base + (t - rec.born); } catch (e) {}
    }
  };
  qg.pending = () => ({ raf: rafQueue.size, timers: timers.size });
})();
