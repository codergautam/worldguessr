// GeoJSON to globe meshes for the vector layers, built the way MapLibre builds
// a geojson source's tiles so the result draws where stock draws it:
// geojson-vt's projection, per-zoom simplification and integer quantization
// (src/geojson-vt convert.ts, tile.ts, transform.ts), then MapLibre's globe
// subdivision (src/render/subdivision.ts) and line extrusion
// (src/data/bucket/line_bucket.ts). One mesh is built per tile zoom up to the
// source's maxzoom, because each tile zoom simplifies and rounds differently.
//
// `tessKernel` must stay self-contained (no imports, no outside references):
// tessWorker.js turns its source text into a Web Worker.

export function tessKernel() {
  // earcut 3.2.4 (ISC, Mapbox), the triangulator MapLibre 6.16 uses.
  const steiners = new Set();
  let filteredOut = false;
  function earcut(data, holeIndices, dim = 2) {
    const hasHoles = holeIndices && holeIndices.length;
    const outerLen = hasHoles ? holeIndices[0] * dim : data.length;
    if (steiners.size) steiners.clear();
    let outerNode = linkedList(data, 0, outerLen, dim, true);
    const triangles = [];
    if (!outerNode || outerNode.next === outerNode.prev) return triangles;
    let minX = 0, minY = 0, invSize = 0;
    if (hasHoles) outerNode = eliminateHoles(data, holeIndices, outerNode, dim);
    if (data.length > 80 * dim) {
      minX = data[0];
      minY = data[1];
      let maxX = minX;
      let maxY = minY;
      for (let i = dim; i < outerLen; i += dim) {
        const x = data[i];
        const y = data[i + 1];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      invSize = Math.max(maxX - minX, maxY - minY);
      invSize = invSize !== 0 ? 32767 / invSize : 0;
    }
    earcutLinked(outerNode, triangles, minX, minY, invSize);
    return triangles;
  }
  function linkedList(data, start, end, dim, clockwise) {
    let last = null;
    if (clockwise === (signedArea(data, start, end, dim) > 0)) {
      for (let i = start; i < end; i += dim) last = insertNode(i / dim | 0, data[i], data[i + 1], last);
    } else {
      for (let i = end - dim; i >= start; i -= dim) last = insertNode(i / dim | 0, data[i], data[i + 1], last);
    }
    if (last && equals(last, last.next)) {
      removeNode(last);
      last = last.next;
    }
    return last;
  }
  function filterPoints(start, end = start) {
    const full = end === start;
    let p = start, again;
    do {
      again = false;
      if (p !== p.next && (steiners.size === 0 || !steiners.has(p)) &&
        (equals(p, p.next) || area(p.prev, p, p.next) === 0)) {
        if (full || p === end) end = p.prev;
        filteredOut = true;
        removeNode(p);
        p = p.prev;
        again = true;
      } else if (full || p !== end) {
        p = p.next;
        again = !full;
      }
    } while (again || p !== end);
    return end;
  }
  function earcutLinked(ear, triangles, minX, minY, invSize) {
    if (invSize) indexCurve(ear, minX, minY, invSize);
    let stop = ear, cured = false;
    while (ear.prev !== ear.next) {
      const prev = ear.prev;
      const next = ear.next;
      if (area(prev, ear, next) < 0 && (invSize ? isEarHashed(ear, minX, minY, invSize) : isEar(ear))) {
        triangles.push(prev.i, ear.i, next.i);
        removeNode(ear);
        ear = next;
        stop = next;
        continue;
      }
      ear = next;
      if (ear === stop) {
        filteredOut = false;
        ear = filterPoints(ear);
        if (filteredOut) { stop = ear; continue; }
        if (!cured) {
          ear = cureLocalIntersections(ear, triangles);
          stop = ear;
          cured = true;
          continue;
        }
        splitEarcut(ear, triangles, minX, minY, invSize);
        break;
      }
    }
  }
  function isEar(ear) {
    const a = ear.prev, b = ear, c = ear.next,
      ax = a.x, bx = b.x, cx = c.x, ay = a.y, by = b.y, cy = c.y,
      x0 = Math.min(ax, bx, cx),
      y0 = Math.min(ay, by, cy),
      x1 = Math.max(ax, bx, cx),
      y1 = Math.max(ay, by, cy);
    let p = c.next;
    while (p !== a) {
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && !(ax === p.x && ay === p.y) &&
        pointInTriangle(ax, ay, bx, by, cx, cy, p.x, p.y) && area(p.prev, p, p.next) >= 0) return false;
      p = p.next;
    }
    return true;
  }
  function isEarHashed(ear, minX, minY, invSize) {
    const a = ear.prev, b = ear, c = ear.next,
      ax = a.x, bx = b.x, cx = c.x, ay = a.y, by = b.y, cy = c.y,
      x0 = Math.min(ax, bx, cx),
      y0 = Math.min(ay, by, cy),
      x1 = Math.max(ax, bx, cx),
      y1 = Math.max(ay, by, cy),
      minZ = zOrder(x0, y0, minX, minY, invSize),
      maxZ = zOrder(x1, y1, minX, minY, invSize);
    let p = ear.prevZ;
    while (p && p.z >= minZ) {
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && p !== c && !(ax === p.x && ay === p.y) &&
        pointInTriangle(ax, ay, bx, by, cx, cy, p.x, p.y) && area(p.prev, p, p.next) >= 0) return false;
      p = p.prevZ;
    }
    let n = ear.nextZ;
    while (n && n.z <= maxZ) {
      if (n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1 && n !== c && !(ax === n.x && ay === n.y) &&
        pointInTriangle(ax, ay, bx, by, cx, cy, n.x, n.y) && area(n.prev, n, n.next) >= 0) return false;
      n = n.nextZ;
    }
    return true;
  }
  function cureLocalIntersections(start, triangles) {
    let p = start;
    let cured = false;
    do {
      const a = p.prev,
        b = p.next.next;
      if (intersects(a, p, p.next, b, false) && locallyInside(a, b) && locallyInside(b, a)) {
        triangles.push(a.i, p.i, b.i);
        removeNode(p);
        removeNode(p.next);
        p = start = b;
        cured = true;
      }
      p = p.next;
    } while (p !== start);
    return cured ? filterPoints(p) : p;
  }
  function splitEarcut(start, triangles, minX, minY, invSize) {
    let a = start;
    do {
      let b = a.next.next;
      while (b !== a.prev) {
        if (a.i !== b.i && isValidDiagonal(a, b)) {
          let c = splitPolygon(a, b);
          a = filterPoints(a, a.next);
          c = filterPoints(c, c.next);
          earcutLinked(a, triangles, minX, minY, invSize);
          earcutLinked(c, triangles, minX, minY, invSize);
          return;
        }
        b = b.next;
      }
      a = a.next;
    } while (a !== start);
  }
  let indexActive = false;
  function eliminateHoles(data, holeIndices, outerNode, dim) {
    const queue = [];
    for (let i = 0, len = holeIndices.length; i < len; i++) {
      const start = holeIndices[i] * dim;
      const end = i < len - 1 ? holeIndices[i + 1] * dim : data.length;
      const list =  (linkedList(data, start, end, dim, false));
      if (list === list.next) steiners.add(list);
      queue.push(getLeftmost(list));
    }
    queue.sort(compareXYSlope);
    buildBlockIndex(data.length / dim, holeIndices.length);
    indexSegment(outerNode, outerNode);
    indexActive = true;
    for (let i = 0; i < queue.length; i++) {
      outerNode = eliminateHole(queue[i], outerNode);
    }
    indexActive = false;
    return filterPoints(outerNode);
  }
  function compareXYSlope(a, b) {
    return a.x - b.x || a.y - b.y ||
      (a.next.y - a.y) / (a.next.x - a.x) -
      (b.next.y - b.y) / (b.next.x - b.x);
  }
  function eliminateHole(hole, outerNode) {
    const bridge = findHoleBridge(hole, outerNode);
    if (!bridge) {
      return outerNode;
    }
    const bridgeReverse = splitPolygon(bridge, hole);
    const bridge2 = bridgeReverse.next;
    indexSegment(bridge, bridge2.next);
    filterPoints(bridgeReverse, bridgeReverse.next);
    return filterPoints(bridge, bridge.next);
  }
  const K = 16;
  let blockBBox = new Float64Array(0);
  let numBlocks = 0;
  const blockHead = [];
  const blockStop = [];
  function buildBlockIndex(maxNodes, numHoles) {
    const maxBlocks = Math.ceil((maxNodes + 2 * numHoles) / K) + numHoles + 2;
    if (blockBBox.length < maxBlocks * 4) blockBBox = new Float64Array(maxBlocks * 4);
    numBlocks = 0;
  }
  function indexSegment(head, stop) {
    let p = head;
    do {
      const b = numBlocks++;
      blockHead[b] = p;
      let minX = p.x, minY = p.y, maxX = p.x, maxY = p.y;
      let k = 0;
      do {
        const c = p.next;
        p.z = b;
        if (c.x < minX) minX = c.x; if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y; if (c.y > maxY) maxY = c.y;
        p = c;
      } while (++k < K && p !== stop);
      blockStop[b] = p;
      const g = b * 4;
      blockBBox[g] = minX; blockBBox[g + 1] = minY; blockBBox[g + 2] = maxX; blockBBox[g + 3] = maxY;
    } while (p !== stop);
  }
  function growBlock(head, tail) {
    const g = head.z * 4;
    if (tail.x < blockBBox[g]) blockBBox[g] = tail.x;
    if (tail.y < blockBBox[g + 1]) blockBBox[g + 1] = tail.y;
    if (tail.x > blockBBox[g + 2]) blockBBox[g + 2] = tail.x;
    if (tail.y > blockBBox[g + 3]) blockBBox[g + 3] = tail.y;
  }
  function liveBlockStop(b) {
    let stop = blockStop[b];
    while (stop.prev.next !== stop) stop = stop.next;
    blockStop[b] = stop;
    return stop;
  }
  function liveBlockHead(b) {
    let head = blockHead[b];
    while (head.prev.next !== head) head = head.next;
    blockHead[b] = head;
    return head;
  }
  function findHoleBridge(hole, outerNode) {
    let p = outerNode;
    const hx = hole.x;
    const hy = hole.y;
    let qx = -Infinity;
    let m;
    if (equals(hole, p)) return p;
    for (let b = 0, g = 0; b < numBlocks; b++, g += 4) {
      if (hy < blockBBox[g + 1] || hy > blockBBox[g + 3] || blockBBox[g] > hx || blockBBox[g + 2] <= qx) continue;
      const stop = liveBlockStop(b);
      p = liveBlockHead(b);
      do {
        if (p.prev.next === p) {
          if (equals(hole, p.next)) return p.next;
          else if (hy <= p.y && hy >= p.next.y && p.next.y !== p.y) {
            const x = p.x + (hy - p.y) * (p.next.x - p.x) / (p.next.y - p.y);
            if (x <= hx && x > qx) {
              qx = x;
              m = p.x < p.next.x ? p : p.next;
              if (x === hx) return m;
            }
          }
        }
        p = p.next;
      } while (p !== stop);
    }
    if (!m) return null;
    const mx = m.x;
    const my = m.y;
    const tminY = Math.min(hy, my);
    const tmaxY = Math.max(hy, my);
    let tanMin = Infinity;
    for (let b = 0, g = 0; b < numBlocks; b++, g += 4) {
      if (blockBBox[g + 2] < mx || blockBBox[g] > hx || blockBBox[g + 3] < tminY || blockBBox[g + 1] > tmaxY) continue;
      const stop = liveBlockStop(b);
      p = liveBlockHead(b);
      do {
        if (p.prev.next === p && hx >= p.x && p.x >= mx && hx !== p.x &&
            pointInTriangle(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, p.x, p.y)) {
          const tan = Math.abs(hy - p.y) / (hx - p.x);
          if ((locallyInside(p, hole) || (p.y === hy && p.next.y === hy && p.next.x > hx)) &&
            (tan < tanMin || (tan === tanMin && (p.x > m.x || (p.x === m.x && sectorContainsSector(m, p)))))) {
            m = p;
            tanMin = tan;
          }
        }
        p = p.next;
      } while (p !== stop);
    }
    return m;
  }
  function sectorContainsSector(m, p) {
    return area(m.prev, m, p.prev) < 0 && area(p.next, m, m.next) < 0;
  }
  const sortArr = [];
  let sortBuf = [];
  let zArr = new Uint32Array(0);
  let zBuf = new Uint32Array(0);
  const counts = new Uint32Array(256);
  function indexCurve(start, minX, minY, invSize) {
    let p = start;
    let n = 0;
    do {
      p.z = zOrder(p.x, p.y, minX, minY, invSize);
      sortArr[n++] = p;
      p = p.next;
    } while (p !== start);
    sortNodes(n);
    let prev = null;
    for (let i = 0; i < n; i++) {
      const node = sortArr[i];
      node.prevZ = prev;
      if (prev) prev.nextZ = node;
      prev = node;
    }
    (prev).nextZ = null;
    sortArr.fill( ( (null)), 0, n);
    sortBuf.fill( ( (null)), 0, n);
  }
  function sortNodes(n) {
    if (n <= 32) {
      for (let i = 1; i < n; i++) {
        const node = sortArr[i], z = node.z;
        let j = i - 1;
        while (j >= 0 && sortArr[j].z > z) { sortArr[j + 1] = sortArr[j]; j--; }
        sortArr[j + 1] = node;
      }
      return;
    }
    if (zArr.length < n) {
      zArr = new Uint32Array(n);
      zBuf = new Uint32Array(n);
      sortBuf = new Array(n);
    }
    for (let i = 0; i < n; i++) zArr[i] = sortArr[i].z;
    radixPass(n, sortArr, zArr, sortBuf, zBuf, 0);
    radixPass(n, sortBuf, zBuf, sortArr, zArr, 8);
    radixPass(n, sortArr, zArr, sortBuf, zBuf, 16);
    radixPass(n, sortBuf, zBuf, sortArr, zArr, 24);
  }
  function radixPass(n, src, srcZ, dst, dstZ, shift) {
    counts.fill(0);
    for (let i = 0; i < n; i++) counts[(srcZ[i] >>> shift) & 0xff]++;
    let sum = 0;
    for (let b = 0; b < 256; b++) { const c = counts[b]; counts[b] = sum; sum += c; }
    for (let i = 0; i < n; i++) {
      const z = srcZ[i];
      const pos = counts[(z >>> shift) & 0xff]++;
      dst[pos] = src[i];
      dstZ[pos] = z;
    }
  }
  function zOrder(x, y, minX, minY, invSize) {
    x = (x - minX) * invSize | 0;
    y = (y - minY) * invSize | 0;
    x = (x | (x << 8)) & 0x00FF00FF;
    x = (x | (x << 4)) & 0x0F0F0F0F;
    x = (x | (x << 2)) & 0x33333333;
    x = (x | (x << 1)) & 0x55555555;
    y = (y | (y << 8)) & 0x00FF00FF;
    y = (y | (y << 4)) & 0x0F0F0F0F;
    y = (y | (y << 2)) & 0x33333333;
    y = (y | (y << 1)) & 0x55555555;
    return x | (y << 1);
  }
  function getLeftmost(start) {
    let p = start,
      leftmost = start;
    do {
      if (p.x < leftmost.x || (p.x === leftmost.x && p.y < leftmost.y)) leftmost = p;
      p = p.next;
    } while (p !== start);
    return leftmost;
  }
  function pointInTriangle(ax, ay, bx, by, cx, cy, px, py) {
    return (cx - px) * (ay - py) >= (ax - px) * (cy - py) &&
       (ax - px) * (by - py) >= (bx - px) * (ay - py) &&
       (bx - px) * (cy - py) >= (cx - px) * (by - py);
  }
  function isValidDiagonal(a, b) {
    const zeroLength = equals(a, b) && area(a.prev, a, a.next) > 0 && area(b.prev, b, b.next) > 0;
    return a.next.i !== b.i && (zeroLength || locallyInside(a, b) && locallyInside(b, a) &&
      (area(a.prev, a, b.prev) !== 0 || area(a, b.prev, b) !== 0)) &&
      !intersectsPolygon(a, b) && (zeroLength || middleInside(a, b));
  }
  function area(p, q, r) {
    return (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
  }
  function equals(p1, p2) {
    return p1.x === p2.x && p1.y === p2.y;
  }
  function intersects(p1, q1, p2, q2, includeBoundary = true) {
    const o1 = area(p1, q1, p2);
    const o2 = area(p1, q1, q2);
    const o3 = area(p2, q2, p1);
    const o4 = area(p2, q2, q1);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
    if (!includeBoundary) return false;
    if (o1 === 0 && onSegment(p1, p2, q1)) return true;
    if (o2 === 0 && onSegment(p1, q2, q1)) return true;
    if (o3 === 0 && onSegment(p2, p1, q2)) return true;
    if (o4 === 0 && onSegment(p2, q1, q2)) return true;
    return false;
  }
  function onSegment(p, q, r) {
    return q.x <= Math.max(p.x, r.x) && q.x >= Math.min(p.x, r.x) && q.y <= Math.max(p.y, r.y) && q.y >= Math.min(p.y, r.y);
  }
  function intersectsPolygon(a, b) {
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    let p = a;
    do {
      const n = p.next;
      if ((p.x > maxX && n.x > maxX) || (p.x < minX && n.x < minX) ||
        (p.y > maxY && n.y > maxY) || (p.y < minY && n.y < minY)) {
        p = n;
        continue;
      }
      if (p.i !== a.i && n.i !== a.i && p.i !== b.i && n.i !== b.i &&
          intersects(p, n, a, b)) return true;
      p = n;
    } while (p !== a);
    return false;
  }
  function locallyInside(a, b) {
    return area(a.prev, a, a.next) < 0 ?
      area(a, b, a.next) >= 0 && area(a, a.prev, b) >= 0 :
      area(a, b, a.prev) < 0 || area(a, a.next, b) < 0;
  }
  function middleInside(a, b) {
    let p = a;
    let inside = false;
    const px = (a.x + b.x) / 2;
    const py = (a.y + b.y) / 2;
    do {
      const n = p.next;
      if (((p.y > py) !== (n.y > py)) && (px < (n.x - p.x) * (py - p.y) / (n.y - p.y) + p.x))
        inside = !inside;
      p = n;
    } while (p !== a);
    return inside;
  }
  function splitPolygon(a, b) {
    const a2 = createNode(a.i, a.x, a.y),
      b2 = createNode(b.i, b.x, b.y),
      an = a.next,
      bp = b.prev;
    a.next = b;
    b.prev = a;
    a2.next = an;
    an.prev = a2;
    b2.next = a2;
    a2.prev = b2;
    bp.next = b2;
    b2.prev = bp;
    return b2;
  }
  function insertNode(i, x, y, last) {
    const p = createNode(i, x, y);
    if (!last) {
      p.prev = p;
      p.next = p;
    } else {
      p.next = last.next;
      p.prev = last;
      last.next.prev = p;
      last.next = p;
    }
    return p;
  }
  function removeNode(p) {
    p.next.prev = p.prev;
    p.prev.next = p.next;
    if (p.prevZ) p.prevZ.nextZ = p.nextZ;
    if (p.nextZ) p.nextZ.prevZ = p.prevZ;
    if (indexActive) growBlock(p.prev, p.next);
  }
  function createNode(i, x, y) {
    return  ( ({
      i,
      x, y,
      prev: null,
      next: null,
      z: 0,
      prevZ: null,
      nextZ: null
    }));
  }
  function signedArea(data, start, end, dim) {
    let sum = 0;
    for (let i = start, j = end - dim; i < end; i += dim) {
      sum += (data[j] - data[i]) * (data[i + 1] + data[j + 1]);
      j = i;
    }
    return sum;
  }

  const EXTENT = 8192;
  const EXTRUDE_SCALE = 63;
  const SHARP_CORNER_OFFSET = 15;
  const SHARP_VARIANTS = 6;
  const COS_HALF_SHARP_CORNER = Math.cos(75 / 2 * (Math.PI / 180));
  const DEG_PER_TRIANGLE = 20;

  // Vertex y markers for the poles; real vertices lie in 0..world.
  const NORTH = -1;
  let SOUTH = 0;

  // Fill and line granularity per tile zoom, as MapLibre's globe projection
  // sets them (vertical_perspective_projection.ts).
  const fillGranularity = (z) => Math.max(Math.floor(128 / (1 << z)), 2, 1);
  const lineGranularity = (z) => Math.max(Math.floor(512 / (1 << z)), 0, 1);

  function projX(lng) {
    return lng / 360 + 0.5;
  }
  function projY(lat) {
    const sin = Math.sin(lat * Math.PI / 180);
    const y = 0.5 - 0.25 * Math.log((1 + sin) / (1 - sin)) / Math.PI;
    return y < 0 ? 0 : y > 1 ? 1 : y;
  }

  function getSqSegDist(px, py, x, y, bx, by) {
    let dx = bx - x;
    let dy = by - y;
    if (dx !== 0 || dy !== 0) {
      const t = ((px - x) * dx + (py - y) * dy) / (dx * dx + dy * dy);
      if (t > 1) {
        x = bx;
        y = by;
      } else if (t > 0) {
        x += dx * t;
        y += dy * t;
      }
    }
    dx = px - x;
    dy = py - y;
    return dx * dx + dy * dy;
  }
  function simplifySegment(coords, first, last, sqTolerance, stack) {
    let maxSqDist = sqTolerance;
    const mid = first + ((last - first) >> 1);
    let minPosToMid = last - first;
    let index;
    const ax = coords[first];
    const ay = coords[first + 1];
    const bx = coords[last];
    const by = coords[last + 1];
    for (let i = first + 3; i < last; i += 3) {
      const d = getSqSegDist(coords[i], coords[i + 1], ax, ay, bx, by);
      if (d > maxSqDist) {
        index = i;
        maxSqDist = d;
        continue;
      }
      if (d === maxSqDist) {
        const posToMid = Math.abs(i - mid);
        if (posToMid < minPosToMid) {
          index = i;
          minPosToMid = posToMid;
        }
      }
    }
    if (maxSqDist > sqTolerance) {
      coords[index + 2] = maxSqDist;
      if (index - first > 3) stack.push(first, index);
      if (last - index > 3) stack.push(index, last);
    }
  }
  function simplify(coords, first, last, sqTolerance) {
    const stack = [first, last];
    while (stack.length) {
      last = stack.pop();
      first = stack.pop();
      simplifySegment(coords, first, last, sqTolerance, stack);
    }
  }

  // geojson-vt convertLine: projected points with their simplification
  // importance, and the ring's area (polygons) or length (lines).
  function convertRing(coords, start, count, isPolygon, sqTolerance) {
    const points = new Float64Array(count * 3);
    let size = 0;
    let x0 = 0;
    let y0 = 0;
    for (let j = 0; j < count; j++) {
      const x = projX(coords[(start + j) * 2]);
      const y = projY(coords[(start + j) * 2 + 1]);
      points[j * 3] = x;
      points[j * 3 + 1] = y;
      if (j > 0) {
        if (isPolygon) size += (x0 * y - x * y0) / 2;
        else size += Math.sqrt(Math.pow(x - x0, 2) + Math.pow(y - y0, 2));
      }
      x0 = x;
      y0 = y;
    }
    const last = points.length - 3;
    points[2] = 1;
    if (sqTolerance > 0) simplify(points, 0, last, sqTolerance);
    points[last + 2] = 1;
    return { points, size: Math.abs(size) };
  }

  // The ring as one tile zoom keeps it, in world units of the source's
  // maxzoom grid (geojson-vt createTile + transformPoint + MapLibre's
  // loadGeometry rounding). Returns null when that zoom drops the ring.
  function ringAtZoom(ring, z, ctx, isPolygon) {
    const tolerance = z === ctx.maxzoom ? 0 : ctx.tolerance / ((1 << z) * EXTENT);
    const sqTolerance = tolerance * tolerance;
    if (tolerance > 0 && ring.size < (isPolygon ? sqTolerance : tolerance)) return null;
    const scale = EXTENT * (1 << z);
    const unit = 1 << (ctx.maxzoom - z);
    const p = ring.points;
    const out = [];
    for (let i = 0; i < p.length; i += 3) {
      if (tolerance === 0 || p[i + 2] > sqTolerance) {
        out.push(Math.round(p[i] * scale) * unit, Math.round(p[i + 1] * scale) * unit);
      }
    }
    return out;
  }

  function ringArea(r) {
    let sum = 0;
    for (let i = 0, len = r.length, j = len - 2; i < len; j = i, i += 2) {
      sum += (r[j] - r[i]) * (r[i + 1] + r[j + 1]);
    }
    return sum;
  }

  // A number key stays exact while x * 2^32 fits in a double's 53 bits,
  // which holds up to maxzoom 7; deeper sources key on strings.
  function vertexKey(x, y) {
    return SOUTH <= 1048576 ? x * 4294967296 + (y + 2) : x + "," + y;
  }

  // A growing mesh in world units. `tris` are drawn always; for lines,
  // `sharp[v]` holds the triangles of sharp corners for overscaling variant v
  // (see addLine), for fills `lines` is the outline.
  function Mesh() {
    this.xy = [];
    this.feature = [];
    this.tris = [];
    this.lines = [];
    this.sharp = [];
    for (let v = 0; v < SHARP_VARIANTS; v++) this.sharp.push([]);
  }

  // MapLibre's Subdivider, over world units: `unit` is the tile zoom's
  // integer step, `cell` its subdivision cell size.
  function Subdivider(cell, unit, granularity) {
    this.cell = cell;
    this.unit = unit;
    this.granularity = granularity;
    this.vb = [];
    this.dict = new Map();
  }
  Subdivider.prototype.round = function (v) {
    return Math.round(v / this.unit) * this.unit;
  };
  Subdivider.prototype.vertexToIndex = function (x, y) {
    const xi = this.round(x);
    const yi = y === NORTH || y === SOUTH + 1 ? y : this.round(y);
    const key = vertexKey(xi, yi);
    const existing = this.dict.get(key);
    if (existing !== undefined) return existing;
    const index = this.vb.length / 2;
    this.dict.set(key, index);
    this.vb.push(xi, yi);
    return index;
  };
  Subdivider.prototype.subdivideTriangles = function (inputIndices, inputRemap) {
    if (this.granularity < 2) {
      const remapped = new Array(inputIndices.length);
      for (let i = 0; i < inputIndices.length; i++) remapped[i] = inputRemap[inputIndices[i]];
      return fixWindingOrder(this.vb, remapped);
    }
    const cell = this.cell;
    const vb = this.vb;
    const finalIndices = [];
    for (let k = 0; k < inputIndices.length; k += 3) {
      const ti = [inputRemap[inputIndices[k]], inputRemap[inputIndices[k + 1]], inputRemap[inputIndices[k + 2]]];
      const tv = [vb[ti[0] * 2], vb[ti[0] * 2 + 1], vb[ti[1] * 2], vb[ti[1] * 2 + 1], vb[ti[2] * 2], vb[ti[2] * 2 + 1]];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < 3; i++) {
        const vx = tv[i * 2];
        const vy = tv[i * 2 + 1];
        minX = Math.min(minX, vx);
        maxX = Math.max(maxX, vx);
        minY = Math.min(minY, vy);
        maxY = Math.max(maxY, vy);
      }
      if (minX === maxX || minY === maxY) continue;
      const cellXmin = Math.floor(minX / cell);
      const cellXmax = Math.ceil(maxX / cell);
      const cellYmin = Math.floor(minY / cell);
      const cellYmax = Math.ceil(maxY / cell);
      if (cellXmin === cellXmax && cellYmin === cellYmax) {
        finalIndices.push(ti[0], ti[1], ti[2]);
        continue;
      }
      for (let cellRow = cellYmin; cellRow < cellYmax; cellRow++) {
        const ring = this.ringForCellRow(cellRow, tv, ti);
        scanlineTriangulateVertexRing(this.vb, ring, finalIndices);
      }
    }
    return finalIndices;
  };
  Subdivider.prototype.ringForCellRow = function (cellRow, tv, ti) {
    const top = cellRow * this.cell;
    const bottom = top + this.cell;
    const ring = [];
    for (let e = 0; e < 3; e++) {
      const aX = tv[e * 2];
      const aY = tv[e * 2 + 1];
      const bX = tv[((e + 1) * 2) % 6];
      const bY = tv[((e + 1) * 2 + 1) % 6];
      const cX = tv[((e + 2) * 2) % 6];
      const cY = tv[((e + 2) * 2 + 1) % 6];
      const dirX = bX - aX;
      const dirY = bY - aY;
      const isParallelY = dirX === 0;
      const isParallelX = dirY === 0;
      const tTop = (top - aY) / dirY;
      const tBottom = (bottom - aY) / dirY;
      const tEnter = Math.min(tTop, tBottom);
      const tExit = Math.max(tTop, tBottom);
      if ((!isParallelX && (tEnter >= 1 || tExit <= 0)) ||
          (isParallelX && (aY < top || aY > bottom))) {
        if (bY >= top && bY <= bottom) ring.push(ti[(e + 1) % 3]);
        continue;
      }
      if (!isParallelX && tEnter > 0) {
        ring.push(this.vertexToIndex(aX + dirX * tEnter, aY + dirY * tEnter));
      }
      const enterX = aX + dirX * Math.max(tEnter, 0);
      const exitX = aX + dirX * Math.min(tExit, 1);
      if (!isParallelY) this.intraEdge(ring, aX, aY, bX, bY, enterX, exitX);
      if (!isParallelX && tExit < 1) {
        ring.push(this.vertexToIndex(aX + dirX * tExit, aY + dirY * tExit));
      }
      if (isParallelX || (bY >= top && bY <= bottom)) ring.push(ti[(e + 1) % 3]);
      if (!isParallelX && (bY <= top || bY >= bottom)) {
        this.interEdge(ring, aX, aY, bX, bY, cX, cY, exitX, top, bottom);
      }
    }
    return ring;
  };
  Subdivider.prototype.intraEdge = function (ring, aX, aY, bX, bY, enterX, exitX) {
    const cell = this.cell;
    const dirX = bX - aX;
    const dirY = bY - aY;
    const isParallelX = dirY === 0;
    const leftX = isParallelX ? Math.min(aX, bX) : Math.min(enterX, exitX);
    const rightX = isParallelX ? Math.max(aX, bX) : Math.max(enterX, exitX);
    const left = Math.floor(leftX / cell) + 1;
    const right = Math.ceil(rightX / cell) - 1;
    const leftToRight = isParallelX ? (aX < bX) : (enterX < exitX);
    if (leftToRight) {
      for (let cx = left; cx <= right; cx++) {
        const x = cx * cell;
        ring.push(this.vertexToIndex(x, aY + dirY * (x - aX) / dirX));
      }
    } else {
      for (let cx = right; cx >= left; cx--) {
        const x = cx * cell;
        ring.push(this.vertexToIndex(x, aY + dirY * (x - aX) / dirX));
      }
    }
  };
  Subdivider.prototype.interEdge = function (ring, aX, aY, bX, bY, cX, cY, exitX, top, bottom) {
    const cell = this.cell;
    const dirY = bY - aY;
    const dir2X = cX - bX;
    const dir2Y = cY - bY;
    const t2Top = (top - bY) / dir2Y;
    const t2Bottom = (bottom - bY) / dir2Y;
    const t2Enter = Math.min(t2Top, t2Bottom);
    const t2Exit = Math.max(t2Top, t2Bottom);
    const enter2X = bX + dir2X * t2Enter;
    let left = Math.floor(Math.min(enter2X, exitX) / cell) + 1;
    let right = Math.ceil(Math.max(enter2X, exitX) / cell) - 1;
    let leftToRight = exitX < enter2X;
    const isParallelX2 = dir2Y === 0;
    if (isParallelX2 && (cY === top || cY === bottom)) return;
    if (isParallelX2 || t2Enter >= 1 || t2Exit <= 0) {
      const dir3X = aX - cX;
      const dir3Y = aY - cY;
      const t3Top = (top - cY) / dir3Y;
      const t3Bottom = (bottom - cY) / dir3Y;
      const t3Enter = Math.min(t3Top, t3Bottom);
      const enter3X = cX + dir3X * t3Enter;
      left = Math.floor(Math.min(enter3X, exitX) / cell) + 1;
      right = Math.ceil(Math.max(enter3X, exitX) / cell) - 1;
      leftToRight = exitX < enter3X;
    }
    const boundaryY = dirY > 0 ? bottom : top;
    if (leftToRight) {
      for (let cx = left; cx <= right; cx++) ring.push(this.vertexToIndex(cx * cell, boundaryY));
    } else {
      for (let cx = right; cx >= left; cx--) ring.push(this.vertexToIndex(cx * cell, boundaryY));
    }
  };
  Subdivider.prototype.poleQuad = function (indices, i0, i1, v0x, v1x, poleY) {
    const flip = (v0x > v1x) !== (poleY === NORTH);
    if (flip) {
      indices.push(i0, i1, this.vertexToIndex(v0x, poleY));
      indices.push(i1, this.vertexToIndex(v1x, poleY), this.vertexToIndex(v0x, poleY));
    } else {
      indices.push(i1, i0, this.vertexToIndex(v0x, poleY));
      indices.push(this.vertexToIndex(v1x, poleY), i1, this.vertexToIndex(v0x, poleY));
    }
  };
  // Triangles with an edge on the world's top or bottom edge get a quad to
  // the pole, as MapLibre adds for tiles in the first and last rows.
  Subdivider.prototype.fillPoles = function (indices) {
    const vb = this.vb;
    const n = indices.length;
    for (let k = 2; k < n; k += 3) {
      const i0 = indices[k - 2];
      const i1 = indices[k - 1];
      const i2 = indices[k];
      const v0x = vb[i0 * 2];
      const v0y = vb[i0 * 2 + 1];
      const v1x = vb[i1 * 2];
      const v1y = vb[i1 * 2 + 1];
      const v2x = vb[i2 * 2];
      const v2y = vb[i2 * 2 + 1];
      if (v0y === 0 && v1y === 0) this.poleQuad(indices, i0, i1, v0x, v1x, NORTH);
      if (v1y === 0 && v2y === 0) this.poleQuad(indices, i1, i2, v1x, v2x, NORTH);
      if (v2y === 0 && v0y === 0) this.poleQuad(indices, i2, i0, v2x, v0x, NORTH);
      if (v0y === SOUTH && v1y === SOUTH) this.poleQuad(indices, i0, i1, v0x, v1x, SOUTH + 1);
      if (v1y === SOUTH && v2y === SOUTH) this.poleQuad(indices, i1, i2, v1x, v2x, SOUTH + 1);
      if (v2y === SOUTH && v0y === SOUTH) this.poleQuad(indices, i2, i0, v2x, v0x, SOUTH + 1);
    }
  };

  function fixWindingOrder(flat, indices) {
    const out = [];
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i];
      const i1 = indices[i + 1];
      const i2 = indices[i + 2];
      const e0x = flat[i1 * 2] - flat[i0 * 2];
      const e0y = flat[i1 * 2 + 1] - flat[i0 * 2 + 1];
      const e1x = flat[i2 * 2] - flat[i0 * 2];
      const e1y = flat[i2 * 2 + 1] - flat[i0 * 2 + 1];
      if (e0x * e1y - e0y * e1x > 0) out.push(i0, i2, i1);
      else out.push(i0, i1, i2);
    }
    return out;
  }

  function scanlineTriangulateVertexRing(vb, ring, finalIndices) {
    if (ring.length === 0) return;
    let leftmostIndex = 0;
    let leftmostX = vb[ring[0] * 2];
    for (let i = 1; i < ring.length; i++) {
      const x = vb[ring[i] * 2];
      if (x < leftmostX) {
        leftmostX = x;
        leftmostIndex = i;
      }
    }
    const len = ring.length;
    let lastEdgeA = leftmostIndex;
    let lastEdgeB = (lastEdgeA + 1) % len;
    while (true) {
      const candA = (lastEdgeA - 1) >= 0 ? (lastEdgeA - 1) : (len - 1);
      const candB = (lastEdgeB + 1) % len;
      const cAx = vb[ring[candA] * 2];
      const cAy = vb[ring[candA] * 2 + 1];
      const cBx = vb[ring[candB] * 2];
      const cBy = vb[ring[candB] * 2 + 1];
      const lAx = vb[ring[lastEdgeA] * 2];
      const lAy = vb[ring[lastEdgeA] * 2 + 1];
      const lBx = vb[ring[lastEdgeB] * 2];
      const lBy = vb[ring[lastEdgeB] * 2 + 1];
      let pickA = false;
      if (cAx < cBx) {
        pickA = true;
      } else if (cAx > cBx) {
        pickA = false;
      } else {
        const nx = lBy - lAy;
        const ny = -(lBx - lAx);
        const sign = (lAy < lBy) ? 1 : -1;
        const aRight = ((cAx - lAx) * nx + (cAy - lAy) * ny) * sign;
        const bRight = ((cBx - lAx) * nx + (cBy - lAy) * ny) * sign;
        if (aRight > bRight) pickA = true;
      }
      if (pickA) {
        const c = ring[candA];
        const a = ring[lastEdgeA];
        const b = ring[lastEdgeB];
        if (c !== a && c !== b && a !== b) finalIndices.push(b, a, c);
        lastEdgeA--;
        if (lastEdgeA < 0) lastEdgeA = len - 1;
      } else {
        const c = ring[candB];
        const a = ring[lastEdgeA];
        const b = ring[lastEdgeB];
        if (c !== a && c !== b && a !== b) finalIndices.push(b, a, c);
        lastEdgeB++;
        if (lastEdgeB >= len) lastEdgeB = 0;
      }
      if (candA === candB) break;
    }
  }

  // MapLibre's subdivideVertexLine over a flat xy array; `cell` 0 means no
  // subdivision. Returns a flat xy array.
  function subdivideLine(pts, cell, unit, isRing) {
    const n = pts.length / 2;
    if (n < 2) return [];
    const open = pts[0] !== pts[pts.length - 2] || pts[1] !== pts[pts.length - 1];
    const addLastToFirst = isRing && open;
    if (!cell) {
      const out = pts.slice();
      if (addLastToFirst) out.push(pts[0], pts[1]);
      return out;
    }
    const round = (v) => Math.round(v / unit) * unit;
    const out = [pts[0], pts[1]];
    const lastIndex = addLastToFirst ? n : n - 1;
    for (let k = 0; k < lastIndex; k++) {
      const x0 = pts[k * 2];
      const y0 = pts[k * 2 + 1];
      const k1 = k < n - 1 ? k + 1 : 0;
      const x1 = pts[k1 * 2];
      const y1 = pts[k1 * 2 + 1];
      const dxNZ = x0 !== x1;
      const dyNZ = y0 !== y1;
      if (!dxNZ && !dyNZ) continue;
      const dirX = x1 - x0;
      const dirY = y1 - y0;
      const absDirX = Math.abs(dirX);
      const absDirY = Math.abs(dirY);
      let lx = x0;
      let ly = y0;
      while (true) {
        const nbx = dirX > 0 ? ((Math.floor(lx / cell) + 1) * cell) : ((Math.ceil(lx / cell) - 1) * cell);
        const nby = dirY > 0 ? ((Math.floor(ly / cell) + 1) * cell) : ((Math.ceil(ly / cell) - 1) * cell);
        const adbx = Math.abs(lx - nbx);
        const adby = Math.abs(ly - nby);
        const adex = Math.abs(lx - x1);
        const adey = Math.abs(ly - y1);
        const rdbx = dxNZ ? adbx / absDirX : Number.POSITIVE_INFINITY;
        const rdby = dyNZ ? adby / absDirY : Number.POSITIVE_INFINITY;
        if ((adex <= adbx || !dxNZ) && (adey <= adby || !dyNZ)) break;
        let nx;
        let ny;
        if ((rdbx < rdby && dxNZ) || !dyNZ) {
          lx = nbx;
          ly = ly + dirY * rdbx;
          nx = lx;
          ny = round(ly);
        } else {
          lx = lx + dirX * rdby;
          ly = nby;
          nx = round(lx);
          ny = ly;
        }
        if (out[out.length - 2] !== nx || out[out.length - 1] !== ny) out.push(nx, ny);
      }
      if (out[out.length - 2] !== x1 || out[out.length - 1] !== y1) out.push(x1, y1);
    }
    return out;
  }

  // One polygon (outer ring + holes, each a flat xy array) into the fill mesh.
  function addPolygon(mesh, rings, feature, z, ctx) {
    const unit = 1 << (ctx.maxzoom - z);
    const granularity = fillGranularity(z);
    const cell = EXTENT / granularity * unit;
    const sub = new Subdivider(cell, unit, granularity);
    const flattened = [];
    const holeIndices = [];
    for (let r = 0; r < rings.length; r++) {
      if (r > 0) holeIndices.push(flattened.length / 2);
      const ring = rings[r];
      for (let i = 0; i < ring.length; i++) flattened.push(ring[i]);
    }
    const remap = [];
    for (let i = 0; i < flattened.length; i += 2) remap.push(sub.vertexToIndex(flattened[i], flattened[i + 1]));
    let tris = [];
    try {
      tris = sub.subdivideTriangles(earcut(flattened, holeIndices), remap);
    } catch (e) {
      tris = [];
    }
    const lineLists = [];
    for (const ring of rings) {
      const path = subdivideLine(ring, granularity < 2 ? 0 : Math.floor(EXTENT / granularity) * unit, unit, true);
      const idx = [];
      for (let i = 0; i < path.length; i += 2) idx.push(sub.vertexToIndex(path[i], path[i + 1]));
      lineLists.push(idx);
    }
    sub.fillPoles(tris);
    const base = mesh.xy.length / 2;
    for (let i = 0; i < sub.vb.length; i++) mesh.xy.push(sub.vb[i]);
    for (let i = 0; i < sub.vb.length / 2; i++) mesh.feature.push(feature);
    for (let i = 0; i < tris.length; i++) mesh.tris.push(base + tris[i]);
    for (const idx of lineLists) {
      for (let i = 1; i < idx.length; i++) mesh.lines.push(base + idx[i - 1], base + idx[i]);
    }
  }

  // MapLibre's LineBucket.addLine for one line (or polygon ring) in world
  // units. Vertices carry the extrusion normal quantized as MapLibre stores
  // it (x63, a byte) and the round/up flags of a_pos_normal.
  //
  // At a sharp corner MapLibre adds a butt vertex pair a short way along each
  // segment: 15 px of the tile at its overscaling, rounded to the tile grid,
  // and on the corner itself once a tile is overscaled more than 16 times
  // (line_bucket.ts, sharpCornerOffset). The rounding bends the segment by up
  // to half a grid unit, which is visible on an overscaled tile, and pairs on
  // the corner overlap the join, which shows on translucent lines. So every
  // overscaling has its own pairs: variant v is overscaling 2^v for v < 5 and
  // "more than 16" for v = 5. Triangles that touch a pair go to
  // `mesh.sharp[v]`, the rest to `mesh.tris`, and the renderer draws the
  // variant of the current overscaling.
  //
  // Each vertex also carries MapLibre's line distance (a_linesofar) for
  // dashes. Stock measures it per tile, from where geojson-vt's clip enters
  // the tile's buffered box, so the distance restarts where the line passes
  // into another tile; here a vertex where the line changes tile gets its
  // pair a second time with the next tile's distance. Where the line is not
  // split at tile edges (tile zooms without subdivision at tile edges) a
  // segment that crosses one keeps the distance of the tile holding its
  // middle.
  function addLine(mesh, pts, feature, isPolygon, z, ctx) {
    const unit = 1 << (ctx.maxzoom - z);
    const granularity = lineGranularity(z);
    const verts = subdivideLine(pts, granularity < 2 ? 0 : Math.floor(EXTENT / granularity) * unit, unit, false);
    const join0 = ctx.join;
    const cap = ctx.cap;
    let miterLimit = ctx.miterLimit;
    const roundLimit = ctx.roundLimit;
    let len = verts.length / 2;
    const eq = (a, b) => verts[a * 2] === verts[b * 2] && verts[a * 2 + 1] === verts[b * 2 + 1];
    while (len >= 2 && eq(len - 1, len - 2)) len--;
    let first = 0;
    while (first < len - 1 && eq(first, first + 1)) first++;
    if (len - first < (isPolygon ? 3 : 2)) return;
    if (join0 === "bevel") miterLimit = 1.05;
    const s1 = new Int32Array(SHARP_VARIANTS).fill(-1);
    const s2 = new Int32Array(SHARP_VARIANTS).fill(-1);
    // Where MapLibre's previous vertex sits after a sharp corner moved it, per
    // variant (its prevVertex is the moved one).
    let movedPrev = [];
    let movedCurrent = [];
    const xy = mesh.xy;
    const ex = mesh.ex;
    const fl = mesh.fl;
    const ld = mesh.ld;
    const tile = EXTENT * unit;
    const pad = ctx.buffer / 512 * tile;
    const dist = new Float64Array(len);
    const segLength = (a, b) => Math.sqrt((verts[a * 2] - verts[b * 2]) ** 2 + (verts[a * 2 + 1] - verts[b * 2 + 1]) ** 2) / unit;
    dist[first] = isPolygon ? segLength(len - 2, first) : 0;
    for (let i = first + 1; i < len; i++) dist[i] = dist[i - 1] + segLength(i - 1, i);
    let distance = 0;
    let origin = 0;
    let last = null;
    const tileOf = (a, b) => {
      const tx = Math.floor((verts[a * 2] + verts[b * 2]) / 2 / tile);
      const ty = Math.floor((verts[a * 2 + 1] + verts[b * 2 + 1]) / 2 / tile);
      return tx * 4194304 + ty;
    };
    // Distance at which the line last entered the buffered box of the tile
    // `key`, walking back from vertex `i`.
    const entryOf = (key, i) => {
      const tx = Math.floor(key / 4194304);
      const ty = key - tx * 4194304;
      const x0 = tx * tile - pad;
      const x1 = (tx + 1) * tile + pad;
      const y0 = ty * tile - pad;
      const y1 = (ty + 1) * tile + pad;
      const inside = (k) => verts[k * 2] >= x0 && verts[k * 2] <= x1 && verts[k * 2 + 1] >= y0 && verts[k * 2 + 1] <= y1;
      for (let k = i - 1; k >= first; k--) {
        if (inside(k)) continue;
        const ax = verts[k * 2];
        const ay = verts[k * 2 + 1];
        const dx = verts[k * 2 + 2] - ax;
        const dy = verts[k * 2 + 3] - ay;
        let t = 0;
        if (dx > 0 && ax < x0) t = Math.max(t, (x0 - ax) / dx);
        if (dx < 0 && ax > x1) t = Math.max(t, (x1 - ax) / dx);
        if (dy > 0 && ay < y0) t = Math.max(t, (y0 - ay) / dy);
        if (dy < 0 && ay > y1) t = Math.max(t, (y1 - ay) / dy);
        return dist[k] + (dist[k + 1] - dist[k]) * Math.min(t, 1);
      }
      return 0;
    };
    function addHalfVertex(px, py, extX, extY, round, up, variant = -1) {
      xy.push(px, py);
      ex.push(Math.round(EXTRUDE_SCALE * extX), Math.round(EXTRUDE_SCALE * extY));
      fl.push(round ? 1 : 0, up ? 1 : 0);
      ld.push(Math.floor((distance - origin) * LINE_DISTANCE_SCALE) / LINE_DISTANCE_SCALE);
      mesh.feature.push(feature);
      const e = xy.length / 2 - 1;
      if (variant >= 0) {
        if (s1[variant] >= 0 && s2[variant] >= 0) mesh.sharp[variant].push(s1[variant], e, s2[variant]);
        if (up) s2[variant] = e;
        else s1[variant] = e;
        return;
      }
      let same = true;
      for (let v = 1; v < SHARP_VARIANTS && same; v++) same = s1[v] === s1[0] && s2[v] === s2[0];
      if (same) {
        if (s1[0] >= 0 && s2[0] >= 0) mesh.tris.push(s1[0], e, s2[0]);
      } else {
        for (let v = 0; v < SHARP_VARIANTS; v++) {
          if (s1[v] >= 0 && s2[v] >= 0) mesh.sharp[v].push(s1[v], e, s2[v]);
        }
      }
      (up ? s2 : s1).fill(e);
    }
    // The pair of every variant on the segment from the corner (px, py)
    // towards (tx, ty), or towards that variant's moved neighbour in `moved`.
    // `before`: the pair precedes the corner. Returns each variant's pair
    // position (null where the segment is too short for it).
    function addSharpPairs(px, py, tx, ty, moved, nx, ny, before) {
      const at = new Array(SHARP_VARIANTS).fill(null);
      const d0 = distance;
      for (let v = 0; v < SHARP_VARIANTS; v++) {
        const ox = moved[v] ? moved[v][0] : tx;
        const oy = moved[v] ? moved[v][1] : ty;
        const dx = (ox - px) / unit;
        const dy = (oy - py) / unit;
        const segLength = Math.sqrt(dx * dx + dy * dy);
        const offset = v < SHARP_VARIANTS - 1 ? SHARP_CORNER_OFFSET * EXTENT / (512 * (1 << v)) : 0;
        if (!(segLength > 2 * offset)) continue;
        const k = offset / segLength;
        const qx = px + Math.round(dx * k) * unit;
        const qy = py + Math.round(dy * k) * unit;
        const moveBy = Math.sqrt((qx - px) ** 2 + (qy - py) ** 2) / unit;
        distance = before ? d0 - moveBy : d0 + moveBy;
        addHalfVertex(qx, qy, nx, ny, false, false, v);
        addHalfVertex(qx, qy, -nx, -ny, false, true, v);
        at[v] = [qx, qy];
      }
      distance = d0;
      return at;
    }
    function addCurrentVertex(px, py, nx, ny, endLeft, endRight, round) {
      addHalfVertex(px, py, nx + ny * endLeft, ny - nx * endLeft, round, false);
      addHalfVertex(px, py, -nx + ny * endRight, -ny - nx * endRight, round, true);
      last = [px, py, nx, ny, endLeft, endRight, round];
      if (distance - origin > MAX_LINE_DISTANCE / 2) {
        origin = distance;
        addCurrentVertex(px, py, nx, ny, endLeft, endRight, round);
      }
    }
    const unitPerp = (ax, ay, bx, by) => {
      const dx = bx - ax;
      const dy = by - ay;
      const m = Math.sqrt(dx * dx + dy * dy);
      return [-(dy / m), dx / m];
    };
    let cx = 0;
    let cy = 0;
    let hasCurrent = false;
    let px = 0;
    let py = 0;
    let hasPrev = false;
    let prevN = null;
    let nextN = null;
    if (isPolygon) {
      cx = verts[(len - 2) * 2];
      cy = verts[(len - 2) * 2 + 1];
      hasCurrent = true;
      nextN = unitPerp(cx, cy, verts[first * 2], verts[first * 2 + 1]);
    }
    for (let i = first; i < len; i++) {
      let nxi = -1;
      if (i === len - 1) nxi = isPolygon ? first + 1 : -1;
      else nxi = i + 1;
      if (nxi >= 0 && eq(i, nxi)) continue;
      if (nextN) prevN = nextN;
      if (hasCurrent) {
        px = cx;
        py = cy;
        hasPrev = true;
      }
      movedPrev = movedCurrent;
      movedCurrent = [];
      cx = verts[i * 2];
      cy = verts[i * 2 + 1];
      hasCurrent = true;
      const hasNext = nxi >= 0;
      distance = dist[i];
      const inTile = hasPrev && i > first ? tileOf(i - 1, i) : -1;
      const outTile = hasNext && nxi > i ? tileOf(i, nxi) : -1;
      if (i === first) origin = outTile >= 0 ? entryOf(outTile, i) : 0;
      nextN = hasNext ? unitPerp(cx, cy, verts[nxi * 2], verts[nxi * 2 + 1]) : prevN;
      prevN = prevN || nextN;
      let jx = prevN[0] + nextN[0];
      let jy = prevN[1] + nextN[1];
      if (jx !== 0 || jy !== 0) {
        const m = Math.sqrt(jx * jx + jy * jy);
        jx /= m;
        jy /= m;
      }
      const cosAngle = prevN[0] * nextN[0] + prevN[1] * nextN[1];
      const cosHalfAngle = jx * nextN[0] + jy * nextN[1];
      const miterLength = cosHalfAngle !== 0 ? 1 / cosHalfAngle : Infinity;
      const approxAngle = 2 * Math.sqrt(2 - 2 * cosHalfAngle);
      const lineTurnsLeft = prevN[0] * nextN[1] - prevN[1] * nextN[0] > 0;
      const isSharpCorner = cosHalfAngle < COS_HALF_SHARP_CORNER && hasPrev && hasNext;
      if (isSharpCorner && i > first) addSharpPairs(cx, cy, px, py, movedPrev, prevN[0], prevN[1], true);
      const middle = hasPrev && hasNext;
      let join = middle ? join0 : isPolygon ? "butt" : cap;
      if (middle && join === "round") {
        if (miterLength < roundLimit) join = "miter";
        else if (miterLength <= 2) join = "fakeround";
      }
      if (join === "miter" && miterLength > miterLimit) join = "bevel";
      if (join === "bevel") {
        if (miterLength > 2) join = "flipbevel";
        if (miterLength < miterLimit) join = "miter";
      }
      if (join === "miter") {
        addCurrentVertex(cx, cy, jx * miterLength, jy * miterLength, 0, 0, false);
      } else if (join === "flipbevel") {
        let fx;
        let fy;
        if (miterLength > 100) {
          fx = -nextN[0];
          fy = -nextN[1];
        } else {
          const ax = prevN[0] + nextN[0];
          const ay = prevN[1] + nextN[1];
          const sx = prevN[0] - nextN[0];
          const sy = prevN[1] - nextN[1];
          const bevelLength = miterLength * Math.sqrt(ax * ax + ay * ay) / Math.sqrt(sx * sx + sy * sy);
          const k = bevelLength * (lineTurnsLeft ? -1 : 1);
          fx = -jy * k;
          fy = jx * k;
        }
        addCurrentVertex(cx, cy, fx, fy, 0, 0, false);
        addCurrentVertex(cx, cy, -fx, -fy, 0, 0, false);
      } else if (join === "bevel" || join === "fakeround") {
        const offset = -Math.sqrt(miterLength * miterLength - 1);
        const offsetA = lineTurnsLeft ? offset : 0;
        const offsetB = lineTurnsLeft ? 0 : offset;
        if (hasPrev) addCurrentVertex(cx, cy, prevN[0], prevN[1], offsetA, offsetB, false);
        if (join === "fakeround") {
          const n = Math.round((approxAngle * 180 / Math.PI) / DEG_PER_TRIANGLE);
          for (let m = 1; m < n; m++) {
            let t = m / n;
            if (t !== 0.5) {
              const t2 = t - 0.5;
              const A = 1.0904 + cosAngle * (-3.2452 + cosAngle * (3.55645 - cosAngle * 1.43519));
              const B = 0.848013 + cosAngle * (-1.06021 + cosAngle * 0.215638);
              t = t + t * t2 * (t - 1) * (A * t2 * t2 + B);
            }
            let ex0 = (nextN[0] - prevN[0]) * t + prevN[0];
            let ey0 = (nextN[1] - prevN[1]) * t + prevN[1];
            const m2 = Math.sqrt(ex0 * ex0 + ey0 * ey0);
            const s = (lineTurnsLeft ? -1 : 1) / m2;
            ex0 *= s;
            ey0 *= s;
            addHalfVertex(cx, cy, ex0, ey0, false, lineTurnsLeft);
          }
        }
        if (hasNext) addCurrentVertex(cx, cy, nextN[0], nextN[1], -offsetA, -offsetB, false);
      } else if (join === "butt") {
        addCurrentVertex(cx, cy, jx, jy, 0, 0, false);
      } else if (join === "square") {
        const offset = hasPrev ? 1 : -1;
        addCurrentVertex(cx, cy, jx, jy, offset, offset, false);
      } else if (join === "round") {
        if (hasPrev) {
          addCurrentVertex(cx, cy, prevN[0], prevN[1], 0, 0, false);
          addCurrentVertex(cx, cy, prevN[0], prevN[1], 1, 1, true);
        }
        if (hasNext) {
          addCurrentVertex(cx, cy, nextN[0], nextN[1], -1, -1, true);
          addCurrentVertex(cx, cy, nextN[0], nextN[1], 0, 0, false);
        }
      }
      if (inTile >= 0 && outTile >= 0 && inTile !== outTile) {
        origin = entryOf(outTile, i);
        if (last) addCurrentVertex(last[0], last[1], last[2], last[3], last[4], last[5], last[6]);
      }
      if (isSharpCorner && i < len - 1) movedCurrent = addSharpPairs(cx, cy, verts[nxi * 2], verts[nxi * 2 + 1], [], nextN[0], nextN[1], false);
    }
  }

  // Chunk grid zoom for a mesh's tile zoom: coarse chunks where the whole
  // globe shows, finer ones where only a small part of it can.
  const LINE_DISTANCE_SCALE = 1 / 2;
  const MAX_LINE_DISTANCE = Math.pow(2, 14) / LINE_DISTANCE_SCALE;

  const chunkZoom = (z) => Math.min(Math.max(z - 2, 1), 4);

  // Splits a world-unit mesh into chunk tiles. Each triangle and outline
  // segment goes to the chunk holding its centre; its vertices are copied
  // into that chunk with coordinates relative to the chunk tile (0..8192),
  // which is what MapLibre's projection data for that tile expects.
  //
  // Each chunk gets consecutive index ranges, `chunkStride` numbers per chunk:
  // cz, cx, cy, then (start, count) per range. Fills: triangles, outline
  // segments. Lines: sharp-corner triangles of variants 1 to 4, of variant 0,
  // common triangles, sharp-corner triangles of variant 5, so variants 0 and
  // 5 (tiles not overscaled, and overscaled more than 16 times) are one
  // contiguous draw each.
  function partition(mesh, kind, z, world) {
    const cz = chunkZoom(z);
    const grid = 1 << cz;
    const CH = world / grid;
    const scale = EXTENT / CH;
    const xy = mesh.xy;
    const nv = xy.length / 2;
    const realY = (y) => (y === NORTH ? 0 : y > world ? world : y);
    const chunkOf = (x, y) => {
      const ix = Math.min(grid - 1, Math.max(0, Math.floor(x / CH)));
      const iy = Math.min(grid - 1, Math.max(0, Math.floor(y / CH)));
      return iy * grid + ix;
    };
    const isLine = kind === "line";
    const sh = mesh.sharp;
    const lists = isLine ? [sh[1], sh[2], sh[3], sh[4], sh[0], mesh.tris, sh[5]] : [mesh.tris, mesh.lines];
    const sizes = isLine ? lists.map(() => 3) : [3, 2];
    const nl = lists.length;
    const nc = grid * grid;
    const bins = [];
    for (let c = 0; c < nc; c++) bins.push(lists.map(() => []));
    for (let r = 0; r < nl; r++) {
      const list = lists[r];
      const n = sizes[r];
      for (let i = 0; i < list.length; i += n) {
        let x = 0;
        let y = 0;
        for (let k = 0; k < n; k++) {
          x += xy[list[i + k] * 2];
          y += realY(xy[list[i + k] * 2 + 1]);
        }
        const bin = bins[chunkOf(x / n, y / n)][r];
        for (let k = 0; k < n; k++) bin.push(list[i + k]);
      }
    }
    const stamp = new Int32Array(nv).fill(-1);
    const local = new Int32Array(nv);
    const order = [];
    const chunkVerts = [];
    let total = 0;
    let indexTotal = 0;
    for (let c = 0; c < nc; c++) {
      const cb = bins[c];
      if (cb.every((bin) => !bin.length)) continue;
      const verts = [];
      for (const bin of cb) {
        for (let i = 0; i < bin.length; i++) {
          const v = bin[i];
          if (stamp[v] !== c) {
            stamp[v] = c;
            local[v] = total + verts.length;
            verts.push(v);
          }
          bin[i] = local[v];
        }
        indexTotal += bin.length;
      }
      order.push(c);
      chunkVerts.push(verts);
      total += verts.length;
    }
    const stride = isLine ? 20 : 12;
    const buffer = new ArrayBuffer(total * stride);
    const f32 = new Float32Array(buffer);
    const i8 = new Int8Array(buffer);
    const u8 = new Uint8Array(buffer);
    const indices = new Uint32Array(indexTotal);
    const chunkStride = 3 + nl * 2;
    const chunks = new Float64Array(order.length * chunkStride);
    const bounds = new Float64Array(order.length * 4);
    let vi = 0;
    let ti = 0;
    for (let k = 0; k < order.length; k++) {
      const c = order[k];
      const cx = c % grid;
      const cy = (c / grid) | 0;
      const ox = cx * CH;
      const oy = cy * CH;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const v of chunkVerts[k]) {
        const x = xy[v * 2];
        const y = xy[v * 2 + 1];
        const fx = (x - ox) * scale;
        const fy = y === NORTH ? -32768 : y > world ? 32767 : (y - oy) * scale;
        const ry = realY(y);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (ry < minY) minY = ry;
        if (ry > maxY) maxY = ry;
        if (isLine) {
          const o = vi * 20;
          f32[o / 4] = fx;
          f32[o / 4 + 1] = fy;
          i8[o + 8] = mesh.ex[v * 2];
          i8[o + 9] = mesh.ex[v * 2 + 1];
          u8[o + 10] = mesh.fl[v * 2];
          u8[o + 11] = mesh.fl[v * 2 + 1];
          f32[o / 4 + 3] = mesh.feature[v];
          f32[o / 4 + 4] = mesh.ld[v];
        } else {
          f32[vi * 3] = fx;
          f32[vi * 3 + 1] = fy;
          f32[vi * 3 + 2] = mesh.feature[v];
        }
        vi++;
      }
      const r = k * chunkStride;
      chunks[r] = cz;
      chunks[r + 1] = cx;
      chunks[r + 2] = cy;
      for (let j = 0; j < nl; j++) {
        const bin = bins[c][j];
        chunks[r + 3 + j * 2] = ti;
        chunks[r + 4 + j * 2] = bin.length;
        indices.set(bin, ti);
        ti += bin.length;
      }
      bounds[k * 4] = minX / world;
      bounds[k * 4 + 1] = minY / world;
      bounds[k * 4 + 2] = maxX / world;
      bounds[k * 4 + 3] = maxY / world;
    }
    return { buffer, indices, chunks, chunkStride, bounds, vertexCount: total, stride };
  }

  // Projects and ranks the points of a source's features once (geojson-vt's
  // convert step). `parts` holds, per feature: index, type (2 polygon,
  // 1 line), geometry count, then per geometry its ring count and per ring
  // the first point and point count; `coords` holds lng,lat pairs.
  function prepare(msg) {
    const maxzoom = msg.maxzoom;
    const tolerance = msg.tolerance * EXTENT / 512;
    const coords = msg.coords;
    const parts = msg.parts;
    const sqTolerance = Math.pow(tolerance / ((1 << maxzoom) * EXTENT), 2);
    const features = [];
    let p = 0;
    const nf = parts[p++];
    for (let f = 0; f < nf; f++) {
      const index = parts[p++];
      const type = parts[p++];
      const ng = parts[p++];
      const geoms = [];
      for (let g = 0; g < ng; g++) {
        const nr = parts[p++];
        const rings = [];
        for (let r = 0; r < nr; r++) {
          const start = parts[p++];
          const count = parts[p++];
          rings.push(count > 0 ? convertRing(coords, start, count, type === 2, sqTolerance) : null);
        }
        geoms.push(rings);
      }
      features.push({ index, type, geoms });
    }
    return { maxzoom, tolerance, buffer: msg.buffer === undefined ? 128 : msg.buffer, features };
  }

  // The mesh of one tile zoom `z` for a fill or line layer over a prepared
  // source. `layout` holds the line layer's join, cap, miterLimit, roundLimit.
  function build(prepared, kind, layout, z) {
    const maxzoom = prepared.maxzoom;
    const world = EXTENT * (1 << maxzoom);
    SOUTH = world;
    const ctx = {
      maxzoom,
      tolerance: prepared.tolerance,
      join: layout.join || "miter",
      cap: layout.cap || "butt",
      miterLimit: layout.miterLimit === undefined ? 2 : layout.miterLimit,
      roundLimit: layout.roundLimit === undefined ? 1.05 : layout.roundLimit,
      buffer: prepared.buffer,
    };
    const isLine = kind === "line";
    const mesh = new Mesh();
    if (isLine) {
      mesh.ex = [];
      mesh.fl = [];
      mesh.ld = [];
    }
    for (const f of prepared.features) {
      const isPolygon = f.type === 2;
      if (!isLine && !isPolygon) continue;
      for (const rings of f.geoms) {
        if (isLine) {
          for (const ring of rings) {
            const pts = ring && ringAtZoom(ring, z, ctx, isPolygon);
            if (pts) addLine(mesh, pts, f.index, isPolygon, z, ctx);
          }
          continue;
        }
        const out = [];
        for (let r = 0; r < rings.length; r++) {
          const pts = rings[r] && ringAtZoom(rings[r], z, ctx, true);
          if (!pts || ringArea(pts) === 0) {
            if (r === 0) break;
            continue;
          }
          out.push(pts);
        }
        if (out.length) addPolygon(mesh, out, f.index, z, ctx);
      }
    }
    const part = partition(mesh, kind, z, world);
    part.z = z;
    return part;
  }

  return { prepare, build };
}

// Flattens features ({index, geometry}) into the typed arrays the kernel
// reads, so a worker receives them as transferable buffers.
export function flattenFeatures(features) {
  let nPoints = 0;
  let nParts = 1;
  const geomsOf = (g) => {
    if (!g) return null;
    switch (g.type) {
      case "Polygon": return { type: 2, geoms: [g.coordinates] };
      case "MultiPolygon": return { type: 2, geoms: g.coordinates };
      case "LineString": return { type: 1, geoms: [[g.coordinates]] };
      case "MultiLineString": return { type: 1, geoms: g.coordinates.map((l) => [l]) };
      default: return null;
    }
  };
  const list = [];
  for (const f of features) {
    const g = geomsOf(f.geometry);
    if (!g) continue;
    list.push([f.index, g]);
    nParts += 3;
    for (const rings of g.geoms) {
      nParts += 1 + rings.length * 2;
      for (const ring of rings) nPoints += ring.length;
    }
  }
  const coords = new Float64Array(nPoints * 2);
  const parts = new Int32Array(nParts);
  let c = 0;
  let p = 0;
  parts[p++] = list.length;
  for (const [index, g] of list) {
    parts[p++] = index;
    parts[p++] = g.type;
    parts[p++] = g.geoms.length;
    for (const rings of g.geoms) {
      parts[p++] = rings.length;
      for (const ring of rings) {
        parts[p++] = c;
        parts[p++] = ring.length;
        for (const pt of ring) {
          coords[c * 2] = pt[0];
          coords[c * 2 + 1] = pt[1];
          c++;
        }
      }
    }
  }
  return { coords, parts };
}
