// Simulates the phone's remote-eval: evaluate proto.js as a plain script inside the running kit quiz page.
import { launch } from './serve.mjs';
import { mlPage, mlIdle } from './mlharness.mjs';
import { readFileSync } from 'fs';
const kind = process.argv[2] || 'webkit';
const b = await launch(kind);
const page = await mlPage(b);
await mlIdle(page);
const src = readFileSync(new URL('./out/proto.js', import.meta.url), 'utf8');
await page.evaluate(src);
await page.waitForFunction(() => window.__proto && window.__proto.ready(), null, { timeout: 60000 });
const info = await page.evaluate(() => ({ mapCanvases: document.querySelectorAll('.maplibregl-canvas').length, proto: !!window.__proto, hiddenRoot: getComputedStyle(document.getElementById('root')).display, canvas: [...document.querySelectorAll('canvas')].map((c) => c.width + 'x' + c.height) }));
console.log(kind, JSON.stringify(info));
const r = await page.evaluate(() => window.__protoBench({ label: 'proto-injected' }));
console.log('posted to ReactNativeWebView:', (await page.evaluate(() => window.__rnOut.filter((s) => s.includes('wgProbe')).length)), 'msgs; legs', r.legs.map((l) => l.all.avg + '/' + l.all.p95 + '/' + l.all.max).join(' '));
await page.screenshot({ path: `shots/${kind}-injected.png` });
await b.close();
