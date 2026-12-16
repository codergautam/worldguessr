// Builds out/proto.js: encodes countries.json into a compact gzipped varint blob,
// bundles the worker to a string, then bundles the main IIFE with both inlined.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'fs';
import { gzipSync } from 'zlib';

const SRC = '/Users/codergautam/Documents/projects/worldguessr/public/modes/countries.json';
const geo = JSON.parse(readFileSync(SRC, 'utf8'));

const bytes = [];
const uv = (n) => { do { let b = n & 127; n = Math.floor(n / 128); if (n) b |= 128; bytes.push(b); } while (n); };
const zz = (n) => uv(n < 0 ? -2 * n - 1 : 2 * n);
const str = (s) => { const b = Buffer.from(s || '', 'utf8'); uv(b.length); for (const x of b) bytes.push(x); };
uv(geo.features.length);
for (const f of geo.features) {
  const p = f.properties;
  str(p.code || '');
  str(p.code ? '' : p.name || '');
  bytes.push(p.sea ? 1 : 0);
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  uv(polys.length);
  for (const poly of polys) {
    uv(poly.length);
    for (const ring of poly) {
      let pts = ring.map(([x, y]) => [Math.round(x * 1000), Math.round(y * 1000)]);
      const a = pts[0], b = pts[pts.length - 1];
      if (a[0] === b[0] && a[1] === b[1]) pts = pts.slice(0, -1);
      uv(pts.length);
      let px = 0, py = 0;
      for (const [x, y] of pts) { zz(x - px); zz(y - py); px = x; py = y; }
    }
  }
}
const gz = gzipSync(Buffer.from(bytes), { level: 9 });
const b64 = gz.toString('base64');
writeFileSync('out/data.b64', b64); console.log('data: raw', bytes.length, 'gz', gz.length, 'b64', b64.length);

const minify = !process.argv.includes('--dev');
const w = await build({ entryPoints: ['src/worker.js'], bundle: true, format: 'iife', minify, write: false, target: 'es2020' });
const workerSrc = w.outputFiles[0].text;
await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'iife', minify, target: 'es2020',
  outfile: 'out/proto.js',
  define: { __WORKER_SRC__: JSON.stringify(workerSrc), __DATA_B64__: JSON.stringify(b64) },
});
console.log('proto.js', readFileSync('out/proto.js').length, 'bytes');
writeFileSync('out/test.html', `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><title>proto globe</title></head>
<body style="margin:0;background:#000"><p style="color:#fff">page content that proto.js hides</p><script src="proto.js"></script></body></html>`);
