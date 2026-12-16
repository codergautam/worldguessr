// Minimal protobuf writer: enough for Mapbox Vector Tiles and glyph PBFs.
export class Pbf {
  constructor() {
    this.bytes = [];
  }
  varint(n) {
    let v = BigInt.asUintN(64, BigInt(n));
    do {
      let b = Number(v & 0x7fn);
      v >>= 7n;
      if (v) b |= 0x80;
      this.bytes.push(b);
    } while (v);
    return this;
  }
  tag(field, wire) {
    return this.varint((field << 3) | wire);
  }
  uint(field, n) {
    return this.tag(field, 0).varint(n);
  }
  sint(field, n) {
    return this.tag(field, 0).varint(zigzag(n));
  }
  bytesField(field, data) {
    this.tag(field, 2).varint(data.length);
    for (const b of data) this.bytes.push(b);
    return this;
  }
  string(field, s) {
    return this.bytesField(field, new TextEncoder().encode(s));
  }
  message(field, fn) {
    const inner = new Pbf();
    fn(inner);
    return this.bytesField(field, inner.bytes);
  }
  packed(field, values) {
    const inner = new Pbf();
    for (const v of values) inner.varint(v);
    return this.bytesField(field, inner.bytes);
  }
  double(field, x) {
    const buf = Buffer.alloc(8);
    buf.writeDoubleLE(x);
    this.tag(field, 1);
    for (const b of buf) this.bytes.push(b);
    return this;
  }
  finish() {
    return Buffer.from(this.bytes);
  }
}

export const zigzag = (n) => (n << 1) ^ (n >> 31);
