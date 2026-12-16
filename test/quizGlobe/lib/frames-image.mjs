// Raw RGBA frame diffs, heatmaps and contact sheets for frames.mjs.
import sharp from "sharp";

export async function decode(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

// Per-pixel max channel delta of two decoded frames. `heat` (Uint8Array of
// width*height, optional) keeps the largest delta seen at each pixel.
// `masks`: rects in image pixels left out.
export function diffRaw(a, b, { threshold = 8, heat = null, masks = [] } = {}) {
  if (!a || !b) return { error: "missing frame" };
  if (a.width !== b.width || a.height !== b.height) return { error: `size ${a.width}x${a.height} vs ${b.width}x${b.height}` };
  const { width, height } = a;
  const n = width * height;
  let skip = null;
  if (masks.length) {
    skip = new Uint8Array(n);
    for (const r of masks) {
      for (let y = Math.max(0, Math.floor(r.y)); y < Math.min(height, Math.ceil(r.y + r.height)); y++) {
        for (let x = Math.max(0, Math.floor(r.x)); x < Math.min(width, Math.ceil(r.x + r.width)); x++) skip[y * width + x] = 1;
      }
    }
  }
  const A = a.data, B = b.data;
  let any = 0, over = 0, max = 0, sum = 0;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    if (skip && skip[i]) continue;
    let d = Math.abs(A[o] - B[o]);
    const g = Math.abs(A[o + 1] - B[o + 1]); if (g > d) d = g;
    const bl = Math.abs(A[o + 2] - B[o + 2]); if (bl > d) d = bl;
    const al = Math.abs(A[o + 3] - B[o + 3]); if (al > d) d = al;
    if (!d) continue;
    any++;
    sum += d;
    if (d > max) max = d;
    if (heat && d > heat[i]) heat[i] = d;
    if (d > threshold) {
      over++;
      const x = i % width, y = (i / width) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return {
    anyPct: +((100 * any) / n).toFixed(4),
    overPct: +((100 * over) / n).toFixed(4),
    max,
    mean: +(sum / n).toFixed(4),
    box: x1 >= 0 ? [x0, y0, x1, y1] : null,
  };
}

// The first frame dimmed to grey, differing pixels in red scaled by size.
export function diffImage(a, b) {
  const { width, height } = a;
  const out = Buffer.alloc(width * height * 3);
  for (let i = 0, o = 0; i < width * height; i++, o += 4) {
    const d = Math.max(Math.abs(a.data[o] - b.data[o]), Math.abs(a.data[o + 1] - b.data[o + 1]), Math.abs(a.data[o + 2] - b.data[o + 2]), Math.abs(a.data[o + 3] - b.data[o + 3]));
    const grey = Math.round((a.data[o] + a.data[o + 1] + a.data[o + 2]) / 9);
    if (d) { out[i * 3] = Math.min(255, 96 + d * 4); out[i * 3 + 1] = grey >> 1; out[i * 3 + 2] = grey >> 1; }
    else out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = grey;
  }
  return sharp(out, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

// Where a sequence differed at all: max delta per pixel over every frame,
// over the first frame dimmed.
export function heatImage(base, heat) {
  const { width, height } = base;
  const out = Buffer.alloc(width * height * 3);
  for (let i = 0, o = 0; i < width * height; i++, o += 4) {
    const d = heat[i];
    const grey = Math.round((base.data[o] + base.data[o + 1] + base.data[o + 2]) / 9);
    if (d > 8) { out[i * 3] = Math.min(255, 96 + d * 4); out[i * 3 + 1] = Math.min(255, d > 64 ? 200 : grey >> 1); out[i * 3 + 2] = grey >> 1; }
    else if (d) { out[i * 3] = grey + 40; out[i * 3 + 1] = grey + 20; out[i * 3 + 2] = grey; }
    else out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = grey;
  }
  return sharp(out, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

// columns: [{ label, a, b, diff }] (PNG buffers). Rows: a, b, diff.
export async function contactSheet(columns, { thumbWidth, rowLabels, title, out }) {
  const first = await sharp(columns[0].a).metadata();
  const tw = thumbWidth;
  const th = Math.round((first.height * tw) / first.width);
  const pad = 6, labelH = 30, leftW = 70, titleH = 34;
  const W = leftW + columns.length * (tw + pad) + pad;
  const H = titleH + labelH + 3 * (th + pad) + pad;
  const parts = [];
  for (let c = 0; c < columns.length; c++) {
    const col = columns[c];
    const x = leftW + pad + c * (tw + pad);
    const rows = [col.a, col.b, col.diff];
    for (let r = 0; r < 3; r++) {
      if (!rows[r]) continue;
      const img = await sharp(rows[r]).resize(tw, th, { fit: "fill" }).png().toBuffer();
      parts.push({ input: img, left: x, top: titleH + labelH + r * (th + pad) });
    }
  }
  const text = [
    `<text x="8" y="22" font-family="sans-serif" font-size="18" fill="#fff">${esc(title)}</text>`,
    ...columns.map((col, c) => {
      const x = leftW + pad + c * (tw + pad);
      const lines = String(col.label).split("\n");
      return lines.map((l, k) => `<text x="${x + 2}" y="${titleH + 12 + k * 13}" font-family="sans-serif" font-size="11" fill="${col.worst ? "#ff6b6b" : "#ddd"}">${esc(l)}</text>`).join("");
    }),
    ...rowLabels.map((l, r) => `<text x="6" y="${titleH + labelH + r * (th + pad) + th / 2}" font-family="sans-serif" font-size="13" fill="#fff">${esc(l)}</text>`),
  ].join("");
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${text}</svg>`);
  await sharp({ create: { width: W, height: H, channels: 3, background: "#111" } })
    .composite([...parts, { input: svg, left: 0, top: 0 }])
    .png()
    .toFile(out);
}
