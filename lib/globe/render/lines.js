// Line layers for overlays (hint circles, arcs, rings): joined polylines
// widened on screen with miter joins, so a translucent line has even alpha
// along its length. Colour and width come per feature from small textures;
// blur and dashes are per layer. Soft edges stand in for multisampling.

import { program, uniforms } from './gl.js';
import { buildLines, LINE_STRIDE } from '../geometry.js';
import { FEATURE_W } from './fills.js';

const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_prev;
layout(location = 2) in vec3 a_next;
layout(location = 3) in float a_side;
layout(location = 4) in float a_feature;
layout(location = 5) in float a_dist;
uniform mat4 u_matrix; uniform vec2 u_viewport; uniform float u_dpr; uniform float u_blur; uniform float u_radius;
uniform sampler2D u_colors; uniform sampler2D u_widths;
out vec4 v_color; out float v_across; out float v_half; out float v_feather; out float v_dist;
vec2 screen(vec4 c) { return c.xy / c.w * u_viewport * 0.5; }
void main() {
  ivec2 at = ivec2(int(a_feature + 0.5) % ${FEATURE_W}, int(a_feature + 0.5) / ${FEATURE_W});
  v_color = texelFetch(u_colors, at, 0);
  float width = texelFetch(u_widths, at, 0).r * u_dpr;
  vec4 c = u_matrix * vec4(a_pos, 1.0);
  vec2 p = screen(c), a = screen(u_matrix * vec4(a_prev, 1.0)), b = screen(u_matrix * vec4(a_next, 1.0));
  vec2 d0 = p - a, d1 = b - p;
  d0 = length(d0) > 1e-6 ? normalize(d0) : (length(d1) > 1e-6 ? normalize(d1) : vec2(1.0, 0.0));
  d1 = length(d1) > 1e-6 ? normalize(d1) : d0;
  vec2 n0 = vec2(-d0.y, d0.x), n1 = vec2(-d1.y, d1.x);
  vec2 miter = normalize(n0 + n1 + 1e-6 * n0);
  float k = 1.0 / max(0.5, dot(miter, n0));
  v_feather = max(1.0, u_blur * u_dpr);
  v_half = width * 0.5;
  float hw = v_half + v_feather;
  c.xy += miter * a_side * hw * k / (u_viewport * 0.5) * c.w;
  gl_Position = c;
  v_across = a_side * hw * k;
  v_dist = a_dist * u_radius * u_dpr / max(width, 1e-3);
}`;

const FS = `#version 300 es
precision mediump float;
in vec4 v_color; in float v_across; in float v_half; in float v_feather; in highp float v_dist; out vec4 o;
uniform float u_opacity; uniform vec4 u_dash;   // dash, gap (in line widths), total, on
uniform vec3 u_globe; uniform highp float u_dpr; uniform float u_height;
void main() {
  float cover = clamp((v_half + 0.5 * v_feather - abs(v_across)) / v_feather + 0.5, 0.0, 1.0);
  if (u_dash.w > 0.5 && mod(v_dist, u_dash.z) > u_dash.x) cover = 0.0;
  vec2 css = vec2(gl_FragCoord.x, u_height - gl_FragCoord.y) / u_dpr;
  float edge = clamp((u_globe.z - length(css - u_globe.xy)) * u_dpr + 0.5, 0.0, 1.0);
  float a = v_color.a * u_opacity * cover * edge;
  o = vec4(v_color.rgb * a, a);
}`;

let shared = null;
export function programFor(gl) {
  if (!shared || shared.gl !== gl || !gl.isProgram(shared.prog)) {
    const prog = program(gl, VS, FS);
    shared = { gl, prog, U: uniforms(gl, prog, ['u_matrix', 'u_viewport', 'u_dpr', 'u_blur', 'u_radius', 'u_colors', 'u_widths', 'u_opacity', 'u_dash', 'u_globe', 'u_height']) };
  }
  return shared;
}

export class LineMesh {
  constructor(gl, features) {
    this.gl = gl;
    const { prog, U } = programFor(gl);
    this.prog = prog;
    this.U = U;
    const m = buildLines(features);
    this.ranges = m.ranges;
    this.count = features.length;
    this.indexCount = m.indices.length;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
    const S = LINE_STRIDE * 4;
    const attr = (loc, size, offset) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, S, offset * 4); };
    attr(0, 3, 0); attr(1, 3, 3); attr(2, 3, 6); attr(3, 1, 9); attr(4, 1, 10); attr(5, 1, 11);
    this.idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const rows = Math.max(1, Math.ceil(this.count / FEATURE_W));
    this.colors = new Uint8Array(FEATURE_W * 4 * rows);
    this.widths = new Float32Array(FEATURE_W * rows);
    this.colorTex = gl.createTexture();
    this.widthTex = gl.createTexture();
    this.any = false;
  }

  // styleOf(i) -> { color: [r, g, b, a] straight 0..1 (opacity folded in), width CSS px }
  setStyle(styleOf) {
    const c = this.colors, w = this.widths;
    this.any = false;
    for (let i = 0; i < this.count; i++) {
      const s = styleOf(i);
      const col = s && s.color;
      c[i * 4] = col ? Math.round(col[0] * 255) : 0;
      c[i * 4 + 1] = col ? Math.round(col[1] * 255) : 0;
      c[i * 4 + 2] = col ? Math.round(col[2] * 255) : 0;
      c[i * 4 + 3] = col ? Math.round(Math.max(0, Math.min(1, col[3])) * 255) : 0;
      w[i] = s ? s.width : 0;
      if (c[i * 4 + 3] > 0 && w[i] > 0) this.any = true;
    }
    const gl = this.gl, rows = w.length / FEATURE_W;
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, FEATURE_W, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, this.widthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, FEATURE_W, rows, 0, gl.RED, gl.FLOAT, w);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  // o: { opacity, blur (CSS px), dash: [dash, gap] in line widths or null }
  draw(v, o) {
    if (!this.any || !this.indexCount || o.opacity <= 0) return;
    const gl = this.gl, U = this.U;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(U.u_matrix, false, v.matrix);
    gl.uniform2f(U.u_viewport, v.W * v.dpr, v.H * v.dpr);
    gl.uniform1f(U.u_dpr, v.dpr);
    gl.uniform1f(U.u_blur, o.blur || 0);
    gl.uniform1f(U.u_radius, v.radius);
    gl.uniform1f(U.u_opacity, o.opacity);
    const dash = o.dash && o.dash.length >= 2 ? o.dash : null;
    gl.uniform4f(U.u_dash, dash ? dash[0] : 0, dash ? dash[1] : 0, dash ? dash[0] + dash[1] : 1, dash ? 1 : 0);
    gl.uniform3f(U.u_globe, v.cx, v.cy, v.globeR);
    gl.uniform1f(U.u_height, v.H * v.dpr);
    gl.uniform1i(U.u_colors, 0);
    gl.uniform1i(U.u_widths, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.widthTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  destroy() {
    const gl = this.gl;
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.buf);
    gl.deleteBuffer(this.idxBuf);
    gl.deleteTexture(this.colorTex);
    gl.deleteTexture(this.widthTex);
  }
}
