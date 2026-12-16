// One worker script, two jobs: one-time tessellation, and Esri tile fetch+decode (+mip chain).
import { decodeCountries } from './data.js';
import { tessellate } from './tess.js';

const BASE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/';
const jobs = new Map();
let mipMode = null; // 'resize' | 'canvas' | 'none'

async function mips(bmp, levels) {
  const out = [bmp];
  if (levels <= 1) return out;
  if (mipMode !== 'canvas' && mipMode !== 'none') {
    try {
      for (let s = 128, l = 1; l < levels; l++, s >>= 1) out.push(await createImageBitmap(bmp, { resizeWidth: s, resizeHeight: s, resizeQuality: 'medium' }));
      if (out[1].width !== 128) throw Error('resize ignored');
      mipMode = 'resize';
      return out;
    } catch (e) { out.slice(1).forEach((b) => b.close && b.close()); out.length = 1; mipMode = typeof OffscreenCanvas !== 'undefined' ? 'canvas' : 'none'; }
  }
  if (mipMode === 'canvas') {
    let src = bmp;
    for (let s = 128, l = 1; l < levels; l++, s >>= 1) {
      const c = new OffscreenCanvas(s, s), g = c.getContext('2d');
      g.imageSmoothingQuality = 'medium';
      g.drawImage(src, 0, 0, s, s);
      src = c.transferToImageBitmap();
      out.push(src);
    }
  }
  return out;
}

onmessage = async ({ data: m }) => {
  if (m.type === 'tess') {
    const t0 = performance.now();
    const features = decodeCountries(m.b64);
    const t1 = performance.now();
    const { lods, colours, stats } = tessellate(features);
    stats.decodeMs = Math.round(t1 - t0);
    const transfer = [];
    for (const l of lods) transfer.push(l.fills.vbuf, l.fills.ibuf.buffer, l.borders.pbuf);
    postMessage({ type: 'tess', lods, colours, stats }, transfer);
    return;
  }
  if (m.type === 'cancel') { jobs.get(m.id)?.abort(); return; }
  if (m.type === 'tile') {
    const ctl = new AbortController();
    jobs.set(m.id, ctl);
    try {
      const r = await fetch(BASE + m.z + '/' + m.y + '/' + m.x, { signal: ctl.signal });
      if (!r.ok) throw Error('HTTP ' + r.status);
      const bmp = await createImageBitmap(await r.blob());
      const levels = await mips(bmp, m.levels);
      postMessage({ type: 'tile', id: m.id, levels }, levels);
    } catch (e) {
      postMessage({ type: 'tile', id: m.id, error: String(e), aborted: ctl.signal.aborted });
    } finally { jobs.delete(m.id); }
  }
};
