// Dense lines of one colour (country borders), drawn as their coverage into a
// one-channel layer the size of the canvas before the frame. The layers under
// them in the style (imagery, fills) blend the line colour in by that
// coverage, which puts the lines above them without a separate screen pass
// and without multisampling.
//
// Each segment is one instance of a 4-vertex strip, widened on screen with
// round, soft ends. Every level snaps points to a grid (finer levels for
// closer zooms), so a border two features share is identical in both and is
// kept once, remembering both features; its opacity is the stronger of the
// two. Segments are grouped by 10 degree cell so only cells near the view are
// drawn, and the layer keeps the highest coverage where segments overlap.
//
// Building a level walks every point of every border, too long for one
// frame on a phone, so levels build a few milliseconds at a time between
// frames: the one the view needs first, then its neighbours, so a zoom finds
// its next level ready. Until then the nearest built level is drawn.

import { program, uniforms } from './gl.js';
import { angleToBox } from './tiles.js';
import { job, schedule, cancel } from '../background.js';

const PI = Math.PI;
const GRIDS = [0.6, 0.3, 0.12, 0.05, 0.02, 0.008, 0];   // degrees; 0 keeps the source's points
const CELL = 10;
const MAX_EDGE_DEG = 1;
const OPACITY_W = 512;

const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;   // along (0 at A, 1 at B), side (-1, 1)
layout(location = 1) in vec4 a_seg;      // lon, lat of A then B, radians
layout(location = 2) in vec2 a_feat;     // the one or two features the segment borders
uniform mat4 u_matrix; uniform vec2 u_viewport; uniform float u_width; uniform float u_dist;
uniform sampler2D u_opacity;
out vec3 v_line;   // device px: along from A, across from the middle, length
out float v_alpha;
vec3 world(vec2 ll) { return vec3(cos(ll.y) * sin(ll.x), sin(ll.y), cos(ll.y) * cos(ll.x)); }
float opacity(float f) {
  if (f < 0.0) return 0.0;
  return texelFetch(u_opacity, ivec2(int(mod(f, ${OPACITY_W}.0)), int(f / ${OPACITY_W}.0)), 0).r;
}
void main() {
  v_alpha = max(opacity(a_feat.x), opacity(a_feat.y));
  vec4 a = u_matrix * vec4(world(a_seg.xy), 1.0), b = u_matrix * vec4(world(a_seg.zw), 1.0);
  // nothing to draw: both ends past the horizon (w grows with distance), or hidden
  float horizon = u_dist - 1.0 / u_dist;
  if ((a.w > horizon && b.w > horizon) || v_alpha <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); v_line = vec3(0.0); return; }
  vec2 half_ = u_viewport * 0.5;
  vec2 d = b.xy / b.w * half_ - a.xy / a.w * half_;
  float len = length(d);
  d = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-d.y, d.x);
  vec4 c = a_corner.x < 0.5 ? a : b;
  // widen by the line plus a device pixel each side for its soft edge, and
  // extend past each end by as much for the round ends
  float hw = u_width * 0.5 + 1.0;
  vec2 off = (n * a_corner.y + d * (a_corner.x < 0.5 ? -1.0 : 1.0)) * hw;
  c.xy += off / half_ * c.w;
  gl_Position = c;
  v_line = vec3(a_corner.x < 0.5 ? -hw : len + hw, a_corner.y * hw, len);
}`;

const FS = `#version 300 es
precision mediump float;
uniform highp float u_width; in highp vec3 v_line; in float v_alpha; out vec4 o;
void main() {
  // coverage of this pixel by the segment with round ends
  float past = max(0.0, max(-v_line.x, v_line.x - v_line.z));
  float cover = clamp(u_width * 0.5 + 0.5 - length(vec2(past, v_line.y)), 0.0, 1.0);
  o = vec4(v_alpha * cover, 0.0, 0.0, 1.0);
}`;

export class CoverLines {
  constructor(gl) {
    this.gl = gl;
    this.prog = program(gl, VS, FS);
    this.U = uniforms(gl, this.prog, ['u_matrix', 'u_viewport', 'u_width', 'u_dist', 'u_opacity']);
    this.tex = gl.createTexture();
    this.fbo = gl.createFramebuffer();
    this.size = '';
    this.opacityTex = gl.createTexture();
    this.levels = null;
    this.features = null;
    this.wanted = -1;
    this.onBuilt = null;
    this.corner = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  }

  // `features` are GeoJSON features (Polygon / MultiPolygon / lines); those
  // `include` rejects keep their index slot but draw nothing.
  setFeatures(features, include = () => true) {
    this.destroyLevels();
    this.features = features;
    this.include = include;
    this.levels = GRIDS.map((g) => ({ grid: g || 0.001, built: null, job: null }));
    this.wanted = -1;
    this.count = features.length;
    this.opacity = new Uint8Array(OPACITY_W * Math.max(1, Math.ceil(features.length / OPACITY_W)));
  }

  // Builds a level, yielding every few thousand points.
  *build(level) {
    const gl = this.gl, step = level.grid;
    const seen = new Map();   // segment key -> index into list
    const cells = new Map();  // cell -> { segs: [], feats: [] }
    const r = (PI / 180) * step;
    let work = 0;
    for (let fi = 0; fi < this.features.length; fi++) {
      const f = this.features[fi];
      if (!f || !f.geometry || !this.include(f)) continue;
      for (const line of lines(f.geometry)) {
        let px = null, py = null;
        for (const [lo, la] of dense(line)) {
          if (++work > 4000) { work = 0; yield; }
          const qx = Math.round(lo / step), qy = Math.round(la / step);
          if (qx === px && qy === py) continue;
          if (px !== null && Math.abs(qx - px) * step < 180) {
            const k = px < qx || (px === qx && py < qy) ? px + ',' + py + ',' + qx + ',' + qy : qx + ',' + qy + ',' + px + ',' + py;
            const had = seen.get(k);
            if (had) {
              if (had.feats[had.i * 2] !== fi) had.feats[had.i * 2 + 1] = fi;
            } else {
              const cell = Math.floor(((px + qx) / 2 * step + 180) / CELL) + ',' + Math.floor(((py + qy) / 2 * step + 90) / CELL);
              let c = cells.get(cell);
              if (!c) cells.set(cell, (c = { segs: [], feats: [] }));
              c.segs.push(px * r, py * r, qx * r, qy * r);
              c.feats.push(fi, -1);
              seen.set(k, { feats: c.feats, i: c.feats.length / 2 - 1 });
            }
          }
          px = qx; py = qy;
        }
      }
    }
    yield;
    let total = 0;
    for (const c of cells.values()) total += c.segs.length / 4;
    const segs = new Float32Array(total * 4), feats = new Float32Array(total * 2);
    const ranges = [];
    let at = 0;
    for (const [cell, c] of cells) {
      const [cx, cy] = cell.split(',').map(Number);
      ranges.push({ lonA: ((cx * CELL - 180) * PI) / 180, lonB: (((cx + 1) * CELL - 180) * PI) / 180,
        latS: ((cy * CELL - 90) * PI) / 180, latN: (((cy + 1) * CELL - 90) * PI) / 180, start: at, count: c.segs.length / 4 });
      segs.set(c.segs, at * 4);
      feats.set(c.feats, at * 2);
      at += c.segs.length / 4;
    }
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corner);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const segBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, segBuf);
    gl.bufferData(gl.ARRAY_BUFFER, segs, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribDivisor(1, 1);
    const featBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, featBuf);
    gl.bufferData(gl.ARRAY_BUFFER, feats, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
    level.built = { vao, segBuf, featBuf, ranges };
  }

  // Queues the level at index i first, then its neighbours.
  want(i) {
    if (i === this.wanted) return;
    this.wanted = i;
    for (const j of [i - 1, i + 1, i]) {
      const l = this.levels[j];
      if (!l || l.built) continue;
      if (!l.job) l.job = job(this.build(l), () => { l.job = null; if (this.onBuilt) this.onBuilt(); });
      schedule(l.job, true);
    }
  }

  // Per-feature opacity, 0..1.
  setOpacity(fn) {
    for (let i = 0; i < this.count; i++) this.opacity[i] = Math.round(Math.max(0, Math.min(1, fn(i))) * 255);
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.opacityTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, OPACITY_W, this.opacity.length / OPACITY_W, 0, gl.RED, gl.UNSIGNED_BYTE, this.opacity);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.activeTexture(gl.TEXTURE0);
  }

  sizeLayer(w, h) {
    const size = w + 'x' + h;
    if (size === this.size) return;
    this.size = size;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // Draws the coverage layer; `width` in CSS px. Returns the layer texture.
  draw(v, width) {
    if (!this.levels) return null;
    // the coarsest level whose grid stays under 1.2 CSS px here
    const k = v.radius, L = this.levels;
    let i = L.findIndex((l) => ((l.grid * PI) / 180) * k <= 1.2);
    if (i < 0) i = L.length - 1;
    this.want(i);
    let level = null;
    for (let d = 0; d < L.length && !level; d++) level = (L[i - d] && L[i - d].built ? L[i - d] : null) || (L[i + d] && L[i + d].built ? L[i + d] : null);
    if (!level) return null;
    const gl = this.gl, U = this.U, w = v.W * v.dpr, h = v.H * v.dpr;
    this.sizeLayer(Math.round(w), Math.round(h));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, Math.round(w), Math.round(h));
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(U.u_matrix, false, v.matrix);
    gl.uniform2f(U.u_viewport, w, h);
    gl.uniform1f(U.u_width, width * v.dpr);
    gl.uniform1f(U.u_dist, v.D);
    gl.uniform1i(U.u_opacity, 7);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.opacityTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    const b = level.built;
    gl.bindVertexArray(b.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.segBuf);
    for (const r of b.ranges) {
      if (angleToBox(v.lon, v.lat, r.lonA, r.lonB, r.latS, r.latN) > v.reach + 0.01) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, b.segBuf);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 16, r.start * 16);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.featBuf);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 8, r.start * 8);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r.count);
    }
    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return this.tex;
  }

  // Whether the view is waiting for its first level.
  pending() {
    return !!this.levels && this.levels.some((l) => l.job) && !this.levels.some((l) => l.built);
  }

  destroyLevels() {
    if (!this.levels) return;
    const gl = this.gl;
    for (const l of this.levels) {
      if (l.job) cancel(l.job);
      if (!l.built) continue;
      gl.deleteVertexArray(l.built.vao);
      gl.deleteBuffer(l.built.segBuf);
      gl.deleteBuffer(l.built.featBuf);
    }
    this.levels = null;
  }

  destroy() {
    this.destroyLevels();
    const gl = this.gl;
    gl.deleteTexture(this.tex);
    gl.deleteTexture(this.opacityTex);
    gl.deleteFramebuffer(this.fbo);
    gl.deleteBuffer(this.corner);
  }
}

// A line's points with more added along long edges, at most MAX_EDGE_DEG
// apart. Data edges run straight in longitude and latitude, as the fills
// draw them (the 49th parallel is a single edge); drawn as one segment
// it would cut well north of the parallel. Points depend only on an edge's
// ends, so a border two countries share densifies the same in both.
function* dense(line) {
  let prev = null;
  for (const p of line) {
    if (prev) {
      const dx = p[0] - prev[0], dy = p[1] - prev[1];
      const n = Math.abs(dx) < 180 ? Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / MAX_EDGE_DEG) : 1;
      for (let i = 1; i < n; i++) yield [prev[0] + (dx * i) / n, prev[1] + (dy * i) / n];
    }
    yield p;
    prev = p;
  }
}

// Every ring and line of a geometry as coordinate lists.
function lines(g) {
  switch (g.type) {
    case 'Polygon': return g.coordinates;
    case 'MultiPolygon': return g.coordinates.flat();
    case 'LineString': return [g.coordinates];
    case 'MultiLineString': return g.coordinates;
    default: return [];
  }
}
