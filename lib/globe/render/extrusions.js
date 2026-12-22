// Fill-extrusion layers (Capitals' beacon columns): each polygon raised from
// its base to its height in metres above the sphere, walls and a top, lit
// from one side and darker toward the ground with the vertical gradient. A
// depth-only pass first keeps the nearest surface per pixel, so the
// translucent column shows one layer, as one solid object would.

import { program, uniforms } from './gl.js';
import { buildFill } from '../geometry.js';

const EARTH_M = 6371008.8;

const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec4 a_color;    // straight rgb, shade
uniform mat4 u_matrix;
out vec4 v_color;
void main() {
  // light from the upper left of the view, toward the planet
  vec4 n = u_matrix * vec4(a_normal, 0.0);
  float lit = 0.72 + 0.28 * clamp(dot(normalize(n.xy + 1e-6), normalize(vec2(-0.6, 0.8))), -1.0, 1.0);
  v_color = vec4(a_color.rgb * lit * a_color.a, 1.0);
  gl_Position = u_matrix * vec4(a_pos, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
in vec4 v_color; out vec4 o;
uniform float u_opacity;
void main() { o = vec4(v_color.rgb * u_opacity, u_opacity); }`;

let shared = null;
export function programFor(gl) {
  if (!shared || shared.gl !== gl || !gl.isProgram(shared.prog)) {
    const prog = program(gl, VS, FS);
    shared = { gl, prog, U: uniforms(gl, prog, ['u_matrix', 'u_opacity']) };
  }
  return shared;
}

export class ExtrusionMesh {
  constructor(gl, features) {
    this.gl = gl;
    const { prog, U } = programFor(gl);
    this.prog = prog;
    this.U = U;
    this.features = features;
    this.count = 0;
    this.vao = gl.createVertexArray();
    this.buf = gl.createBuffer();
    this.idxBuf = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    const S = 10 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, S, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, S, 24);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bindVertexArray(null);
  }

  // styleOf(i) -> { color: [r, g, b], base, height (metres), gradient } or null
  setStyle(styleOf) {
    const verts = [], idx = [];
    const push = (p, n, c, shade) => { verts.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], shade); return verts.length / 10 - 1; };
    this.features.forEach((f, i) => {
      const s = styleOf(i);
      if (!s || !f.geometry || s.height <= s.base) return;
      const kb = 1 + s.base / EARTH_M, kt = 1 + s.height / EARTH_M;
      const bottom = s.gradient ? 0.7 : 1;
      const top = buildFill([f]);
      const t0 = verts.length / 10;
      for (let v = 0; v < top.positions.length; v += 3) {
        const p = [top.positions[v], top.positions[v + 1], top.positions[v + 2]];
        push(p.map((x) => x * kt), p, s.color, 1);
      }
      for (const k of top.indices) idx.push(t0 + k);
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
      for (const rings of polys) {
        const ring = rings[0].map(([lo, la]) => world(lo, la));
        const center = norm(ring.reduce(add, [0, 0, 0]));
        for (let j = 0; j + 1 < ring.length; j++) {
          const a = ring[j], b = ring[j + 1];
          // outward from the column's axis through the edge's middle
          const n = norm(sub(norm(add(a, b)), center));
          const w0 = push(scale(a, kb), n, s.color, bottom), w1 = push(scale(b, kb), n, s.color, bottom);
          const w2 = push(scale(a, kt), n, s.color, 1), w3 = push(scale(b, kt), n, s.color, 1);
          idx.push(w0, w1, w2, w1, w3, w2);
        }
      }
    });
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    this.count = idx.length;
  }

  draw(v, opacity) {
    if (!this.count || opacity <= 0) return;
    const gl = this.gl, U = this.U;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(U.u_matrix, false, v.matrix);
    gl.uniform1f(U.u_opacity, opacity);
    gl.bindVertexArray(this.vao);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.colorMask(false, false, false, false);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
    gl.colorMask(true, true, true, true);
    gl.depthFunc(gl.EQUAL);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
    gl.disable(gl.BLEND);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = this.gl;
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.buf);
    gl.deleteBuffer(this.idxBuf);
  }
}

function world(lng, lat) {
  const lo = (lng * Math.PI) / 180, la = (lat * Math.PI) / 180, c = Math.cos(la);
  return [c * Math.sin(lo), Math.sin(la), c * Math.cos(lo)];
}
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
