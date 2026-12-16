// Runs the tessellation kernel (tess.js) in a Web Worker built from the
// kernel's own source text, so it works in any bundle (the embed is a single
// HTML string, the web build is webpack) without a separate worker file.
// Falls back to the main thread when a worker cannot be created.

import { tessKernel, flattenFeatures } from "./tess.js";

// Worker side. Must stay self-contained: its source text is the worker.
function tessWorkerMain(kernel) {
  const prepared = new Map();
  self.onmessage = (e) => {
    const m = e.data;
    if (m.type === "prepare") {
      prepared.set(m.key, kernel.prepare(m));
    } else if (m.type === "drop") {
      prepared.delete(m.key);
    } else if (m.type === "build") {
      const p = prepared.get(m.key);
      if (!p) {
        self.postMessage({ id: m.id, error: "unknown source" });
        return;
      }
      let lod;
      try {
        lod = kernel.build(p, m.kind, m.layout, m.z);
      } catch (err) {
        self.postMessage({ id: m.id, error: String(err && err.stack || err) });
        return;
      }
      self.postMessage({ id: m.id, lod }, [lod.buffer, lod.indices.buffer, lod.chunks.buffer, lod.bounds.buffer]);
    }
  };
}

let worker;
let local;
let nextId = 0;
const jobs = new Map();

function getWorker() {
  if (worker !== undefined) return worker;
  worker = null;
  if (typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") return null;
  const src = `(${tessWorkerMain.toString()})((${tessKernel.toString()})());`;
  let url;
  try {
    url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
    worker = new Worker(url);
  } catch {
    worker = null;
    return null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
  worker.onmessage = ({ data }) => {
    const job = jobs.get(data.id);
    if (!job) return;
    jobs.delete(data.id);
    if (data.error) job.reject(new Error(data.error));
    else job.resolve(data.lod);
    stopIfIdle();
  };
  worker.onerror = (e) => {
    e.preventDefault?.();
    worker.terminate();
    worker = null;
    const pending = [...jobs.values()];
    jobs.clear();
    for (const job of pending) job.retry();
  };
  return worker;
}

function getLocal() {
  if (!local) local = { kernel: tessKernel(), prepared: new Map(), inputs: new Map() };
  return local;
}

// Inputs kept on the main thread so a source can be prepared again locally
// if the worker dies after it was sent.
const inputs = new Map();

// Registers a source's features under `key` (a string unique per source
// version). `opts`: {maxzoom, tolerance, buffer} as the source declares them.
export function prepareSource(key, features, opts) {
  const flat = flattenFeatures(features);
  const msg = { type: "prepare", key, coords: flat.coords, parts: flat.parts, maxzoom: opts.maxzoom, tolerance: opts.tolerance, buffer: opts.buffer };
  inputs.set(key, msg);
  const w = getWorker();
  if (w) w.postMessage({ ...msg, coords: flat.coords.slice(), parts: flat.parts.slice() }, []);
}

export function dropSource(key) {
  inputs.delete(key);
  if (worker) worker.postMessage({ type: "drop", key });
  if (local) local.prepared.delete(key);
  stopIfIdle();
}

// Ends the worker once no source is registered and no build is running (the
// last map using it was removed); the next prepareSource starts a new one.
function stopIfIdle() {
  if (inputs.size || jobs.size || !worker) return;
  worker.terminate();
  worker = undefined;
}

function buildLocal(key, kind, layout, z) {
  const l = getLocal();
  let p = l.prepared.get(key);
  if (!p) {
    const msg = inputs.get(key);
    if (!msg) throw new Error("unknown source");
    p = l.kernel.prepare(msg);
    l.prepared.set(key, p);
  }
  return l.kernel.build(p, kind, layout, z);
}

// Builds the mesh of tile zoom `z`; resolves with {z, buffer, stride,
// vertexCount, indices, chunks, bounds} (see tess.js `partition`).
export function buildMesh(key, kind, layout, z) {
  return new Promise((resolve, reject) => {
    const runLocal = () => {
      setTimeout(() => {
        try {
          resolve(buildLocal(key, kind, layout, z));
        } catch (e) {
          reject(e);
        }
      }, 0);
    };
    const w = getWorker();
    if (!w) {
      runLocal();
      return;
    }
    const id = ++nextId;
    jobs.set(id, { resolve, reject, retry: runLocal });
    w.postMessage({ type: "build", id, key, kind, layout, z });
  });
}
