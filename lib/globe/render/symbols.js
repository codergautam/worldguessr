// Text labels from vector tiles (the Capitals names): the place points of
// OpenMapTiles vector tiles, decoded here, placed on screen with collision
// (higher layers first, then by sort key), and drawn as quads from a text
// atlas rasterised with the page's canvas (fill over a halo).

import { program, uniforms } from './gl.js';
import { angleToBox } from './tiles.js';

const PI = Math.PI;
const ATLAS = 2048;
const FONT = '"Noto Sans", "Helvetica Neue", Arial, sans-serif';

// ---- vector tiles -------------------------------------------------------------

// Reads the point features of one layer of a Mapbox Vector Tile.
function decodePoints(buf, layerName) {
  const bytes = new Uint8Array(buf);
  let pos = 0;
  const varint = () => {
    let r = 0, s = 0, b;
    do { b = bytes[pos++]; r += (b & 0x7f) * Math.pow(2, s); s += 7; } while (b & 0x80);
    return r;
  };
  const str = (end) => new TextDecoder().decode(bytes.subarray(pos, (pos = end)));
  const skip = (wire) => {
    if (wire === 0) varint();
    else if (wire === 1) pos += 8;
    else if (wire === 2) pos += varint();
    else if (wire === 5) pos += 4;
  };
  const out = [];
  while (pos < bytes.length) {
    const tag = varint();
    if (tag >> 3 !== 3 || (tag & 7) !== 2) { skip(tag & 7); continue; }
    const end = varint() + pos;
    let name = '', extent = 4096;
    const keys = [], values = [], feats = [];
    while (pos < end) {
      const t = varint(), f = t >> 3, w = t & 7;
      if (f === 1 && w === 2) name = str(varint() + pos);
      else if (f === 3 && w === 2) keys.push(str(varint() + pos));
      else if (f === 5 && w === 0) extent = varint();
      else if (f === 2 && w === 2) { const len = varint(); feats.push([pos, pos + len]); pos += len; }
      else if (f === 4 && w === 2) {
        const vEnd = varint() + pos;
        let val = null;
        while (pos < vEnd) {
          const vt = varint(), vf = vt >> 3;
          if (vf === 1) val = str(varint() + pos);
          else if (vf === 2) { val = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getFloat32(0, true); pos += 4; }
          else if (vf === 3) { val = new DataView(bytes.buffer, bytes.byteOffset + pos, 8).getFloat64(0, true); pos += 8; }
          else if (vf === 4 || vf === 5) val = varint();
          else if (vf === 6) { const n = varint(); val = n % 2 ? -(n + 1) / 2 : n / 2; }
          else if (vf === 7) val = !!varint();
          else skip(vt & 7);
        }
        values.push(val);
      } else skip(w);
    }
    if (name !== layerName) { pos = end; continue; }
    const after = pos;
    for (const [a, b] of feats) {
      pos = a;
      let type = 0, tags = [], geom = [];
      while (pos < b) {
        const t = varint(), f = t >> 3;
        if (f === 2) { const e = varint() + pos; while (pos < e) tags.push(varint()); }
        else if (f === 3) type = varint();
        else if (f === 4) { const e = varint() + pos; while (pos < e) geom.push(varint()); }
        else skip(t & 7);
      }
      if (type !== 1 || geom.length < 3) continue;
      const zz = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
      const properties = {};
      for (let i = 0; i + 1 < tags.length; i += 2) properties[keys[tags[i]]] = values[tags[i + 1]];
      out.push({ x: zz(geom[1]) / extent, y: zz(geom[2]) / extent, properties });
    }
    pos = after;
  }
  return out;
}

export class VectorSource {
  constructor(spec, onChange) {
    this.spec = spec;
    this.maxzoom = spec.maxzoom ?? 14;
    this.minzoom = spec.minzoom ?? 0;
    this.template = spec.tiles ? spec.tiles[0] : null;
    this.tiles = new Map();
    this.onChange = onChange;
    this.inflight = 0;
    if (!this.template && spec.url) {
      fetch(spec.url).then((r) => r.json()).then((tj) => {
        this.template = tj.tiles && tj.tiles[0];
        this.maxzoom = Math.min(spec.maxzoom ?? 99, tj.maxzoom ?? 14);
        this.minzoom = tj.minzoom ?? 0;
        onChange();
      }).catch(() => {});
    }
  }

  // Place points of the tiles covering the view, at lon/lat in degrees.
  points(v, layerName) {
    if (!this.template) return [];
    const z = Math.max(this.minzoom, Math.min(this.maxzoom, Math.floor(v.zoom)));
    const n = 1 << z, out = [];
    const tlat = (y) => Math.atan(Math.sinh(PI * (1 - (2 * y) / n)));
    for (let y = 0; y < n; y++) {
      const latN = tlat(y), latS = tlat(y + 1);
      for (let x = 0; x < n; x++) {
        const lonA = (x / n) * 2 * PI - PI, lonB = ((x + 1) / n) * 2 * PI - PI;
        if (n > 4 && angleToBox(v.lon, v.lat, lonA, lonB, latS, latN) > v.reach) continue;
        const t = this.tile(z, x, y);
        let src = t, k = 0;
        while (src && !src.points && k < z) { k++; src = this.tiles.get(`${z - k}/${x >> k}/${y >> k}`); }
        if (!src || !src.points) continue;
        // a parent standing in shows only its own part of this tile
        for (const p of src.points) {
          if (k && (Math.floor(p.tx * (1 << k)) !== (x - ((x >> k) << k)) || Math.floor(p.ty * (1 << k)) !== (y - ((y >> k) << k)))) continue;
          out.push(p);
        }
      }
    }
    return out;
  }

  tile(z, x, y) {
    const key = `${z}/${x}/${y}`;
    let t = this.tiles.get(key);
    if (t) return t;
    t = { points: null };
    this.tiles.set(key, t);
    const url = this.template.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    this.inflight++;
    fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).then((buf) => {
      const n = 1 << z;
      t.points = (buf ? decodePoints(buf, 'place') : []).map((p) => {
        const gx = (x + p.x) / n, gy = (y + p.y) / n;
        return { lng: gx * 360 - 180, lat: (Math.atan(Math.sinh(PI * (1 - 2 * gy))) * 180) / PI, tx: p.x, ty: p.y, properties: p.properties };
      });
      this.onChange();
    }).catch(() => { t.points = []; }).finally(() => { this.inflight--; });
    return t;
  }
}

// ---- drawing ------------------------------------------------------------------

const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;   // device px
layout(location = 1) in vec2 a_uv;
uniform vec2 u_viewport;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos / u_viewport * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 v_uv; out vec4 o;
uniform sampler2D u_atlas; uniform float u_opacity;
void main() { o = texture(u_atlas, v_uv) * u_opacity; }`;

export class SymbolRenderer {
  constructor(gl) {
    this.gl = gl;
    this.prog = program(gl, VS, FS);
    this.U = uniforms(gl, this.prog, ['u_viewport', 'u_atlas', 'u_opacity']);
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = ATLAS;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false });
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ATLAS, ATLAS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.glyphs = new Map();
    this.shelf = { x: 0, y: 0, h: 0 };
    this.dirty = false;
    this.vao = gl.createVertexArray();
    this.buf = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    gl.bindVertexArray(null);
  }

  // A label rasterised into the atlas: lines of text, fill over halo.
  label(text, size, style, maxWidth, dpr) {
    const key = [text, size, style.color, style.halo, style.haloWidth, maxWidth, dpr].join('|');
    let g = this.glyphs.get(key);
    if (g) return g;
    const ctx = this.ctx, px = size * dpr, halo = style.haloWidth * dpr;
    ctx.font = `bold ${px}px ${FONT}`;
    const lines = wrap(ctx, text, maxWidth * px);
    const lh = px * 1.2;
    const w = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width)) + 2 * halo + 4);
    const h = Math.ceil(lines.length * lh + 2 * halo + 4);
    if (w > ATLAS || h > ATLAS) return null;
    let s = this.shelf;
    if (s.x + w > ATLAS) { s.x = 0; s.y += s.h; s.h = 0; }
    if (s.y + h > ATLAS) {
      // full: start over (labels on screen are re-added next frame)
      ctx.clearRect(0, 0, ATLAS, ATLAS);
      this.glyphs.clear();
      s = this.shelf = { x: 0, y: 0, h: 0 };
    }
    const x = s.x, y = s.y;
    s.x += w;
    s.h = Math.max(s.h, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    lines.forEach((line, i) => {
      const ty = y + halo + 2 + lh * (i + 0.5);
      if (halo > 0) {
        ctx.strokeStyle = style.halo;
        ctx.lineWidth = halo * 2;
        ctx.strokeText(line, x + w / 2, ty);
      }
      ctx.fillStyle = style.color;
      ctx.fillText(line, x + w / 2, ty);
    });
    g = { x, y, w, h };
    this.glyphs.set(key, g);
    this.dirty = true;
    return g;
  }

  // quads: [{ x, y (device px, top-left), g }]
  draw(v, quads, opacity) {
    if (!quads.length || opacity <= 0) return;
    const gl = this.gl;
    if (this.dirty) {
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.canvas);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      this.dirty = false;
    }
    const data = new Float32Array(quads.length * 24);
    quads.forEach((q, i) => {
      const { g } = q, x0 = q.x, y0 = q.y, x1 = x0 + g.w, y1 = y0 + g.h;
      const u0 = g.x / ATLAS, v0 = g.y / ATLAS, u1 = (g.x + g.w) / ATLAS, v1 = (g.y + g.h) / ATLAS;
      data.set([x0, y0, u0, v0, x1, y0, u1, v0, x0, y1, u0, v1, x1, y0, u1, v0, x1, y1, u1, v1, x0, y1, u0, v1], i * 24);
    });
    gl.useProgram(this.prog);
    gl.uniform2f(this.U.u_viewport, v.W * v.dpr, v.H * v.dpr);
    gl.uniform1i(this.U.u_atlas, 0);
    gl.uniform1f(this.U.u_opacity, opacity);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, quads.length * 6);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
  }

  destroy() {
    const gl = this.gl;
    gl.deleteTexture(this.tex);
    gl.deleteBuffer(this.buf);
    gl.deleteVertexArray(this.vao);
  }
}

// Breaks text at spaces so no line is wider than maxWidth px.
function wrap(ctx, text, maxWidth) {
  const words = String(text).split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const next = line ? line + ' ' + w : w;
    if (line && ctx.measureText(next).width > maxWidth) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}
