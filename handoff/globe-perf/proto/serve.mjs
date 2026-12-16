// Shared Playwright helpers: serve out/ at https://proto.test/, launch browsers.
import { chromium, webkit } from 'playwright-core';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const OUT = fileURLToPath(new URL('./out/', import.meta.url));
export const CHROME = fileURLToPath(new URL('./browsers/chromium-1259/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', import.meta.url));
export async function launch(kind) {
  if (kind === 'webkit') return webkit.launch();
  if (kind === 'swiftshader') return chromium.launch({ executablePath: CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  return chromium.launch({ executablePath: CHROME, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader=false'] });
}
export async function newPage(browser, { w = 390, h = 844, dpr = 2 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: false, hasTouch: false });
  await ctx.route('https://proto.test/**', (route) => {
    const f = path.join(OUT, new URL(route.request().url()).pathname);
    try { route.fulfill({ status: 200, body: readFileSync(f), contentType: f.endsWith('.js') ? 'text/javascript' : 'text/html' }); } catch { route.fulfill({ status: 404, body: '' }); }
  });
  await ctx.addInitScript(readFileSync(fileURLToPath(new URL('./instr.js', import.meta.url)), 'utf8'));
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || /\[proto\]/.test(m.text())) console.log('[page]', m.type(), m.text().slice(0, 500)); });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 800)));
  return page;
}
