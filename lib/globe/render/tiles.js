// Satellite imagery on the sphere. Each visible tile is a small grid bent onto
// the sphere in the vertex shader; a tile still loading shows its nearest
// loaded ancestor (and any loaded children), so there are never holes.
//
// Imagery: NASA's relief-shaded Blue Marble (GIBS) down to its native zoom 8,
// colour-graded to Esri's look. Past that, Sentinel-2 cloudless (EOX) adds its
// fine detail over the NASA colour (its own broad colour shows stripes between
// satellite passes), with terrain shading from AWS Terrain Tiles.

import { program, grid } from './gl.js';
import { BASE_TILES } from './baseTiles.js';
import { ESRI_LUT, ESRI_LUT8, ESRI_LUTN } from './luts.js';

const PI = Math.PI;
const SENTINEL = (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`;
const NASA = (z, x, y) => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/${z}/${y}/${x}.jpeg`;
const TERRARIUM = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const SPLIT_Z = 8;
const MIN_Z = 1;
const MAX_INFLIGHT = 16;
const MAX_Z = 13;
const DEM_MAX_Z = 14;
const SHADE_STRENGTH = 0.6, EXAGGERATION = 1.5;
// A tile is used once its 256 pixels cover at most this many CSS px.
const TILE_PX = 362;

const tileLon = (x, s) => (x / s) * 2 * PI - PI;
const tileLat = (y, s) => Math.atan(Math.sinh(PI * (1 - (2 * y) / s)));
const key = (z, x, y) => z + '/' + x + '/' + y;

const VS = `#version 300 es
precision highp float;
in vec2 a_uv;
uniform vec4 u_tile;    // 2^z, x - center x * 2^z, y, base sphere flag
uniform vec2 u_center;  // center lon, lat (radians)
uniform float u_dist;
uniform mat4 u_proj;
uniform vec4 u_texmap;
out vec2 v_tex;
out float v_lat;
const float PI = 3.141592653589793;
void main() {
  float dl, lat;
  if (u_tile.w > 0.5) {
    dl = a_uv.x * 2.0 * PI - PI;
    lat = (0.5 - a_uv.y) * PI;
  } else {
    dl = (u_tile.y + a_uv.x) / u_tile.x * 2.0 * PI;
    lat = atan(sinh(PI * (1.0 - 2.0 * (u_tile.z + a_uv.y) / u_tile.x)));
  }
  vec3 p = vec3(cos(lat) * sin(dl), sin(lat), cos(lat) * cos(dl));
  float ca = cos(u_center.y), sa = sin(u_center.y);
  p = vec3(p.x, p.y * ca - p.z * sa, p.y * sa + p.z * ca);
  // well inside the tiles' triangles, which sag below the sphere between vertices
  if (u_tile.w > 0.5) p *= 0.99;
  v_tex = a_uv * u_texmap.xy + u_texmap.zw;
  v_lat = lat;
  gl_Position = u_proj * vec4(p.xy, p.z - u_dist, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
precision mediump sampler3D;
in vec2 v_tex; in float v_lat; out vec4 o;
uniform sampler2D u_img; uniform sampler3D u_lut; uniform sampler3D u_lut8; uniform sampler3D u_lutN;
uniform float u_solid; uniform float u_alpha; uniform float u_grade; uniform float u_lutmix;
uniform vec3 u_sea;
uniform sampler2D u_base; uniform vec4 u_basemap; uniform float u_baselod; uniform float u_detail;
uniform sampler2D u_shade; uniform vec4 u_shademap; uniform float u_hasshade;
uniform vec3 u_globe;   // planet circle center x, y and radius in CSS px (y down)
uniform float u_dpr; uniform float u_height;
uniform sampler2D u_border; uniform float u_hasborder; uniform vec3 u_bordercolor;
vec3 lutq(vec3 c) { return c.bgr * (16.0 / 17.0) + 0.5 / 17.0; }
vec3 gradeS(vec3 c) { vec3 q = lutq(c); return mix(texture(u_lut, q).rgb, texture(u_lut8, q).rgb, u_lutmix); }
vec3 gradeN(vec3 c) { return texture(u_lutN, lutq(c)).rgb; }
void main() {
  vec3 c;
  if (u_solid > 0.5) {
    // past the imagery's 85 degree limit: Antarctic ice down south, the
    // ocean colour elsewhere
    c = v_lat < -1.47 ? vec3(0.86, 0.9, 0.93) : u_sea;
  } else {
    c = texture(u_img, v_tex).rgb;
    if (u_detail > 0.5) {
      // Sentinel's detail over NASA's colour: the tile minus its own blur at
      // NASA's resolution, added to the NASA tile
      vec3 low = textureLod(u_img, v_tex, u_baselod).rgb;
      vec3 base = gradeN(texture(u_base, v_tex * u_basemap.xy + u_basemap.zw).rgb);
      c = clamp(base + gradeS(c) - gradeS(low), 0.0, 1.0);
    } else if (u_grade > 1.5) c = gradeN(c);
    else if (u_grade > 0.5) c = gradeS(c);
    if (u_hasshade > 0.5) c = clamp(c * texture(u_shade, v_tex * u_shademap.xy + u_shademap.zw).r * 2.0, 0.0, 1.0);
  }
  if (u_hasborder > 0.5) c = mix(c, u_bordercolor, texelFetch(u_border, ivec2(gl_FragCoord.xy), 0).r);
  // the planet's rim, smoothed over one device pixel
  vec2 css = vec2(gl_FragCoord.x, u_height - gl_FragCoord.y) / u_dpr;
  float edge = clamp((u_globe.z - length(css - u_globe.xy)) * u_dpr + 0.5, 0.0, 1.0);
  o = vec4(c, (u_solid > 0.5 ? 1.0 : u_alpha) * edge);
}`;

const UNIFORMS = ['u_tile', 'u_center', 'u_dist', 'u_proj', 'u_texmap', 'u_img', 'u_solid', 'u_alpha', 'u_grade', 'u_lut', 'u_lut8', 'u_lutN', 'u_lutmix', 'u_sea',
  'u_base', 'u_basemap', 'u_baselod', 'u_detail', 'u_shade', 'u_shademap', 'u_hasshade', 'u_globe', 'u_dpr', 'u_height', 'u_border', 'u_hasborder', 'u_bordercolor'];

export class TileLayer {
  constructor(gl) {
    this.gl = gl;
    this.prog = program(gl, VS, FS, { a_uv: 0 });
    this.U = {};
    for (const n of UNIFORMS) this.U[n] = gl.getUniformLocation(this.prog, n);
    this.tileMesh = grid(gl, 16, 16);
    this.bigTileMesh = grid(gl, 48, 48);
    this.baseMesh = grid(gl, 128, 64);
    this.luts = [ESRI_LUT, ESRI_LUT8, ESRI_LUTN].map((b64) => {
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_3D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, 17, 17, 17, 0, gl.RGB, gl.UNSIGNED_BYTE, bytes);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, p, gl.LINEAR);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
      return tex;
    });
    this.tiles = new Map();
    this.uploads = [];
    this.inflight = 0;
    this.dems = new Map();
    this.demController = new AbortController();
    this.demUploads = [];
    this.demInflight = 0;
    this.want = [];
    this.lastView = '';
    this.frame = 0;
    this.maxZ = MAX_Z;
    const demCanvas = document.createElement('canvas');
    demCanvas.width = demCanvas.height = 256;
    this.demCtx = demCanvas.getContext('2d', { willReadFrequently: true });
  }

  // Whether every wanted tile (or an ancestor standing in for it) can draw.
  covered() {
    if (!this.want.length) return false;
    return this.want.every(([z, x, y]) => {
      for (let k = 0; k <= z - MIN_Z; k++) if (this.ready(z - k, x >> k, y >> k)) return true;
      return false;
    });
  }

  // Borders and hit testing work without imagery. Don't block play on a slow CDN.
  canDisplay(now) {
    return this.covered() || now - this.startedAt >= 2000;
  }

  // Tiles still loading or waiting to upload.
  busy() {
    return this.inflight > 0 || this.uploads.length > 0 || this.demUploads.length > 0;
  }

  ready(z, x, y) {
    const t = this.tiles.get(key(z, x, y));
    return t && t.state === 'ready' ? t : null;
  }

  tile(z, x, y) {
    const k = key(z, x, y);
    let t = this.tiles.get(k);
    if (!t) this.tiles.set(k, (t = { z, x, y, tex: null, state: 'idle', used: 0 }));
    return t;
  }

  request(t) {
    // Capitals deliberately hides borders, so the coarsest imagery must
    // be available even if every external request fails.
    const source = t.z === MIN_Z ? null : t.z <= SPLIT_Z ? NASA : SENTINEL;
    const failures = this.failures ??= new Map();
    const retryAt = Math.max(t.retryAt || 0, failures.get(source)?.until || 0);
    if (retryAt > this.now) {
      this.nextRetry = Math.min(this.nextRetry, retryAt);
      return;
    }
    t.state = 'loading';
    this.inflight++;
    t.ctrl = new AbortController();
    const url = source ? source(t.z, t.x, t.y) : BASE_TILES[t.y * 2 + t.x];
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; t.ctrl.abort(); }, 8000);
    fetch(url, { signal: t.ctrl.signal, mode: 'cors' })
      .then((r) => { if (!r.ok) throw Error(r.status); return r.blob(); })
      .then((b) => createImageBitmap(b))
      .then((img) => {
        if (t.ctrl.signal.aborted) { img.close(); t.state = 'idle'; return; }
        failures.delete(source);
        t.state = 'decoded';
        this.uploads.push([t, img]);
      })
      .catch(() => {
        t.state = 'idle';
        if (t.ctrl.signal.aborted && !timedOut) return;
        t.delay = Math.min((t.delay || 500) * 2, 30000);
        t.retryAt = performance.now() + t.delay;
        // A whole batch failing means panning must also back off on this host.
        if (source) {
          const count = (failures.get(source)?.count || 0) + 1;
          failures.set(source, { count, until: count >= MAX_INFLIGHT ? t.retryAt : 0 });
        }
      })
      .finally(() => { clearTimeout(timer); this.inflight--; });
  }

  upload(t, img) {
    const gl = this.gl;
    // dropped, or no longer wanted
    if (this.tiles.get(key(t.z, t.x, t.y)) !== t) { img.close(); return; }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    img.close();
    t.tex = tex;
    t.state = 'ready';
    t.readyAt = performance.now();
  }

  dem(z, x, y) {
    const k = key(z, x, y);
    let d = this.dems.get(k);
    if (!d) this.dems.set(k, (d = { z, x, y, tex: null, state: 'idle', used: 0 }));
    return d;
  }

  requestDem(d) {
    d.state = 'loading';
    this.demInflight++;
    const { signal } = this.demController;
    fetch(TERRARIUM(d.z, d.x, d.y), { mode: 'cors', signal })
      .then((r) => { if (!r.ok) throw Error(r.status); return r.blob(); })
      .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
      .then((img) => {
        if (signal.aborted) { img.close(); return; }
        d.state = 'decoded';
        this.demUploads.push([d, img]);
      })
      .catch(() => { d.state = 'error'; })
      .finally(() => { this.demInflight--; });
  }

  // Elevation becomes a one-channel shade texture (shade / 2, so 1 is flat):
  // light from the north-west at 45 degrees, slopes from central differences
  // (one-sided at the edges so neighbours meet without a seam), metres per
  // pixel from each row's latitude. Sea level and below count as flat.
  uploadDem(d, img) {
    if (this.dems.get(key(d.z, d.x, d.y)) !== d) { img.close(); return; }
    const gl = this.gl, ctx = this.demCtx;
    ctx.clearRect(0, 0, 256, 256);
    ctx.drawImage(img, 0, 0);
    img.close();
    const px = ctx.getImageData(0, 0, 256, 256).data;
    const h = new Float32Array(256 * 256);
    for (let i = 0; i < h.length; i++) h[i] = Math.max(0, px[4 * i] * 256 + px[4 * i + 1] + px[4 * i + 2] / 256 - 32768);
    const out = new Uint8Array(256 * 256);
    const s = 1 << d.z, L = [-1, -1, 1].map((v) => v / Math.sqrt(3));
    for (let j = 0; j < 256; j++) {
      const mpp = (2 * PI * 6378137 * Math.cos(tileLat(d.y + (j + 0.5) / 256, s))) / (s * 256);
      const j0 = Math.max(0, j - 1), j1 = Math.min(255, j + 1);
      for (let i = 0; i < 256; i++) {
        const i0 = Math.max(0, i - 1), i1 = Math.min(255, i + 1);
        const gx = ((h[j * 256 + i1] - h[j * 256 + i0]) / ((i1 - i0) * mpp)) * EXAGGERATION;
        const gy = ((h[j1 * 256 + i] - h[j0 * 256 + i]) / ((j1 - j0) * mpp)) * EXAGGERATION;
        const n = 1 / Math.sqrt(gx * gx + gy * gy + 1);
        const lit = ((-gx * L[0] - gy * L[1] + L[2]) * n) / L[2];
        const shade = 1 + (Math.max(0, lit) - 1) * SHADE_STRENGTH;
        out[j * 256 + i] = Math.max(0, Math.min(255, Math.round(shade * 127.5)));
      }
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, out);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    d.tex = tex;
    d.state = 'ready';
  }

  // Each visible tile at the zoom where its 256 pixels cover up to TILE_PX
  // CSS px; tiles curving away toward the horizon stay coarse.
  visibleTiles(v) {
    const out = [];
    const walk = (z, x, y) => {
      const info = this.tileInfo(z, x, y, v);
      if (z > 1 && !info.visible) return;
      if (z === this.maxZ || (z >= 2 && info.size <= TILE_PX)) { out.push([z, x, y, info.size]); return; }
      for (let i = 0; i < 4; i++) walk(z + 1, x * 2 + (i & 1), y * 2 + (i >> 1));
    };
    walk(0, 0, 0);
    return out;
  }

  tileInfo(z, x, y, v) {
    const s = 1 << z;
    const cx = ((v.lon + PI) / (2 * PI)) * s;
    const cy = ((1 - Math.log(Math.tan(PI / 4 + v.lat / 2)) / PI) / 2) * s;
    const lonA = tileLon(x, s), lonB = tileLon(x + 1, s), latN = tileLat(y, s), latS = tileLat(y + 1, s);
    const visible = angleToBox(v.lon, v.lat, lonA, lonB, latS, latN) <= v.reach;
    // as if the tile faced the camera at its nearest point's distance
    const widest = Math.cos(Math.min(Math.abs(latN), Math.abs(latS), latN * latS < 0 ? 0 : 9));
    const extent = Math.max(((2 * PI) / s) * widest, latN - latS);
    let near = Infinity;
    if (cx >= x && cx <= x + 1 && cy >= y && cy <= y + 1) near = v.D - 1;
    else {
      for (let j = 0; j <= 4; j++) {
        for (let i = 0; i <= 4; i++) {
          const p = rotated(v, tileLon(x + i / 4, s), tileLat(y + j / 4, s));
          near = Math.min(near, Math.hypot(p[0], p[1], v.D - p[2]));
        }
      }
    }
    return { visible, size: (extent / near) * v.s };
  }

  // Loads what the view needs, uploads a few decoded tiles, evicts old ones.
  update(v) {
    this.startedAt ??= v.now;
    this.now = v.now;
    this.nextRetry = Infinity;
    const frame = ++this.frame;
    const view = v.lon + ',' + v.lat + ',' + v.D + ',' + v.W + ',' + v.H + ',' + v.cx + ',' + v.cy;
    if (view !== this.lastView) {
      this.lastView = view;
      this.want = this.visibleTiles(v).sort((a, b) => b[3] - a[3]);
    }
    const keep = new Set();
    for (let z = MIN_Z; z <= 2; z++) {
      for (let y = 0; y < 1 << z; y++) {
        for (let x = 0; x < 1 << z; x++) {
          const t = this.tile(z, x, y);
          keep.add(t);
          t.used = frame;
          if (t.state === 'idle' && this.inflight < MAX_INFLIGHT) this.request(t);
        }
      }
    }
    for (const [z, x, y] of this.want) {
      const t = this.tile(z, x, y);
      keep.add(t);
      t.used = frame;
      // keep what fills in for it while it loads
      for (let k = 1; k <= z; k++) { const a = this.tiles.get(key(z - k, x >> k, y >> k)); if (a) a.used = frame; }
      if (z < this.maxZ) for (let i = 0; i < 4; i++) { const c = this.tiles.get(key(z + 1, x * 2 + (i & 1), y * 2 + (i >> 1))); if (c) c.used = frame; }
      if (t.state === 'idle' && this.inflight < MAX_INFLIGHT) this.request(t);
      if (z > SPLIT_Z) {
        const k = z - SPLIT_Z, b = this.tile(SPLIT_Z, x >> k, y >> k);
        keep.add(b);
        b.used = frame;
        if (b.state === 'idle' && this.inflight < MAX_INFLIGHT) this.request(b);
        const dz = Math.min(z, DEM_MAX_Z), dk = z - dz, d = this.dem(dz, x >> dk, y >> dk);
        d.used = frame;
        if (d.state === 'idle' && this.demInflight + this.demUploads.length < 8) this.requestDem(d);
      }
    }
    for (const t of this.tiles.values()) if (t.state === 'loading' && !keep.has(t)) t.ctrl.abort();
    for (let n = 0; n < 6 && this.uploads.length; n++) { const [t, img] = this.uploads.shift(); this.upload(t, img); }
    // one per frame: each costs a few milliseconds of main-thread work
    if (this.demUploads.length) { const [d, img] = this.demUploads.shift(); this.uploadDem(d, img); }
    const gl = this.gl;
    if (this.dems.size > 300) {
      const old = [...this.dems.values()].filter((d) => d.state !== 'loading' && frame - d.used > 120).sort((a, b) => a.used - b.used);
      for (const d of old.slice(0, this.dems.size - 250)) { if (d.tex) gl.deleteTexture(d.tex); this.dems.delete(key(d.z, d.x, d.y)); }
    }
    if (this.tiles.size > 600) {
      // Fast pans also leave idle entries for aborted or never-started tiles.
      const old = [...this.tiles.values()].filter((t) => (t.state === 'ready' || t.state === 'idle') && t.z > 2 && frame - t.used > 120).sort((a, b) => a.used - b.used);
      for (const t of old.slice(0, this.tiles.size - 500)) { if (t.tex) gl.deleteTexture(t.tex); this.tiles.delete(key(t.z, t.x, t.y)); }
    }
  }

  // True while a tile is still fading in.
  draw(v, o) {
    const gl = this.gl, U = this.U;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(U.u_proj, false, v.proj);
    gl.uniform3f(U.u_globe, v.cx, v.cy, v.globeR);
    gl.uniform1f(U.u_dpr, v.dpr);
    gl.uniform1f(U.u_height, v.H * v.dpr);
    gl.uniform2f(U.u_center, v.lon, v.lat);
    gl.uniform1f(U.u_dist, v.D);
    gl.uniform3f(U.u_sea, o.sea[0], o.sea[1], o.sea[2]);
    gl.uniform1i(U.u_img, 0);
    gl.uniform1i(U.u_lut, 1);
    gl.uniform1i(U.u_lut8, 2);
    gl.uniform1i(U.u_lutN, 3);
    gl.uniform1i(U.u_base, 4);
    gl.uniform1i(U.u_shade, 5);
    gl.uniform1i(U.u_border, 6);
    gl.uniform1f(U.u_hasborder, o.border ? 1 : 0);
    if (o.border) gl.uniform3f(U.u_bordercolor, o.border.color[0], o.border.color[1], o.border.color[2]);
    for (let i = 0; i < 3; i++) { gl.activeTexture(gl.TEXTURE1 + i); gl.bindTexture(gl.TEXTURE_3D, this.luts[i]); }
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, o.border ? o.border.tex : null);
    gl.activeTexture(gl.TEXTURE0);

    if (o.base) {
      gl.uniform1f(U.u_solid, 1);
      gl.uniform4f(U.u_tile, 1, 0, 0, 1);
      gl.uniform4f(U.u_texmap, 1, 1, 0, 0);
      gl.bindVertexArray(this.baseMesh.vao);
      gl.drawElements(gl.TRIANGLES, this.baseMesh.count, gl.UNSIGNED_SHORT, 0);
    }
    if (!o.imagery) { gl.bindVertexArray(null); return false; }

    // Tiles lie on one surface and never overlap, so the base sphere's depth
    // alone hides the far side; tiles test against it without writing depth,
    // which lets a tile fade in over what was drawn there before.
    const cxn = (v.lon + PI) / (2 * PI);
    gl.uniform1f(U.u_solid, 0);
    let boundMesh = null, fading = false;
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const draw = (z, x, y, src, alpha) => {
      const s = 1 << z, k = z - src.z, f = 1 / (1 << k);
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1f(U.u_grade, src.z <= SPLIT_Z ? 2 : 1);
      gl.uniform1f(U.u_lutmix, Math.max(0, Math.min(1, (src.z - 4) / 4)));
      let detail = 0, hasShade = 0;
      if (src.z > SPLIT_Z) {
        const kb = src.z - SPLIT_Z, base = this.ready(SPLIT_Z, src.x >> kb, src.y >> kb);
        if (base) {
          const fb = 1 / (1 << kb);
          gl.activeTexture(gl.TEXTURE4);
          gl.bindTexture(gl.TEXTURE_2D, base.tex);
          gl.uniform4f(U.u_basemap, fb, fb, (src.x - (base.x << kb)) * fb, (src.y - (base.y << kb)) * fb);
          gl.uniform1f(U.u_baselod, kb);
          detail = 1;
        }
        for (let dz = Math.min(src.z, DEM_MAX_Z); dz >= SPLIT_Z; dz--) {
          const kd = src.z - dz, d = this.dems.get(key(dz, src.x >> kd, src.y >> kd));
          if (!d || d.state !== 'ready') continue;
          const fd = 1 / (1 << kd);
          gl.activeTexture(gl.TEXTURE5);
          gl.bindTexture(gl.TEXTURE_2D, d.tex);
          gl.uniform4f(U.u_shademap, fd, fd, (src.x - (d.x << kd)) * fd, (src.y - (d.y << kd)) * fd);
          hasShade = 1;
          break;
        }
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.uniform1f(U.u_detail, detail);
      gl.uniform1f(U.u_hasshade, hasShade);
      gl.uniform1f(U.u_alpha, alpha * o.opacity);
      gl.uniform4f(U.u_tile, s, x - cxn * s, y, 0);
      gl.uniform4f(U.u_texmap, f, f, (x - (src.x << k)) * f, (y - (src.y << k)) * f);
      const mesh = z <= 4 ? this.bigTileMesh : this.tileMesh;
      if (mesh !== boundMesh) { gl.bindVertexArray(mesh.vao); boundMesh = mesh; }
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    };
    for (const [z, x, y] of this.want) {
      const t = this.ready(z, x, y);
      const alpha = t ? (o.fade > 0 ? Math.min(1, (v.now - t.readyAt) / o.fade) : 1) : 0;
      if (alpha < 1) {
        fading = fading || !!t;
        // until it has faded in: the nearest loaded ancestor, then any loaded
        // children (sharper, left from zooming in) on top
        for (let k = 1; k <= z - MIN_Z; k++) {
          const a = this.ready(z - k, x >> k, y >> k);
          if (a) { draw(z, x, y, a, 1); break; }
        }
        if (z < this.maxZ) {
          for (let i = 0; i < 4; i++) {
            const cx = x * 2 + (i & 1), cy = y * 2 + (i >> 1), c = this.ready(z + 1, cx, cy);
            if (c) draw(z + 1, cx, cy, c, 1);
          }
        }
      }
      if (t) draw(z, x, y, t, alpha);
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.bindVertexArray(null);
    return fading;
  }

  destroy() {
    const gl = this.gl;
    this.demController.abort();
    for (const t of this.tiles.values()) { if (t.state === 'loading') t.ctrl.abort(); if (t.tex) gl.deleteTexture(t.tex); }
    for (const d of this.dems.values()) if (d.tex) gl.deleteTexture(d.tex);
    for (const [, img] of this.uploads) img.close();
    for (const [, img] of this.demUploads) img.close();
    this.tiles.clear();
    this.dems.clear();
    this.uploads.length = this.demUploads.length = 0;
  }
}

// Camera-space position of a lon/lat (radians), as the shader computes it.
function rotated(v, lo, la) {
  const dl = lo - v.lon, cl = Math.cos(la);
  const x = cl * Math.sin(dl), y = Math.sin(la), z = cl * Math.cos(dl);
  const ca = Math.cos(v.lat), sa = Math.sin(v.lat);
  return [x, y * ca - z * sa, y * sa + z * ca];
}

// Angle from the view center to the nearest point of a lon/lat box (radians).
export function angleToBox(lon, lat, lonA, lonB, latS, latN) {
  const mid = (lonA + lonB) / 2, half = (lonB - lonA) / 2;
  const dl = ((((lon - mid + PI) % (2 * PI)) + 2 * PI) % (2 * PI)) - PI;
  const lo = Math.abs(dl) <= half ? lon : mid + Math.sign(dl) * half;
  const la = Math.max(latS, Math.min(latN, lat));
  const h = Math.sin((la - lat) / 2) ** 2 + Math.cos(lat) * Math.cos(la) * Math.sin((lo - lon) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
