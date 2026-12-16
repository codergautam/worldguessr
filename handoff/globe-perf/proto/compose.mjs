// Composes images side by side in a headless page (no ImageMagick here).
import { readFileSync, writeFileSync } from 'fs';
export async function compose(browser, files, out, { crop = null, scale = 1, labels = [] } = {}) {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const srcs = files.map((f) => 'data:image/png;base64,' + readFileSync(f).toString('base64'));
  const data = await page.evaluate(async ({ srcs, crop, scale, labels }) => {
    const imgs = await Promise.all(srcs.map((s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = s; })));
    const cw = crop ? crop[2] : imgs[0].width, ch = crop ? crop[3] : imgs[0].height;
    const gap = 8, W = (cw * scale) * imgs.length + gap * (imgs.length - 1), H = ch * scale;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.fillStyle = '#888'; g.fillRect(0, 0, W, H);
    imgs.forEach((im, k) => {
      const [sx, sy] = crop ? crop : [0, 0];
      g.drawImage(im, sx, sy, cw, ch, k * (cw * scale + gap), 0, cw * scale, ch * scale);
      if (labels[k]) { g.font = 'bold 22px sans-serif'; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(k * (cw * scale + gap), H - 34, g.measureText(labels[k]).width + 16, 34); g.fillStyle = '#fff'; g.fillText(labels[k], k * (cw * scale + gap) + 8, H - 10); }
    });
    return c.toDataURL('image/png').split(',')[1];
  }, { srcs, crop, scale, labels });
  writeFileSync(out, Buffer.from(data, 'base64'));
  await page.close();
}
