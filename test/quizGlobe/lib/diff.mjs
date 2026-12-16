// Pixel diff of two PNG screenshots with sharp: stats plus a diff image
// (the first image dimmed to grey, differing pixels in red scaled by size).
import sharp from "sharp";

// `masks`: CSS-pixel rects {x, y, width, height} left out of the comparison
// (scaled by the image's width over `cssWidth`).
export async function diffPng(aPath, bPath, outPath, { threshold = 8, masks = [], cssWidth } = {}) {
  const [a, b] = await Promise.all([aPath, bPath].map((p) => sharp(p).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) {
    return { error: `size mismatch ${a.info.width}x${a.info.height} vs ${b.info.width}x${b.info.height}` };
  }
  const { width, height } = a.info;
  const n = width * height;
  const scale = cssWidth ? width / cssWidth : 1;
  const skip = new Uint8Array(n);
  for (const r of masks) {
    for (let y = Math.max(0, Math.floor(r.y * scale)); y < Math.min(height, Math.ceil((r.y + r.height) * scale)); y++) {
      for (let x = Math.max(0, Math.floor(r.x * scale)); x < Math.min(width, Math.ceil((r.x + r.width) * scale)); x++) skip[y * width + x] = 1;
    }
  }
  const out = Buffer.alloc(n * 3);
  let over = 0, any = 0, max = 0, sum = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (skip[i]) {
      out[i * 3] = 0; out[i * 3 + 1] = 0; out[i * 3 + 2] = 64;
      continue;
    }
    const d = Math.max(Math.abs(a.data[o] - b.data[o]), Math.abs(a.data[o + 1] - b.data[o + 1]), Math.abs(a.data[o + 2] - b.data[o + 2]), Math.abs(a.data[o + 3] - b.data[o + 3]));
    sum += d;
    if (d > 0) any++;
    if (d > threshold) over++;
    if (d > max) max = d;
    const grey = Math.round((a.data[o] + a.data[o + 1] + a.data[o + 2]) / 9);
    if (d > 0) {
      out[i * 3] = Math.min(255, 96 + d * 4);
      out[i * 3 + 1] = grey >> 1;
      out[i * 3 + 2] = grey >> 1;
    } else {
      out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = grey;
    }
  }
  if (outPath) await sharp(out, { raw: { width, height, channels: 3 } }).png().toFile(outPath);
  return {
    width,
    height,
    differing: any,
    differingPct: +((100 * any) / n).toFixed(4),
    overThreshold: over,
    overThresholdPct: +((100 * over) / n).toFixed(4),
    threshold,
    masked: masks.length,
    maxDelta: max,
    meanDelta: +(sum / n).toFixed(4),
  };
}
