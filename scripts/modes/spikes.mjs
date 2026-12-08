// Spike removal for the globe's country rings (buildGlobeCountries.mjs).
//
// Simplifying a coast can fold a river mouth or a sand spit into two lines
// that lie almost one on the other. The fold has almost no area, and the globe
// draws it as a stray border line that sticks out of the country (the Elbe and
// Weser mouths on Germany's coast were two). dropSpikes removes the corner at
// the tip of each fold.

// Degrees. A corner sharper than this is the tip of a spike.
export const SPIKE_DEG = 12;
// A spike has almost no area. A sharp corner that holds more than this share
// of its ring is a real point of a small island, and it stays.
export const SPIKE_MAX_SHARE = 0.01;

// The angle at b between the lines to a and c, in degrees. 0 when a line has
// no length, so a doubled point also counts as a spike.
export function cornerDeg(a, b, c) {
  const k = Math.cos((b[1] * Math.PI) / 180);
  const ux = (a[0] - b[0]) * k, uy = a[1] - b[1];
  const vx = (c[0] - b[0]) * k, vy = c[1] - b[1];
  const d = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (!d) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / d))) * 180) / Math.PI;
}

const triangleArea = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;

function ringArea(r) {
  let sum = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) sum += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return Math.abs(sum) / 2;
}

// `ring` is closed (its last point repeats its first) and so is the result.
// A ring never drops below a triangle.
export function dropSpikes(ring, minDeg = SPIKE_DEG) {
  const r = ring.slice(0, -1);
  const maxArea = ringArea(r) * SPIKE_MAX_SHARE;
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < r.length && r.length > 3;) {
      const n = r.length;
      const a = r[(i + n - 1) % n], c = r[(i + 1) % n];
      if (cornerDeg(a, r[i], c) < minDeg && triangleArea(a, r[i], c) <= maxArea) {
        r.splice(i, 1);
        changed = true;
        // The corner before this one has a new neighbour: look at it again.
        i = Math.max(0, i - 1);
      } else i++;
    }
  }
  r.push(r[0]);
  return r;
}
