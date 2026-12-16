import { launch, newPage } from './serve.mjs';
const b = await launch('webkit'); const p = await newPage(b);
await p.addInitScript(() => { window.__protoCfg = { hud: false, maxZoom: 11 }; });
await p.goto('https://proto.test/test.html');
await p.waitForFunction(() => window.__proto && window.__proto.ready(), null, { timeout: 60000 });
for (const z of [7, 8, 9, 10, 11]) {
  await p.evaluate((z) => window.__proto.jumpTo({ lng: -5.35, lat: 36.14, zoom: z }), z);
  await p.waitForTimeout(400);
  console.log(z, JSON.stringify(await p.evaluate(() => { const c = window.__proto.cam; return { thetaV: c.thetaV, thetaH: c.thetaH, want: window.__proto.tileDebug().slice(0, 30) }; })));
}
await b.close();
