// Esri imagery quadtree: screen-space LOD selection, parent/child fallback, a TEXTURE_2D_ARRAY
// tile cache (one 256px layer + mips per tile), decoding in workers, LRU eviction.
const MAXZ = 11, BASEZ = 2, TS = 256, LEVELS = 5;
const FADE_MS = 120;       // cross-fade when a sharper tile replaces its fallback
const CANCEL_MS = 600;     // a load is cancelled only after it has been unwanted this long
const MAX_TRIES = 6;       // failed fetches retry with backoff (Esri returns transient 5xx)
const PI = Math.PI;
const lonOf = (x, n) => x / n * 2 * PI - PI;
const latOf = (y, n) => Math.atan(Math.sinh(PI * (1 - 2 * y / n)));
const vec = (lon, lat) => { const c = Math.cos(lat); return [c * Math.sin(lon), Math.sin(lat), c * Math.cos(lon)]; };
const key = (z, x, y) => z * 1e8 + y * 1e4 + x; // x,y < 2048 at z11

export class Tiles {
  constructor(gl, cfg, workerSrcUrl, onChange) {
    this.gl = gl; this.cfg = cfg; this.onChange = onChange;
    this.layers = cfg.layers;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, LEVELS, gl.RGBA8, TS, TS, this.layers);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const an = gl.getExtension('EXT_texture_filter_anisotropic');
    if (an) gl.texParameterf(gl.TEXTURE_2D_ARRAY, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    this.free = []; for (let i = this.layers - 1; i >= 0; i--) this.free.push(i);
    this.tiles = new Map();     // key -> {z,x,y,state,layer,used,pin,id}
    this.byId = new Map();
    this.ready = [];            // decoded, waiting for upload
    this.inflight = 0; this.nextId = 1; this.frame = 0;
    this.workers = [0, 1].map(() => { const w = new Worker(workerSrcUrl); w.onmessage = (e) => this.onMsg(e.data); return w; });
    this.capCache = new Map();
    this.stats = { cancelled: 0, requested: 0, loaded: 0, failed: 0, uploads: 0, evicted: 0, uploadMs: 0 };
    this.mipLevels = LEVELS;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) this.get(BASEZ, x, y, true);
  }
  get(z, x, y, pin) {
    const k = key(z, x, y);
    let t = this.tiles.get(k);
    if (!t) { t = { z, x, y, k, state: 'new', layer: -1, used: 0, usedAt: 0, pin: !!pin, id: 0, tries: 0, nextTry: 0, loadedAt: 0 }; this.tiles.set(k, t); }
    return t;
  }
  loadable(t) {
    return t.state === 'new' || t.state === 'cancelled' || (t.state === 'error' && t.tries < MAX_TRIES && performance.now() >= t.nextTry);
  }
  request(t) {
    if (!this.loadable(t)) return;
    t.id = this.nextId++; t.state = 'loading';
    this.byId.set(t.id, t);
    this.inflight++; this.stats.requested++;
    this.workers[t.id & 1].postMessage({ type: 'tile', id: t.id, z: t.z, x: t.x, y: t.y, levels: LEVELS });
  }
  onMsg(m) {
    if (m.type !== 'tile') return;
    const t = this.byId.get(m.id);
    if (!t) { m.levels && m.levels.forEach((b) => b.close()); return; }
    this.byId.delete(m.id);
    this.inflight--;
    if (m.error) {
      if (m.aborted) t.state = 'cancelled';
      else {
        t.state = 'error'; t.tries++; this.stats.failed++;
        const wait = 400 * Math.pow(2, t.tries - 1);
        t.nextTry = performance.now() + wait;
        if (t.tries < MAX_TRIES) setTimeout(() => this.onChange(), wait + 10);
      }
      this.onChange();
      return;
    }
    t.state = 'decoded'; t.levels = m.levels;
    this.ready.push(t);
    this.onChange();
  }
  // Uploads a few decoded tiles per frame.
  upload(budget) {
    const gl = this.gl;
    let n = 0;
    const t0 = performance.now();
    this.ready.sort((a, b) => (b.pin - a.pin) || (b.used - a.used));
    while (this.ready.length && n < budget) {
      const t = this.ready.shift();
      if (t.state !== 'decoded') { t.levels && t.levels.forEach((b) => b.close()); continue; }
      const layer = this.alloc();
      if (layer < 0) { this.ready.unshift(t); break; }
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
      if (t.levels.length < this.mipLevels) {
        this.mipLevels = 1;
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, 0);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      }
      for (let l = 0; l < this.mipLevels; l++) {
        const b = t.levels[l];
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, layer, b.width, b.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, b);
      }
      t.levels.forEach((b) => b.close()); t.levels = null;
      t.layer = layer; t.state = 'loaded'; t.loadedAt = performance.now(); t.tries = 0;
      this.stats.loaded++; this.stats.uploads++; n++;
    }
    this.stats.uploadMs += performance.now() - t0;
    return n;
  }
  alloc() {
    if (this.free.length) return this.free.pop();
    let victim = null;
    for (const t of this.tiles.values()) if (t.state === 'loaded' && !t.pin && t.used < this.frame && (!victim || t.used < victim.used)) victim = t;
    if (!victim) return -1;
    const l = victim.layer;
    victim.layer = -1; victim.state = 'new'; this.stats.evicted++;
    return l;
  }
  cap(z, x, y) {
    const k = key(z, x, y);
    let c = this.capCache.get(k);
    if (c) return c;
    const n = 1 << z;
    const pts = [];
    for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) pts.push(vec(lonOf(x + i / 2, n), latOf(y + j / 2, n)));
    const ctr = pts[4];
    let mn = 1;
    for (const p of pts) mn = Math.min(mn, p[0] * ctr[0] + p[1] * ctr[1] + p[2] * ctr[2]);
    c = { pts, ctr, r: Math.acos(Math.max(-1, Math.min(1, mn))) * 1.15 + 1e-4 };
    if (this.capCache.size > 20000) this.capCache.clear();
    this.capCache.set(k, c);
    return c;
  }
  // Screen-space-error quadtree walk. Returns wanted tiles.
  select(cam) {
    const want = [];
    const dir = cam.dir, c = cam.cam, lim = cam.thetaV;
    const sse = TS * this.cfg.sse;
    const px = new Float64Array(18), vis = new Uint8Array(9), tmp = [0, 0];
    const W = cam.W, H = cam.H;
    const cLon = cam.lng * PI / 180, cLat = cam.lat * PI / 180;
    const visit = (z, x, y) => {
      const n = 1 << z;
      const cp = this.cap(z, x, y);
      const ang = Math.acos(Math.max(-1, Math.min(1, cp.ctr[0] * dir[0] + cp.ctr[1] * dir[1] + cp.ctr[2] * dir[2])));
      if (ang > lim + cp.r) return;
      if (z < BASEZ) { for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) visit(z + 1, 2 * x + i, 2 * y + j); return; }
      let anyVis = false;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < 9; i++) {
        const p = cp.pts[i];
        vis[i] = p[0] * c[0] + p[1] * c[1] + p[2] * c[2] > 1 ? 1 : 0;
        anyVis = anyVis || vis[i] === 1;
        cam.project(p, tmp);
        px[2 * i] = tmp[0]; px[2 * i + 1] = tmp[1];
        x0 = Math.min(x0, tmp[0]); x1 = Math.max(x1, tmp[0]); y0 = Math.min(y0, tmp[1]); y1 = Math.max(y1, tmp[1]);
      }
      // Off-screen cull, only when the tile does not contain the view centre (then samples bound it well).
      const lon0 = lonOf(x, n), lon1 = lonOf(x + 1, n), latN = latOf(y, n), latS = latOf(y + 1, n);
      const containsCentre = cLon >= lon0 && cLon <= lon1 && cLat <= latN && cLat >= latS;
      const m = 0.25 * Math.max(x1 - x0, y1 - y0);
      if (!containsCentre && (x1 < -m || y1 < -m || x0 > W + m || y0 > H + m)) return;
      let edge = 0;
      if (anyVis) {
        const pair = (a, b) => { if (vis[a] && vis[b]) edge = Math.max(edge, Math.hypot(px[2 * a] - px[2 * b], px[2 * a + 1] - px[2 * b + 1])); };
        for (let r = 0; r < 3; r++) { pair(3 * r, 3 * r + 1); pair(3 * r + 1, 3 * r + 2); pair(r, r + 3); pair(r + 3, r + 6); }
        edge *= 2;
      }
      // A tile wider than the visible cap spans more than the screen (texels > ~3 css px), even when
      // too few of its 3x3 samples are in front of the horizon to measure it: always refine it.
      if (z < MAXZ && (edge > sse || cp.r > lim || (!anyVis && z < 3 && ang < lim))) {
        for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) visit(z + 1, 2 * x + i, 2 * y + j);
        return;
      }
      want.push(this.get(z, x, y));
    };
    visit(0, 0, 0);
    return want;
  }
  // Nearest loaded stand-in for t: its four children (zooming out) or its nearest loaded ancestor.
  fallback(t, inst) {
    if (t.z < MAXZ) {
      const kids = [];
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const c = this.tiles.get(key(t.z + 1, 2 * t.x + i, 2 * t.y + j)); if (c && c.state === 'loaded') kids.push(c); }
      if (kids.length === 4) { for (const c of kids) { this.touch(c); inst.push(c.z, c.x, c.y, c.layer, 0, 0, 1, 1); } return t.z + 1; }
    }
    let az = t.z, ax = t.x, ay = t.y;
    while (az > BASEZ) {
      az--; ax >>= 1; ay >>= 1;
      const a = this.tiles.get(key(az, ax, ay));
      if (a && a.state === 'loaded') {
        this.touch(a);
        const s = 1 / (1 << (t.z - a.z));
        inst.push(t.z, t.x, t.y, a.layer, (t.x * s) % 1, (t.y * s) % 1, s, 1);
        return az;
      }
    }
    inst.push(t.z, t.x, t.y, -1, 0, 0, 1, 1);
    return -1;
  }
  touch(t) { t.used = this.frame; t.usedAt = this.now; }
  // Builds the instance list (z,x,y,layer,u0,v0,scale,alpha); issues requests.
  plan(cam) {
    this.frame++;
    const now = this.now = performance.now();
    const want = this.select(cam);
    const inst = [];
    const ctr = cam.dir;
    let missing = 0, fading = 0;
    const early = new Map(); // coarser stand-ins to fetch first when the fallback is far too blurry
    for (const t of want) {
      this.touch(t);
      if (t.state === 'loaded') {
        const age = now - t.loadedAt;
        if (age < FADE_MS) { this.fallback(t, inst); inst.push(t.z, t.x, t.y, t.layer, 0, 0, 1, age / FADE_MS); fading++; }
        else inst.push(t.z, t.x, t.y, t.layer, 0, 0, 1, 1);
        continue;
      }
      if (t.state === 'error' && t.tries >= MAX_TRIES) { this.fallback(t, inst); continue; }
      missing++;
      const az = this.fallback(t, inst);
      if (az >= 0 && t.z - az >= 3) {
        const d = t.z - 2, e = this.get(d, t.x >> 2, t.y >> 2);
        if (e.state !== 'loaded') { this.touch(e); early.set(e.k, e); }
      }
    }
    // Cancel loads unwanted for a while (not every frame of a zoom gesture).
    for (const [id, t] of this.byId) if (!t.pin && now - t.usedAt > CANCEL_MS) {
      this.workers[id & 1].postMessage({ type: 'cancel', id });
      this.byId.delete(id); this.inflight--; this.stats.cancelled++;
      t.state = 'cancelled';
    }
    for (const t of this.tiles.values()) if (t.pin && this.loadable(t)) this.request(t);
    const d = (t) => { const c = this.cap(t.z, t.x, t.y).ctr; return -(c[0] * ctr[0] + c[1] * ctr[1] + c[2] * ctr[2]); };
    const pend = [...early.values()].filter((t) => this.loadable(t)).sort((a, b) => a.z - b.z || d(a) - d(b))
      .concat(want.filter((t) => this.loadable(t)).sort((a, b) => d(a) - d(b)));
    for (const t of pend) { if (this.inflight >= this.cfg.maxInflight) break; this.request(t); }
    this.lastWantList = want.map((t) => [t.z, t.x, t.y, t.state]); this.lastWant = want.length; this.lastMissing = missing; this.lastFading = fading;
    return new Float32Array(inst);
  }
  busy() { return this.inflight > 0 || this.ready.length > 0 || this.lastFading > 0; }
  destroy() { this.workers.forEach((w) => w.terminate()); this.gl.deleteTexture(this.tex); }
}
