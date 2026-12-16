// Injected before any page script: per-rAF-frame draw/index/vertex counters and rAF JS time.
(() => {
  if (window.__instr) return;
  const S = window.__instr = { frames: [], cur: null, on: false };
  const now = performance.now.bind(performance);
  const origRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => origRaf((ts) => {
    if (!S.cur || S.cur.ts !== ts) {
      if (S.cur && S.on && S.cur.draws) S.frames.push(S.cur);
      S.cur = { ts, draws: 0, idx: 0, verts: 0, inst: 0, js: 0 };
    }
    const s = now();
    try { return cb(ts); } finally { S.cur.js += now() - s; }
  });
  const P = WebGL2RenderingContext.prototype;
  const wrap = (n, f) => { const o = P[n]; P[n] = function (...a) { if (S.cur) f(S.cur, a); return o.apply(this, a); }; };
  wrap('drawElements', (c, a) => { c.draws++; c.idx += a[1]; });
  wrap('drawArrays', (c, a) => { c.draws++; c.verts += a[2]; });
  wrap('drawElementsInstanced', (c, a) => { c.draws++; c.idx += a[1] * a[4]; c.inst += a[4]; });
  wrap('drawArraysInstanced', (c, a) => { c.draws++; c.verts += a[2] * a[3]; c.inst += a[3]; });
  S.reset = () => { S.frames = []; S.cur = null; };
  S.summary = () => {
    const f = S.frames.slice();
    if (S.cur && S.cur.draws && f[f.length - 1] !== S.cur) f.push(S.cur);
    avg = (k) => f.length ? +(f.reduce((s, x) => s + x[k], 0) / f.length).toFixed(1) : 0;
    const js = f.map((x) => x.js).sort((a, b) => a - b);
    return { n: f.length, draws: avg('draws'), idx: Math.round(avg('idx')), verts: Math.round(avg('verts')), inst: Math.round(avg('inst')),
      jsAvg: avg('js'), jsP95: js.length ? +js[Math.floor(0.95 * (js.length - 1))].toFixed(2) : 0, jsMax: js.length ? +js[js.length - 1].toFixed(2) : 0 };
  };
})();
