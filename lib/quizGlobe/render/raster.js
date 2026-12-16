// Custom layer that draws an owned raster source the way MapLibre 6.16's
// draw_raster.ts does on a globe: the same tiles (render/tiles.js), the same
// subdivided tile meshes with borders and pole caps, the same projection
// prelude, texture sampling (mipmapped, LINEAR_MIPMAP_NEAREST, clamped) and
// cross-fade shader. Stock draws every tile twice (without, then with its
// border) and keeps tiles from overdrawing each other with the stencil buffer.
// Here the tiles live in one texture array and are drawn instanced, one draw
// per zoom level and pass, and the overlap rules are kept with depth instead:
// each zoom level of each pass gets its own depth inside this layer's band, the
// borderless pass in front of the bordered one, so a pixel is written once, by
// the highest zoom, borderless first, exactly as stock's stencil decides.
import { now } from "maplibre-gl/dist/maplibre-gl.mjs";
import { RasterTiles } from "./tiles.js";

const EXTENT = 8192;
const NUM_SUBLAYERS = 14;
const DEPTH_EPSILON = 1 / Math.pow(2, 16);
const UPLOADS_PER_FRAME = 2;
// Floats per instance: mercator coords (4), parent top-left, parent scale and
// fade mix (4), opacity, texture layer, parent texture layer, pole flags (4).
const STRIDE = 12;

const VERTEX = (define, prelude) => `#version 300 es
${define}
#ifdef GLOBE
#define PROJECTION_UBO
#define u_projection_tile_mercator_coords a_merc
uniform highp vec4 u_projection_clipping_plane;
uniform highp float u_projection_transition;
uniform mat4 u_projection_fallback_matrix;
#endif
layout(location = 1) in highp vec4 a_merc;
${prelude}
layout(location = 0) in vec2 a_grid;
layout(location = 2) in vec4 a_parent;
layout(location = 3) in vec4 a_misc;
uniform float u_border;
uniform float u_granularity;
uniform float u_buffer_scale;
out vec3 v_pos0;
out vec3 v_pos1;
flat out highp vec2 v_layers;
flat out float v_fade_t;
flat out float v_opacity;

void main() {
    float north = mod(a_misc.w, 2.0);
    float south = floor(a_misc.w * 0.5);
    vec2 pos = a_grid * (8192.0 / u_granularity);
    if (a_grid.x < -0.5) pos.x = u_border > 0.5 ? -64.0 : 0.0;
    if (a_grid.x > u_granularity + 0.5) pos.x = u_border > 0.5 ? 8256.0 : 8192.0;
    if (a_grid.y < -0.5) pos.y = north > 0.5 ? -32768.0 : (u_border > 0.5 ? -64.0 : 0.0);
    if (a_grid.y > u_granularity + 0.5) pos.y = south > 0.5 ? 32767.0 : (u_border > 0.5 ? 8256.0 : 8192.0);
    gl_Position = projectTile(pos, pos);

    vec2 fractionalPos = pos / 8192.0;
    vec2 texturePos = ((fractionalPos - 0.5) / u_buffer_scale) + 0.5;
    #ifdef GLOBE
    if (pos.y < -32767.5) {
        texturePos.y = 0.0;
    }
    if (pos.y > 32766.5) {
        texturePos.y = 1.0;
    }
    #endif
    v_pos0 = vec3(texturePos, 1.0);
    vec2 parentPos = (texturePos * a_parent.z) + a_parent.xy;
    v_pos1 = vec3(parentPos, 1.0);
    v_layers = a_misc.yz;
    v_fade_t = a_parent.w;
    v_opacity = a_misc.x;
}
`;

const FRAGMENT = `#version 300 es
precision mediump float;
precision lowp sampler2DArray;
out highp vec4 fragColor;
uniform sampler2DArray u_image;
in vec3 v_pos0;
in vec3 v_pos1;
flat in highp vec2 v_layers;
flat in float v_fade_t;
flat in float v_opacity;
uniform float u_brightness_low;
uniform float u_brightness_high;
uniform float u_saturation_factor;
uniform float u_contrast_factor;
uniform vec3 u_spin_weights;

void main() {
    vec4 color0 = texture(u_image, vec3(v_pos0.xy / v_pos0.z, v_layers.x));
    vec4 color1 = texture(u_image, vec3(v_pos1.xy / v_pos1.z, v_layers.y));
    if (color0.a > 0.0) {
        color0.rgb = color0.rgb / color0.a;
    }
    if (color1.a > 0.0) {
        color1.rgb = color1.rgb / color1.a;
    }
    vec4 color = mix(color0, color1, v_fade_t);
    color.a *= v_opacity;
    vec3 rgb = color.rgb;
    rgb = vec3(
        dot(rgb, u_spin_weights.xyz),
        dot(rgb, u_spin_weights.zxy),
        dot(rgb, u_spin_weights.yzx));
    float average = (color.r + color.g + color.b) / 3.0;
    rgb += (average - rgb) * u_saturation_factor;
    rgb = (rgb - 0.5) * u_contrast_factor + 0.5;
    vec3 u_high_vec = vec3(u_brightness_low, u_brightness_low, u_brightness_low);
    vec3 u_low_vec = vec3(u_brightness_high, u_brightness_high, u_brightness_high);
    fragColor = vec4(mix(u_high_vec, u_low_vec, rgb) * color.a, color.a);
}
`;

// raster_program.ts
function spinWeights(angle) {
  angle *= Math.PI / 180;
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  return [(2 * c + 1) / 3, (-Math.sqrt(3) * s - c + 1) / 3, (Math.sqrt(3) * s - c + 1) / 3];
}
const contrastFactor = (c) => c > 0 ? 1 / (1 - c) : 1 + c;
const saturationFactor = (s) => s > 0 ? 1 - 1 / (1.001 - s) : -s;

// The subdivision MapLibre gives a raster tile on a globe
// (vertical_perspective_projection.ts, tile granularity 128 / 2^z, at least 32).
const granularityFor = (z) => Math.max(Math.floor(128 / (1 << z)), 32, 1);

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

function link(gl, vs, fs) {
  const program = gl.createProgram();
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(program, v);
  gl.attachShader(program, f);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getShaderInfoLog(v) || gl.getShaderInfoLog(f) || gl.getProgramInfoLog(program);
    throw new Error(`quizGlobe raster program: ${log}`);
  }
  gl.deleteShader(v);
  gl.deleteShader(f);
  const uniforms = {};
  const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(program, i).name;
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

// A grid of granularity² quads over the tile (createTileMesh's vertex and
// index order), in grid units. With `ring`, one more row and column of quads
// on every side, which the vertex shader turns into the border, the pole cap
// or a zero-area strip, so one mesh serves both passes and pole tiles.
function createGrid(gl, granularity, ring) {
  const lo = ring ? -1 : 0;
  const hi = ring ? granularity + 1 : granularity;
  const perRow = hi - lo + 1;
  const vertices = new Int16Array(perRow * perRow * 2);
  let v = 0;
  for (let y = lo; y <= hi; y++) {
    for (let x = lo; x <= hi; x++) {
      vertices[v++] = x;
      vertices[v++] = y;
    }
  }
  const quads = perRow - 1;
  const indices = new Uint16Array(quads * quads * 6);
  let i = 0;
  for (let y = 0; y < quads; y++) {
    for (let x = 0; x < quads; x++) {
      const v0 = x + y * perRow;
      const v1 = v0 + 1;
      const v2 = v0 + perRow;
      const v3 = v2 + 1;
      indices[i++] = v0;
      indices[i++] = v2;
      indices[i++] = v1;
      indices[i++] = v1;
      indices[i++] = v2;
      indices[i++] = v3;
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.SHORT, false, 4, 0);
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  for (let a = 1; a <= 3; a++) {
    gl.enableVertexAttribArray(a);
    gl.vertexAttribDivisor(a, 1);
  }
  gl.bindVertexArray(null);
  return { vao, vbo, ibo, count: indices.length, granularity };
}

// Every tile's image with its full mip chain, one layer per tile. A tile is
// uploaded and mipmapped in a 2D texture exactly as stock uploads it
// (premultiplied, generateMipmap) and its levels are copied into its layer, so
// the texels sampled are the ones stock samples. The array grows by doubling.
class TileTextures {
  constructor(gl) {
    this.gl = gl;
    this.size = 0;
    this.levels = 0;
    this.capacity = 0;
    this.tex = null;
    this.scratch = null;
    this.free = [];
    this.used = new Set();
    this.fbo = gl.createFramebuffer();
    this.maxLayers = Math.min(gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS), 2048);
    this.magFilter = gl.LINEAR;
    this.anisotropic = false;
    this.grows = 0;
  }

  init(size, capacity) {
    const gl = this.gl;
    this.size = size;
    this.levels = Math.floor(Math.log2(size)) + 1;
    this.scratch = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.scratch);
    gl.texStorage2D(gl.TEXTURE_2D, this.levels, gl.RGBA8, size, size);
    this.tex = this.createArray(Math.min(capacity, this.maxLayers));
    this.capacity = Math.min(capacity, this.maxLayers);
    for (let i = this.capacity - 1; i >= 0; i--) this.free.push(i);
  }

  createArray(capacity) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, this.levels, gl.RGBA8, this.size, this.size, capacity);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, this.magFilter);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (this.anisotropic) this.applyAnisotropy(tex);
    return tex;
  }

  applyAnisotropy(tex) {
    const gl = this.gl;
    const ext = gl.getExtension("EXT_texture_filter_anisotropic");
    if (!ext) return;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texParameterf(gl.TEXTURE_2D_ARRAY, ext.TEXTURE_MAX_ANISOTROPY_EXT, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
  }

  grow() {
    const gl = this.gl;
    const capacity = Math.min(this.maxLayers, this.capacity * 2);
    if (capacity <= this.capacity) return false;
    const tex = this.createArray(capacity);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo);
    for (const layer of this.used) {
      for (let level = 0; level < this.levels; level++) {
        const size = Math.max(1, this.size >> level);
        gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.tex, level, layer);
        gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, 0, 0, size, size);
      }
    }
    gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, null, 0, 0);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.deleteTexture(this.tex);
    this.tex = tex;
    for (let i = capacity - 1; i >= this.capacity; i--) this.free.push(i);
    this.capacity = capacity;
    this.grows++;
    return true;
  }

  alloc() {
    if (!this.free.length && !this.grow()) return -1;
    const slot = this.free.pop();
    this.used.add(slot);
    return slot;
  }

  release(slot) {
    if (!this.used.delete(slot)) return;
    this.free.push(slot);
  }

  upload(slot, image) {
    const gl = this.gl;
    const size = this.size;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.scratch);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    if (!image) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(size * size * 4));
    } else if (image.width === size && image.height === size) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
    } else {
      this.uploadScaled(image);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo);
    for (let level = 0; level < this.levels; level++) {
      const s = Math.max(1, size >> level);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.scratch, level);
      gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, slot, 0, 0, s, s);
    }
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  // An image of another size than the array's is stretched onto level 0.
  uploadScaled(image) {
    const gl = this.gl;
    const tmp = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tmp);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    const read = gl.createFramebuffer();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tmp, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.scratch, 0);
    gl.blitFramebuffer(0, 0, image.width, image.height, 0, 0, this.size, this.size, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.deleteFramebuffer(read);
    gl.deleteTexture(tmp);
    gl.bindTexture(gl.TEXTURE_2D, this.scratch);
  }

  setMagFilter(filter) {
    if (filter === this.magFilter || !this.tex) return;
    const gl = this.gl;
    this.magFilter = filter;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, filter);
  }

  enableAnisotropy() {
    if (this.anisotropic || !this.tex) return;
    this.anisotropic = true;
    this.applyAnisotropy(this.tex);
  }

  destroy() {
    const gl = this.gl;
    if (this.tex) gl.deleteTexture(this.tex);
    if (this.scratch) gl.deleteTexture(this.scratch);
    gl.deleteFramebuffer(this.fbo);
    this.tex = this.scratch = null;
  }
}

class RasterLayer {
  constructor(rl, options = {}) {
    this.id = rl.id;
    this.type = "custom";
    this.renderingMode = "2d";
    this.rl = rl;
    this.uploadsPerFrame = options.uploadsPerFrame ?? UPLOADS_PER_FRAME;
    this.dirty = true;
    this.programs = {};
    this.grids = {};
    this.instances = new Float32Array(STRIDE * 64);
    this.stats = { frames: 0, uploads: 0, maxUploadsPerFrame: 0, draws: 0, instances: 0, lastDraws: 0, lastInstances: 0, lastLevels: 0 };
    this.markDirty = () => {
      this.dirty = true;
    };
    // A hidden layer needs no tiles; prerender does not run while hidden.
    this.reportHidden = () => {
      if (!this.rl.visible()) this.source.setTilesLoaded?.(true);
    };
  }

  onAdd(map, gl) {
    this.map = map;
    this.gl = gl;
    this.attach();
    this.instanceBuffer = gl.createBuffer();
    for (const type of ["move", "moveend", "zoom", "data", "resize"]) map.on(type, this.markDirty);
    map.on("render", this.reportHidden);
  }

  // Starts a fresh tile set for the current source. A replaced source or new
  // tile URLs drop every tile, as MapLibre does when a source is re-added.
  attach() {
    this.tiles?.destroy();
    this.textures?.destroy();
    const source = this.rl.source;
    this.source = source;
    this.sourceVersion = source.version;
    this.tiles = new RasterTiles({
      map: this.map,
      source,
      onChange: () => {
        this.dirty = true;
        this.rl.requestRepaint();
      },
    });
    this.textures = new TileTextures(this.gl);
    this.tiles.releaseSlot = (slot) => this.textures.release(slot);
    this.dirty = true;
  }

  // The source reports whether the tiles in view are in, so the map's
  // 'load' and 'idle' wait for them as they wait for a native source.
  reportLoaded() {
    this.source.setTilesLoaded?.(this.loaded());
  }

  // Runs once: MapLibre calls it when the context is lost and the bridge
  // again on map.remove(), when these objects belong to a lost context.
  onRemove(map, gl) {
    if (!this.tiles) return;
    for (const type of ["move", "moveend", "zoom", "data", "resize"]) map.off(type, this.markDirty);
    map.off("render", this.reportHidden);
    this.source.setTilesLoaded?.(true);
    this.tiles.destroy();
    this.textures.destroy();
    for (const p of Object.values(this.programs)) gl.deleteProgram(p.program);
    for (const g of Object.values(this.grids)) {
      gl.deleteVertexArray(g.vao);
      gl.deleteBuffer(g.vbo);
      gl.deleteBuffer(g.ibo);
    }
    gl.deleteBuffer(this.instanceBuffer);
    this.programs = {};
    this.grids = {};
    this.tiles = this.textures = this.instanceBuffer = null;
  }

  loaded() {
    return !this.tiles || (this.tiles.loaded() && !this.tiles.pendingUploads());
  }

  // Uploads a bounded number of decoded tiles, then brings the tile set up
  // to date when the camera, the data or the fade duration changed.
  prerender(gl) {
    if (!this.rl.visible()) return;
    if (this.rl.source !== this.source || this.rl.source.version !== this.sourceVersion) this.attach();
    const paint = this.rl.paint();
    const fade = paint["raster-fade-duration"] ?? 300;
    if (fade !== this.tiles.fadeDuration) {
      this.tiles.fadeDuration = fade;
      this.dirty = true;
    }
    let uploads = 0;
    for (const d of this.tiles.takeUploads(this.uploadsPerFrame)) {
      if (!this.textures.tex) {
        const size = d.image ? Math.max(d.image.width, d.image.height) : this.rl.source.tileSize ?? 512;
        const transform = this.tiles.transform();
        const ts = this.tiles.tileSize;
        const view = (Math.ceil(transform.width / ts) + 1) * (Math.ceil(transform.height / ts) + 1);
        this.textures.init(size, Math.max(16, Math.pow(2, Math.ceil(Math.log2(view * 2)))));
      }
      let slot = this.textures.alloc();
      while (slot < 0 && this.tiles.evictOldest()) slot = this.textures.alloc();
      if (slot < 0) break;
      this.textures.upload(slot, d.image);
      d.image?.close?.();
      this.tiles.markLoaded(d, slot);
      uploads++;
    }
    if (uploads) {
      this.dirty = true;
      this.stats.uploads += uploads;
      this.stats.maxUploadsPerFrame = Math.max(this.stats.maxUploadsPerFrame, uploads);
    }
    if (this.dirty) {
      this.dirty = false;
      this.tiles.update(true);
    }
    this.tiles.pump();
    this.reportLoaded();
  }

  program(shaderData) {
    const key = shaderData.variantName;
    let p = this.programs[key];
    if (!p) {
      p = link(this.gl, VERTEX(shaderData.define, shaderData.vertexShaderPrelude), FRAGMENT);
      this.programs[key] = p;
    }
    return p;
  }

  grid(granularity, ring) {
    const key = `${granularity}${ring ? "r" : ""}`;
    return (this.grids[key] ||= createGrid(this.gl, granularity, ring));
  }

  // This layer's depth band (FrameRenderContext.getDepthModeForSublayer).
  depthFor(sublayer) {
    const order = this.map.style._order;
    const layer = order.indexOf(this.id);
    return 1 - ((1 + layer) * NUM_SUBLAYERS + sublayer) * DEPTH_EPSILON;
  }

  render(gl, args) {
    this.stats.frames++;
    this.stats.lastDraws = 0;
    this.stats.lastInstances = 0;
    if (!this.rl.visible() || !this.textures.tex) return this.afterFrame();
    const paint = this.rl.paint();
    const opacity = paint["raster-opacity"] ?? 1;
    if (opacity === 0) return this.afterFrame();
    const list = this.tiles.renderList();
    if (!list.length) return this.afterFrame();

    const fadeDuration = paint["raster-fade-duration"] ?? 300;
    const t = now();
    const count = list.length;
    if (this.instances.length < count * STRIDE) this.instances = new Float32Array(count * STRIDE * 2);
    const data = this.instances;
    // Stock evaluates the fades once per pass, in draw order, and a tile's
    // fadeOpacity is whatever the last evaluation that touched it left.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < count; i++) {
        const e = list[i];
        const f = this.tiles.fadeProperties(e, fadeDuration, t);
        e.fadeOpacity = f.tileOpacity;
        if (f.parent) f.parent.fadeOpacity = f.parentOpacity;
        if (pass) continue;
        const c = e.id.canonical;
        const scale = 1 << c.z;
        const o = i * STRIDE;
        data[o] = c.x / scale;
        data[o + 1] = c.y / scale;
        data[o + 2] = 1 / scale / EXTENT;
        data[o + 3] = 1 / scale / EXTENT;
        data[o + 4] = f.tlx;
        data[o + 5] = f.tly;
        data[o + 6] = f.scale;
        data[o + 7] = f.mix;
        data[o + 8] = f.opacity * opacity;
        data[o + 9] = e.data.slot;
        data[o + 10] = f.parent ? f.parent.data.slot : e.data.slot;
        data[o + 11] = (c.y === 0 ? 1 : 0) + (c.y === scale - 1 ? 2 : 0);
      }
    }

    // Runs of one zoom level, highest first.
    const levels = [];
    for (let i = 0; i < count; i++) {
      const z = list[i].id.overscaledZ;
      const last = levels[levels.length - 1];
      if (last && last.z === z) last.count++;
      else levels.push({ z, start: i, count: 1, canonicalZ: list[i].id.canonical.z });
    }
    const minZ = levels[levels.length - 1].z;

    const shaderData = args.shaderData;
    const globe = shaderData.variantName === "globe";
    const p = this.program(shaderData);
    const u = p.uniforms;
    gl.useProgram(p.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * STRIDE), gl.STREAM_DRAW);

    const useNearest = paint["raster-resampling"] === "nearest" || paint.resampling === "nearest";
    this.textures.setMagFilter(useNearest ? gl.NEAREST : gl.LINEAR);
    const transform = this.tiles.transform();
    if (transform.pitch > (this.map.getAnisotropicFilterPitch?.() ?? 20)) this.textures.enableAnisotropy();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures.tex);
    gl.uniform1i(u.u_image, 0);
    gl.uniform1f(u.u_buffer_scale, 1);
    gl.uniform1f(u.u_brightness_low, paint["raster-brightness-min"] ?? 0);
    gl.uniform1f(u.u_brightness_high, paint["raster-brightness-max"] ?? 1);
    gl.uniform1f(u.u_saturation_factor, saturationFactor(paint["raster-saturation"] ?? 0));
    gl.uniform1f(u.u_contrast_factor, contrastFactor(paint["raster-contrast"] ?? 0));
    gl.uniform3fv(u.u_spin_weights, spinWeights(paint["raster-hue-rotate"] ?? 0));

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.STENCIL_TEST);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);

    const projection = args.defaultProjectionData;
    const batched = globe && projection.projectionTransition > 0.999;
    const setProjection = (pd) => {
      gl.uniformMatrix4fv(u.u_projection_matrix, false, pd.mainMatrix);
      if (u.u_projection_fallback_matrix) gl.uniformMatrix4fv(u.u_projection_fallback_matrix, false, pd.fallbackMatrix);
      if (u.u_projection_clipping_plane) gl.uniform4fv(u.u_projection_clipping_plane, pd.clippingPlane);
      if (u.u_projection_transition) gl.uniform1f(u.u_projection_transition, pd.projectionTransition);
    };
    if (batched) setProjection(projection);
    const aligned = !this.map.isMoving();
    const perTile = batched ? null : list.map((e) => args.getProjectionData({
      tileID: { canonical: e.id.canonical, wrap: e.id.wrap },
      aligned,
      applyGlobeMatrix: true,
      applyTerrainMatrix: true,
    }));

    const passes = globe ? [0, 1] : [0];
    for (const border of passes) {
      gl.uniform1f(u.u_border, border);
      for (const level of levels) {
        const index = level.z - minZ;
        // Stock's stencil lets the borderless pass win over the bordered one
        // and a higher zoom over a lower one.
        const sublayer = globe ? (border ? 0 : 7) + index * 0.5 : index;
        const depth = this.depthFor(sublayer);
        gl.depthRange(depth, depth);
        const grid = globe ? this.grid(granularityFor(level.canonicalZ), true) : this.grid(1, false);
        gl.uniform1f(u.u_granularity, grid.granularity);
        gl.bindVertexArray(grid.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
        if (batched) {
          this.pointInstances(gl, level.start);
          gl.drawElementsInstanced(gl.TRIANGLES, grid.count, gl.UNSIGNED_SHORT, 0, level.count);
          this.stats.lastDraws++;
        } else {
          for (let i = level.start; i < level.start + level.count; i++) {
            setProjection(perTile[i]);
            this.pointInstances(gl, i);
            gl.drawElementsInstanced(gl.TRIANGLES, grid.count, gl.UNSIGNED_SHORT, 0, 1);
            this.stats.lastDraws++;
          }
        }
      }
    }
    gl.bindVertexArray(null);
    this.stats.lastInstances = count;
    this.stats.lastLevels = levels.length;
    this.stats.draws += this.stats.lastDraws;
    this.stats.instances += count;
    return this.afterFrame();
  }

  pointInstances(gl, first) {
    const bytes = STRIDE * 4;
    const base = first * bytes;
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, bytes, base);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, bytes, base + 16);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, bytes, base + 32);
  }

  afterFrame() {
    if (this.tiles.hasTransition() || this.tiles.pendingUploads()) this.rl.requestRepaint();
  }
}

export function createRasterLayer(rl, options) {
  return new RasterLayer(rl, options);
}
