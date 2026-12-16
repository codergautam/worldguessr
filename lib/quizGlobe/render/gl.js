// Small WebGL2 helpers shared by the quiz globe's custom layers.
//
// Every function here touches GL state, so call them only inside a custom
// layer's render() or prerender(): MapLibre marks its cached GL state dirty
// after those and restores what it needs. Calls made elsewhere (onAdd, a
// worker callback) would leave bindings MapLibre does not know about.

const programCaches = new WeakMap();
const lossWatched = new WeakSet();
const lossHandlers = new WeakMap();

// Runs `fn` when the context is lost. A lost context keeps its JS object
// after restoration but invalidates every program, buffer and texture made
// before, so caches keyed by the context must be dropped then.
export function onContextLost(gl, fn) {
  let handlers = lossHandlers.get(gl);
  if (!handlers) {
    handlers = new Set();
    lossHandlers.set(gl, handlers);
  }
  handlers.add(fn);
  if (lossWatched.has(gl) || !gl.canvas || !gl.canvas.addEventListener) return;
  lossWatched.add(gl);
  gl.canvas.addEventListener("webglcontextlost", () => {
    for (const handler of lossHandlers.get(gl)) handler();
  });
}

// Compiles and links a program once per GL context and key. `attributes`
// maps attribute names to fixed locations, so one vertex array object works
// with every program variant built for it. Returns {program, uniforms}, where
// uniforms maps each active uniform name to its location.
export function getProgram(gl, key, vertexSource, fragmentSource, attributes) {
  let cache = programCaches.get(gl);
  if (!cache) {
    cache = new Map();
    programCaches.set(gl, cache);
    onContextLost(gl, () => programCaches.delete(gl));
  }
  const hit = cache.get(key);
  if (hit) return hit;
  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`quizGlobe shader (${key}): ${log}`);
    }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, vertexSource);
  const fs = compile(gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  for (const name in attributes) gl.bindAttribLocation(program, attributes[name], name);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`quizGlobe program (${key}): ${gl.getProgramInfoLog(program)}`);
  }
  const uniforms = {};
  const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) || 0;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(program, i);
    const name = info.name.replace(/\[0\]$/, "");
    uniforms[name] = gl.getUniformLocation(program, info.name);
  }
  const entry = { program, uniforms };
  cache.set(key, entry);
  return entry;
}

// Creates a buffer bound to `target` and fills it. Unbinds any vertex array
// object first so an element buffer never lands in one MapLibre owns.
export function createBuffer(gl, target, data) {
  gl.bindVertexArray(null);
  const buffer = gl.createBuffer();
  gl.bindBuffer(target, buffer);
  gl.bufferData(target, data, gl.STATIC_DRAW);
  return buffer;
}

// Creates a vertex array object over `vertexBuffer` and `indexBuffer`.
// `layout` is a list of {location, size, type, normalized, offset, integer}
// with one shared `stride` in bytes. Leaves the new VAO unbound.
export function createVertexArray(gl, vertexBuffer, indexBuffer, stride, layout) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
  for (const a of layout) {
    gl.enableVertexAttribArray(a.location);
    if (a.integer) gl.vertexAttribIPointer(a.location, a.size, a.type, stride, a.offset);
    else gl.vertexAttribPointer(a.location, a.size, a.type, !!a.normalized, stride, a.offset);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bindVertexArray(null);
  return vao;
}

// Sets the projection uniforms of MapLibre's custom-layer prelude from a
// projection data object (`defaultProjectionData` or `getProjectionData`).
export function setProjectionUniforms(gl, uniforms, data) {
  gl.uniformMatrix4fv(uniforms.u_projection_matrix, false, data.mainMatrix);
  gl.uniformMatrix4fv(uniforms.u_projection_fallback_matrix, false, data.fallbackMatrix);
  gl.uniform4f(uniforms.u_projection_tile_mercator_coords, data.tileMercatorCoords[0], data.tileMercatorCoords[1], data.tileMercatorCoords[2], data.tileMercatorCoords[3]);
  gl.uniform4f(uniforms.u_projection_clipping_plane, data.clippingPlane[0], data.clippingPlane[1], data.clippingPlane[2], data.clippingPlane[3]);
  gl.uniform1f(uniforms.u_projection_transition, data.projectionTransition);
}
