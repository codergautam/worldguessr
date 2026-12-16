import { chromium, webkit } from 'playwright-core';
for (const [name, bt, opts] of [['chromium', chromium, {executablePath: process.env.PWB+'/chromium-1259/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', args:['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']}], ['webkit', webkit, {}]]) {
  try {
  const b = await bt.launch(opts);
  const p = await b.newPage();
  const r = await p.evaluate(() => { const c = document.createElement('canvas'); const g = c.getContext('webgl2'); if (!g) return 'no webgl2'; const e = g.getExtension('WEBGL_debug_renderer_info'); return [e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER), g.getParameter(g.MAX_ARRAY_TEXTURE_LAYERS), !!g.getExtension('WEBGL_multi_draw'), !!g.getExtension('EXT_disjoint_timer_query_webgl2')].join(' | '); });
  console.log(name, r); await b.close(); } catch (e) { console.log(name, 'ERR', e.message.slice(0,300)); }
}
