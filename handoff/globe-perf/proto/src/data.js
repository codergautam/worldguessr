// Decodes the embedded countries blob: gzip(varints) -> features with Int32 rings (milli-degrees).
import { gunzipSync } from 'fflate';

export function decodeCountries(b64) {
  const bin = atob(b64);
  const gz = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
  const u = gunzipSync(gz);
  let o = 0;
  const uv = () => { let n = 0, m = 1, b; do { b = u[o++]; n += (b & 127) * m; m *= 128; } while (b & 128); return n; };
  const zz = () => { const n = uv(); return n & 1 ? -(n + 1) / 2 : n / 2; };
  const td = new TextDecoder();
  const str = () => { const n = uv(); const s = td.decode(u.subarray(o, o + n)); o += n; return s; };
  const n = uv();
  const features = [];
  for (let i = 0; i < n; i++) {
    const code = str() || null, name = str() || null, sea = u[o++] === 1;
    const polys = [];
    for (let p = uv(); p > 0; p--) {
      const rings = [];
      for (let r = uv(); r > 0; r--) {
        const k = uv(), ring = new Int32Array(k * 2);
        let x = 0, y = 0;
        for (let j = 0; j < k; j++) { x += zz(); y += zz(); ring[2 * j] = x; ring[2 * j + 1] = y; }
        rings.push(ring);
      }
      polys.push(rings);
    }
    features.push({ code, name, sea, polys });
  }
  return features;
}
