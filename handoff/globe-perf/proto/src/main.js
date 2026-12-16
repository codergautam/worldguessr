/* global __WORKER_SRC__, __DATA_B64__ */
// Purpose-built WebGL2 globe prototype. Self-starting: hides the host page, makes a full-screen canvas.
import { decodeCountries } from './data.js';
import { Camera, zoomToR, rToZoom } from './camera.js';
import { Tiles } from './tiles.js';
import { LODS, NONE } from './tess.js';

const DATA_B64 = __DATA_B64__;
(function start() {
  if (window.__proto) try { window.__proto.destroy(); } catch (e) {}
  const cfg = Object.assign({ hud: true, layers: 160, sse: Math.SQRT2, dprCap: 2, maxInflight: 16, uploadsPerFrame: 2, maxZoom: 7, gpuTimer: true, bg: '#000' }, window.__protoCfg || {});
  const D2R = Math.PI / 180, N = 16;
  const PAL = {
    ocean: [2 / 255, 54 / 255, 71 / 255], sea: [25, 95, 121, 0.75], picked: [56, 189, 248, 0.42], done: [52, 211, 153, 0.45],
    few: [251, 191, 36, 0.45], missed: [244, 63, 94, 0.45], muted: [9, 17, 29, 0.46], borderA: 0.45,
  };

  // ---- host page takeover ----
  try { const m = window.__mfQuizMap; if (m && m.remove) m.remove(); } catch (e) {}
  const hidden = [];
  for (const el of Array.from(document.body ? document.body.children : [])) { hidden.push([el, el.style.display]); el.style.display = 'none'; }
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;touch-action:none;user-select:none;-webkit-user-select:none;background:' + cfg.bg;
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;touch-action:none';
  root.appendChild(canvas);
  const hud = document.createElement('pre');
  hud.style.cssText = 'position:absolute;left:6px;top:env(safe-area-inset-top,0px);margin:0;padding:4px 6px;font:10px/1.25 ui-monospace,Menlo,monospace;color:#fff;background:rgba(0,0,0,.55);pointer-events:none;white-space:pre;z-index:2';
  hud.style.display = cfg.hud ? '' : 'none';
  root.appendChild(hud);
  (document.body || document.documentElement).appendChild(root);

  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) { hud.style.display = ''; hud.textContent = 'WebGL2 unavailable'; return; }

  // ---- shaders ----
  const HDR = '#version 300 es\nprecision highp float;precision highp int;\n';
  const TILE_VS = HDR + `
layout(location=0) in vec2 a_grid; layout(location=1) in vec4 a_tile; layout(location=2) in vec4 a_uv;
uniform mat4 u_mvp; uniform vec3 u_c; uniform vec4 u_cc; uniform float u_N; uniform float u_skirt;
out vec3 v_uvl; out vec3 v_p; out float v_a;
const float PI=3.141592653589793;
void main(){
  float n=exp2(a_tile.x);
  vec2 g=clamp(a_grid,0.0,u_N);
  vec2 m=(a_tile.yz+g/u_N)/n;
  float lon=m.x*2.0*PI-PI;
  float lat=atan(sinh(PI*(1.0-2.0*m.y)));
  float r=1.0;
  if(a_grid.y<0.0&&a_tile.z==0.0) lat=PI*0.5;
  else if(a_grid.y>u_N&&a_tile.z==n-1.0) lat=-PI*0.5;
  else if(a_grid.x!=g.x||a_grid.y!=g.y) r=1.0-u_skirt;
  float c=cos(lat);
  vec3 p=r*vec3(c*sin(lon),sin(lat),c*cos(lon));
  v_p=p; v_uvl=vec3(a_uv.xy+g/u_N*a_uv.z,a_tile.w); v_a=a_uv.w;
  gl_Position=u_mvp*vec4(p-u_c,0.0)+u_cc;
}`;
  const TILE_FS = HDR + `precision highp sampler2DArray;
uniform sampler2DArray u_tex; uniform vec3 u_cam; uniform vec3 u_ocean; uniform float u_eps;
in vec3 v_uvl; in vec3 v_p; in float v_a; out vec4 o;
void main(){
  if(dot(v_p,u_cam)<1.0-u_eps) discard;
  vec3 c=v_uvl.z<0.0?u_ocean:texture(u_tex,v_uvl).rgb;
  o=vec4(c*v_a,v_a);
}`;
  const FILL_VS = HDR + `
layout(location=0) in vec3 a_pos; layout(location=1) in uint a_id;
uniform mat4 u_mvp; uniform vec3 u_c; uniform vec4 u_cc; uniform vec3 u_dir; uniform float u_cosCull; uniform sampler2D u_state; uniform float u_flash;
out vec4 v_col; out vec3 v_p;
void main(){
  int id=int(a_id);
  vec4 c=texelFetch(u_state,ivec2(id,0),0);
  float fl=texelFetch(u_state,ivec2(id,1),0).g*u_flash;
  vec4 col=vec4(fl)+vec4(c.rgb*c.a,c.a)*(1.0-fl);
  v_p=a_pos; v_col=col;
  if(col.a<=0.0||dot(a_pos,u_dir)<u_cosCull){gl_Position=vec4(2.0,2.0,2.0,1.0);return;}
  gl_Position=u_mvp*vec4(a_pos-u_c,0.0)+u_cc;
}`;
  const FILL_FS = HDR + `
uniform vec3 u_cam; uniform float u_eps; in vec4 v_col; in vec3 v_p; out vec4 o;
void main(){ if(dot(v_p,u_cam)<1.0-u_eps) discard; o=v_col; }`;
  const LINE_VS = HDR + `
layout(location=0) in vec3 a_p0; layout(location=1) in vec3 a_p1; layout(location=2) in uvec2 a_ids;
uniform mat4 u_mvp; uniform vec3 u_c; uniform vec4 u_cc; uniform vec3 u_cam; uniform vec2 u_vp; uniform float u_hw; uniform sampler2D u_state; uniform float u_alpha;
flat out vec4 v_seg; flat out vec4 v_w;
vec4 onehot(float c){return vec4(equal(vec4(c),vec4(0.0,1.0,2.0,3.0)));}
void main(){
  int ia=int(a_ids.x), ib=int(a_ids.y);
  vec4 sA=ia<65534?texelFetch(u_state,ivec2(ia,1),0):vec4(0.0);
  vec4 sB=ib<65534?texelFetch(u_state,ivec2(ib,1),0):vec4(0.0);
  vec4 w=max(onehot(floor(sA.b*255.0+0.5))*(u_alpha*sA.r),ib<65534?onehot(floor(sB.b*255.0+0.5))*(u_alpha*sB.r):vec4(0.0));
  float a=max(max(w.x,w.y),max(w.z,w.w));
  if(ia>=65534||a<=0.0||dot(a_p0,u_cam)<1.0||dot(a_p1,u_cam)<1.0){gl_Position=vec4(2.0,2.0,2.0,1.0);v_seg=vec4(0.0);v_w=vec4(0.0);return;}
  vec4 c0=u_mvp*vec4(a_p0-u_c,0.0)+u_cc, c1=u_mvp*vec4(a_p1-u_c,0.0)+u_cc;
  vec2 s0=(c0.xy/c0.w*0.5+0.5)*u_vp, s1=(c1.xy/c1.w*0.5+0.5)*u_vp;
  vec2 d=s1-s0; float L=length(d); d=L>1e-4?d/L:vec2(1.0,0.0);
  vec2 nrm=vec2(-d.y,d.x);
  int v=gl_VertexID; float ex=(v&1)==0?-1.0:1.0; float ey=(v&2)==0?-1.0:1.0;
  float r=u_hw+0.5;
  vec2 p=(ex<0.0?s0:s1)+d*(ex*r)+nrm*(ey*r);
  v_seg=vec4(s0,s1); v_w=w;
  gl_Position=vec4(p/u_vp*2.0-1.0,0.0,1.0);
}`;
  const LINE_FS = HDR + `
uniform float u_hw; flat in vec4 v_seg; flat in vec4 v_w; out vec4 o;
void main(){
  vec2 p=gl_FragCoord.xy, a=v_seg.xy, b=v_seg.zw, ab=b-a;
  float t=clamp(dot(p-a,ab)/max(dot(ab,ab),1e-6),0.0,1.0);
  float d=length(p-a-ab*t);
  float cov=clamp(u_hw+0.5-d,0.0,1.0);
  o=cov*v_w;
}`;
  const COMP_VS = HDR + `void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.0-1.0,0.0,1.0);}`;
  const COMP_FS = HDR + `uniform sampler2D u_cov; out vec4 o; void main(){vec4 c=texelFetch(u_cov,ivec2(gl_FragCoord.xy),0); vec4 k=1.0-c; float a=1.0-k.x*k.y*k.z*k.w; o=vec4(a);}`;

  function prog(vs, fs) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh) + '\n' + s);
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); }
    return { p, u };
  }
  const P = { tile: prog(TILE_VS, TILE_FS), fill: prog(FILL_VS, FILL_FS), line: prog(LINE_VS, LINE_FS), comp: prog(COMP_VS, COMP_FS) };

  // ---- tile grid mesh (with skirts / pole rows) ----
  const gridVao = gl.createVertexArray();
  gl.bindVertexArray(gridVao);
  const G = N + 3, gv = new Float32Array(G * G * 2);
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { gv[2 * (j * G + i)] = i - 1; gv[2 * (j * G + i) + 1] = j - 1; }
  const gi = [];
  for (let j = 0; j < G - 1; j++) for (let i = 0; i < G - 1; i++) { const a = j * G + i, b = a + 1, c = a + G, d = c + 1; gi.push(a, c, b, b, c, d); }
  const gridIdxCount = gi.length;
  let buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, gv, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  buf = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(gi), gl.STATIC_DRAW);
  const instBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, instBuf); gl.bufferData(gl.ARRAY_BUFFER, 4096 * 32, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(2, 1);
  gl.bindVertexArray(null);

  // ---- per-country state texture: row0 fill rgba, row1 (borderMul, flareScale) ----
  const decodeT0 = performance.now();
  const features = decodeCountries(DATA_B64);
  const decodeMs = performance.now() - decodeT0;
  const SW = 512;
  const state = new Uint8Array(SW * 2 * 4);
  const byCode = new Map();
  features.forEach((f, i) => {
    if (f.code) { if (!byCode.has(f.code)) byCode.set(f.code, []); byCode.get(f.code).push(i); }
    if (f.sea) state.set([25, 95, 121, 191], i * 4);
    state[(SW + i) * 4] = 255;
  });
  const stateTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, stateTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, SW, 2);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SW, 2, gl.RGBA, gl.UNSIGNED_BYTE, state);
  let stateBytes = 0;
  function putTexel(i, row) {
    gl.bindTexture(gl.TEXTURE_2D, stateTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, i, row, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, state.subarray((row * SW + i) * 4, (row * SW + i) * 4 + 4));
    stateBytes += 4;
  }
  function setCountry(code, s) {
    for (const i of byCode.get(code) || []) {
      const c = s.picked ? PAL.picked : s.done ? PAL[s.done === 'first' ? 'done' : s.done] : s.muted ? PAL.muted : features[i].sea ? PAL.sea : null;
      state.set(c ? [c[0], c[1], c[2], Math.round(c[3] * 255)] : [0, 0, 0, 0], i * 4);
      state[(SW + i) * 4] = s.muted ? Math.round(0.46 * 255) : 255;
      putTexel(i, 0); putTexel(i, 1);
    }
    dirty = true;
  }
  let flashT0 = -1, flashList = [];
  function flash(code) {
    for (const i of flashList) { state[(SW + i) * 4 + 1] = 0; putTexel(i, 1); }
    flashList = byCode.get(code) || [];
    for (const i of flashList) { state[(SW + i) * 4 + 1] = 255; putTexel(i, 1); }
    flashT0 = performance.now(); dirty = true;
  }

  // ---- hit testing (full-resolution rings, 5deg bbox grid) ----
  const hitGrid = new Map();
  features.forEach((f, fi) => f.polys.forEach((poly, pi) => {
    const o = poly[0];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < o.length; k += 2) { x0 = Math.min(x0, o[k]); x1 = Math.max(x1, o[k]); y0 = Math.min(y0, o[k + 1]); y1 = Math.max(y1, o[k + 1]); }
    for (let gx = Math.floor(x0 / 5000); gx <= Math.floor(x1 / 5000); gx++) for (let gy = Math.floor(y0 / 5000); gy <= Math.floor(y1 / 5000); gy++) {
      const k = gx * 1000 + gy; if (!hitGrid.has(k)) hitGrid.set(k, []); hitGrid.get(k).push([fi, pi, x0, y0, x1, y1]);
    }
  }));
  function inRing(r, x, y) {
    let inside = false;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function hitLngLat(lng, lat) {
    const x = lng * 1000, y = lat * 1000;
    const cands = hitGrid.get(Math.floor(x / 5000) * 1000 + Math.floor(y / 5000)) || [];
    let sea = null;
    for (const [fi, pi, x0, y0, x1, y1] of cands) {
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const poly = features[fi].polys[pi];
      let inside = inRing(poly[0], x, y);
      for (let h = 1; inside && h < poly.length; h++) if (inRing(poly[h], x, y)) inside = false;
      if (inside) { if (features[fi].sea) sea = fi; else return fi; }
    }
    return sea;
  }
  function hit(sx, sy) {
    const p = cam.unproject(sx, sy);
    if (!p) return null;
    const lat = Math.asin(Math.max(-1, Math.min(1, p[1]))) / D2R, lng = Math.atan2(p[0], p[2]) / D2R;
    const t0 = performance.now();
    const fi = hitLngLat(lng, lat);
    const ms = performance.now() - t0;
    return { lng, lat, ms, code: fi == null ? null : features[fi].code, name: fi == null ? null : features[fi].name, index: fi };
  }

  // ---- static country buffers (filled when the tessellation worker returns) ----
  const workerUrl = URL.createObjectURL(new Blob([__WORKER_SRC__], { type: 'text/javascript' }));
  let lods = null, tessStats = null;
  const tessT0 = performance.now();
  const tessWorker = new Worker(workerUrl);
  tessWorker.onmessage = ({ data }) => {
    if (data.type !== 'tess') return;
    tessStats = Object.assign(data.stats, { wallMs: Math.round(performance.now() - tessT0) });
    data.colours.forEach((c, i) => { state[(SW + i) * 4 + 2] = c; });
    gl.bindTexture(gl.TEXTURE_2D, stateTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 1, SW, 1, gl.RGBA, gl.UNSIGNED_BYTE, state.subarray(SW * 4));
    const u0 = performance.now();
    lods = data.lods.map((l) => {
      const fv = gl.createVertexArray();
      gl.bindVertexArray(fv);
      let b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, l.fills.vbuf, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_SHORT, 16, 12);
      b = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, l.fills.ibuf, gl.STATIC_DRAW);
      const lv = gl.createVertexArray();
      gl.bindVertexArray(lv);
      const lb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, lb); gl.bufferData(gl.ARRAY_BUFFER, l.borders.pbuf, gl.STATIC_DRAW);
      for (const a of [0, 1, 2]) { gl.enableVertexAttribArray(a); gl.vertexAttribDivisor(a, 1); }
      gl.bindVertexArray(null);
      return { tol: l.tol, cell: l.cell, fv, lv, lb, fbins: l.fills.bins, lbins: l.borders.bins, fIdx: l.fills.indices, lPts: l.borders.points, fVerts: l.fills.verts };
    });
    tessStats.uploadMs = Math.round(performance.now() - u0);
    tessWorker.terminate();
    dirty = true;
  };
  tessWorker.postMessage({ type: 'tess', b64: DATA_B64 });

  // ---- camera / sizing ----
  const cam = new Camera();
  let dirty = true;
  const tiles = new Tiles(gl, cfg, workerUrl, () => { dirty = true; });
  let covTex = null, covFb = null, fbW = 0, fbH = 0;
  function resize() {
    const dpr = Math.min(cfg.dprCap, window.devicePixelRatio || 1);
    const W = root.clientWidth || window.innerWidth, H = root.clientHeight || window.innerHeight;
    cam.W = W; cam.H = H; cam.dpr = dpr;
    const w = Math.round(W * dpr), h = Math.round(H * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    if (fbW !== w || fbH !== h) {
      if (covTex) { gl.deleteTexture(covTex); gl.deleteFramebuffer(covFb); }
      covTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, covTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      covFb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, covFb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, covTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      fbW = w; fbH = h;
    }
    dirty = true;
  }
  const HOME_FILL = 0.46;
  function homeR() {
    // apparent radius r = D*R/sqrt((R+D)^2-R^2) = HOME_FILL*min(W,H); solve for R
    const r = HOME_FILL * Math.min(cam.W, cam.H), D = cam.H / 2 / Math.tan(36.87 * D2R / 2);
    let R = r;
    for (let i = 0; i < 30; i++) R = r * Math.sqrt(D * D + 2 * R * D) / D;
    return R;
  }
  resize();
  cam.R = homeR(); cam.lng = 15; cam.lat = 25;
  const ro = new ResizeObserver(resize); ro.observe(root);
  const zoomLimits = () => [zoomToR(0.4, cam.lat), zoomToR(cfg.maxZoom, cam.lat)];
  function clampCam() {
    cam.lat = Math.max(-85, Math.min(85, cam.lat));
    cam.lng = ((cam.lng + 540) % 360) - 180;
    const [a, b] = zoomLimits();
    cam.R = Math.max(a, Math.min(b, cam.R));
  }

  // ---- GPU timer (where available) ----
  const tq = cfg.gpuTimer && gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const queries = []; let gpuMs = [];

  // ---- frame ----
  const frameLog = { js: [], dt: [], draws: 0, idx: 0, verts: 0 };
  let last = { draws: 0, indices: 0, vertices: 0, instances: 0, lod: -1, fillDraws: 0, lineDraws: 0, js: 0 };
  let anim = null, inertia = null;
  const bench = { on: false };

  function ranges(bins, all) {
    if (all) {
      if (!bins.length) return [];
      const lastB = bins[bins.length - 1];
      return [[bins[0].start, lastB.start + lastB.count - bins[0].start]];
    }
    const d = cam.dir, lim = cam.thetaV;
    const out = [];
    let cur = null, gap = 0;
    for (const b of bins) {
      const ang = Math.acos(Math.max(-1, Math.min(1, b.c[0] * d[0] + b.c[1] * d[1] + b.c[2] * d[2])));
      if (ang <= lim + b.r + 0.01) {
        if (cur && gap <= 1) cur[1] = b.start + b.count - cur[0];
        else { cur = [b.start, b.count]; out.push(cur); }
        gap = 0;
      } else gap++;
    }
    return out;
  }

  function render(now) {
    const t0 = performance.now();
    if (inertia) stepInertia(now);
    if (anim) stepAnim(now);
    clampCam();
    cam.update();
    const dpr = cam.dpr, W = canvas.width, H = canvas.height;
    let draws = 0, indices = 0, vertices = 0, instances = 0, fillDraws = 0, lineDraws = 0;
    if (tq && !bench.noGpu) { const q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); queries.push(q); }
    tiles.upload(cfg.uploadsPerFrame);
    const inst = tiles.plan(cam);
    const eps = 0.75 / (cam.R * dpr);
    // LOD: smallest level whose tolerance is below ~0.5 device px.
    let li = -1;
    if (lods) { const Rd = cam.R * dpr; li = lods.length - 1; for (let i = 0; i < lods.length; i++) if (lods[i].tol * D2R * Rd <= 0.5) { li = i; break; } }
    const L = li >= 0 ? lods[li] : null;
    const zoom = rToZoom(cam.R, cam.lat);
    const hwCss = zoom <= 2 ? 1.3 : zoom >= 6 ? 2.6 : 1.3 + (zoom - 2) / 4 * 1.3;
    const hw = hwCss * dpr / 2;
    let flashLevel = 0;
    if (flashT0 >= 0) { const t = (now - flashT0) / 700; flashLevel = t >= 1 ? 0 : Math.sin(Math.PI * t) * 0.85; if (t >= 1) flashT0 = -1; }

    // pass 1: border coverage into 4 channels (one per map colour) with MAX blending: exact union of
    // round-capped segments within a country, neighbours combined in the composite.
    // Globe screen bbox (pitch 0: centred), device px, for scissoring the border passes.
    const rApp = cam.D * cam.R / Math.sqrt((cam.R + cam.D) ** 2 - cam.R * cam.R) * dpr + 4;
    const sx0 = Math.max(0, Math.floor(W / 2 - rApp)), sy0 = Math.max(0, Math.floor(H / 2 - rApp));
    const sx1 = Math.min(W, Math.ceil(W / 2 + rApp)), sy1 = Math.min(H, Math.ceil(H / 2 + rApp));
    let lineR = [];
    if (L) {
      lineR = ranges(L.lbins, li < 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, covFb);
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.SCISSOR_TEST); gl.scissor(sx0, sy0, sx1 - sx0, sy1 - sy0);
      gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(P.line.p);
      gl.uniformMatrix4fv(P.line.u.u_mvp, false, cam.mvp32); gl.uniform3fv(P.line.u.u_c, cam.c32); gl.uniform4fv(P.line.u.u_cc, cam.cclip);
      gl.uniform3fv(P.line.u.u_cam, cam.cam);
      gl.uniform2f(P.line.u.u_vp, W, H);
      gl.uniform1f(P.line.u.u_hw, hw);
      gl.uniform1f(P.line.u.u_alpha, PAL.borderA);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, stateTex); gl.uniform1i(P.line.u.u_state, 1);
      gl.bindVertexArray(L.lv);
      gl.bindBuffer(gl.ARRAY_BUFFER, L.lb);
      for (const [s, c] of lineR) {
        if (c < 2) continue;
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, s * 16);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 16, s * 16 + 16);
        gl.vertexAttribIPointer(2, 2, gl.UNSIGNED_SHORT, 16, s * 16 + 12);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, c - 1);
        draws++; lineDraws++; vertices += 4 * (c - 1); instances += c - 1;
      }
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // pass 2: imagery, fills, border composite
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (inst.length) {
      gl.useProgram(P.tile.p);
      gl.uniformMatrix4fv(P.tile.u.u_mvp, false, cam.mvp32); gl.uniform3fv(P.tile.u.u_c, cam.c32); gl.uniform4fv(P.tile.u.u_cc, cam.cclip);
      gl.uniform1f(P.tile.u.u_N, N);
      gl.uniform1f(P.tile.u.u_skirt, 3 / (cam.R * dpr));
      gl.uniform3fv(P.tile.u.u_cam, cam.cam);
      gl.uniform3fv(P.tile.u.u_ocean, PAL.ocean);
      gl.uniform1f(P.tile.u.u_eps, eps);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, tiles.tex); gl.uniform1i(P.tile.u.u_tex, 0);
      gl.bindVertexArray(gridVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst.subarray(0, Math.min(inst.length, 4096 * 8)));
      const n = Math.min(inst.length / 8, 4096);
      gl.drawElementsInstanced(gl.TRIANGLES, gridIdxCount, gl.UNSIGNED_SHORT, 0, n);
      draws++; indices += gridIdxCount * n; instances += n;
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (L) {
      const fillR = ranges(L.fbins, li < 1);
      gl.useProgram(P.fill.p);
      gl.uniformMatrix4fv(P.fill.u.u_mvp, false, cam.mvp32); gl.uniform3fv(P.fill.u.u_c, cam.c32); gl.uniform4fv(P.fill.u.u_cc, cam.cclip);
      gl.uniform3fv(P.fill.u.u_cam, cam.cam);
      gl.uniform3fv(P.fill.u.u_dir, cam.dir);
      gl.uniform1f(P.fill.u.u_cosCull, Math.cos(Math.min(Math.PI, cam.thetaH + L.cell * 1.5 * D2R)));
      gl.uniform1f(P.fill.u.u_eps, eps);
      gl.uniform1f(P.fill.u.u_flash, flashLevel);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, stateTex); gl.uniform1i(P.fill.u.u_state, 1);
      gl.bindVertexArray(L.fv);
      for (const [s, c] of fillR) { gl.drawElements(gl.TRIANGLES, c, gl.UNSIGNED_INT, s * 4); draws++; fillDraws++; indices += c; }
      if (lineR.length) {
        gl.useProgram(P.comp.p);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, covTex); gl.uniform1i(P.comp.u.u_cov, 2);
        gl.bindVertexArray(null);
        gl.enable(gl.SCISSOR_TEST); gl.scissor(sx0, sy0, sx1 - sx0, sy1 - sy0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.SCISSOR_TEST);
        draws++; vertices += 3;
      }
    }
    gl.bindVertexArray(null);
    if (tq && queries.length && !bench.noGpu && gl.getQuery(tq.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) gl.endQuery(tq.TIME_ELAPSED_EXT);
    if (tq) {
      while (queries.length && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) {
        const q = queries.shift();
        if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) gpuMs.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(q);
        if (gpuMs.length > 600) gpuMs.shift();
      }
    }
    const js = performance.now() - t0;
    last = { draws, indices, vertices, instances, lod: li, fillDraws, lineDraws, js, tiles: inst.length / 8, want: tiles.lastWant, missing: tiles.lastMissing, zoom, hwCss };
    frameLog.js.push(js); if (frameLog.js.length > 600) frameLog.js.shift();
    if (bench.on && bench.js) bench.js.push(js);
    return flashT0 >= 0 || !!anim || !!inertia || tiles.busy();
  }

  let lastTs = 0, frames = 0, running = true, rafId = 0;
  const dts = [];
  function loop(ts) {
    if (!running) return;
    rafId = requestAnimationFrame(loop);
    if (lastTs) { dts.push(ts - lastTs); if (dts.length > 600) dts.shift(); }
    lastTs = ts;
    if (dirty || bench.on) { dirty = false; frames++; if (render(ts)) dirty = true; }
    else lastTs = 0;
  }
  rafId = requestAnimationFrame(loop);

  // ---- HUD ----
  const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const pct = (a, p) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))]; };
  const hudTimer = setInterval(() => {
    if (hud.style.display === 'none') return;
    const js = frameLog.js.slice(-60), d = dts.slice(-60), g = gpuMs.slice(-60);
    hud.textContent = `fps ${d.length ? (1000 / avg(d)).toFixed(0) : '-'}  dt p95 ${pct(d, 0.95).toFixed(1)}  js ${avg(js).toFixed(2)}/${Math.max(0, ...js).toFixed(1)}ms${g.length ? '  gpu ' + avg(g).toFixed(2) + 'ms' : ''}
draws ${last.draws} (fill ${last.fillDraws} line ${last.lineDraws})  idx ${(last.indices / 1000).toFixed(0)}k  vtx ${(last.vertices / 1000).toFixed(0)}k
tiles ${last.tiles} want ${last.want} miss ${last.missing} infl ${tiles.inflight} cache ${tiles.layers - tiles.free.length}/${tiles.layers}
z ${last.zoom?.toFixed(2)} lod ${last.lod} lw ${last.hwCss?.toFixed(2)} ${canvas.width}x${canvas.height}${tessStats ? '  tess ' + tessStats.wallMs + 'ms' : '  tessellating...'}`;
  }, 250);

  // ---- input: drag + inertia, pinch, wheel, tap ----
  const ptrs = new Map();
  let drag = null, pinch = null, tap = null;
  const hist = [];
  function panBy(dx, dy) {
    const cl = Math.max(0.15, Math.cos(cam.lat * D2R));
    cam.lng -= dx / (cam.R * cl) / D2R;
    cam.lat += dy / cam.R / D2R;
    dirty = true;
  }
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    inertia = null; anim = null;
    if (ptrs.size === 1) { drag = [e.clientX, e.clientY]; hist.length = 0; hist.push([performance.now(), e.clientX, e.clientY]); tap = { x: e.clientX, y: e.clientY, t: performance.now() }; }
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), R: cam.R, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      drag = null; tap = null;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      cam.R = pinch.R * d / pinch.d;
      panBy(m[0] - pinch.m[0], m[1] - pinch.m[1]);
      pinch.m = m; dirty = true;
    } else if (drag) {
      panBy(e.clientX - drag[0], e.clientY - drag[1]);
      drag = [e.clientX, e.clientY];
      const now = performance.now();
      hist.push([now, e.clientX, e.clientY]);
      while (hist.length > 2 && now - hist[0][0] > 160) hist.shift();
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 8) tap = null;
    }
  });
  function up(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 1) { const [p] = [...ptrs.values()]; drag = [p[0], p[1]]; hist.length = 0; return; }
    if (ptrs.size) return;
    if (tap && performance.now() - tap.t < 500) {
      const r = canvas.getBoundingClientRect();
      const h = hit(e.clientX - r.left, e.clientY - r.top);
      window.__protoLastHit = h;
      if (h && h.code) { setCountry(h.code, { picked: true }); flash(h.code); }
      console.log('[proto] tap', JSON.stringify(h));
    } else if (drag && hist.length >= 2) {
      // MapLibre-style inertia with the kit's options: linearity 0.3, deceleration 1400, maxSpeed 1800.
      const a = hist[0], b = hist[hist.length - 1], dt = (b[0] - a[0]) / 1000;
      if (dt > 0 && performance.now() - b[0] < 100) {
        let vx = (b[1] - a[1]) / dt * 0.3, vy = (b[2] - a[2]) / dt * 0.3;
        const sp = Math.hypot(vx, vy);
        if (sp > 1800) { vx *= 1800 / sp; vy *= 1800 / sp; }
        const s = Math.min(1800, sp), dur = s / (1400 * 0.3);
        if (s > 20) inertia = { t0: performance.now(), dur: dur * 1000, ox: vx * dur / 2, oy: vy * dur / 2, done: 0 };
      }
    }
    drag = null; tap = null; dirty = true;
  }
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    cam.R *= Math.pow(2, -dy / 450); dirty = true;
  }, { passive: false });
  const easeOutQ = (t) => 1 - (1 - t) * (1 - t);
  function stepInertia(now) {
    const t = Math.min(1, (now - inertia.t0) / inertia.dur), k = easeOutQ(t);
    const d = k - inertia.done; inertia.done = k;
    panBy(inertia.ox * d, inertia.oy * d);
    if (t >= 1) inertia = null;
  }
  function stepAnim(now) {
    const t = Math.min(1, (now - anim.t0) / anim.dur), k = anim.ease(t);
    cam.lng = anim.lng0 + (anim.lng1 - anim.lng0) * k;
    cam.lat = anim.lat0 + (anim.lat1 - anim.lat0) * k;
    if (t >= 1) { const r = anim.resolve; anim = null; r && r(); }
  }
  function easeTo({ lng, lat, duration = 1000, ease = (t) => 1 - Math.pow(1 - t, 3) }) {
    return new Promise((resolve) => {
      anim = { t0: performance.now(), dur: duration, lng0: cam.lng, lat0: cam.lat, lng1: lng, lat1: lat, ease, resolve };
      dirty = true;
    });
  }
  function jumpTo({ lng, lat, zoom, R }) {
    if (lng != null) cam.lng = lng;
    if (lat != null) cam.lat = lat;
    if (zoom != null) cam.R = zoomToR(zoom, cam.lat);
    if (R != null) cam.R = R;
    anim = null; inertia = null; dirty = true;
  }

  // ---- scripted benchmark: six long eased spins across the antimeridian ----
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function protoBench(opts = {}) {
    if (opts.zoom != null) jumpTo({ zoom: opts.zoom });
    if (opts.lng != null) jumpTo({ lng: opts.lng, lat: opts.lat ?? cam.lat });
    const legs = [[150, 25], [160, -30], [-170, 10], [140, 40], [-150, -20], [170, 0]];
    const out = [];
    const jsAll = [], frameStats = [];
    bench.js = jsAll;
    await sleep(opts.settle ?? 300);
    for (const [dlng, lat] of legs) {
      const ts = [];
      let on = true;
      const tick = (t) => { if (!on) return; ts.push(t); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      bench.on = true;
      const lng0 = cam.lng;
      await easeTo({ lng: lng0 + dlng, lat, duration: 2400 });
      bench.on = false; on = false;
      frameStats.push({ draws: last.draws, indices: last.indices, vertices: last.vertices, tiles: last.tiles, lod: last.lod });
      const d = ts.slice(1).map((t, i) => t - ts[i]);
      const third = (a) => {
        const s = a.slice().sort((x, y) => x - y);
        return { n: a.length, avg: +(a.reduce((x, y) => x + y, 0) / (a.length || 1)).toFixed(1), p95: s[Math.floor(0.95 * (s.length - 1))] | 0, max: s[s.length - 1] | 0,
          over25: a.filter((x) => x > 25).length, over35: a.filter((x) => x > 35).length };
      };
      const n = d.length, k = Math.ceil(n / 3);
      out.push({ dlng, lat, A: third(d.slice(0, k)), B: third(d.slice(k, 2 * k)), C: third(d.slice(2 * k)), all: third(d) });
      await sleep(700);
    }
    const g = gpuMs.slice();
    const summary = { kind: 'bench', label: opts.label || 'proto', legs: out, canvas: [canvas.width, canvas.height],
      extra: { jsAvg: +avg(jsAll).toFixed(2), jsP95: +pct(jsAll, 0.95).toFixed(2), gpuAvg: g.length ? +avg(g).toFixed(2) : null, frames: frameStats, zoom: +rToZoom(cam.R, cam.lat).toFixed(2), R: Math.round(cam.R) } };
    const msg = JSON.stringify({ type: 'wgProbe', batch: [summary] });
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) window.ReactNativeWebView.postMessage(msg);
    else console.log(msg);
    return summary;
  }

  function destroy() {
    running = false; cancelAnimationFrame(rafId); clearInterval(hudTimer); ro.disconnect();
    tiles.destroy(); try { tessWorker.terminate(); } catch (e) {}
    URL.revokeObjectURL(workerUrl);
    const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    root.remove();
    for (const [el, d] of hidden) el.style.display = d;
    delete window.__proto; delete window.__protoBench;
  }

  window.__protoBench = protoBench;
  window.__proto = {
    cam, cfg, jumpTo, easeTo, setCountry, flash, hit, hitLngLat: (lng, lat) => { const i = hitLngLat(lng, lat); return i == null ? null : features[i].code || features[i].name; },
    hud: (on) => { hud.style.display = on ? '' : 'none'; },
    ready: () => !!lods && !tiles.busy() && tiles.lastMissing === 0,
    setMaxZoom: (z) => { cfg.maxZoom = z; },
    tileDebug: () => tiles.lastWantList,
    stats: () => ({ last, mipLevels: tiles.mipLevels, tess: tessStats, decodeMs: Math.round(decodeMs), tiles: tiles.stats, cacheUsed: tiles.layers - tiles.free.length, stateBytes,
      jsAvg: +avg(frameLog.js).toFixed(2), jsP95: +pct(frameLog.js, 0.95).toFixed(2), gpuAvg: gpuMs.length ? +avg(gpuMs).toFixed(3) : null, gpuN: gpuMs.length,
      lods: lods && lods.map((l) => ({ tol: l.tol, cell: l.cell, fillIdx: l.fIdx, fillVerts: l.fVerts, borderPts: l.lPts })) }),
    resetTimers: () => { gpuMs = []; frameLog.js.length = 0; dts.length = 0; },
    redraw: () => { dirty = true; },
    destroy,
  };
})();
