// A small QR code encoder for short links: byte mode, versions 1 to 6, error
// correction M (falls back to L for a longer text), so up to 134 bytes. That
// range has one alignment pattern and no version block, which keeps this short.
// In the repo instead of a dependency so every build, portal zips included,
// gets it with no install step. Pure JS: web and the mobile app both render
// from it. test/partyQr.test.js pins its output.

// Per version 1..6: [error correction bytes per block, block count].
const BLOCKS = {
  M: [[10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4]],
  L: [[7, 1], [10, 1], [15, 1], [20, 1], [26, 1], [18, 2]],
};
const TOTAL_BYTES = [26, 44, 70, 100, 134, 172];
const FORMAT_LEVEL = { L: 1, M: 0 };

// GF(256) log tables for Reed-Solomon (polynomial 0x11d).
const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function errorBytes(data, count) {
  // Generator polynomial: product of (x - 2^i), highest power first.
  let gen = [1];
  for (let i = 0; i < count; i++) {
    gen = gen.map((g, j) => mul(g, EXP[i]) ^ (gen[j + 1] ?? 0));
    gen.unshift(1);
  }
  const rem = new Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift();
    rem.push(0);
    for (let j = 0; j < count; j++) rem[j] ^= mul(gen[j + 1], factor);
  }
  return rem;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// The standard's four penalty rules; the mask with the lowest score scans best.
function penalty(m) {
  const size = m.length;
  let score = 0;
  let dark = 0;
  const lines = [...m, ...m.map((_, x) => m.map((row) => row[x]))];
  for (const line of lines) {
    for (let i = 0, run = 1; i < size; i++, run++) {
      if (i + 1 === size || line[i + 1] !== line[i]) {
        if (run >= 5) score += run - 2;
        run = 0;
      }
    }
    const bits = line.map((v) => (v ? 1 : 0)).join('');
    for (const finder of ['10111010000', '00001011101']) {
      for (let at = bits.indexOf(finder); at !== -1; at = bits.indexOf(finder, at + 1)) score += 40;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (m[y][x]) dark++;
      if (x + 1 < size && y + 1 < size && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
}

function build(codewords, version, level, mask) {
  const size = 17 + 4 * version;
  const m = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { m[y][x] = dark; fixed[y][x] = true; };

  // Finder patterns with their light separators.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  // The one alignment pattern (versions 2 to 6).
  if (version > 1) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        set(size - 7 + dx, size - 7 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  // Format bits (level + mask, BCH protected), written twice.
  const formatData = (FORMAT_LEVEL[level] << 3) | mask;
  let rem = formatData;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const format = ((formatData << 10) | rem) ^ 0x5412;
  const bit = (i) => ((format >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);

  // Data, in the two-column zigzag from the bottom right, masked as it goes.
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (fixed[y][x]) continue;
        const dark = i < codewords.length * 8 && ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        m[y][x] = dark !== MASKS[mask](x, y);
        i++;
      }
    }
  }
  return m;
}

// The QR code for `text` as rows of booleans (true = dark module), or null if
// the text is too long.
export function qrMatrix(text) {
  // UTF-8 bytes by way of percent-encoding (no TextEncoder: the app runs on Hermes).
  const bytes = encodeURIComponent(String(text)).split(/(%[0-9A-F]{2})/)
    .flatMap((part) => (part[0] === '%' ? [parseInt(part.slice(1), 16)] : [...part].map((c) => c.charCodeAt(0))));
  for (const level of ['M', 'L']) {
    for (let version = 1; version <= 6; version++) {
      const [ecCount, blockCount] = BLOCKS[level][version - 1];
      const dataCount = TOTAL_BYTES[version - 1] - ecCount * blockCount;
      if (bytes.length > dataCount - 2) continue;

      // Header (byte mode, length), data, terminator, then pad bytes.
      const bits = [0, 1, 0, 0];
      const push = (value) => { for (let b = 7; b >= 0; b--) bits.push((value >>> b) & 1); };
      push(bytes.length);
      bytes.forEach(push);
      bits.push(0, 0, 0, 0);
      const data = [];
      for (let b = 0; b < bits.length; b += 8) data.push(parseInt(bits.slice(b, b + 8).join(''), 2));
      for (let pad = 0xec; data.length < dataCount; pad ^= 0xec ^ 0x11) data.push(pad);

      // Split into equal blocks, then interleave data bytes and error bytes.
      const blockSize = dataCount / blockCount;
      const blocks = Array.from({ length: blockCount }, (_, b) => data.slice(b * blockSize, (b + 1) * blockSize));
      const errors = blocks.map((block) => errorBytes(block, ecCount));
      const codewords = [];
      for (let k = 0; k < blockSize; k++) blocks.forEach((block) => codewords.push(block[k]));
      for (let k = 0; k < ecCount; k++) errors.forEach((block) => codewords.push(block[k]));

      return MASKS.map((_, k) => build(codewords, version, level, k))
        .reduce((best, m) => (penalty(m) < penalty(best) ? m : best));
    }
  }
  return null;
}

// Scanners need a light margin of 4 modules around the code.
const QUIET = 4;

// The same code as one SVG path on a square of `size` units, margin included,
// or null if the text is too long. Draw it black on white.
export function qrSvgPath(text) {
  const matrix = qrMatrix(text);
  if (!matrix) return null;
  const path = matrix
    .map((row, y) => row.map((dark, x) => (dark ? `M${x + QUIET} ${y + QUIET}h1v1h-1z` : '')).join(''))
    .join('');
  return { size: matrix.length + QUIET * 2, path };
}
