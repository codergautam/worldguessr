import { launch, newPage } from './serve.mjs';
const b = await launch('swiftshader'); const p = await newPage(b);
await p.goto('https://proto.test/test.html');
console.log(await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(e.UNMASKED_RENDERER_WEBGL); }));
await b.close();
