// Fill layers: each feature's triangles on the sphere, coloured per feature
// from a small texture (one texel per feature, straight RGBA with the layer's
// opacity folded in). Only features that show anything are drawn, so a layer
// whose features are mostly transparent costs almost nothing.

import { program, uniforms } from './gl.js';

export const FEATURE_W = 512;

const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in float a_feature;
uniform mat4 u_matrix;
uniform sampler2D u_colors;
out vec4 v_color;
void main() {
  int f = int(a_feature + 0.5);
  v_color = texelFetch(u_colors, ivec2(f % ${FEATURE_W}, f / ${FEATURE_W}), 0);
  gl_Position = u_matrix * vec4(a_pos, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
in vec4 v_color; out vec4 o;
uniform float u_opacity;
uniform sampler2D u_border; uniform float u_hasborder; uniform vec3 u_bordercolor;
uniform vec3 u_globe; uniform float u_dpr; uniform float u_height;
void main() {
  vec3 c = v_color.rgb;
  // lines drawn above this layer cover it as they cover the imagery
  if (u_hasborder > 0.5) c = mix(c, u_bordercolor, texelFetch(u_border, ivec2(gl_FragCoord.xy), 0).r);
  vec2 css = vec2(gl_FragCoord.x, u_height - gl_FragCoord.y) / u_dpr;
  float edge = clamp((u_globe.z - length(css - u_globe.xy)) * u_dpr + 0.5, 0.0, 1.0);
  float a = v_color.a * u_opacity * edge;
  o = vec4(c * a, a);
}`;

let shared = null;
export function programFor(gl) {
  if (!shared || shared.gl !== gl || !gl.isProgram(shared.prog)) {
    const prog = program(gl, VS, FS);
    shared = { gl, prog, U: uniforms(gl, prog, ['u_matrix', 'u_colors', 'u_opacity', 'u_border', 'u_hasborder', 'u_bordercolor', 'u_globe', 'u_dpr', 'u_height']) };
  }
  return shared;
}

export class FillMesh {
  // `m` is buildFill's result for `count` features.
  constructor(gl, m, count) {
    this.gl = gl;
    const { prog, U } = programFor(gl);
    this.prog = prog;
    this.U = U;
    this.ranges = m.ranges;
    this.count = count;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, m.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.featBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.featBuf);
    gl.bufferData(gl.ARRAY_BUFFER, m.feature, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
    this.idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.colors = new Uint8Array(FEATURE_W * 4 * Math.max(1, Math.ceil(this.count / FEATURE_W)));
    this.tex = gl.createTexture();
    this.visible = [];
  }

  // colorOf(i) -> [r, g, b, a] straight, 0..1 (alpha includes fill-opacity).
  setColors(colorOf) {
    const c = this.colors;
    this.visible = [];
    for (let i = 0; i < this.count; i++) {
      const v = colorOf(i);
      const a = v ? v[3] : 0;
      c[i * 4] = v ? Math.round(v[0] * 255) : 0;
      c[i * 4 + 1] = v ? Math.round(v[1] * 255) : 0;
      c[i * 4 + 2] = v ? Math.round(v[2] * 255) : 0;
      c[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
      if (c[i * 4 + 3] > 0 && this.ranges[i] && this.ranges[i].count) this.visible.push(i);
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, FEATURE_W, c.length / 4 / FEATURE_W, 0, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  draw(v, opacity, border) {
    if (!this.visible.length || opacity <= 0) return;
    const gl = this.gl, U = this.U;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(U.u_matrix, false, v.matrix);
    gl.uniform1f(U.u_opacity, opacity);
    gl.uniform3f(U.u_globe, v.cx, v.cy, v.globeR);
    gl.uniform1f(U.u_dpr, v.dpr);
    gl.uniform1f(U.u_height, v.H * v.dpr);
    gl.uniform1i(U.u_colors, 0);
    gl.uniform1i(U.u_border, 6);
    gl.uniform1f(U.u_hasborder, border ? 1 : 0);
    if (border) gl.uniform3f(U.u_bordercolor, border.color[0], border.color[1], border.color[2]);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, border ? border.tex : null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    // contiguous visible features draw together
    let start = -1, end = -1;
    const flush = () => { if (start >= 0) gl.drawElements(gl.TRIANGLES, end - start, gl.UNSIGNED_INT, start * 4); };
    for (const i of this.visible) {
      const r = this.ranges[i];
      if (r.start === end) end = r.start + r.count;
      else { flush(); start = r.start; end = r.start + r.count; }
    }
    flush();
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  destroy() {
    const gl = this.gl;
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.posBuf);
    gl.deleteBuffer(this.featBuf);
    gl.deleteBuffer(this.idxBuf);
    gl.deleteTexture(this.tex);
  }
}
