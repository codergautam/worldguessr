// The quiz kit's sky and planet decor, drawn in the canvas so the page
// composites one opaque layer: the space colour, three tiled star layers
// (620 px tiles, drifting at 1.2, 2.6 and 4.4 px per degree against the
// camera's turn, as distant stars do), three shooting stars on 7, 11 and 16 s
// loops, the halo around the planet, and the planet's shade (a soft highlight
// up and to the left over a darkening toward the rim), which sits over every
// map layer.

import { program, uniforms, fullscreen, FULLSCREEN_VS } from './gl.js';

const SKY_FS = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 u_size;        // CSS px
uniform float u_dpr;
uniform vec2 u_offsets[3];  // per star layer, CSS px
uniform vec3 u_globe;       // planet center x, y, radius (CSS px)
uniform vec3 u_space;
uniform vec4 u_glow;        // rgb, alpha
uniform vec3 u_shoot;       // seconds since start, shooting stars on, unused
float dotAt(vec2 p, vec2 at, float r) { return max(0.0, 1.0 - length(p - at) / r); }
vec3 over(vec3 base, vec3 c, float a) { return mix(base, c, clamp(a, 0.0, 1.0)); }
void main() {
  vec2 css = vec2(gl_FragCoord.x, u_size.y * u_dpr - gl_FragCoord.y) / u_dpr;
  vec3 col = u_space;
  const vec3 cool = vec3(214.0, 230.0, 255.0) / 255.0, warm = vec3(255.0, 244.0, 214.0) / 255.0;
  const vec3 cool2 = vec3(232.0, 242.0, 255.0) / 255.0, warm2 = vec3(255.0, 246.0, 222.0) / 255.0;
  vec2 p = mod(css - u_offsets[0], 620.0);
  col = over(col, cool, 0.45 * dotAt(p, vec2(34, 46), 0.8));
  col = over(col, cool, 0.40 * dotAt(p, vec2(128, 310), 0.8));
  col = over(col, warm, 0.42 * dotAt(p, vec2(214, 92), 0.7));
  col = over(col, cool, 0.40 * dotAt(p, vec2(282, 524), 0.8));
  col = over(col, cool, 0.45 * dotAt(p, vec2(352, 214), 0.7));
  col = over(col, warm, 0.40 * dotAt(p, vec2(436, 412), 0.8));
  col = over(col, cool, 0.42 * dotAt(p, vec2(502, 68), 0.7));
  col = over(col, cool, 0.40 * dotAt(p, vec2(566, 334), 0.8));
  col = over(col, cool, 0.45 * dotAt(p, vec2(84, 472), 0.7));
  col = over(col, cool, 0.40 * dotAt(p, vec2(392, 598), 0.8));
  p = mod(css - u_offsets[1], 620.0);
  col = over(col, cool, 0.65 * dotAt(p, vec2(72, 168), 1.1));
  col = over(col, cool, 0.60 * dotAt(p, vec2(248, 36), 1.0));
  col = over(col, warm, 0.62 * dotAt(p, vec2(318, 382), 1.2));
  col = over(col, cool, 0.65 * dotAt(p, vec2(468, 262), 1.0));
  col = over(col, cool, 0.60 * dotAt(p, vec2(590, 496), 1.1));
  col = over(col, cool, 0.62 * dotAt(p, vec2(162, 560), 1.0));
  col = over(col, cool, 0.60 * dotAt(p, vec2(532, 122), 1.2));
  p = mod(css - u_offsets[2], 620.0);
  col = over(col, cool2, 0.90 * dotAt(p, vec2(196, 238), 1.6));
  col = over(col, warm2, 0.85 * dotAt(p, vec2(412, 498), 1.4));
  col = over(col, cool2, 0.90 * dotAt(p, vec2(548, 196), 1.8));
  col = over(col, cool2, 0.85 * dotAt(p, vec2(46, 590), 1.4));
  col = over(col, cool2, 0.88 * dotAt(p, vec2(330, 108), 1.5));
  // shooting stars: a 130 x 2 px streak tilted 35 degrees, moving 500 px
  // down-left over the first 96% of each loop, seen from 88% to 96%
  if (u_shoot.y > 0.5) {
    vec2 axis = vec2(0.81915, -0.57358), nrm = vec2(0.57358, 0.81915);
    for (int i = 0; i < 3; i++) {
      vec2 at = i == 0 ? vec2(0.40, 0.12) : i == 1 ? vec2(0.82, 0.22) : vec2(0.92, 0.58);
      float period = i == 0 ? 7.0 : i == 1 ? 11.0 : 16.0, delay = i == 0 ? 2.5 : i == 1 ? 6.0 : 11.0;
      if (u_shoot.x < delay) continue;
      float t = mod(u_shoot.x - delay, period) / period;
      float a = t < 0.88 ? 0.0 : t < 0.89 ? (t - 0.88) / 0.01 : t < 0.96 ? 1.0 - (t - 0.89) / 0.07 : 0.0;
      if (a <= 0.0) continue;
      vec2 center = at * u_size + vec2(65.0, 1.0) + axis * (-500.0 * min(t, 0.96) / 0.96);
      vec2 q = css - center;
      float u = dot(q, axis) + 65.0, v = abs(dot(q, nrm));
      if (u < 0.0 || u > 130.0 || v > 1.5) continue;
      float s = u / 130.0;
      vec4 g = s < 0.4 ? mix(vec4(1.0, 1.0, 1.0, 0.95), vec4(160.0 / 255.0, 210.0 / 255.0, 1.0, 0.4), s / 0.4)
                       : mix(vec4(160.0 / 255.0, 210.0 / 255.0, 1.0, 0.4), vec4(1.0, 1.0, 1.0, 0.0), (s - 0.4) / 0.6);
      col = over(col, g.rgb, g.a * a * clamp(1.5 - v, 0.0, 1.0));
    }
  }
  // halo: radial gradient over a box 2.6 planet radii wide
  float d = length(css - u_globe.xy) / (1.3 * u_globe.z);
  float glow = d < 0.765 ? 0.24 : d < 0.82 ? mix(0.24, 0.08, (d - 0.765) / 0.055)
             : d < 0.9 ? mix(0.08, 0.02, (d - 0.82) / 0.08) : d < 1.0 ? mix(0.02, 0.0, (d - 0.9) / 0.1) : 0.0;
  col = over(col, u_glow.rgb, glow * u_glow.a);
  o = vec4(col, 1.0);
}`;

const SHADE_FS = `#version 300 es
precision highp float;
out vec4 o;
uniform float u_dpr; uniform float u_height;
uniform vec3 u_globe;   // planet center x, y, radius (CSS px)
uniform float u_alpha;
void main() {
  vec2 css = vec2(gl_FragCoord.x, u_height - gl_FragCoord.y) / u_dpr;
  float edge = clamp((u_globe.z - length(css - u_globe.xy)) * u_dpr + 0.5, 0.0, 1.0);
  vec2 box = (css - (u_globe.xy - u_globe.z)) / (2.0 * u_globe.z);
  float rim = length(box - 0.5) / 0.7071;
  float dark = rim < 0.56 ? 0.0 : rim < 0.8 ? 0.16 * (rim - 0.56) / 0.24 : 0.16 + 0.32 * (rim - 0.8) / 0.2;
  float hl = 0.1 * max(0.0, 1.0 - length(box - vec2(0.32, 0.26)) / 1.0054 / 0.46);
  // highlight over darkening, premultiplied
  float k = u_alpha * edge;
  o = vec4(vec3(hl) * k, (1.0 - (1.0 - dark) * (1.0 - hl)) * k);
}`;

export class Sky {
  constructor(gl) {
    this.gl = gl;
    this.vao = fullscreen(gl);
    this.sky = program(gl, FULLSCREEN_VS, SKY_FS, { a_pos: 0 });
    this.SU = uniforms(gl, this.sky, ['u_size', 'u_dpr', 'u_offsets', 'u_globe', 'u_space', 'u_glow', 'u_shoot']);
    this.shade = program(gl, FULLSCREEN_VS, SHADE_FS, { a_pos: 0 });
    this.HU = uniforms(gl, this.shade, ['u_dpr', 'u_height', 'u_globe', 'u_alpha']);
    this.t0 = performance.now();
  }

  seconds(now) {
    return (now - this.t0) / 1000;
  }

  // Milliseconds until a shooting star next shows, 0 while one is showing.
  nextShootingStar(now) {
    const s = this.seconds(now);
    let next = Infinity;
    for (const [period, delay] of [[7, 2.5], [11, 6], [16, 11]]) {
      if (s < delay) { next = Math.min(next, (delay + 0.88 * period - s) * 1000); continue; }
      const t = ((s - delay) % period) / period;
      if (t >= 0.88 && t < 0.96) return 0;
      next = Math.min(next, ((t < 0.88 ? 0.88 - t : 1.88 - t) * period) * 1000);
    }
    return next;
  }

  // Skipped once the planet covers the screen.
  draw(v, o) {
    if (Math.hypot(Math.max(v.cx, v.W - v.cx), Math.max(v.cy, v.H - v.cy)) < v.globeR * 0.98) return;
    const gl = this.gl, U = this.SU;
    const offsets = [1.2, 2.6, 4.4].flatMap((f) => [((((v.lng * f) % 620) + 620) % 620) - 620, -v.latDeg * f - 620]);
    gl.useProgram(this.sky);
    gl.uniform2f(U.u_size, v.W, v.H);
    gl.uniform1f(U.u_dpr, v.dpr);
    gl.uniform2fv(U.u_offsets, offsets);
    gl.uniform3f(U.u_globe, v.cx, v.cy, v.globeR);
    gl.uniform3f(U.u_space, o.space[0], o.space[1], o.space[2]);
    gl.uniform4f(U.u_glow, o.glow[0], o.glow[1], o.glow[2], o.glowAlpha);
    gl.uniform3f(U.u_shoot, this.seconds(v.now), o.shooting ? 1 : 0, 0);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
  }

  // Over the planet's square only, scissored.
  drawShade(v, alpha) {
    if (alpha <= 0) return;
    const gl = this.gl, U = this.HU, r = v.globeR + 1;
    const x0 = Math.max(0, Math.floor((v.cx - r) * v.dpr)), y0 = Math.max(0, Math.floor((v.H - v.cy - r) * v.dpr));
    const x1 = Math.min(v.W * v.dpr, Math.ceil((v.cx + r) * v.dpr)), y1 = Math.min(v.H * v.dpr, Math.ceil((v.H - v.cy + r) * v.dpr));
    if (x1 <= x0 || y1 <= y0) return;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x0, y0, x1 - x0, y1 - y0);
    gl.useProgram(this.shade);
    gl.uniform1f(U.u_dpr, v.dpr);
    gl.uniform1f(U.u_height, v.H * v.dpr);
    gl.uniform3f(U.u_globe, v.cx, v.cy, v.globeR);
    gl.uniform1f(U.u_alpha, alpha);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
  }
}
