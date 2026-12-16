import { launch } from './serve.mjs';
const b = await launch('chromium');
const ctx = await b.newContext(); const page = await ctx.newPage();
await page.goto('about:blank');
const cdp = await ctx.newCDPSession(page);
const work = () => page.evaluate(() => new Promise((res) => { const out = []; let n = 0; const f = () => { const t = performance.now(); let x = 0; for (let i = 0; i < (window.__N||2e5); i++) x += Math.sqrt(i); out.push(performance.now() - t); if (++n < 60) requestAnimationFrame(f); else res(out.reduce((a, b) => a + b) / out.length); }; requestAnimationFrame(f); }));
for (const N of [2e5, 4e6]) for (const r of [1, 4, 6]) { await cdp.send('Emulation.setCPUThrottlingRate', { rate: r }); await page.evaluate((N) => { window.__N = N; }, N); console.log('N', N, 'rate', r, 'work ms', (await work()).toFixed(2)); }
await b.close();
