// Camera matching MapLibre's globe: vertical fov 36.87deg, camera D = H/2/tan(fov/2) above the
// surface point under the centre, globe radius R css px = 512*2^zoom/(2pi)/cos(lat) (MapLibre getGlobeRadiusPixels).
const D2R = Math.PI / 180;
export const FOV = 36.87 * D2R;

export function mul4(a, b) {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}

export const zoomToR = (zoom, lat) => 512 * Math.pow(2, zoom) / (2 * Math.PI) / Math.cos(Math.min(85.051129, Math.abs(lat)) * D2R);
export const rToZoom = (R, lat) => Math.log2(2 * Math.PI * R * Math.cos(Math.min(85.051129, Math.abs(lat)) * D2R) / 512);

export class Camera {
  constructor() { this.lng = 10; this.lat = 20; this.R = 200; this.W = 1; this.H = 1; this.dpr = 1; }
  update() {
    const { W, H, R } = this;
    const D = H / 2 / Math.tan(FOV / 2);
    this.D = D;
    const la = this.lat * D2R, ln = -this.lng * D2R;
    const cx = Math.cos(la), sx = Math.sin(la), cy = Math.cos(ln), sy = Math.sin(ln);
    // Rot = Rx(lat) * Ry(-lng), column-major 3x3 embedded in 4x4 with scale R.
    const rx = [1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1];
    const ry = [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1];
    const rot = mul4(rx, ry);
    this.rot = rot;
    const model = rot.slice(); for (let i = 0; i < 12; i++) model[i] *= R;
    const near = D * 0.5, far = D + 2 * R + 10;
    const f = 1 / Math.tan(FOV / 2), asp = W / H;
    const P = new Float64Array([f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
    const V = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -(R + D), 1]);
    this.mvp = mul4(P, mul4(V, model));
    this.mvp32 = new Float32Array(this.mvp);
    // Camera position in unit-sphere model space: Rot^T * (0,0,(R+D)/R) = row 2 of Rot.
    const k = (R + D) / R;
    this.cam = [rot[2] * k, rot[6] * k, rot[10] * k];
    this.camLen = k;
    this.dir = [rot[2], rot[6], rot[10]];
    this.thetaH = Math.acos(1 / k);
    // Relative-to-centre projection: GPU computes mvp*(p - c) + mvp*c, with mvp*c in float64 here,
    // so the large camera translation never meets float32 vertex math.
    this.c32 = new Float32Array(this.dir);
    const m = this.mvp, c = this.c32;
    this.cclip = new Float32Array([0, 1, 2, 3].map((r) => m[r] * c[0] + m[4 + r] * c[1] + m[8 + r] * c[2] + m[12 + r]));
    // Visible cap radius: the screen corners' and edge midpoints' hits (horizon if any misses).
    let tv = 0;
    for (const [x, y] of [[0, 0], [W, 0], [0, H], [W, H], [W / 2, 0], [W / 2, H], [0, H / 2], [W, H / 2]]) {
      const p = this.unproject(x, y);
      if (!p) { tv = this.thetaH; break; }
      tv = Math.max(tv, Math.acos(Math.min(1, p[0] * this.dir[0] + p[1] * this.dir[1] + p[2] * this.dir[2])));
    }
    this.thetaV = Math.min(tv, this.thetaH);
    this.zoom = rToZoom(R, this.lat);
  }
  // unit-sphere point -> css px (top-left origin)
  project(p, out) {
    const m = this.mvp;
    const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
    const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    out[0] = (x / w * 0.5 + 0.5) * this.W;
    out[1] = (0.5 - y / w * 0.5) * this.H;
    return out;
  }
  // css px -> unit-sphere hit or null
  unproject(sx, sy) {
    const t = Math.tan(FOV / 2), asp = this.W / this.H;
    const nx = (sx / this.W) * 2 - 1, ny = 1 - (sy / this.H) * 2;
    const dc = [nx * t * asp, ny * t, -1];
    const r = this.rot;
    // model = Rot^T * camera-space; Rot columns are r[0..2], r[4..6], r[8..10]
    const tr = (v) => [r[0] * v[0] + r[1] * v[1] + r[2] * v[2], r[4] * v[0] + r[5] * v[1] + r[6] * v[2], r[8] * v[0] + r[9] * v[1] + r[10] * v[2]];
    const d = tr(dc), L = Math.hypot(d[0], d[1], d[2]);
    d[0] /= L; d[1] /= L; d[2] /= L;
    const o = this.cam;
    const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2];
    const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - 1;
    const disc = b * b - c;
    if (disc < 0) return null;
    const s = -b - Math.sqrt(disc);
    return [o[0] + s * d[0], o[1] + s * d[1], o[2] + s * d[2]];
  }
}
