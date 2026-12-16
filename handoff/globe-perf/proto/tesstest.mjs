import { build } from 'esbuild';
import { gzipSync } from 'zlib';
// reuse build's encoder by running build.mjs first for data, then import modules directly
const { decodeCountries } = await import('./src/data.js');
const { tessellate } = await import('./src/tess.js');
const fs = await import('fs');

const m = [0, fs.readFileSync('out/data.b64','utf8')];
const t0 = performance.now();
const f = decodeCountries(m[1]);
const t1 = performance.now();
const r = tessellate(f);
console.log('decode', Math.round(t1-t0), 'ms', r.stats);
for (const l of r.lods) console.log('tol', l.tol, 'cell', l.cell, 'fills v', l.fills.verts, 'idx', l.fills.indices, 'pieces', l.fills.pieces, 'bins', l.fills.bins.length, '| border pts', l.borders.points, 'bins', l.borders.bins.length, 'MB', ((l.fills.vbuf.byteLength+l.fills.ibuf.byteLength+l.borders.pbuf.byteLength)/1e6).toFixed(1));
