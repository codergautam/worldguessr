// MapLibre (current kit globe) harness: the generated quiz embed page served at the app's baseUrl.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
const HTML = readFileSync(fileURLToPath(new URL('./ml/quiz.html', import.meta.url)));
const INSTR = readFileSync(fileURLToPath(new URL('./instr.js', import.meta.url)), 'utf8');
export const DONE = ['FR','DE','ES','IT','PL','UA','RU','CN','IN','BR','AR','US','CA','MX','AU','ZA','EG','NG','KE','ET','SA','IR','TR','JP','ID','KZ','MN','DZ','LY','SD','CD','AO','PE','CO','VE','CL','SE','NO','FI','GB'];
export async function mlPage(browser, { w = 390, h = 844, dpr = 2 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  await ctx.addInitScript(INSTR);
  // Look like the app's WebView: coarse pointer (kit's phone => pixelRatio 2) and a ReactNativeWebView bridge.
  await ctx.addInitScript(() => {
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q) => { const r = mm(q); if (!/pointer:\s*coarse/.test(q)) return r; return { matches: true, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }; };
    window.__rnOut = [];
    window.ReactNativeWebView = { postMessage: (s) => { window.__rnOut.push(s); } };
  });
  await ctx.route('https://worldguessr.com/__quiz.html', (r) => r.fulfill({ status: 200, body: HTML, contentType: 'text/html' }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[ml pageerror]', e.message.slice(0, 300)));
  await page.goto('https://worldguessr.com/__quiz.html');
  await page.waitForFunction(() => typeof window.__embedApply === 'function', null, { timeout: 60000 });
  await page.evaluate(() => window.__embedApply({ type: 'init', props: { mode: 'countries', region: 'world', islands: false, bests: {}, standby: true, lang: 'en', volume: 0 } }));
  await page.waitForFunction(() => window.__mfQuizMap && window.__mfQuizMap.loaded && window.__mfQuizMap.loaded(), null, { timeout: 60000 });
  return page;
}
export async function mlIdle(page, timeout = 30000) {
  await page.waitForFunction(() => { const m = window.__mfQuizMap; return m.areTilesLoaded() && !m.isMoving(); }, null, { timeout }).catch(() => console.log('ml: tiles not settled'));
  await page.waitForTimeout(400);
}
