// Circle layers (the arc's moving head): a screen-facing disc per point with
// radius, colour, opacity and blur per feature, soft-edged.

import { program, uniforms } from './gl.js';
import { buildPoints } from '../geometry.js';

const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec3 a_pos;
layout(location = 2) in vec4 a_color;   // straight rgba, opacity folded in
layout(location = 3) in vec2 a_size;    // radius CSS px, blur 0..1
uniform mat4 u_matrix; uniform vec2 u_viewport; uniform float u_dpr;
out vec2 v_at; out vec4 v_color; out float v_blur; out float v_r;
void main() {
  vec4 c = u_matrix * vec4(a_pos, 1.0);
  v_r = a_size.x * u_dpr;
  float r = v_r + 1.0;
  c.xy += a_corner * r / (u_viewport * 0.5) * c.w;
  gl_Position = c;
  v_at = a_corner * r;
  v_color = a_color;
  v_blur = a_size.y;
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 v_at; in vec4 v_color; in float v_blur; in float v_r; out vec4 o;
uniform vec3 u_globe; uniform highp float u_dpr; uniform float u_height;
void main() {
  float d = length(v_at);
  // blur widens the soft edge inward as a share of the radius
  float soft = max(1.0, v_blur * v_r);
  float a = v_color.a * clamp((v_r - d) / soft + (soft > 1.0 ? 0.0 : 0.5), 0.0, 1.0);
  vec2 css = vec2(gl_FragCoord.x, u_height - gl_FragCoord.y) / u_dpr;
  a *= clamp((u_globe.z - length(css - u_globe.xy)) * u_dpr + 0.5, 0.0, 1.0);
  o = vec4(v_color.rgb * a, a);
}`;

let shared = null;
export function programFor(gl) {
  if (!shared || shared.gl !== gl || !gl.isProgram(shared.prog)) {
    const prog = program(gl, VS, FS);
    shared = { gl, prog, U: uniforms(gl, prog, ['u_matrix', 'u_viewport', 'u_dpr', 'u_globe', 'u_height']) };
  }
  return shared;
}

export class CircleMesh {
  constructor(gl, features) {
    this.gl = gl;
    const { prog, U } = programFor(gl);
    this.prog = prog;
    this.U = U;
    const pts = buildPoints(features);
    this.n = pts.feature.length;
    this.feature = pts.feature;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.cornerBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pts.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    this.colorBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuf);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    this.sizeBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sizeBuf);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
    this.any = false;
  }

  // styleOf(featureIndex) -> { color: [r, g, b, a], radius, blur } or null
  setStyle(styleOf) {
    const colors = new Float32Array(this.n * 4), sizes = new Float32Array(this.n * 2);
    this.any = false;
    for (let i = 0; i < this.n; i++) {
      const s = styleOf(this.feature[i]);
      if (!s) continue;
      colors.set(s.color, i * 4);
      sizes[i * 2] = s.radius;
      sizes[i * 2 + 1] = s.blur;
      if (s.color[3] > 0 && s.radius > 0) this.any = true;
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuf);
    gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sizeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, sizes, gl.DYNAMIC_DRAW);
  }

  draw(v) {
    if (!this.any || !this.n) return;
    const gl = this.gl, U = this.U;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(U.u_matrix, false, v.matrix);
    gl.uniform2f(U.u_viewport, v.W * v.dpr, v.H * v.dpr);
    gl.uniform1f(U.u_dpr, v.dpr);
    gl.uniform3f(U.u_globe, v.cx, v.cy, v.globeR);
    gl.uniform1f(U.u_height, v.H * v.dpr);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  destroy() {
    const gl = this.gl;
    gl.deleteVertexArray(this.vao);
    for (const b of [this.cornerBuf, this.posBuf, this.colorBuf, this.sizeBuf]) gl.deleteBuffer(b);
  }
}
