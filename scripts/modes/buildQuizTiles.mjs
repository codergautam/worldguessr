// Generate the web and app quiz list artwork with node scripts/modes/buildQuizTiles.mjs.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { partyQuizImage } from '../../shared/game/partyMapImage.js';
import { getMode } from '../../shared/modes/catalog.js';
import { polygonsOf, simplifyRing } from '../../shared/modes/outline.js';

const dir = new URL('../../public/modes/', import.meta.url);
const data = name => JSON.parse(fs.readFileSync(new URL(name + '.json', dir)));
const rad = Math.PI / 180;
const path = points => 'M' + simplifyRing(points, 0.8).map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join('L') + 'Z';
fs.mkdirSync(new URL('tiles/', dir), { recursive: true });

async function tile(id, light, dark, art, region) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 216 180" width="648" height="540" stroke-linejoin="round">
    <defs>
      <radialGradient id="sky" cx="34%" cy="12%" r="98%">
        <stop stop-color="${light}"/><stop offset="1" stop-color="${dark}"/>
      </radialGradient>
      <filter id="lift" x="-35%" y="-35%" width="170%" height="180%">
        <feGaussianBlur in="SourceAlpha" stdDeviation="5"/><feOffset dy="7"/>
        <feComponentTransfer><feFuncA type="linear" slope=".45"/></feComponentTransfer>
        <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
    </defs>
    <path fill="url(#sky)" d="M0 0h216v180H0z"/>
    <g transform="rotate(-22 108 90)" fill="none" stroke="#fff" opacity=".13" stroke-width="2">
      <circle cx="108" cy="90" r="116" fill="#fff" fill-opacity=".28"/>
      <ellipse cx="108" cy="90" rx="85" ry="116"/>
      <ellipse cx="108" cy="90" rx="40" ry="116"/>
      <path d="M-10 75Q108 115 226 75M0 27Q108 63 216 27M0 130Q108 166 216 130"/>
    </g>
    ${art}
  </svg>`;
  await sharp(Buffer.from(svg)).resize(216, 180).png({ palette: true, effort: 8 })
    .toFile(fileURLToPath(new URL('tiles/' + partyQuizImage(id, region), dir)));
}

// Orthographic view over the Atlantic. Keep coastlines crossing the horizon on the rim.
function globe() {
  const land = data('countries').features.filter(f => !f.properties.sea);
  const tilt = 14 * rad;
  let d = '';
  for (const { ring, area } of polygonsOf(land).polygons) {
    if (area < 12000) continue;
    const points = ring.map(([lon, lat]) => {
      const a = (lon + 64) * rad, b = lat * rad;
      const x = Math.cos(b) * Math.sin(a), z = Math.cos(b) * Math.cos(a);
      const y = z * Math.sin(tilt) - Math.sin(b) * Math.cos(tilt);
      const front = z * Math.cos(tilt) + Math.sin(b) * Math.sin(tilt) > 0;
      const scale = front ? 74 : 74 / Math.hypot(x, y);
      return [108 + x * scale, 88 + y * scale, front];
    });
    if (points.some(p => p[2])) d += path(points);
  }
  return `<defs>
    <radialGradient id="water" cx="30%" cy="22%" r="78%">
      <stop stop-color="#69edff"/><stop offset=".65" stop-color="#1887ee"/><stop offset="1" stop-color="#134597"/>
    </radialGradient>
    <radialGradient id="green" gradientUnits="userSpaceOnUse" cx="79" cy="45" r="126">
      <stop stop-color="#d5ff79"/><stop offset=".62" stop-color="#69e572"/><stop offset="1" stop-color="#0db498"/>
    </radialGradient>
  </defs>
  <g filter="url(#lift)">
    <circle cx="108" cy="88" r="74" fill="url(#water)"/>
    <g fill="none" stroke="#fff" stroke-width="1.8" opacity=".33" transform="rotate(-15 108 88)">
      <ellipse cx="108" cy="88" rx="38" ry="74"/>
      <path d="M34 88Q108 121 182 88M45 51Q108 75 171 51M46 126Q108 149 170 126"/>
    </g>
    <path d="${d}" fill="url(#green)" stroke="url(#green)" stroke-width="1.6"/>
    <circle cx="108" cy="88" r="74" stroke="white" stroke-width="6" fill="none"/>
  </g>`;
}

// Project each board around its own central meridian. Use the board's frame
// to keep remote islands from shrinking the mainland to a few pixels.
function states(region) {
  const { frame: [[west, south], [east, north]], features } = data('states/' + region.toLowerCase());
  const mid = (south + north) / 2 * rad, cone = Math.sin(mid);
  const { polygons } = polygonsOf(features.filter(f => !['US-HI', 'US-AK'].includes(f.properties.code)));
  const minArea = polygons.reduce((sum, p) => sum + p.area, 0) / 1500;
  const rings = polygons
    .filter(({ bbox, area }) => area > minArea && bbox.maxX >= west && bbox.minX <= east && bbox.maxY >= south && bbox.minY <= north)
    .map(({ ring }) => ring.map(([lon, lat]) => {
      const a = (lon - (west + east) / 2) * rad * cone;
      const r = Math.cos(mid) / cone + mid - lat * rad;
      return [r * Math.sin(a), r * Math.cos(a)];
    }));
  const points = rings.flat();
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const left = Math.min(...xs), top = Math.min(...ys);
  const w = Math.max(...xs) - left, h = Math.max(...ys) - top;
  const scale = Math.min(177 / w, 132 / h);
  const d = rings.map(ring => path(ring.map(([x, y]) =>
    [108 + (x - left - w / 2) * scale, 89 + (y - top - h / 2) * scale]))).join('');
  return `<g filter="url(#lift)">
    <path d="${d}" fill="white" stroke="white" stroke-width="10"/>
    <path d="${d}" fill="#fff0b1" stroke="#ce6119" stroke-width="2.4"/>
  </g>`;
}

await tile('countries', '#28bc99', '#004945', globe());
await tile('capitals', '#9872ee', '#341678', `
  <defs>
    <radialGradient id="pin" cx="35%" cy="18%" r="75%">
      <stop stop-color="#ff9662"/><stop offset=".55" stop-color="#ff423b"/><stop offset="1" stop-color="#be062a"/>
    </radialGradient>
  </defs>
  <ellipse cx="108" cy="146" rx="63" ry="18" fill="#b77cff" fill-opacity=".35" stroke="#eadbff" stroke-width="5"/>
  <ellipse cx="108" cy="146" rx="36" ry="9" fill="#31176e"/>
  <g filter="url(#lift)">
    <path d="M108 146C98 146 53 90 53 65a55 55 0 1 1 110 0C163 90 118 146 108 146Z" fill="url(#pin)" stroke="white" stroke-width="6"/>
    <path d="M108 31L119 54L145 57L126 75L131 100L108 88L85 100L90 75L71 57L97 54Z" fill="#fff8c2" stroke="#fffbea" stroke-width="5"/>
  </g>`);
for (const region of getMode('states').regions) {
  await tile('states', '#ffac44', '#903109', states(region), region);
}
await tile('shapes', '#357dec', '#0a225b', `
  <defs>
    <linearGradient id="yellow" x2="0" y2="1">
      <stop stop-color="#fff57c"/><stop offset="1" stop-color="#ffb51c"/>
    </linearGradient>
  </defs>
  <g filter="url(#lift)">
    <path transform="translate(20 26) scale(1.76)" d="${data('shapes').shapes.RO.d}" fill="url(#yellow)" stroke="white" stroke-width="3.7"/>
    <path d="M86 72C88 46 132 46 130 73C128 88 108 87 108 100" fill="none" stroke="#142c63" stroke-width="15" stroke-linecap="round"/>
    <circle cx="108" cy="121" r="8.5" fill="#142c63"/>
  </g>`);
