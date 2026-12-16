// Page init script for frames.mjs (added next to lib/init.js, which owns the
// virtual clock). It makes every frame's content a function of virtual time
// only:
//   - counts async work the page waits on (fetch, response bodies,
//     createImageBitmap, XHR, <img> loads, worker requests with an `id`), so
//     the harness can wait, in real time, until nothing is in flight before
//     the next virtual frame;
//   - drives CSS animations and transitions itself (`__fr.sync()`): each one's
//     currentTime is virtual time since it was first seen. The harness freezes
//     the document timeline (CDP Animation.setPlaybackRate 0), so animations
//     stay running and finish (finish/animationend fire) instead of being
//     paused. lib/init.js's own animation sync is given an empty list;
//   - removes HTMLCanvasElement.transferControlToOffscreen, so canvas-confetti
//     draws on the main thread with the virtual rAF instead of in a worker on
//     real time.
(() => {
  const fr = (window.__fr = { fetch: 0, body: 0, bitmap: 0, xhr: 0, img: 0, worker: 0, renders: 0, hooked: false });
  const track = (key, p) => {
    fr[key]++;
    let done = false;
    const end = () => { if (!done) { done = true; fr[key]--; } };
    try { p.then(end, end); } catch (e) { end(); }
    return p;
  };

  const realFetch = window.fetch;
  window.fetch = function (...args) { return track("fetch", realFetch.apply(this, args)); };
  for (const name of ["arrayBuffer", "blob", "json", "text", "formData"]) {
    const orig = Response.prototype[name];
    if (orig) Response.prototype[name] = function (...args) { return track("body", orig.apply(this, args)); };
  }
  const realBitmap = window.createImageBitmap;
  if (realBitmap) window.createImageBitmap = function (...args) { return track("bitmap", realBitmap.apply(this, args)); };

  const realSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    fr.xhr++;
    this.addEventListener("loadend", () => { fr.xhr--; }, { once: true });
    return realSend.apply(this, args);
  };

  const pendingImg = new WeakSet();
  const watchImg = (img) => {
    if (pendingImg.has(img)) return;
    pendingImg.add(img);
    fr.img++;
    const end = () => {
      if (!pendingImg.has(img)) return;
      pendingImg.delete(img);
      fr.img--;
      img.removeEventListener("load", end);
      img.removeEventListener("error", end);
    };
    img.addEventListener("load", end);
    img.addEventListener("error", end);
  };
  for (const prop of ["src", "srcset"]) {
    const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, prop);
    if (!d || !d.set) continue;
    Object.defineProperty(HTMLImageElement.prototype, prop, {
      ...d,
      set(v) { if (v) watchImg(this); return d.set.call(this, v); },
    });
  }
  const realSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (this instanceof HTMLImageElement && (name === "src" || name === "srcset") && value) watchImg(this);
    return realSetAttr.call(this, name, value);
  };

  // Requests to a worker: messages with an `id` that are not responses or
  // cancels; answered by a message with the same id and no `type` (the kit's
  // satellite worker, the engine's tessellation worker) or type "<response>"
  // (MapLibre's actor).
  const RealWorker = window.Worker;
  if (RealWorker) {
    window.Worker = class extends RealWorker {
      constructor(...args) {
        super(...args);
        const pend = new Set();
        this.__frPend = pend;
        this.addEventListener("message", (e) => {
          const d = e.data;
          if (d && typeof d === "object" && d.id !== undefined && (d.type === undefined || d.type === "<response>") && pend.delete(d.id)) fr.worker--;
        });
      }
      postMessage(m, t) {
        if (m && typeof m === "object" && m.id !== undefined) {
          const pend = this.__frPend;
          const ty = m.type;
          if (m.cancel || ty === "<cancel>") {
            if (pend.delete(m.id)) fr.worker--;
          } else if (!(typeof ty === "string" && ty[0] === "<") && !pend.has(m.id)) {
            pend.add(m.id);
            fr.worker++;
          }
        }
        return super.postMessage(m, t);
      }
    };
  }

  try { delete HTMLCanvasElement.prototype.transferControlToOffscreen; } catch (e) {}

  const realGetAnimations = Document.prototype.getAnimations;
  document.getAnimations = () => [];
  const born = new WeakMap();
  fr.sync = () => {
    const t = window.__qg ? window.__qg.now() : performance.now();
    for (const a of realGetAnimations.call(document)) {
      let b = born.get(a);
      if (b === undefined) { b = t; born.set(a, b); }
      try { a.currentTime = t - b; } catch (e) {}
    }
  };
  fr.busy = () => fr.fetch + fr.body + fr.bitmap + fr.xhr + fr.img + fr.worker + (document.fonts && document.fonts.status !== "loaded" ? 1 : 0);
})();
