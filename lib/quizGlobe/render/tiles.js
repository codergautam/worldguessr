// Raster tile pyramid for an owned raster source, following MapLibre 6.16's
// TileManager for raster sources (src/tile/tile_manager.ts and
// tile_manager_raster.ts): the same covering tiles, retained parents and
// children, cross-fade roles and out-of-view LRU cache. It differs from stock
// where stock wastes work on a globe:
// - Tile data is keyed by canonical z/x/y. On a globe (no world copies) the
//   in-view entries are keyed without the wrap too, so a tile never reloads or
//   restarts its fade when the wrap number changes at the antimeridian.
// - A request that stops being wanted is aborted only after CANCEL_AFTER_MS, so
//   a zoom that passes back over a tile keeps its download. A download that
//   finishes unwanted goes into the out-of-view cache.
// - A decoded image becomes drawable only once the renderer has uploaded it
//   (`takeUploads` / `markLoaded`), so uploads can be spread over frames.
import { config, now } from "maplibre-gl/dist/maplibre-gl.mjs";

const MAX_UNDERZOOMING = 10;
const MAX_OVERZOOMING = 3;
const MAX_FADING_ANCESTOR_LEVELS = 5;
const CANCEL_AFTER_MS = 600;

const BASE = 0;
const PARENT = 1;
const DEPARTING = 0;
const INCOMING = 1;

const IS_IOS = typeof navigator !== "undefined" &&
  (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const canonicalKey = (id) => `${id.canonical.z}/${id.canonical.x}/${id.canonical.y}`;

function quadkey(z, x, y) {
  let key = "";
  for (let i = z; i > 0; i--) {
    const mask = 1 << (i - 1);
    key += (x & mask ? 1 : 0) + (y & mask ? 2 : 0);
  }
  return key;
}

function bboxEPSG3857(x, y, z) {
  const extent = 2 * Math.PI * 6378137;
  const n = Math.pow(2, z);
  const size = extent / n;
  const minX = -extent / 2 + x * size;
  const maxY = extent / 2 - y * size;
  return `${minX},${maxY - size},${minX + size},${maxY}`;
}

// CanonicalTileID.url from src/tile/tile_id.ts.
function tileUrl(urls, z, x, y, pixelRatio, scheme) {
  return urls[(x + y) % urls.length]
    .replace(/{prefix}/g, (x % 16).toString(16) + (y % 16).toString(16))
    .replace(/{z}/g, String(z))
    .replace(/{x}/g, String(x))
    .replace(/{y}/g, String(scheme === "tms" ? (Math.pow(2, z) - y - 1) : y))
    .replace(/{ratio}/g, pixelRatio > 1 ? "@2x" : "")
    .replace(/{quadkey}/g, quadkey(z, x, y))
    .replace(/{bbox-epsg-3857}/g, () => bboxEPSG3857(x, y, z));
}

// getEdgeTiles from src/util/util.ts.
function edgeTiles(ids) {
  const edges = new Set();
  if (!ids.length) return edges;
  let targetZ = 0;
  for (const id of ids) targetZ = Math.max(targetZ, id.canonical.z);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const projected = [];
  for (const id of ids) {
    const scale = Math.pow(2, targetZ - id.canonical.z);
    const px = id.canonical.x * scale;
    const py = id.canonical.y * scale;
    projected.push({ id, x: px, y: py });
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  for (const p of projected) {
    if (p.x === minX || p.x === maxX || p.y === minY || p.y === maxY) edges.add(p.id);
  }
  return edges;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export class RasterTiles {
  constructor({ map, source, onChange }) {
    this.map = map;
    this.source = source;
    this.onChange = onChange;
    this.tileSize = source.tileSize ?? 512;
    this.minzoom = source.minzoom ?? 0;
    this.maxzoom = source.maxzoom ?? 22;
    this.fadeDuration = 0;
    // Canonical key -> tile data (request state, decoded image, texture slot).
    this.data = new Map();
    // Out-of-view loaded tiles, least recently used first.
    this.cache = new Map();
    this.cacheMax = 0;
    // In-view entries (stock's InViewTiles): key -> {key, id, data, fade state}.
    this.inView = new Map();
    this.copies = false;
    this.queue = [];
    this.inflight = new Set();
    this.ready = [];
    this.cancelTimer = 0;
    this.releaseSlot = () => {};
    this.ideal = [];
    this.stats = { requested: 0, aborted: 0, loaded: 0, errored: 0, evicted: 0, urls: new Map() };
  }

  keyOf(id) {
    if (this.copies) return id.key;
    return `${id.overscaledZ}/${id.canonical.z}/${id.canonical.x}/${id.canonical.y}`;
  }

  hasData(entry) {
    return !!entry && entry.data.state === "loaded";
  }

  // Tile.wasRequested. A decoded tile waiting for its upload counts as still
  // loading: stock has no such state (a tile has data once its image is in),
  // and counting it would fetch its parents for nothing.
  wasRequested(entry) {
    const s = entry.data.state;
    return s === "errored" || s === "loaded";
  }

  loadedEntry(id) {
    const entry = this.inView.get(this.keyOf(id));
    return this.hasData(entry) ? entry : null;
  }

  // Tile.resetFadeLogic.
  resetFade(e) {
    e.fadingRole = null;
    e.fadingDirection = null;
    e.fadingParentID = null;
    e.selfFading = false;
    e.timeAdded = now();
    e.fadeEndTime = 0;
    e.fadeOpacity = 1;
  }

  setCrossFade(e, role, direction, parentID, endTime) {
    this.resetFade(e);
    e.fadingRole = role;
    e.fadingDirection = direction;
    e.fadingParentID = parentID ?? null;
    e.fadeEndTime = endTime;
  }

  setSelfFade(e, endTime) {
    this.resetFade(e);
    e.selfFading = true;
    e.fadeEndTime = endTime;
  }

  isRenderable(e) {
    return this.hasData(e) && (!e.fadeEndTime || e.fadingDirection !== DEPARTING || e.fadeOpacity > 0);
  }

  // OverscaledTileID.isChildOf, comparing wraps only where world copies exist.
  isChildOf(child, parent) {
    if (this.copies && parent.wrap !== child.wrap) return false;
    const dz = child.overscaledZ - parent.overscaledZ;
    if (dz <= 0) return false;
    if (parent.overscaledZ === 0) return child.overscaledZ > 0;
    const d = child.canonical.z - parent.canonical.z;
    if (d < 0) return false;
    return parent.canonical.x === (child.canonical.x >> d) && parent.canonical.y === (child.canonical.y >> d);
  }

  transform() {
    return this.map._camera?.transform ?? this.map.transform;
  }

  // TileManager.update for a raster source.
  update(visible) {
    const transform = this.transform();
    if (!transform) return;
    const copies = !!transform.getCoveringTilesDetailsProvider().allowWorldCopies();
    if (copies !== this.copies) {
      for (const key of [...this.inView.keys()]) this.removeEntry(key);
      this.copies = copies;
    }
    this.updateCacheSize(transform);

    const ideal = visible ? this.map.coveringTiles({
      tileSize: this.tileSize,
      minzoom: this.minzoom,
      maxzoom: this.maxzoom,
      roundZoom: true,
      terrain: this.map.terrain ?? undefined,
    }) : [];

    const zoom = Math.max(0, Math.round(transform.zoom + Math.log2(transform.tileSize / this.tileSize)));
    const retain = this.updateRetained(ideal, zoom);
    if (this.fadeDuration > 0 && !this.map.terrain) this.updateFading(ideal, retain);
    for (const key of [...this.inView.keys()]) {
      if (!retain[key]) this.removeEntry(key);
    }
    this.ideal = ideal;
    this.pump();
  }

  // TileManager.updateCacheSize, with the cache never under six zoom levels
  // on iOS, where WebKit's reported core count makes the kit class every
  // iPhone as a weak device and halve it.
  updateCacheSize(transform) {
    const widthInTiles = Math.ceil(transform.width / this.tileSize) + 1;
    const heightInTiles = Math.ceil(transform.height / this.tileSize) + 1;
    let levels = this.map._maxTileCacheZoomLevels ?? config.MAX_TILE_CACHE_ZOOM_LEVELS;
    if (IS_IOS) levels = Math.max(levels, 6);
    const viewMax = Math.floor(widthInTiles * heightInTiles * levels);
    const max = typeof this.map._maxTileCacheSize === "number" ? Math.min(this.map._maxTileCacheSize, viewMax) : viewMax;
    this.cacheMax = max;
    this.trimCache();
  }

  addEntry(id) {
    const key = this.keyOf(id);
    let e = this.inView.get(key);
    if (e) {
      e.id = id;
      return e;
    }
    const ck = canonicalKey(id);
    let d = this.data.get(ck);
    e = { key, id, data: null, fadingRole: null, fadingDirection: null, fadingParentID: null, selfFading: false, timeAdded: 0, fadeEndTime: 0, fadeOpacity: 1 };
    if (d) {
      if (d.refs === 0) {
        this.cache.delete(ck);
        d.unusedSince = 0;
      }
      if (d.state === "loaded") this.resetFade(e);
    } else {
      d = { key: ck, z: id.canonical.z, x: id.canonical.x, y: id.canonical.y, state: "queued", refs: 0, image: null, slot: -1, controller: null, unusedSince: 0, status: 0 };
      this.data.set(ck, d);
      this.queue.push(d);
      this.stats.requested++;
      this.stats.urls.set(ck, (this.stats.urls.get(ck) ?? 0) + 1);
    }
    e.data = d;
    d.refs++;
    this.inView.set(key, e);
    return e;
  }

  removeEntry(key) {
    const e = this.inView.get(key);
    if (!e) return;
    this.inView.delete(key);
    const d = e.data;
    d.refs--;
    if (d.refs > 0) return;
    if (d.state === "loaded") {
      this.cacheAdd(d);
    } else if (d.state === "errored") {
      this.data.delete(d.key);
    } else {
      d.unusedSince = now();
      this.scheduleCancel();
    }
  }

  cacheAdd(d) {
    this.cache.delete(d.key);
    this.cache.set(d.key, d);
    this.trimCache();
  }

  trimCache() {
    while (this.cache.size > this.cacheMax) {
      const [key, d] = this.cache.entries().next().value;
      this.cache.delete(key);
      this.evict(d);
    }
  }

  // Frees the oldest cached tile's texture slot; false when none is cached.
  evictOldest() {
    const first = this.cache.entries().next();
    if (first.done) return false;
    const [key, d] = first.value;
    this.cache.delete(key);
    this.evict(d);
    return true;
  }

  evict(d) {
    this.data.delete(d.key);
    if (d.slot >= 0) this.releaseSlot(d.slot);
    d.slot = -1;
    d.state = "unloaded";
    this.stats.evicted++;
  }

  // TileManager._updateRetainedTiles.
  updateRetained(ideal, zoom) {
    const withoutData = new Set();
    for (const id of ideal) {
      const e = this.addEntry(id);
      if (!this.hasData(e)) withoutData.add(id);
    }
    const retain = {};
    for (const id of ideal) retain[this.keyOf(id)] = id;
    const incomplete = this.retainLoadedChildren(retain, withoutData);

    const cancelWhileZooming = !!this.map.cancelPendingTileRequestsWhileZooming;
    const checked = {};
    const minCoveringZoom = Math.max(zoom - MAX_UNDERZOOMING, this.minzoom);
    for (const id of incomplete) {
      let e = this.inView.get(this.keyOf(id));
      let parentWasRequested = !!e && this.wasRequested(e);
      for (let z = id.overscaledZ - 1; z >= minCoveringZoom; --z) {
        const parentID = id.scaledTo(z);
        const pk = this.keyOf(parentID);
        if (checked[pk]) break;
        checked[pk] = true;
        e = this.inView.get(pk);
        if (!e && parentWasRequested) e = this.addEntry(parentID);
        if (e) {
          const hasData = this.hasData(e);
          if (hasData || !cancelWhileZooming || parentWasRequested) {
            retain[pk] = parentID;
            e.id = parentID;
          }
          parentWasRequested = this.wasRequested(e);
          if (hasData) break;
        }
      }
    }
    return retain;
  }

  // TileManager._retainLoadedChildren.
  retainLoadedChildren(retain, withoutData) {
    const loaded = {};
    for (const e of this.inView.values()) {
      if (!this.hasData(e)) continue;
      for (const target of withoutData) {
        if (this.isChildOf(e.id, target)) (loaded[this.keyOf(target)] ||= []).push(e);
      }
    }
    const incomplete = new Set();
    for (const target of withoutData) {
      const found = loaded[this.keyOf(target)];
      if (!found?.length) {
        incomplete.add(target);
        continue;
      }
      const maxCoveringZoom = target.overscaledZ + MAX_OVERZOOMING;
      const candidates = found.filter((e) => e.id.overscaledZ <= maxCoveringZoom);
      if (!candidates.length) {
        incomplete.add(target);
        continue;
      }
      let topZ = Infinity;
      for (const e of candidates) topZ = Math.min(topZ, e.id.overscaledZ);
      const top = candidates.filter((e) => e.id.overscaledZ === topZ).map((e) => e.id);
      for (const id of top) retain[this.keyOf(id)] = id;
      const complete = top.length === 1 && top[0].isOverscaled() ?
        top[0].overscaledZ === topZ :
        Math.pow(4, topZ - target.overscaledZ) === top.length;
      if (!complete) incomplete.add(target);
    }
    return incomplete;
  }

  // updateFadingTiles from tile_manager_raster.ts.
  updateFading(ideal, retain) {
    const t = now();
    const edges = edgeTiles(ideal);
    const duration = this.fadeDuration;
    for (const id of ideal) {
      const e = this.inView.get(this.keyOf(id));
      if (e.fadingDirection === DEPARTING || e.fadeOpacity === 0) this.resetFade(e);
      if (this.fadeAncestor(e, retain, t, duration)) continue;
      if (this.fadeDescendants(e, retain, t, duration)) continue;
      if (this.fadeEdge(e, edges, t, duration)) continue;
      this.resetFade(e);
    }
  }

  fadeAncestor(e, retain, t, duration) {
    if (!this.hasData(e)) return false;
    if (e.fadingRole === BASE && e.fadingDirection === INCOMING && e.fadingParentID) {
      retain[this.keyOf(e.fadingParentID)] = e.fadingParentID;
      return true;
    }
    const minZ = Math.max(e.id.overscaledZ - MAX_FADING_ANCESTOR_LEVELS, this.minzoom);
    for (let z = e.id.overscaledZ - 1; z >= minZ; z--) {
      const ancestorID = e.id.scaledTo(z);
      const ancestor = this.loadedEntry(ancestorID);
      if (!ancestor) continue;
      this.setCrossFade(e, BASE, INCOMING, ancestor.id, t + duration);
      this.setCrossFade(ancestor, PARENT, DEPARTING, null, t + duration);
      retain[this.keyOf(ancestorID)] = ancestorID;
      return true;
    }
    return false;
  }

  fadeDescendants(e, retain, t, duration) {
    if (!this.hasData(e)) return false;
    const children = e.id.children(this.maxzoom);
    let found = this.fadeChildren(e, children, retain, t + duration);
    if (found) return true;
    for (const child of children) {
      if (this.fadeChildren(e, child.children(this.maxzoom), retain, t, duration)) found = true;
    }
    return found;
  }

  fadeChildren(e, childIDs, retain, t, duration) {
    if (childIDs[0].overscaledZ > this.maxzoom) return false;
    let found = false;
    for (const childID of childIDs) {
      const child = this.loadedEntry(childID);
      if (!child) continue;
      if (child.fadingRole !== BASE || child.fadingDirection !== DEPARTING || !child.fadingParentID) {
        this.setCrossFade(child, BASE, DEPARTING, e.id, t + duration);
        this.setCrossFade(e, PARENT, INCOMING, null, t + duration);
      }
      retain[this.keyOf(childID)] = childID;
      found = true;
    }
    return found;
  }

  fadeEdge(e, edges, t, duration) {
    if (e.selfFading) return true;
    if (this.hasData(e)) return false;
    if (edges.has(e.id)) {
      this.setSelfFade(e, t + duration);
      return true;
    }
    return false;
  }

  hasTransition() {
    if (this.fadeDuration <= 0) return false;
    const t = now();
    for (const e of this.inView.values()) if (e.fadeEndTime >= t) return true;
    return false;
  }

  // Renderable entries in stock draw order: z descending, then by
  // compareTileId reversed within one zoom.
  renderList() {
    const list = [];
    for (const e of this.inView.values()) if (this.isRenderable(e)) list.push(e);
    const wrapRank = (w) => Math.abs(w * 2) - +(w < 0);
    list.sort((a, b) => b.id.overscaledZ - a.id.overscaledZ ||
      wrapRank(a.id.wrap) - wrapRank(b.id.wrap) ||
      a.id.canonical.y - b.id.canonical.y ||
      a.id.canonical.x - b.id.canonical.x);
    return list;
  }

  // getFadeProperties from draw_raster.ts.
  fadeProperties(e, duration, t) {
    const none = { parent: null, scale: 1, tlx: 0, tly: 0, tileOpacity: 1, parentOpacity: 1, opacity: 1, mix: 0 };
    if (duration === 0 || this.map.terrain) return none;
    if (e.fadingParentID) {
      const parent = this.loadedEntry(e.fadingParentID);
      if (!parent) return none;
      const scale = Math.pow(2, parent.id.overscaledZ - e.id.overscaledZ);
      const sinceTile = (t - e.timeAdded) / duration;
      const sinceParent = (t - parent.timeAdded) / duration;
      const fadeIn = e.fadingDirection === INCOMING;
      const o1 = clamp01(sinceTile);
      const o2 = clamp01(1 - sinceParent);
      const tileOpacity = fadeIn ? o1 : o2;
      return {
        parent, scale,
        tlx: (e.id.canonical.x * scale) % 1,
        tly: (e.id.canonical.y * scale) % 1,
        tileOpacity,
        parentOpacity: fadeIn ? o2 : o1,
        opacity: 1,
        mix: 1 - tileOpacity,
      };
    }
    if (e.selfFading) {
      const tileOpacity = clamp01((t - e.timeAdded) / duration);
      return { parent: null, scale: 1, tlx: 0, tly: 0, tileOpacity, parentOpacity: undefined, opacity: tileOpacity, mix: 0 };
    }
    return none;
  }

  // Starts queued requests for wanted tiles up to MapLibre's image request
  // limits. Stock aborts a request as soon as its tile leaves the view; here
  // an unwanted request runs on until CANCEL_AFTER_MS, so it does not hold a
  // slot a wanted tile needs, and an unwanted queued tile waits.
  pump() {
    const max = this.map.isMoving() ? config.MAX_PARALLEL_IMAGE_REQUESTS_PER_FRAME : config.MAX_PARALLEL_IMAGE_REQUESTS;
    let active = 0;
    for (const d of this.inflight) if (d.refs > 0) active++;
    if (active >= max) return;
    const keep = [];
    for (const d of this.queue) {
      if (d.state !== "queued" || this.data.get(d.key) !== d) continue;
      if (active < max && d.refs > 0) {
        this.start(d);
        active++;
      } else {
        keep.push(d);
      }
    }
    this.queue = keep;
  }

  async start(d) {
    d.state = "loading";
    d.controller = new AbortController();
    this.inflight.add(d);
    let image = null;
    let failed = null;
    try {
      image = await this.fetchImage(d, d.controller);
    } catch (err) {
      failed = err ?? new Error("Tile failed");
    }
    this.inflight.delete(d);
    const current = this.data.get(d.key) === d && d.state === "loading";
    if (!current) {
      image?.close?.();
    } else if (failed) {
      d.state = "errored";
      d.status = failed.status ?? 0;
      d.controller = null;
      this.stats.errored++;
      if (d.refs === 0) this.data.delete(d.key);
      if (failed.status !== 404) console.error(failed);
    } else {
      d.state = "decoded";
      d.image = image;
      d.controller = null;
      this.ready.push(d);
    }
    this.pump();
    if (current) this.onChange();
  }

  async fetchImage(d, controller) {
    const map = this.map;
    const url = tileUrl(this.source.tiles, d.z, d.x, d.y, map.getPixelRatio(), this.source.scheme);
    const scheme = url.includes("://") ? url.substring(0, url.indexOf("://")) : "";
    const protocol = config.REGISTERED_PROTOCOLS?.[scheme];
    let response;
    if (protocol && !/^https?$|^file$/.test(scheme)) {
      response = await protocol({ url, headers: { accept: "image/webp,*/*" }, type: "image" }, controller);
    } else {
      const params = (await map._requestManager?.transformRequest(url, "Tile")) ?? { url };
      const res = await fetch(params.url, {
        method: params.method || "GET",
        headers: { ...params.headers, accept: "image/webp,*/*" },
        credentials: params.credentials,
        signal: controller.signal,
      });
      if (!res.ok) {
        const err = new Error(`Tile HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      response = { data: await res.arrayBuffer() };
    }
    const data = response?.data;
    if (!data || data.byteLength === 0) return null;
    if (data instanceof ArrayBuffer) {
      return createImageBitmap(new Blob([new Uint8Array(data)], { type: "image/png" }));
    }
    return data;
  }

  scheduleCancel() {
    if (this.cancelTimer) return;
    this.cancelTimer = setTimeout(() => {
      this.cancelTimer = 0;
      this.cancelUnused();
    }, CANCEL_AFTER_MS + 20);
  }

  // Aborts requests that nothing has wanted for CANCEL_AFTER_MS.
  cancelUnused() {
    const t = now();
    let waiting = false;
    for (const d of [...this.data.values()]) {
      if (d.refs > 0 || !d.unusedSince) continue;
      if (d.state !== "queued" && d.state !== "loading") continue;
      if (t - d.unusedSince < CANCEL_AFTER_MS) {
        waiting = true;
        continue;
      }
      this.data.delete(d.key);
      if (d.state === "loading") d.controller?.abort();
      d.state = "unloaded";
      this.stats.aborted++;
    }
    if (waiting) this.scheduleCancel();
  }

  // Decoded tiles to upload this frame, in arrival order: every tile in view,
  // as stock uploads a tile as soon as it arrives (a tile held back starts
  // its cross-fade a frame later than stock's), then up to `budget` tiles
  // that nothing in view wants any more.
  takeUploads(budget) {
    if (!this.ready.length) return [];
    this.ready = this.ready.filter((d) => d.state === "decoded" && this.data.get(d.key) === d);
    const wanted = this.ready.filter((d) => d.refs > 0);
    const rest = this.ready.filter((d) => d.refs === 0);
    return wanted.concat(rest.slice(0, budget));
  }

  pendingUploads() {
    return this.ready.length;
  }

  markLoaded(d, slot) {
    const i = this.ready.indexOf(d);
    if (i >= 0) this.ready.splice(i, 1);
    d.image = null;
    d.slot = slot;
    d.state = "loaded";
    d.unusedSince = 0;
    this.stats.loaded++;
    const t = now();
    for (const e of this.inView.values()) {
      if (e.data !== d) continue;
      e.timeAdded = t;
      if (e.selfFading) e.fadeEndTime = t + this.fadeDuration;
    }
    if (d.refs === 0) this.cacheAdd(d);
  }

  loaded() {
    for (const e of this.inView.values()) {
      const s = e.data.state;
      if (s !== "loaded" && s !== "errored") return false;
    }
    return true;
  }

  destroy() {
    clearTimeout(this.cancelTimer);
    for (const d of this.data.values()) {
      d.controller?.abort();
      d.image?.close?.();
      d.image = null;
    }
    this.data.clear();
    this.cache.clear();
    this.inView.clear();
    this.queue = [];
    this.ready = [];
    this.inflight.clear();
  }
}
