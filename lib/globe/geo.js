// Geographic value types the quiz kit passes to and reads from the globe.

export class LngLat {
  constructor(lng, lat) {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) throw Error(`Invalid LngLat (${lng}, ${lat})`);
    this.lng = +lng;
    this.lat = +lat;
  }

  wrap() {
    return new LngLat(((((this.lng + 180) % 360) + 360) % 360) - 180, this.lat);
  }

  toArray() {
    return [this.lng, this.lat];
  }

  toString() {
    return `LngLat(${this.lng}, ${this.lat})`;
  }

  // Great-circle distance in metres.
  distanceTo(other) {
    const r = Math.PI / 180, a = this.lat * r, b = other.lat * r;
    const h = Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(((other.lng - this.lng) * r) / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  static convert(input) {
    if (input instanceof LngLat) return input;
    if (Array.isArray(input) && input.length >= 2) return new LngLat(Number(input[0]), Number(input[1]));
    if (input && typeof input === 'object') return new LngLat(Number('lng' in input ? input.lng : input.lon), Number(input.lat));
    throw Error('`LngLatLike` argument must be an LngLat, an object {lng, lat} or {lon, lat}, or an array [lng, lat]');
  }
}

export class LngLatBounds {
  constructor(sw, ne) {
    this._sw = null;
    this._ne = null;
    if (sw && !ne && Array.isArray(sw) && sw.length === 4) this.extend([sw[0], sw[1]]).extend([sw[2], sw[3]]);
    else if (sw && !ne && Array.isArray(sw) && sw.length === 2 && Array.isArray(sw[0])) this.extend(sw[0]).extend(sw[1]);
    else {
      if (sw) this.extend(sw);
      if (ne) this.extend(ne);
    }
  }

  extend(obj) {
    if (obj instanceof LngLatBounds) {
      if (obj._sw) this.extend(obj._sw);
      if (obj._ne) this.extend(obj._ne);
      return this;
    }
    const p = LngLat.convert(obj);
    if (!this._sw) {
      this._sw = new LngLat(p.lng, p.lat);
      this._ne = new LngLat(p.lng, p.lat);
    } else {
      this._sw.lng = Math.min(this._sw.lng, p.lng);
      this._sw.lat = Math.min(this._sw.lat, p.lat);
      this._ne.lng = Math.max(this._ne.lng, p.lng);
      this._ne.lat = Math.max(this._ne.lat, p.lat);
    }
    return this;
  }

  getWest() { return this._sw.lng; }
  getEast() { return this._ne.lng; }
  getSouth() { return this._sw.lat; }
  getNorth() { return this._ne.lat; }
  getCenter() { return new LngLat((this._sw.lng + this._ne.lng) / 2, (this._sw.lat + this._ne.lat) / 2); }
  toArray() { return [this._sw.toArray(), this._ne.toArray()]; }

  static convert(input) {
    if (input instanceof LngLatBounds) return input;
    return new LngLatBounds(input);
  }
}

export class Point {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }

  static convert(p) {
    if (p instanceof Point) return p;
    if (Array.isArray(p)) return new Point(p[0], p[1]);
    return new Point(p.x, p.y);
  }
}
