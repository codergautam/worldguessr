// Fill and line custom layers for owned geojson sources, drawn as MapLibre
// 6.16 draws its own fill and line layers on the globe:
// - geometry is built once per source version and tile zoom, off the main
//   thread (tess.js), with MapLibre's tiling, simplification and globe
//   subdivision, and kept on the GPU in chunk tiles;
// - vertices go through MapLibre's projection prelude with the projection
//   data of each chunk tile, so globe, the globe-to-mercator transition and
//   the horizon clipping are MapLibre's own;
// - fill.vertex/fragment, fill_outline.* and line.* are ported line for line,
//   including precision qualifiers, the 1px antialiased fill outline drawn
//   with GL lines, and the line antialiasing;
// - per-feature paint lives in a float texture (two texels per feature)
//   rewritten only where values change; layer-wide paint is uniforms.
//
// Contract: lib/quizGlobe/DESIGN.md (RenderLayer) and CONTRACT-NOTES.md.

import { getProgram, createBuffer, createVertexArray, setProjectionUniforms, onContextLost } from "./gl.js";
import { prepareSource, dropSource, buildMesh } from "./tessWorker.js";

const TEX_WIDTH = 512;
const A_POS = 0;
const A_INDEX = 1;
const A_EXTRUDE = 2;
const A_FLAGS = 3;
const A_LINESOFAR = 4;
const ATTRIBUTES = { a_pos: A_POS, a_index: A_INDEX, a_extrude: A_EXTRUDE, a_flags: A_FLAGS, a_linesofar: A_LINESOFAR };

const DD_COLOR = 1;
const DD_OPACITY = 2;
const DD_WIDTH = 4;

// Feature texture fetch shared by every vertex shader. Texel 2i holds the
// premultiplied colour, texel 2i+1 holds (opacity, width, filter mask, 0).
const FEATURE_FETCH = `
uniform highp sampler2D u_features;
vec4 featureTexel(int t) {
    return texelFetch(u_features, ivec2(t % ${TEX_WIDTH}, t / ${TEX_WIDTH}), 0);
}
`;

const FILL_VS = `
in vec2 a_pos;
in float a_index;
${FEATURE_FETCH}
uniform highp vec4 u_color;
uniform lowp float u_opacity;
uniform int u_dd;
flat out highp vec4 v_color;
flat out lowp float v_opacity;
#ifdef OUTLINE
uniform highp vec2 u_world_size;
out vec2 v_pos;
#ifdef GLOBE
out float v_depth;
#endif
#endif

void main() {
    int t = int(a_index) * 2;
    vec4 values = featureTexel(t + 1);
    highp vec4 color = (u_dd & ${DD_COLOR}) != 0 ? featureTexel(t) : u_color;
    lowp float opacity = (u_dd & ${DD_OPACITY}) != 0 ? values.x * u_opacity : u_opacity;
    v_color = color;
    v_opacity = opacity;

    // Move vertex outside clip space to discard triangle when opacity is negligible
    if (opacity < 0.01 || values.z < 0.5) {
        gl_Position = vec4(-2.0, -2.0, -2.0, 1.0);
        return;
    }

    gl_Position = projectTile(a_pos, a_pos);
#ifdef OUTLINE
    v_pos = (gl_Position.xy / gl_Position.w + 1.0) / 2.0 * u_world_size;
    #ifdef GLOBE
    v_depth = gl_Position.z / gl_Position.w;
    #endif
#endif
}
`;

// MapLibre draws fills and lines through each tile's stencil mask, whose
// edge on the globe is the planet's outline; antialiasing that reaches past
// the outline is cut there. u_disc is that outline as a conic in normalized
// device coordinates, negative inside (see globeDisc), or a constant -1 when
// the whole viewport lies inside it.
const DISC_CLIP = `
#ifdef GLOBE
uniform highp mat3 u_disc;
uniform highp vec2 u_disc_scale;
void discClip() {
    highp vec3 q = vec3(gl_FragCoord.xy * u_disc_scale - 1.0, 1.0);
    if (dot(q, u_disc * q) > 0.0) {
        discard;
    }
}
#else
void discClip() {}
#endif
`;

const FILL_FS = `
${DISC_CLIP}
flat in highp vec4 v_color;
flat in lowp float v_opacity;
out highp vec4 fragColor;
#ifdef OUTLINE
in vec2 v_pos;
#ifdef GLOBE
in float v_depth;
#endif
#endif

void main() {
    discClip();
    highp vec4 color = v_color;
    lowp float opacity = v_opacity;
#ifdef OUTLINE
    float dist = length(v_pos - gl_FragCoord.xy);
    float alpha = 1.0 - smoothstep(0.0, 1.0, dist);
    fragColor = color * (alpha * opacity);
    #ifdef GLOBE
    if (v_depth > 1.0) {
        discard;
    }
    #endif
#else
    fragColor = color * opacity;
#endif
}
`;

const LINE_VS = `
#define scale 0.015873016
in vec2 a_pos;
in float a_index;
in vec2 a_extrude;
in vec2 a_flags;
${FEATURE_FETCH}
#ifdef DASH
in float a_linesofar;
uniform float u_tileratio;
uniform float u_crossfade_from;
uniform float u_crossfade_to;
uniform float u_lineatlas_height;
uniform mediump vec4 u_dasharray_from;
uniform mediump vec4 u_dasharray_to;
uniform lowp float u_floorwidth;
out vec2 v_tex_a;
out vec2 v_tex_b;
flat out lowp float v_floorwidth;
#endif
uniform highp vec4 u_color;
uniform lowp float u_opacity;
uniform mediump float u_width;
uniform lowp float u_blur;
uniform int u_dd;
uniform mediump float u_ratio;
uniform highp float u_device_pixel_ratio;
uniform highp vec2 u_units_to_pixels;
out vec2 v_normal;
out vec2 v_width2;
out float v_gamma_scale;
flat out highp vec4 v_color;
flat out lowp float v_blur;
flat out lowp float v_opacity;
#ifdef GLOBE
out float v_depth;
#endif

void main() {
    int t = int(a_index) * 2;
    vec4 values = featureTexel(t + 1);
    highp vec4 color = (u_dd & ${DD_COLOR}) != 0 ? featureTexel(t) : u_color;
    lowp float opacity = (u_dd & ${DD_OPACITY}) != 0 ? values.x * u_opacity : u_opacity;
    mediump float width = (u_dd & ${DD_WIDTH}) != 0 ? values.y : u_width;
    v_color = color;
    v_opacity = opacity;
    v_blur = u_blur;

    if (opacity < 0.01 || values.z < 0.5) {
        gl_Position = vec4(-2.0, -2.0, -2.0, 1.0);
        return;
    }

    float ANTIALIASING = 1.0 / u_device_pixel_ratio / 2.0;

    vec2 pos = a_pos;
    mediump vec2 normal = vec2(a_flags.x, a_flags.y * 2.0 - 1.0);
    v_normal = normal;

    float halfwidth = width / 2.0;
    float inset = 0.0;
    float outset = halfwidth + (halfwidth == 0.0 ? 0.0 : ANTIALIASING);

    mediump vec2 dist = outset * a_extrude * scale;

    float adjustedThickness = projectLineThickness(pos.y);
    vec4 projected_no_extrude = projectTile(pos);
    vec4 projected_with_extrude = projectTile(pos + dist / u_ratio * adjustedThickness);
    gl_Position = projected_with_extrude;
    #ifdef GLOBE
    v_depth = gl_Position.z / gl_Position.w;
    #endif

    float extrude_length_without_perspective = length(dist);
    float extrude_length_with_perspective = length((projected_with_extrude.xy - projected_no_extrude.xy) / projected_with_extrude.w * u_units_to_pixels);
    v_gamma_scale = extrude_length_without_perspective / extrude_length_with_perspective;

    v_width2 = vec2(outset, inset);

#ifdef DASH
    lowp float floorwidth = (u_dd & ${DD_WIDTH}) != 0 ? values.y : u_floorwidth;
    float u_patternscale_a_x = u_tileratio / u_dasharray_from.w / u_crossfade_from;
    float u_patternscale_a_y = -u_dasharray_from.z / 2.0 / u_lineatlas_height;
    float u_patternscale_b_x = u_tileratio / u_dasharray_to.w / u_crossfade_to;
    float u_patternscale_b_y = -u_dasharray_to.z / 2.0 / u_lineatlas_height;
    v_tex_a = vec2(a_linesofar * u_patternscale_a_x / floorwidth, normal.y * u_patternscale_a_y + (float(u_dasharray_from.y) + 0.5) / u_lineatlas_height);
    v_tex_b = vec2(a_linesofar * u_patternscale_b_x / floorwidth, normal.y * u_patternscale_b_y + (float(u_dasharray_to.y) + 0.5) / u_lineatlas_height);
    v_floorwidth = floorwidth;
#endif
}
`;

const LINE_FS = `
${DISC_CLIP}
uniform highp float u_device_pixel_ratio;
in vec2 v_width2;
in vec2 v_normal;
in float v_gamma_scale;
flat in highp vec4 v_color;
flat in lowp float v_blur;
flat in lowp float v_opacity;
#ifdef GLOBE
in float v_depth;
#endif
#ifdef DASH
uniform lowp float u_lineatlas_width;
uniform sampler2D u_image;
uniform float u_mix;
uniform mediump vec4 u_dasharray_from;
uniform mediump vec4 u_dasharray_to;
in vec2 v_tex_a;
in vec2 v_tex_b;
flat in lowp float v_floorwidth;
#endif
out highp vec4 fragColor;

void main() {
    discClip();
    highp vec4 color = v_color;
    lowp float blur = v_blur;
    lowp float opacity = v_opacity;

    float dist = length(v_normal) * v_width2.s;

    float blur2 = (blur + 1.0 / u_device_pixel_ratio) * v_gamma_scale;
    float alpha = clamp(min(dist - (v_width2.t - blur2), v_width2.s - dist) / blur2, 0.0, 1.0);

#ifdef DASH
    float sdfdist_a = texture(u_image, v_tex_a).r;
    float sdfdist_b = texture(u_image, v_tex_b).r;
    float sdfdist = mix(sdfdist_a, sdfdist_b, u_mix);
    float sdfgamma = (u_lineatlas_width / 256.0 / u_device_pixel_ratio) / min(u_dasharray_from.w, u_dasharray_to.w);
    alpha *= smoothstep(0.5 - sdfgamma / v_floorwidth, 0.5 + sdfgamma / v_floorwidth, sdfdist);
#endif

    fragColor = color * (alpha * opacity);

    #ifdef GLOBE
    if (v_depth > 1.0) {
        discard;
    }
    #endif
}
`;

function programFor(gl, kind, variant, shaderData) {
  const key = `quizGlobe/${kind}${variant ? "-" + variant : ""}/${shaderData.variantName}`;
  const defines = variant === "outline" ? "#define OUTLINE\n" : variant === "dash" ? "#define DASH\n" : "";
  const vs = `#version 300 es\n${shaderData.define}\n${defines}${shaderData.vertexShaderPrelude}\n${kind === "line" ? LINE_VS : FILL_VS}`;
  const fs = `#version 300 es\nprecision mediump float;\n${shaderData.define}\n${defines}${kind === "line" ? LINE_FS : FILL_FS}`;
  return getProgram(gl, key, vs, fs, ATTRIBUTES);
}

// ---------------------------------------------------------------------------
// Meshes: one set per (source version, layer kind, line layout), shared by
// every layer that draws the same geometry. Each tile zoom's mesh is built
// on demand and kept on the GPU while it is in use.

const sourceUids = new WeakMap();
let nextUid = 0;
const preparedSources = new Map();
const meshSets = new Map();
const MAX_RESIDENT_LODS = 3;

function sourceKey(source) {
  let uid = sourceUids.get(source);
  if (uid === undefined) {
    uid = ++nextUid;
    sourceUids.set(source, uid);
  }
  return `${uid}@${source.version}`;
}

function acquirePrepared(key, source) {
  let entry = preparedSources.get(key);
  if (!entry) {
    const features = source.features();
    entry = { refs: 0, empty: features.length === 0 };
    if (!entry.empty) {
      prepareSource(key, features, {
        maxzoom: source.maxzoom === undefined ? 18 : source.maxzoom,
        tolerance: source.tolerance === undefined ? 0.375 : source.tolerance,
        buffer: source.buffer === undefined ? 128 : source.buffer,
      });
    }
    preparedSources.set(key, entry);
  }
  entry.refs++;
  return entry;
}

function releasePrepared(key) {
  const entry = preparedSources.get(key);
  if (!entry || --entry.refs > 0) return;
  preparedSources.delete(key);
  if (!entry.empty) dropSource(key);
}

class MeshSet {
  constructor(key, srcKey, source, kind, layout) {
    this.key = key;
    this.srcKey = srcKey;
    this.kind = kind;
    this.layout = layout;
    this.version = source.version;
    this.maxzoom = source.maxzoom === undefined ? 18 : source.maxzoom;
    this.refs = 0;
    this.lods = new Map();
    this.building = -1;
    this.gl = null;
    this.prepared = acquirePrepared(srcKey, source);
  }

  // Asks for tile zoom `z`; at most one build runs at a time per set, and a
  // finished build starts the latest wanted zoom next.
  want(z, onReady) {
    this.wanted = z;
    this.onReady = onReady;
    const lod = this.lods.get(z);
    if (lod || this.building >= 0 || this.failed) return;
    if (this.prepared.empty) {
      this.lods.set(z, { z, empty: true, lastUsed: 0 });
      return;
    }
    this.building = z;
    buildMesh(this.srcKey, this.kind, this.layout || {}, z).then((data) => {
      this.building = -1;
      if (this.refs <= 0) return;
      this.lods.set(z, { z, data, gpu: null, lastUsed: 0 });
      this.onReady?.();
      if (this.wanted !== z) this.want(this.wanted, this.onReady);
    }, (err) => {
      this.building = -1;
      this.failed = true;
      console.error(err);
    });
  }

  // The best mesh to draw for tile zoom `z`: that zoom if it is ready, else
  // the nearest ready one.
  pick(z) {
    let best = null;
    for (const lod of this.lods.values()) {
      if (!best || Math.abs(lod.z - z) < Math.abs(best.z - z) || (Math.abs(lod.z - z) === Math.abs(best.z - z) && lod.z < best.z)) best = lod;
    }
    return best;
  }

  upload(gl, lod) {
    if (lod.gpu || lod.empty) return;
    const d = lod.data;
    const vbo = createBuffer(gl, gl.ARRAY_BUFFER, d.buffer);
    const ibo = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, d.indices);
    const layout = this.kind === "line" ? [
      { location: A_POS, size: 2, type: gl.FLOAT, offset: 0 },
      { location: A_EXTRUDE, size: 2, type: gl.BYTE, offset: 8 },
      { location: A_FLAGS, size: 2, type: gl.UNSIGNED_BYTE, offset: 10 },
      { location: A_INDEX, size: 1, type: gl.FLOAT, offset: 12 },
      { location: A_LINESOFAR, size: 1, type: gl.FLOAT, offset: 16 },
    ] : [
      { location: A_POS, size: 2, type: gl.FLOAT, offset: 0 },
      { location: A_INDEX, size: 1, type: gl.FLOAT, offset: 8 },
    ];
    const vao = createVertexArray(gl, vbo, ibo, d.stride, layout);
    lod.gpu = { vbo, ibo, vao, chunks: d.chunks, chunkStride: d.chunkStride, bounds: d.bounds, bytes: d.buffer.byteLength + d.indices.byteLength };
    lod.data = null;
    this.gl = gl;
  }

  // Frees GPU meshes beyond the few most recently drawn.
  trim(gl, keep) {
    const resident = [...this.lods.values()].filter((l) => l.gpu && l !== keep).sort((a, b) => b.lastUsed - a.lastUsed);
    for (let i = MAX_RESIDENT_LODS - 1; i < resident.length; i++) this.free(gl, resident[i]);
  }

  free(gl, lod) {
    if (lod.gpu) {
      gl.deleteVertexArray(lod.gpu.vao);
      gl.deleteBuffer(lod.gpu.vbo);
      gl.deleteBuffer(lod.gpu.ibo);
    }
    this.lods.delete(lod.z);
  }

  destroy(gl) {
    for (const lod of [...this.lods.values()]) this.free(gl, lod);
    releasePrepared(this.srcKey);
  }
}

function acquireMeshSet(source, kind, layout) {
  const srcKey = sourceKey(source);
  const layoutKey = kind === "line" ? `${layout.join}/${layout.cap}/${layout.miterLimit}/${layout.roundLimit}` : "";
  const key = `${srcKey}|${kind}|${layoutKey}`;
  let set = meshSets.get(key);
  if (!set) {
    set = new MeshSet(key, srcKey, source, kind, layout);
    meshSets.set(key, set);
  }
  set.refs++;
  return set;
}

function releaseMeshSet(gl, set) {
  if (!set || --set.refs > 0) return;
  meshSets.delete(set.key);
  set.destroy(gl);
}

// ---------------------------------------------------------------------------
// Per-frame view state shared by all vector layers of a map: the visible
// chunk tiles (MapLibre's own coveringTiles), the tile zoom a geojson source
// would use, and projection data per chunk tile.

const frames = new WeakMap();

function frameState(map) {
  const t = map._camera ? map._camera.transform : map.transform;
  const c = t.center;
  const stamp = `${t.zoom},${c.lng},${c.lat},${t.bearing},${t.pitch},${t.roll || 0},${t.width},${t.height},${JSON.stringify(t.padding || "")}`;
  let f = frames.get(map);
  if (!f || f.stamp !== stamp) {
    f = { stamp, transform: t, covering: new Map(), projection: new Map() };
    frames.set(map, f);
  }
  return f;
}

// Visible chunk tiles at chunk zoom `cz`, as a map from "x/y" to the list of
// wraps to draw, plus the tile zoom MapLibre would load for a source whose
// maxzoom is `maxzoom`.
function visibleChunks(map, f, cz) {
  let v = f.covering.get(cz);
  if (v) return v;
  v = new Map();
  const tiles = map.coveringTiles({ tileSize: 512, minzoom: 0, maxzoom: cz });
  for (const tile of tiles) {
    const z = tile.canonical.z;
    const wrap = tile.wrap || 0;
    if (z >= cz) {
      const s = z - cz;
      addChunk(v, tile.canonical.x >> s, tile.canonical.y >> s, wrap);
    } else {
      const s = cz - z;
      const n = 1 << s;
      for (let dy = 0; dy < n; dy++) {
        for (let dx = 0; dx < n; dx++) addChunk(v, (tile.canonical.x << s) + dx, (tile.canonical.y << s) + dy, wrap);
      }
    }
  }
  f.covering.set(cz, v);
  return v;
}

function addChunk(v, x, y, wrap) {
  const k = `${x}/${y}`;
  const list = v.get(k);
  if (!list) v.set(k, [wrap]);
  else if (!list.includes(wrap)) list.push(wrap);
}

// The tile zoom MapLibre's coveringTiles picks for this view with 512px
// tiles, before a source's maxzoom caps it (the overscaled zoom).
function coveringZoom(map, f) {
  if (f.coverZ !== undefined) return f.coverZ;
  let z = 0;
  for (const tile of map.coveringTiles({ tileSize: 512, minzoom: 0, maxzoom: 24 })) z = Math.max(z, tile.overscaledZ);
  f.coverZ = z;
  return z;
}

function chunkProjection(f, options, z, x, y, wrap) {
  const k = `${z}/${x}/${y}/${wrap}`;
  let d = f.projection.get(k);
  if (!d) {
    const src = options.getProjectionData({ tileID: { canonical: { z, x, y }, wrap }, applyGlobeMatrix: true });
    d = {
      mainMatrix: Float32Array.from(src.mainMatrix),
      fallbackMatrix: Float32Array.from(src.fallbackMatrix),
      tileMercatorCoords: src.tileMercatorCoords,
      clippingPlane: src.clippingPlane,
      projectionTransition: src.projectionTransition,
    };
    f.projection.set(k, d);
  }
  return d;
}

// The planet's outline on screen for DISC_CLIP: the conic the unit sphere
// projects to under the globe matrix (rows x, y, w of the clip matrix as P,
// outline C = inverse(P diag(1, 1, 1, -1) P^T)), signed negative at the
// sphere's centre and scaled to unit size. Off during the globe-to-mercator
// transition and when all four viewport corners are inside.
const DISC_OFF = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, -1]);

function globeDisc(f, options) {
  if (f.disc) return f.disc;
  f.disc = DISC_OFF;
  const pd = options.defaultProjectionData;
  if (!(pd.projectionTransition >= 1)) return f.disc;
  const m = pd.mainMatrix;
  const P = [0, 1, 3].map((r) => [m[r], m[4 + r], m[8 + r], m[12 + r]]);
  const d = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) d[i][j] = P[i][0] * P[j][0] + P[i][1] * P[j][1] + P[i][2] * P[j][2] - P[i][3] * P[j][3];
  }
  const c00 = d[1][1] * d[2][2] - d[1][2] * d[2][1];
  const c01 = d[0][2] * d[2][1] - d[0][1] * d[2][2];
  const c02 = d[0][1] * d[1][2] - d[0][2] * d[1][1];
  const c11 = d[0][0] * d[2][2] - d[0][2] * d[2][0];
  const c12 = d[0][2] * d[1][0] - d[0][0] * d[1][2];
  const c22 = d[0][0] * d[1][1] - d[0][1] * d[1][0];
  const C = [c00, c01, c02, c01, c11, c12, c02, c12, c22];
  const quad = (x, y, w) => x * (C[0] * x + C[1] * y + C[2] * w) + y * (C[3] * x + C[4] * y + C[5] * w) + w * (C[6] * x + C[7] * y + C[8] * w);
  const centre = quad(P[0][3], P[1][3], P[2][3]);
  if (!(centre !== 0) || !(P[2][3] > 0)) return f.disc;
  let scale = 0;
  for (const v of C) scale = Math.max(scale, Math.abs(v));
  const k = (centre > 0 ? -1 : 1) / scale;
  for (let i = 0; i < 9; i++) C[i] *= k;
  if (quad(-1, -1, 1) < 0 && quad(1, -1, 1) < 0 && quad(-1, 1, 1) < 0 && quad(1, 1, 1) < 0) return f.disc;
  f.disc = Float32Array.from(C);
  return f.disc;
}

// ---------------------------------------------------------------------------
// Dashes: MapLibre's LineAtlas (render/line_atlas.ts), one per GL context,
// as a single-channel texture sampled with .r where stock samples .a.

class LineAtlas {
  constructor() {
    this.width = 256;
    this.height = 512;
    this.nextRow = 0;
    this.data = new Uint8Array(this.width * this.height);
    this.entries = new Map();
    this.dirty = true;
    this.texture = null;
  }

  getDash(dasharray, round) {
    const key = dasharray.join(",") + String(round);
    if (!this.entries.has(key)) this.entries.set(key, this.addDash(dasharray, round));
    return this.entries.get(key);
  }

  getDashRanges(dasharray, stretch) {
    const odd = dasharray.length % 2 === 1;
    const ranges = [];
    let left = odd ? -dasharray[dasharray.length - 1] * stretch : 0;
    let right = dasharray[0] * stretch;
    let isDash = true;
    ranges.push({ left, right, isDash, zeroLength: dasharray[0] === 0 });
    let current = dasharray[0];
    for (let i = 1; i < dasharray.length; i++) {
      isDash = !isDash;
      left = current * stretch;
      current += dasharray[i];
      right = current * stretch;
      ranges.push({ left, right, isDash, zeroLength: dasharray[i] === 0 });
    }
    return ranges;
  }

  addRoundDash(ranges, stretch, n) {
    const halfStretch = stretch / 2;
    for (let y = -n; y <= n; y++) {
      const index = this.width * (this.nextRow + n + y);
      let currIndex = 0;
      let range = ranges[currIndex];
      for (let x = 0; x < this.width; x++) {
        if (x / range.right > 1) range = ranges[++currIndex];
        const minDist = Math.min(Math.abs(x - range.left), Math.abs(x - range.right));
        const distMiddle = y / n * (halfStretch + 1);
        let signedDistance;
        if (range.isDash) {
          const distEdge = halfStretch - Math.abs(distMiddle);
          signedDistance = Math.sqrt(minDist * minDist + distEdge * distEdge);
        } else {
          signedDistance = halfStretch - Math.sqrt(minDist * minDist + distMiddle * distMiddle);
        }
        this.data[index + x] = Math.max(0, Math.min(255, signedDistance + 128));
      }
    }
  }

  addRegularDash(ranges) {
    for (let i = ranges.length - 1; i >= 0; --i) {
      const part = ranges[i];
      const next = ranges[i + 1];
      if (part.zeroLength) {
        ranges.splice(i, 1);
      } else if (next && next.isDash === part.isDash) {
        next.left = part.left;
        ranges.splice(i, 1);
      }
    }
    const first = ranges[0];
    const last = ranges[ranges.length - 1];
    if (first.isDash === last.isDash) {
      first.left = last.left - this.width;
      last.right = first.right + this.width;
    }
    const index = this.width * this.nextRow;
    let currIndex = 0;
    let range = ranges[currIndex];
    for (let x = 0; x < this.width; x++) {
      if (x / range.right > 1) range = ranges[++currIndex];
      const minDist = Math.min(Math.abs(x - range.left), Math.abs(x - range.right));
      this.data[index + x] = Math.max(0, Math.min(255, (range.isDash ? minDist : -minDist) + 128));
    }
  }

  addDash(dasharray, round) {
    const n = round ? 7 : 0;
    const height = 2 * n + 1;
    if (this.nextRow + height > this.height) return null;
    let length = 0;
    for (const d of dasharray) length += d;
    if (length !== 0) {
      const stretch = this.width / length;
      const ranges = this.getDashRanges(dasharray, stretch);
      if (round) this.addRoundDash(ranges, stretch, n);
      else this.addRegularDash(ranges);
    }
    const entry = { y: this.nextRow + n, height: 2 * n, width: length };
    this.nextRow += height;
    this.dirty = true;
    return entry.width > 0 ? entry : null;
  }

  bind(gl) {
    if (!this.texture) {
      this.texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
    }
    if (this.dirty) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.width, this.height, 0, gl.RED, gl.UNSIGNED_BYTE, this.data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      this.dirty = false;
    }
  }
}

const lineAtlases = new WeakMap();
function lineAtlas(gl) {
  let atlas = lineAtlases.get(gl);
  if (!atlas) {
    atlas = new LineAtlas();
    lineAtlases.set(gl, atlas);
    onContextLost(gl, () => lineAtlases.delete(gl));
  }
  return atlas;
}

// MapLibre's cross-fade between a dash pattern at this zoom and the last
// integer zoom (EvaluationParameters.getCrossfadeParameters).
function crossfade(map, zoom) {
  const history = map.style && map.style.zoomHistory;
  if (!history || history.lastIntegerZoom === undefined) return { fromScale: 1, toScale: 1, t: 1 };
  const fraction = zoom - Math.floor(zoom);
  const duration = map._fadeDuration || 0;
  const t = duration === 0 ? 1 : Math.min((performance.now() - history.lastIntegerZoomTime) / duration, 1);
  return zoom > history.lastIntegerZoom ?
    { fromScale: 2, toScale: 1, t: fraction + (1 - fraction) * t } :
    { fromScale: 0.5, toScale: 1, t: 1 - (1 - t) * fraction };
}

// ---------------------------------------------------------------------------
// Paint helpers.

const premultiplied = (c, out) => {
  const a = c[3];
  out[0] = c[0] * a;
  out[1] = c[1] * a;
  out[2] = c[2] * a;
  out[3] = a;
  return out;
};

// MapLibre packs data-driven colours as premultiplied bytes (packColor,
// floor(255 * channel)); the texture holds those exact values.
const byte = (v) => Math.min(255, Math.max(0, Math.floor(255 * v + 1e-5))) / 255;

function colorOf(v) {
  if (!v) return [0, 0, 0, 0];
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return v;
  if (typeof v === "object" && "r" in v) return v.a > 0 ? [v.r / v.a, v.g / v.a, v.b / v.a, v.a] : [0, 0, 0, 0];
  return [0, 0, 0, 0];
}

function valuesOf(fv, name) {
  if (!fv) return null;
  if (fv.values && fv.values[name]) return fv.values[name];
  const short = name.slice(name.indexOf("-") + 1);
  return fv[short] || null;
}

// ---------------------------------------------------------------------------

class VectorLayer {
  constructor(rl) {
    this.rl = rl;
    this.id = rl.id;
    this.type = "custom";
    this.renderingMode = "2d";
    this.kind = rl.type === "line" ? "line" : "fill";
    this.map = null;
    this.gl = null;
    this.set = null;
    this.prev = null;
    this.texture = null;
    this.texRows = 0;
    this.texData = null;
    this.texSet = null;
    this.texVersion = -1;
    this.uploads = { bytes: 0, calls: 0 };
    this.stats = { want: -1, lod: -1, draws: 0 };
  }

  onAdd(map, gl) {
    this.map = map;
    this.gl = gl;
  }

  onRemove(map, gl) {
    releaseMeshSet(gl, this.set);
    releaseMeshSet(gl, this.prev);
    this.set = null;
    this.prev = null;
    if (this.texture) gl.deleteTexture(this.texture);
    this.texture = null;
  }

  // Whether the mesh for the tile zoom the last frame asked for is built, so
  // the map's 'load' and 'idle' can wait for it as they wait for a native
  // tile's buckets.
  loaded() {
    const set = this.set;
    if (!this.rl.visible() || !set || set.failed || set.wanted === undefined) return true;
    return set.lods.has(set.wanted);
  }

  layoutValues() {
    if (this.kind !== "line") return null;
    const l = (this.rl.layout ? this.rl.layout() : null) || {};
    return {
      join: l["line-join"] || "miter",
      cap: l["line-cap"] || "butt",
      miterLimit: l["line-miter-limit"] == null ? 2 : l["line-miter-limit"],
      roundLimit: l["line-round-limit"] == null ? 1.05 : l["line-round-limit"],
    };
  }

  // Keeps the mesh set in step with the source; the previous version keeps
  // drawing until the new one has a mesh ready.
  syncMeshSet(gl) {
    const source = this.rl.source;
    if (!source.loaded) return;
    const layout = this.layoutValues();
    const layoutKey = layout ? `${layout.join}/${layout.cap}/${layout.miterLimit}/${layout.roundLimit}` : "";
    if (this.set && this.set.version === source.version && this.layoutKey === layoutKey) return;
    if (this.set) {
      releaseMeshSet(gl, this.prev);
      this.prev = this.set;
    }
    this.layoutKey = layoutKey;
    this.set = acquireMeshSet(source, this.kind, layout);
  }

  // Rewrites the texels of features whose packed values changed.
  syncFeatures(gl, set) {
    const fv = this.rl.featureValues ? this.rl.featureValues() : null;
    const count = fv && fv.count !== undefined ? fv.count : (fv && fv.mask ? fv.mask.length : 0);
    if (this.texSet === set && fv && this.texVersion === fv.version && this.texture) return;
    if (set.version !== this.rl.source.version) {
      if (this.texture) return;
    }
    const n = Math.max(count, 1);
    const rows = Math.ceil(n * 2 / TEX_WIDTH);
    const size = rows * TEX_WIDTH * 4;
    const next = new Float32Array(size);
    const isLine = this.kind === "line";
    const colors = valuesOf(fv, isLine ? "line-color" : "fill-color");
    const opacities = valuesOf(fv, isLine ? "line-opacity" : "fill-opacity");
    const widths = isLine ? valuesOf(fv, "line-width") : null;
    const mask = fv && fv.mask && fv.mask.length >= count ? fv.mask : null;
    const tmp = [0, 0, 0, 0];
    for (let i = 0; i < count; i++) {
      const o = i * 8;
      if (colors) {
        tmp[0] = colors[i * 4];
        tmp[1] = colors[i * 4 + 1];
        tmp[2] = colors[i * 4 + 2];
        tmp[3] = colors[i * 4 + 3];
        premultiplied(tmp, tmp);
        next[o] = byte(tmp[0]);
        next[o + 1] = byte(tmp[1]);
        next[o + 2] = byte(tmp[2]);
        next[o + 3] = byte(tmp[3]);
      }
      next[o + 4] = opacities ? opacities[i] : 1;
      next[o + 5] = widths ? widths[i] : 0;
      next[o + 6] = mask ? mask[i] : 1;
    }
    if (count === 0) next[6] = 1;
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
    if (!this.texture || rows !== this.texRows || this.texSet !== set) {
      if (!this.texture) this.texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEX_WIDTH, rows, 0, gl.RGBA, gl.FLOAT, next);
      this.uploads.bytes += next.byteLength;
      this.uploads.calls++;
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      this.uploadChanged(gl, this.texData, next, count);
    }
    this.texData = next;
    this.texRows = rows;
    this.texSet = set;
    this.texVersion = fv ? fv.version : 0;
    this.dd = (colors ? DD_COLOR : 0) | (opacities ? DD_OPACITY : 0) | (widths ? DD_WIDTH : 0);
  }

  // Uploads runs of changed features, each as at most three row-aligned
  // rectangles, merging runs separated by a few unchanged features.
  uploadChanged(gl, prev, next, count) {
    const changed = (i) => {
      const o = i * 8;
      for (let k = 0; k < 8; k++) if (prev[o + k] !== next[o + k]) return true;
      return false;
    };
    let i = 0;
    while (i < count) {
      if (!changed(i)) {
        i++;
        continue;
      }
      let end = i + 1;
      let gap = 0;
      for (let j = i + 1; j < count && gap < 8; j++) {
        if (changed(j)) {
          end = j + 1;
          gap = 0;
        } else gap++;
      }
      this.uploadTexels(gl, next, i * 2, end * 2);
      i = end;
    }
  }

  uploadTexels(gl, data, from, to) {
    while (from < to) {
      const row = Math.floor(from / TEX_WIDTH);
      const x = from % TEX_WIDTH;
      let w;
      let h;
      if (x === 0 && to - from >= TEX_WIDTH) {
        h = Math.floor((to - from) / TEX_WIDTH);
        w = TEX_WIDTH;
      } else {
        h = 1;
        w = Math.min(TEX_WIDTH - x, to - from);
      }
      const view = data.subarray(from * 4, (from + w * h) * 4);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, row, w, h, gl.RGBA, gl.FLOAT, view);
      this.uploads.bytes += view.byteLength;
      this.uploads.calls++;
      from += w * h;
    }
  }

  render(gl, options) {
    const rl = this.rl;
    if (!rl.visible()) return;
    this.syncMeshSet(gl);
    const map = this.map;
    const f = frameState(map);
    const t = f.transform;

    // Which mesh: the current version's, or the previous one until the
    // current version has a mesh for some tile zoom.
    let set = this.set;
    if (!set) return;
    const coverZ = coveringZoom(map, f);
    const z = Math.min(coverZ, set.maxzoom);
    const repaint = () => rl.requestRepaint();
    set.want(z, repaint);
    let lod = set.pick(z);
    if (lod && this.prev) {
      releaseMeshSet(gl, this.prev);
      this.prev = null;
    } else if (!lod && this.prev) {
      set = this.prev;
      set.want(z, repaint);
      lod = set.pick(z);
    }
    if (!lod || lod.empty) return;
    if (!lod.gpu) set.upload(gl, lod);
    lod.lastUsed = performance.now();
    set.trim(gl, lod);

    const paint = rl.paint();
    const isLine = this.kind === "line";
    const layerOpacity = paint[isLine ? "line-layer-opacity" : "fill-layer-opacity"];
    const lo = layerOpacity === undefined ? 1 : layerOpacity;
    if (lo === 0) return;
    const dd = rl.dataDriven || new Set();
    const uOpacity = paint[isLine ? "line-opacity" : "fill-opacity"];
    if (!dd.has(isLine ? "line-opacity" : "fill-opacity") && (uOpacity === undefined ? 1 : uOpacity) === 0) return;
    if (isLine && !dd.has("line-width") && paint["line-width"] === 0) return;

    this.syncFeatures(gl, set);

    const color = premultiplied(colorOf(paint[isLine ? "line-color" : "fill-color"] || [0, 0, 0, 1]), [0, 0, 0, 0]);
    // With per-feature opacity the uniform carries only the layer opacity,
    // which the shader multiplies in.
    const opacity = (this.dd & DD_OPACITY ? 1 : uOpacity === undefined ? 1 : uOpacity) * lo;
    const shaderData = options.shaderData;
    const chunks = lod.gpu.chunks;
    const cs = lod.gpu.chunkStride;
    const nChunks = chunks.length / cs;
    // Sharp-corner variant (tess.js addLine): the tile's overscaling, 2^v,
    // with 5 for more than 16 times. Only the source's maxzoom overscales.
    const sharp = lod.z === set.maxzoom ? Math.min(Math.max(coverZ - set.maxzoom, 0), 5) : 0;
    // Index ranges of a line chunk drawn for that variant (tess.js partition):
    // one contiguous range for variants 0 and 5, common triangles plus the
    // variant's own range otherwise.
    const ranges = [];
    const lineRanges = (r) => {
      ranges.length = 0;
      if (sharp === 0) ranges.push(chunks[r + 11], chunks[r + 12] + chunks[r + 14]);
      else if (sharp === 5) ranges.push(chunks[r + 13], chunks[r + 14] + chunks[r + 16]);
      else ranges.push(chunks[r + 13], chunks[r + 14], chunks[r + 1 + sharp * 2], chunks[r + 2 + sharp * 2]);
      return ranges;
    };
    const cz = nChunks ? chunks[0] : 0;
    const visible = visibleChunks(map, f, cz);
    const globeOnly = options.defaultProjectionData.projectionTransition >= 1;

    gl.bindVertexArray(lod.gpu.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);

    const dasharray = isLine ? paint["line-dasharray"] : null;
    const dash = dasharray && dasharray.length ? lineAtlas(gl).getDash(dasharray, !!set.layout && set.layout.cap === "round") : null;

    let draws = 0;
    const passes = isLine ? [dash ? "dash" : null] : (paint["fill-antialias"] === false ? [null] : [null, "outline"]);
    for (const variant of passes) {
      const outline = variant === "outline";
      const { program, uniforms: u } = programFor(gl, this.kind, variant, shaderData);
      gl.useProgram(program);
      gl.uniform1i(u.u_features, 0);
      gl.uniform4f(u.u_color, color[0], color[1], color[2], color[3]);
      gl.uniform1f(u.u_opacity, opacity);
      gl.uniform1i(u.u_dd, this.dd);
      if (u.u_disc) {
        gl.uniformMatrix3fv(u.u_disc, false, globeDisc(f, options));
        gl.uniform2f(u.u_disc_scale, 2 / gl.drawingBufferWidth, 2 / gl.drawingBufferHeight);
      }
      if (isLine) {
        const pixelRatio = map.getPixelRatio ? map.getPixelRatio() : 1;
        gl.uniform1f(u.u_width, paint["line-width"] === undefined ? 1 : paint["line-width"]);
        gl.uniform1f(u.u_blur, paint["line-blur"] || 0);
        gl.uniform1f(u.u_device_pixel_ratio, pixelRatio);
        gl.uniform2f(u.u_units_to_pixels, 1 / t.pixelsToGLUnits[0], 1 / t.pixelsToGLUnits[1]);
        if (dash) {
          const atlas = lineAtlas(gl);
          const fade = crossfade(map, t.zoom);
          if (fade.t < 1) rl.requestRepaint();
          const tileZoom = t.tileZoom === undefined ? Math.floor(t.zoom) : t.tileZoom;
          const floorwidth = paint["line-floorwidth"] === undefined ? paint["line-width"] : paint["line-floorwidth"];
          gl.activeTexture(gl.TEXTURE1);
          atlas.bind(gl);
          gl.activeTexture(gl.TEXTURE0);
          gl.uniform1i(u.u_image, 1);
          gl.uniform1f(u.u_tileratio, 512 * Math.pow(2, tileZoom - lod.z) / 8192);
          gl.uniform1f(u.u_crossfade_from, fade.fromScale);
          gl.uniform1f(u.u_crossfade_to, fade.toScale);
          gl.uniform1f(u.u_mix, fade.t);
          gl.uniform1f(u.u_lineatlas_width, atlas.width);
          gl.uniform1f(u.u_lineatlas_height, atlas.height);
          gl.uniform4f(u.u_dasharray_from, 0, dash.y, dash.height, dash.width);
          gl.uniform4f(u.u_dasharray_to, 0, dash.y, dash.height, dash.width);
          gl.uniform1f(u.u_floorwidth, floorwidth === undefined || floorwidth === null ? 1 : floorwidth);
        }
        gl.disable(gl.CULL_FACE);
      } else if (outline) {
        gl.uniform2f(u.u_world_size, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.disable(gl.CULL_FACE);
      } else {
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.frontFace(gl.CCW);
      }
      const pixelScale = isLine ? t.getPixelScale() : 1;
      for (let k = 0; k < nChunks; k++) {
        const r = k * cs;
        let draw;
        if (isLine) {
          draw = lineRanges(r);
        } else {
          ranges.length = 0;
          ranges.push(outline ? chunks[r + 5] : chunks[r + 3], outline ? chunks[r + 6] : chunks[r + 4]);
          draw = ranges;
        }
        if (!draw[1] && !draw[3]) continue;
        const cx = chunks[r + 1];
        const cy = chunks[r + 2];
        const wraps = visible.get(`${cx}/${cy}`);
        if (!wraps) continue;
        for (const wrap of globeOnly ? [0] : wraps) {
          const pd = chunkProjection(f, options, cz, cx, cy, wrap);
          setProjectionUniforms(gl, u, pd);
          if (isLine) {
            // MapLibre: u_ratio = pixelScale / pixelsToTileUnits(tile, 1, zoom).
            gl.uniform1f(u.u_ratio, pixelScale / (8192 / (512 * Math.pow(2, t.zoom - cz))));
          }
          for (let j = 0; j < draw.length; j += 2) {
            if (!draw[j + 1]) continue;
            gl.drawElements(outline ? gl.LINES : gl.TRIANGLES, draw[j + 1], gl.UNSIGNED_INT, draw[j] * 4);
            draws++;
          }
        }
      }
    }
    gl.bindVertexArray(null);
    this.stats = { want: z, lod: lod.z, draws };
  }
}

export function createVectorLayer(renderLayer) {
  return new VectorLayer(renderLayer);
}
