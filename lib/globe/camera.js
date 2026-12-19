// The globe's camera: a unit sphere seen from a point on the axis through
// the view center, with the quiz kit's zoom convention. The planet's radius
// on screen depends only on the "normalised" zoom (zoom minus log2 of the
// cosine of the center latitude), so moving the center keeps its size while
// the reported zoom changes with latitude, which the kit's camera maths
// assumes.

const PI = Math.PI;
const RAD = PI / 180;

export const FOV = 36.8698976458 * RAD;
const TAN_HALF = Math.tan(FOV / 2);

export const latScale = (lat) => Math.log2(Math.cos(Math.min(Math.abs(lat), 85.05) * RAD));
export const wrapLng = (lng) => ((((lng + 180) % 360) + 360) % 360) - 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class Camera {
  constructor() {
    this.lng = 0;
    this.lat = 0;
    this.norm = 1;
    this.width = 1;
    this.height = 1;
    this.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    this.minZoom = 0;
    this.maxZoom = 22;
  }

  get zoom() {
    return this.norm + latScale(this.lat);
  }

  // The zoom style layers are evaluated at. Near a pole the reported zoom
  // falls below the minimum (see minZoomAt); layers built for the map's
  // zoom range must not vanish there.
  get styleZoom() {
    return Math.max(this.zoom, this.minZoom);
  }

  // The lowest reported zoom at a latitude. The minimum limits the planet's
  // size as seen with the equator in the middle, so a move toward a pole,
  // which lowers the reported zoom, never enlarges the planet.
  minZoomAt(lat) {
    return this.minZoom + latScale(lat);
  }

  // Applies the zoom limits to the reported zoom at the current latitude.
  setZoom(zoom) {
    this.norm = clamp(zoom, this.minZoomAt(this.lat), this.maxZoom) - latScale(this.lat);
  }

  setCenter(lng, lat) {
    this.lng = wrapLng(lng);
    this.lat = clamp(lat, -85, 85);
  }

  // Keeps the planet's size, but not past the zoom limits at the new latitude.
  clampNorm() {
    const s = latScale(this.lat);
    this.norm = clamp(this.norm + s, this.minZoomAt(this.lat), this.maxZoom) - s;
  }

  // CSS px per radian on the sphere at the view center.
  radius() {
    return (512 * Math.pow(2, this.norm)) / (2 * PI);
  }

  // Camera distance from the sphere's center, in sphere radii.
  distance() {
    return 1 + this.height / 2 / TAN_HALF / this.radius();
  }

  // Screen point of the view center: the middle of the area inside the padding.
  centerPoint() {
    const p = this.padding;
    return [(this.width + p.left - p.right) / 2, (this.height + p.top - p.bottom) / 2];
  }

  // Unit-sphere position of a lng/lat in degrees.
  static world(lng, lat) {
    const lo = lng * RAD, la = lat * RAD, c = Math.cos(la);
    return [c * Math.sin(lo), Math.sin(la), c * Math.cos(lo)];
  }

  // World position into camera space (sphere at the origin, camera on +z).
  toCamera([x, y, z]) {
    const lo = this.lng * RAD, la = this.lat * RAD;
    const cl = Math.cos(lo), sl = Math.sin(lo);
    const rx = x * cl - z * sl, rz = x * sl + z * cl;
    const ca = Math.cos(la), sa = Math.sin(la);
    return [rx, y * ca - rz * sa, y * sa + rz * ca];
  }

  fromCamera([x, y, z]) {
    const la = this.lat * RAD, lo = this.lng * RAD;
    const ca = Math.cos(la), sa = Math.sin(la);
    const ry = y * ca + z * sa, rz = -y * sa + z * ca;
    const cl = Math.cos(lo), sl = Math.sin(lo);
    return [x * cl + rz * sl, ry, -x * sl + rz * cl];
  }

  // Screen px per unit of camera space at distance 1.
  scale() {
    return this.height / 2 / TAN_HALF;
  }

  // Screen position of any lng/lat, including the far side of the planet.
  project(lng, lat) {
    const [x, y, z] = this.toCamera(Camera.world(lng, lat));
    const d = this.distance() - z;
    const s = this.scale();
    const [cx, cy] = this.centerPoint();
    return { x: cx + (s * x) / d, y: cy - (s * y) / d };
  }

  // The place under a screen point; a point in the space around the planet
  // gives the nearest place on its edge.
  unproject(px, py) {
    const D = this.distance(), s = this.scale();
    const [cx, cy] = this.centerPoint();
    const dx = (px - cx) / s, dy = -(py - cy) / s, dz = -1;
    const a = dx * dx + dy * dy + dz * dz, b = 2 * dz * D, c = D * D - 1;
    const disc = b * b - 4 * a * c;
    let p;
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      p = [t * dx, t * dy, D + t * dz];
    } else {
      // on the horizon circle, toward the ray's closest approach
      const len = Math.hypot(dx, dy) || 1;
      const r = Math.sqrt(Math.max(0, 1 - 1 / (D * D)));
      p = [(dx / len) * r, (dy / len) * r, 1 / D];
    }
    const [x, y, z] = this.fromCamera(p);
    return { lng: Math.atan2(x, z) / RAD, lat: Math.asin(clamp(y, -1, 1)) / RAD };
  }

  // Behind the planet as seen from the camera.
  occluded(lng, lat) {
    return this.toCamera(Camera.world(lng, lat))[2] <= 1 / this.distance();
  }

  // Column-major world-to-clip matrix (unit sphere to clip space).
  matrix() {
    const D = this.distance();
    const near = Math.max(1e-6, (D - 1) * 0.5), far = D + 1;
    const f = 1 / TAN_HALF, aspect = this.width / this.height, nf = 1 / (near - far);
    const [cx, cy] = this.centerPoint();
    const ox = (2 * (cx - this.width / 2)) / this.width;
    const oy = (-2 * (cy - this.height / 2)) / this.height;
    // projection with the padding's center offset, then translate by -D
    const P = [f / aspect, 0, 0, 0, 0, f, 0, 0, -ox, -oy, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
    const T = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -D, 1];
    const lo = this.lng * RAD, la = this.lat * RAD;
    const cl = Math.cos(lo), sl = Math.sin(lo), ca = Math.cos(la), sa = Math.sin(la);
    // the rotation toCamera applies
    const R = [cl, -sl * sa, sl * ca, 0, 0, ca, sa, 0, -sl, -cl * sa, cl * ca, 0, 0, 0, 0, 1];
    return mul(P, mul(T, R));
  }
}

function mul(a, b) {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}
