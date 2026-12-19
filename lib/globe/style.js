// Style evaluation for the globe engine: CSS colours, the subset of MapLibre
// style expressions the quiz kit uses, and per-layer paint/layout properties
// with MapLibre's transition rules. Semantics follow the MapLibre style spec so
// the kit's layer definitions render the same as they did under MapLibre.

// --- Colours ---

// Colours are frozen {r, g, b, a} with straight (not premultiplied) channels.
// The WeakSet tells them apart from feature property objects of the same shape.
const COLORS = new WeakSet();
function makeColor(r, g, b, a) {
  const c = Object.freeze({ r, g, b, a });
  COLORS.add(c);
  return c;
}
const isColor = (v) => typeof v === 'object' && v !== null && COLORS.has(v);

const NAMED = new Map();
('aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 ' +
  'black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 ' +
  'chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff ' +
  'darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 ' +
  'darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 ' +
  'darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f ' +
  'darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 ' +
  'dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ' +
  'ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 ' +
  'honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa ' +
  'lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff ' +
  'lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 ' +
  'lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 ' +
  'lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 ' +
  'mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 ' +
  'mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 ' +
  'midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 ' +
  'oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa ' +
  'palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f ' +
  'pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f ' +
  'royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee ' +
  'sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa ' +
  'springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 ' +
  'violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32')
  .split(' ').forEach((w, i, a) => { if (i % 2) NAMED.set(a[i - 1], '#' + w); });

const clamp01 = (n) => Math.min(Math.max(n, 0), 1);
const NUM_TOKEN = /^[\d.e+-]+$/;

// One rgb()/hsl() argument: a number with an optional unit suffix. NaN when malformed.
function token(s, suffix) {
  const has = suffix && s.endsWith(suffix);
  const body = has ? s.slice(0, -suffix.length) : s;
  return { n: NUM_TOKEN.test(body) ? +body : NaN, unit: has };
}

// The arguments inside rgb()/hsl(): all comma separated (3 or 4), or space
// separated with an optional "/ alpha". Mixed separators are rejected.
function splitArgs(inner) {
  if (inner.includes(',')) {
    const parts = inner.split(',').map((p) => p.trim());
    return (parts.length === 3 || parts.length === 4) && parts.every(Boolean) ? parts : null;
  }
  const [main, alpha, extra] = inner.split('/');
  if (extra !== undefined) return null;
  const parts = main.trim().split(/\s+/);
  if (parts.length !== 3) return null;
  if (alpha === undefined) return parts;
  const a = alpha.trim();
  return a && !/\s/.test(a) ? [...parts, a] : null;
}

function alphaOf(s) {
  if (s === undefined) return 1;
  const t = token(s, '%');
  return clamp01(t.unit ? t.n / 100 : t.n);
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

function parseCss(input) {
  const s = input.toLowerCase().trim();
  if (s === 'transparent') return [0, 0, 0, 0];
  const named = NAMED.get(s);
  if (named) return parseCss(named);
  if (s[0] === '#') {
    if (!/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return null;
    const step = s.length < 6 ? 1 : 2;
    const ch = (i) => {
      const h = s.slice(1 + i * step, 1 + (i + 1) * step);
      return h ? parseInt(step === 1 ? h + h : h, 16) / 255 : 1;
    };
    return [ch(0), ch(1), ch(2), ch(3)];
  }
  const m = /^(rgba?|hsla?)\((.*)\)$/.exec(s);
  if (!m) return null;
  const args = splitArgs(m[2]);
  if (!args) return null;
  let rgba;
  if (m[1][0] === 'r') {
    const t = args.slice(0, 3).map((a) => token(a, '%'));
    const pct = t.filter((x) => x.unit).length;
    if (pct !== 0 && pct !== 3) return null;
    const max = pct ? 100 : 255;
    rgba = [...t.map((x) => clamp01(x.n / max)), alphaOf(args[3])];
  } else {
    const h = token(args[0], 'deg').n;
    const sat = token(args[1], '%');
    const lig = token(args[2], '%');
    if (!sat.unit || !lig.unit) return null;
    const sl = [sat.n, lig.n].map((v) => Math.min(Math.max(v, 0), 100) / 100);
    rgba = [...hslToRgb(h, sl[0], sl[1]), alphaOf(args[3])];
  }
  return rgba.some(Number.isNaN) ? null : rgba;
}

const colorCache = new Map();

export function parseColor(str) {
  if (typeof str !== 'string') return null;
  let c = colorCache.get(str);
  if (c === undefined) {
    const rgba = parseCss(str);
    c = rgba ? makeColor(...rgba) : null;
    if (colorCache.size > 4096) colorCache.clear();
    colorCache.set(str, c);
  }
  return c;
}

// Straight-channel blend. MapLibre interpolates colours unpremultiplied (it
// divides alpha back out before mixing), so the rgb of a transparent end still
// counts: a fade from rgba(0,0,0,0) passes through darker shades of its target.
const lerp = (a, b, t) => a + t * (b - a);
const lerpColor = (a, b, t) => makeColor(lerp(a.r, b.r, t), lerp(a.g, b.g, t), lerp(a.b, b.b, t), lerp(a.a, b.a, t));
const lerpArray = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));

// --- Expressions ---

class ExprError extends Error {}
const fail = (msg) => { throw new ExprError(msg); };

function typeOf(v) {
  if (v === null || v === undefined) return 'null';
  const t = typeof v;
  if (t === 'string' || t === 'number' || t === 'boolean') return t;
  if (isColor(v)) return 'color';
  return Array.isArray(v) ? 'array' : 'object';
}

function valueToString(v) {
  if (v === null || v === undefined) return '';
  const t = typeof v;
  if (t === 'string' || t === 'number' || t === 'boolean') return String(v);
  if (isColor(v)) return `rgba(${[v.r, v.g, v.b].map((n) => Math.round(n * 255)).join(',')},${v.a})`;
  return JSON.stringify(v);
}

function rgbaError(r, g, b, a) {
  const ok = (n) => typeof n === 'number' && n >= 0 && n <= 255;
  if (!(ok(r) && ok(g) && ok(b))) return `Invalid rgba value [${[r, g, b].join(', ')}]: 'r', 'g', and 'b' must be between 0 and 255.`;
  if (!(a === undefined || (typeof a === 'number' && a >= 0 && a <= 1))) return `Invalid rgba value: 'a' must be between 0 and 1.`;
  return null;
}

const EMPTY = {};
const props = (ctx) => ctx.properties || EMPTY;
const getOwn = (obj, k) => { const v = obj[k]; return v === undefined ? null : v; };

// A parsed expression node: { type, item?, ev(ctx), z, f, s, lit? }. z, f and
// s flag reads of zoom, of the feature (properties, id, state) and of feature state.
function node(type, ev, kids, extra) {
  const n = { type, ev, z: false, f: false, s: false, ...extra };
  for (const k of kids) { n.z ||= k.z; n.f ||= k.f; n.s ||= k.s; }
  return n;
}

function literal(v) {
  const type = typeOf(v) === 'object' ? 'value' : typeOf(v);
  let item;
  if (type === 'array') {
    const kinds = new Set(v.map(typeOf));
    item = kinds.size === 1 && !kinds.has('object') ? [...kinds][0] : 'value';
  }
  return { type, item, ev: () => v, z: false, f: false, s: false, lit: true };
}

function matches(type, v, item) {
  const t = typeOf(v);
  if (t !== type) return false;
  return !(type === 'array' && item) || v.every((x) => typeOf(x) === item);
}

// The "number" / "string" / "boolean" / "array" assertions: the first argument
// of the right type, else a runtime error.
function assertion(type, args, item) {
  return node(type, (ctx) => {
    let v;
    for (const a of args) {
      v = a.ev(ctx);
      if (matches(type, v, item)) return v;
    }
    fail(`Expected value to be of type ${type}, but found ${typeOf(v)} instead.`);
  }, args, { item });
}

function toColor(v) {
  if (isColor(v)) return v;
  if (typeof v === 'string') return parseColor(v);
  if (Array.isArray(v) && (v.length === 3 || v.length === 4) && !rgbaError(...v)) {
    // MapLibre treats an array's channels as already multiplied by its alpha.
    const a = v.length === 4 ? v[3] : 1;
    const f = a || Infinity;
    return makeColor(v[0] / 255 / f, v[1] / 255 / f, v[2] / 255 / f, a);
  }
  return null;
}

const toNumber = (v) => {
  if (v === null) return 0;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
};

// "to-color" / "to-number": the first argument that converts, else a runtime
// error. "to-string" (and the implicit text-field coercion) converts its argument.
function coercion(type, args) {
  const conv = type === 'color' ? toColor : type === 'number' ? toNumber : null;
  return node(type === 'formatted' ? 'string' : type, conv ? (ctx) => {
    let v;
    for (const a of args) {
      v = a.ev(ctx);
      const c = conv(v);
      if (c !== null) return c;
    }
    fail(`Could not convert ${JSON.stringify(v)} to ${type}.`);
  } : (ctx) => valueToString(args[0].ev(ctx)), args);
}

const isSubtype = (expected, actual) => !expected || expected === 'value' || expected === actual;

// MapLibre's implicit typing: a value-typed result where a primitive is expected
// gets a runtime assertion, a string or value where a colour is expected gets
// parsed. `mode` is 'assert' | 'coerce' | 'omit' (coalesce arguments use omit so
// a null still falls through).
function annotate(n, expected, mode) {
  if (!expected || expected === 'value') return n;
  if (['string', 'number', 'boolean', 'array'].includes(expected) && n.type === 'value') {
    if (mode === 'omit') return n;
    return mode === 'coerce' ? coercion(expected, [n]) : assertion(expected, [n]);
  }
  if ((expected === 'color' || expected === 'formatted') && (n.type === 'value' || n.type === 'string' ||
    (expected === 'formatted' && n.type !== 'formatted'))) {
    return mode === 'omit' ? n : coercion(expected, [n]);
  }
  if (!isSubtype(expected, n.type)) fail(`Expected ${expected} but found ${n.type} instead.`);
  return n;
}

const EMPTY_CTX = { zoom: undefined, properties: undefined, state: undefined, id: undefined };

function parse(e, expected, scope, mode) {
  let n;
  if (e === null || typeof e === 'string' || typeof e === 'number' || typeof e === 'boolean') n = literal(e);
  else if (Array.isArray(e)) {
    if (!e.length) fail('Expected an array with at least one element.');
    const op = OPS[e[0]];
    if (!op) fail(`Unknown expression "${e[0]}".`);
    n = op(e, expected, scope);
  } else fail(`Invalid expression value ${JSON.stringify(e)}.`);
  n = annotate(n, expected, mode);
  if (!n.lit && !n.z && !n.f && !n.s) {
    const v = n.ev(EMPTY_CTX);
    n = { ...literal(v), type: n.type, item: n.item };
  }
  return n;
}

const nargs = (e, min, max = min) => {
  if (e.length - 1 < min || e.length - 1 > max) fail(`"${e[0]}" expects ${min === max ? min : `${min}-${max}`} arguments.`);
};
const outputTypeOf = (expected) => (expected && expected !== 'value' ? expected : null);

function arith(fn, min, max) {
  return (e, _x, scope) => {
    nargs(e, min, max);
    const args = e.slice(1).map((a) => parse(a, 'number', scope));
    return node('number', (ctx) => fn(args.map((a) => a.ev(ctx))), args);
  };
}

function comparison(op, cmp) {
  const ordered = op !== '==' && op !== '!=';
  const allowed = ordered ? ['string', 'number', 'value'] : ['string', 'number', 'boolean', 'null', 'value'];
  return (e, _x, scope) => {
    if (e.length !== 3) fail(`"${op}" expects two arguments.`);
    let a = parse(e[1], 'value', scope);
    let b = parse(e[2], 'value', scope);
    if (!allowed.includes(a.type) || !allowed.includes(b.type)) fail(`"${op}" comparisons are not supported for these types.`);
    if (a.type !== b.type && a.type !== 'value' && b.type !== 'value') fail(`Cannot compare types '${a.type}' and '${b.type}'.`);
    if (ordered && a.type === 'value' && b.type !== 'value') a = assertion(b.type, [a]);
    else if (ordered && b.type === 'value' && a.type !== 'value') b = assertion(a.type, [b]);
    const untyped = ordered && a.type === 'value' && b.type === 'value';
    return node('boolean', (ctx) => {
      const l = a.ev(ctx);
      const r = b.ev(ctx);
      if (untyped) {
        const lt = typeOf(l);
        if (lt !== typeOf(r) || !(lt === 'string' || lt === 'number')) {
          fail(`Expected arguments for "${op}" to be (string, string) or (number, number).`);
        }
      }
      return cmp(l, r);
    }, [a, b]);
  };
}

// Index of the last stop at or below v, clamped to the first and last stops.
function stopIndex(labels, v) {
  const last = labels.length - 1;
  if (last === 0 || v <= labels[0]) return 0;
  if (v >= labels[last]) return last;
  if (v !== v) fail('Input is not a number.');
  let i = 0;
  while (labels[i + 1] <= v) i++;
  return i;
}

// [label, output] pairs: labels must be literal numbers in ascending order,
// outputs share one type (the expected one, else the first output's).
function parseStops(pairs, expected, scope) {
  const labels = [];
  const outputs = [];
  let out = outputTypeOf(expected);
  for (const [label, value] of pairs) {
    if (typeof label !== 'number') fail('Stop inputs must be literal numbers.');
    if (labels.length && labels[labels.length - 1] >= label) fail('Stop inputs must be in strictly ascending order.');
    const o = parse(value, out, scope);
    out ||= o.type;
    labels.push(label);
    outputs.push(o);
  }
  return { labels, outputs, out };
}

const pairsOf = (list) => list.reduce((acc, v, i) => (i % 2 ? acc[acc.length - 1].push(v) : acc.push([v]), acc), []);

const OPS = {
  literal: (e) => { nargs(e, 1); return literal(e[1]); },

  get: (e, _x, scope) => {
    nargs(e, 1);
    const k = parse(e[1], 'string', scope);
    return node('value', (ctx) => getOwn(props(ctx), k.ev(ctx)), [k], { f: true });
  },
  has: (e, _x, scope) => {
    nargs(e, 1);
    const k = parse(e[1], 'string', scope);
    return node('boolean', (ctx) => { const p = props(ctx); const key = k.ev(ctx); return key in p && p[key] !== undefined; }, [k], { f: true });
  },
  id: (e) => { nargs(e, 0); return node('value', (ctx) => (ctx.id === undefined ? null : ctx.id), [], { f: true }); },
  'feature-state': (e, _x, scope) => {
    nargs(e, 1);
    const k = parse(e[1], 'string', scope);
    return node('value', (ctx) => getOwn(ctx.state || EMPTY, k.ev(ctx)), [k], { f: true, s: true });
  },
  zoom: (e) => { nargs(e, 0); return node('number', (ctx) => ctx.zoom, [], { z: true }); },

  boolean: (e, _x, scope) => assertion('boolean', e.slice(1).map((a) => parse(a, 'value', scope))),
  number: (e, _x, scope) => assertion('number', e.slice(1).map((a) => parse(a, 'value', scope))),
  string: (e, _x, scope) => assertion('string', e.slice(1).map((a) => parse(a, 'value', scope))),
  'to-color': (e, _x, scope) => coercion('color', e.slice(1).map((a) => parse(a, 'value', scope))),
  'to-number': (e, _x, scope) => coercion('number', e.slice(1).map((a) => parse(a, 'value', scope))),
  'to-string': (e, _x, scope) => { nargs(e, 1); return coercion('string', [parse(e[1], 'value', scope)]); },
  'to-rgba': (e, _x, scope) => {
    nargs(e, 1);
    const c = parse(e[1], 'color', scope);
    return node('array', (ctx) => { const v = c.ev(ctx); return [v.r * 255, v.g * 255, v.b * 255, v.a]; }, [c], { item: 'number' });
  },
  rgb: (e, _x, scope) => { nargs(e, 3); return rgbaNode(e, scope); },
  rgba: (e, _x, scope) => { nargs(e, 4); return rgbaNode(e, scope); },

  '==': comparison('==', (a, b) => a === b),
  '!=': comparison('!=', (a, b) => a !== b),
  '<': comparison('<', (a, b) => a < b),
  '<=': comparison('<=', (a, b) => a <= b),
  '>': comparison('>', (a, b) => a > b),
  '>=': comparison('>=', (a, b) => a >= b),
  '!': (e, _x, scope) => { nargs(e, 1); const a = parse(e[1], 'boolean', scope); return node('boolean', (ctx) => !a.ev(ctx), [a]); },
  all: (e, _x, scope) => {
    const args = e.slice(1).map((a) => parse(a, 'boolean', scope));
    return node('boolean', (ctx) => { for (const a of args) if (!a.ev(ctx)) return false; return true; }, args);
  },
  any: (e, _x, scope) => {
    const args = e.slice(1).map((a) => parse(a, 'boolean', scope));
    return node('boolean', (ctx) => { for (const a of args) if (a.ev(ctx)) return true; return false; }, args);
  },

  case: (e, expected, scope) => {
    if (e.length < 4 || e.length % 2) fail('"case" expects condition/output pairs and a fallback.');
    let out = outputTypeOf(expected);
    const branches = [];
    for (let i = 1; i < e.length - 1; i += 2) {
      const test = parse(e[i], 'boolean', scope);
      const res = parse(e[i + 1], out, scope);
      out ||= res.type;
      branches.push([test, res]);
    }
    const other = parse(e[e.length - 1], out, scope);
    return node(out, (ctx) => {
      for (const [test, res] of branches) if (test.ev(ctx)) return res.ev(ctx);
      return other.ev(ctx);
    }, [...branches.flat(), other]);
  },
  match: (e, expected, scope) => {
    if (e.length < 5 || e.length % 2 !== 1) fail('"match" expects label/output pairs and a fallback.');
    let out = outputTypeOf(expected);
    let inputType;
    const cases = new Map();
    const outputs = [];
    for (let i = 2; i < e.length - 1; i += 2) {
      for (const label of Array.isArray(e[i]) ? e[i] : [e[i]]) {
        if (typeof label !== 'number' && typeof label !== 'string') fail('Branch labels must be numbers or strings.');
        if (typeof label === 'number' && !Number.isSafeInteger(label)) fail('Numeric branch labels must be integers.');
        inputType ||= typeof label;
        if (typeof label !== inputType) fail('Branch labels must all have the same type.');
        if (cases.has(label)) fail('Branch labels must be unique.');
        cases.set(label, outputs.length);
      }
      const res = parse(e[i + 1], out, scope);
      out ||= res.type;
      outputs.push(res);
    }
    const input = parse(e[1], 'value', scope);
    const other = parse(e[e.length - 1], out, scope);
    if (input.type !== 'value' && input.type !== inputType) fail(`Expected ${inputType} input for "match".`);
    return node(out, (ctx) => {
      const v = input.ev(ctx);
      const i = typeof v === inputType ? cases.get(v) : undefined;
      return (i === undefined ? other : outputs[i]).ev(ctx);
    }, [input, ...outputs, other]);
  },
  coalesce: (e, expected, scope) => {
    if (e.length < 2) fail('"coalesce" expects at least one argument.');
    let out = outputTypeOf(expected);
    const args = [];
    for (const a of e.slice(1)) {
      const n = parse(a, out, scope, 'omit');
      out ||= n.type;
      args.push(n);
    }
    // An argument that still needs a type check moves the check outside, so a
    // null result falls through to the next argument instead of erroring.
    const needsAnnotation = expected && args.some((a) => !isSubtype(expected, a.type));
    return node(needsAnnotation ? 'value' : out, (ctx) => {
      let v = null;
      for (const a of args) { v = a.ev(ctx); if (v !== null && v !== undefined) return v; }
      return null;
    }, args);
  },

  let: (e, expected, scope) => {
    if (e.length < 4 || e.length % 2) fail('"let" expects name/value pairs and a result.');
    const inner = new Map(scope);
    const kids = [];
    for (let i = 1; i < e.length - 1; i += 2) {
      if (typeof e[i] !== 'string' || /[^a-zA-Z0-9_]/.test(e[i])) fail('Variable names must contain only alphanumeric characters or "_".');
      const b = parse(e[i + 1], undefined, scope);
      inner.set(e[i], b);
      kids.push(b);
    }
    const res = parse(e[e.length - 1], expected, inner);
    return node(res.type, res.ev, [...kids, res], { item: res.item });
  },
  var: (e, _x, scope) => {
    nargs(e, 1);
    const b = scope.get(e[1]);
    if (!b) fail(`Unknown variable "${e[1]}".`);
    return node(b.type, b.ev, [b], { item: b.item });
  },
  at: (e, expected, scope) => {
    nargs(e, 2);
    const idx = parse(e[1], 'number', scope);
    let arr = parse(e[2], 'value', scope);
    if (arr.type === 'value') arr = assertion('array', [arr], ['number', 'string', 'boolean'].includes(expected) ? expected : undefined);
    else if (arr.type !== 'array') fail(`"at" expects an array, found ${arr.type}.`);
    return node(arr.item || 'value', (ctx) => {
      const i = idx.ev(ctx);
      const a = arr.ev(ctx);
      if (i < 0) fail(`Array index out of bounds: ${i} < 0.`);
      if (i >= a.length) fail(`Array index out of bounds: ${i} > ${a.length - 1}.`);
      if (i !== Math.floor(i)) fail(`Array index must be an integer, but found ${i} instead.`);
      return a[i];
    }, [idx, arr]);
  },

  '+': arith((v) => v.reduce((s, x) => s + x, 0), 0, Infinity),
  '*': arith((v) => v.reduce((s, x) => s * x, 1), 0, Infinity),
  '-': arith((v) => (v.length === 1 ? -v[0] : v[0] - v[1]), 1, 2),
  '/': arith((v) => v[0] / v[1], 2),
  '%': arith((v) => v[0] % v[1], 2),
  '^': arith((v) => Math.pow(v[0], v[1]), 2),
  min: arith((v) => Math.min(...v), 0, Infinity),
  max: arith((v) => Math.max(...v), 0, Infinity),

  interpolate: (e, expected, scope) => {
    if (e.length < 5 || e.length % 2 === 0) fail('"interpolate" expects an interpolation type, an input and stop pairs.');
    const kind = e[1];
    let base;
    if (Array.isArray(kind) && kind[0] === 'linear') base = 1;
    else if (Array.isArray(kind) && kind[0] === 'exponential' && typeof kind[1] === 'number') base = kind[1];
    else fail(`Unsupported interpolation type ${JSON.stringify(kind)}.`);
    const input = parse(e[2], 'number', scope);
    const { labels, outputs, out } = parseStops(pairsOf(e.slice(3)), expected, scope);
    if (out !== 'number' && out !== 'color' && out !== 'array') fail(`Type ${out} is not interpolatable.`);
    return node(out, (ctx) => {
      const v = input.ev(ctx);
      const i = stopIndex(labels, v);
      if (i === labels.length - 1 || v <= labels[i]) return outputs[i].ev(ctx);
      const lo = labels[i];
      const d = labels[i + 1] - lo;
      const t = d === 0 ? 0 : base === 1 ? (v - lo) / d : (Math.pow(base, v - lo) - 1) / (Math.pow(base, d) - 1);
      const a = outputs[i].ev(ctx);
      const b = outputs[i + 1].ev(ctx);
      return out === 'number' ? lerp(a, b, t) : out === 'color' ? lerpColor(a, b, t) : lerpArray(a, b, t);
    }, [input, ...outputs], { item: outputs[0].item });
  },
  step: (e, expected, scope) => {
    if (e.length < 5 || e.length % 2 === 0) fail('"step" expects an input, a first output and stop pairs.');
    const input = parse(e[1], 'number', scope);
    const { labels, outputs, out } = parseStops([[-Infinity, e[2]], ...pairsOf(e.slice(3))], expected, scope);
    return node(out, (ctx) => outputs[stopIndex(labels, input.ev(ctx))].ev(ctx), [input, ...outputs], { item: outputs[0].item });
  },
};

function rgbaNode(e, scope) {
  const args = e.slice(1).map((a) => parse(a, 'number', scope));
  return node('color', (ctx) => {
    const [r, g, b, a] = args.map((x) => x.ev(ctx));
    const err = rgbaError(r, g, b, a);
    if (err) fail(err);
    return makeColor(r / 255, g / 255, b / 255, a === undefined ? 1 : a);
  }, args);
}

const isExpression = (v) => Array.isArray(v) && v.length > 0 && typeof v[0] === 'string' && v[0] in OPS;

// Compiles a style value. `type` is the property's expected type ('color' |
// 'number' | 'string' | 'boolean' | 'array' | 'enum' | 'formatted'); a runtime
// error, null or NaN result evaluates to `fallback`, and so does a value
// outside `values` (an enum's allowed strings).
export function compile(expr, type, fallback = null, values) {
  const expected = type === 'enum' ? 'string' : type;
  if (!isExpression(expr)) {
    let v = expr === undefined ? null : expr;
    if (expected === 'color' && typeof v === 'string') {
      v = parseColor(v);
      if (!v) throw new Error(`Invalid color ${JSON.stringify(expr)}.`);
    }
    if (values && v !== null && !values.includes(v)) throw new Error(`Expected one of ${values.join(', ')}, found ${JSON.stringify(v)}.`);
    const value = v === null || Number.isNaN(v) ? fallback : v;
    return { evaluate: () => value, zoomDependent: false, featureDependent: false, stateDependent: false, constant: true };
  }
  let root;
  try {
    root = parse(expr, expected, new Map(), expected === 'string' ? 'coerce' : undefined);
  } catch (err) {
    throw new Error(`Invalid expression ${JSON.stringify(expr)}: ${err.message}`);
  }
  const ev = root.ev;
  const evaluate = (ctx) => {
    try {
      const v = ev(ctx);
      if (v === null || v === undefined || Number.isNaN(v)) return fallback;
      if (values && !values.includes(v)) return fallback;
      return v;
    } catch {
      return fallback;
    }
  };
  const constant = !root.z && !root.f;
  if (constant) {
    const value = evaluate(EMPTY_CTX);
    return { evaluate: () => value, zoomDependent: false, featureDependent: false, stateDependent: false, constant };
  }
  return { evaluate, zoomDependent: root.z, featureDependent: root.f, stateDependent: root.s, constant };
}

export function featureKey(feature, promoteId) {
  if (promoteId) return feature.properties ? feature.properties[promoteId] : undefined;
  return feature.id;
}

// --- Layer properties ---

// [type, default, transition]: transition true interpolates, 'hold' keeps the
// old value until the transition ends (MapLibre cross-fades dash arrays rather
// than interpolating them), false applies changes at once. Enums carry their values.
const P = (type, dflt, transition = true, values) => ({ type, dflt, transition, values });
const layer = (paint, layout) => ({ paint, layout: { visibility: P('enum', 'visible', false, ['visible', 'none']), ...layout } });
const ANCHORS = ['center', 'left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];

const SPECS = {
  background: layer({ 'background-color': P('color', '#000000'), 'background-opacity': P('number', 1) }),
  raster: layer({ 'raster-opacity': P('number', 1), 'raster-fade-duration': P('number', 300, false) }),
  fill: layer({
    'fill-color': P('color', '#000000'), 'fill-opacity': P('number', 1),
    'fill-antialias': P('boolean', true, false), 'fill-layer-opacity': P('number', 1),
  }),
  line: layer({
    'line-color': P('color', '#000000'), 'line-opacity': P('number', 1), 'line-width': P('number', 1),
    'line-blur': P('number', 0), 'line-dasharray': P('array', undefined, 'hold'),
  }, {
    'line-cap': P('enum', 'butt', false, ['butt', 'round', 'square']),
    'line-join': P('enum', 'miter', false, ['bevel', 'round', 'miter']),
  }),
  circle: layer({
    'circle-color': P('color', '#000000'), 'circle-radius': P('number', 5), 'circle-blur': P('number', 0),
    'circle-opacity': P('number', 1), 'circle-pitch-alignment': P('enum', 'viewport', false, ['map', 'viewport']),
  }),
  'fill-extrusion': layer({
    'fill-extrusion-color': P('color', '#000000'), 'fill-extrusion-opacity': P('number', 1),
    'fill-extrusion-height': P('number', 0), 'fill-extrusion-base': P('number', 0),
    'fill-extrusion-vertical-gradient': P('boolean', true, false),
  }),
  symbol: layer({
    'text-color': P('color', '#000000'), 'text-opacity': P('number', 1), 'text-halo-color': P('color', 'rgba(0, 0, 0, 0)'),
    'text-halo-width': P('number', 0), 'text-halo-blur': P('number', 0),
  }, {
    'text-size': P('number', 16, false), 'text-field': P('formatted', '', false),
    'text-font': P('array', ['Open Sans Regular', 'Arial Unicode MS Regular'], false),
    'text-max-width': P('number', 10, false), 'text-padding': P('number', 2, false),
    'text-anchor': P('enum', 'center', false, ANCHORS), 'text-offset': P('array', [0, 0], false),
    'symbol-sort-key': P('number', undefined, false),
  }),
};
for (const spec of Object.values(SPECS)) {
  for (const p of [...Object.values(spec.paint), ...Object.values(spec.layout)]) {
    p.fallback = compile(p.dflt, p.type, null, p.values).evaluate();
  }
}

const DEFAULT_TRANSITION = { duration: 300, delay: 0 };
const TRANSITION_SUFFIX = '-transition';

// MapLibre's property transition easing (cubic ease-in-out).
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => deepEqual(a[k], b[k]));
}

function blend(spec, a, b, t) {
  if (spec.transition !== true) return a;
  if (spec.type === 'number') return lerp(a, b, t);
  if (spec.type === 'color') return lerpColor(a, b, t);
  if (spec.type === 'array') return Array.isArray(a) && Array.isArray(b) && a.length === b.length ? lerpArray(a, b, t) : b;
  return a;
}

// A transition record: the value it moves to, the record it moves from (null
// once finished), and its timing. Interrupting a transition chains records, so
// the interrupted one keeps running underneath, as in MapLibre.
const record = (v, prior = null, begin = 0, end = 0) => ({ v, prior, begin, end });

function settle(rec, now) {
  // A data-driven target snaps: MapLibre does not transition to per-feature values.
  if (rec.prior && (now > rec.end || rec.v.featureDependent)) rec.prior = null;
  return rec.prior;
}

function isDataDriven(rec, now) {
  return rec.v.featureDependent || (!!settle(rec, now) && isDataDriven(rec.prior, now));
}

function chainFlag(rec, key, now) {
  if (rec.v[key]) return true;
  return !!settle(rec, now) && chainFlag(rec.prior, key, now);
}

function evalRecord(spec, rec, ctx, now) {
  const prior = settle(rec, now);
  if (!prior) return rec.v.evaluate(ctx);
  // Before the delay ends, and while the old value is per-feature (which can
  // not be blended with one value), the old value shows unchanged.
  if (now < rec.begin || isDataDriven(prior, now)) return evalRecord(spec, prior, ctx, now);
  const t = rec.end > rec.begin ? ease((now - rec.begin) / (rec.end - rec.begin)) : 1;
  return blend(spec, evalRecord(spec, prior, ctx, now), rec.v.evaluate(ctx), t);
}

export class LayerProps {
  constructor(type, paint = {}, layout = {}, now = performance.now()) {
    this.type = type;
    this._spec = SPECS[type];
    if (!this._spec) throw new Error(`Unsupported layer type "${type}".`);
    this._paint = {};
    this._layout = {};
    for (const [name, value] of Object.entries(paint)) {
      if (name.endsWith(TRANSITION_SUFFIX)) this.setPaint(name, value, now);
      else this._set(this._entry('paint', name), value);
    }
    for (const [name, value] of Object.entries(layout)) this.setLayout(name, value);
  }

  _entry(kind, name) {
    const store = kind === 'paint' ? this._paint : this._layout;
    let e = store[name];
    if (!e) {
      const spec = this._spec[kind][name];
      if (!spec) throw new Error(`Unknown ${this.type} ${kind} property "${name}".`);
      e = store[name] = { spec, raw: undefined, transition: undefined, rec: null, cacheZoom: NaN, cacheValue: undefined };
      this._set(e, undefined);
    }
    return e;
  }

  _find(name) {
    return this._paint[name] || this._layout[name] ||
      this._entry(name in this._spec.paint ? 'paint' : 'layout', name);
  }

  _set(e, value, rec) {
    const { spec } = e;
    e.rec = rec || record(compile(value ?? spec.dflt, spec.type, spec.fallback, spec.values));
    e.raw = value;
    e.cacheZoom = NaN;
  }

  setPaint(name, value, now = performance.now()) {
    if (value === null) value = undefined;
    if (name.endsWith(TRANSITION_SUFFIX)) {
      this._entry('paint', name.slice(0, -TRANSITION_SUFFIX.length)).transition = value || undefined;
      return;
    }
    const e = this._entry('paint', name);
    if (deepEqual(e.raw, value)) return;
    const { spec } = e;
    const v = compile(value ?? spec.dflt, spec.type, spec.fallback, spec.values);
    const t = { ...DEFAULT_TRANSITION, ...e.transition };
    const begin = now + (t.delay || 0);
    const end = begin + (t.duration || 0);
    const keep = spec.transition && (t.delay || t.duration);
    this._set(e, value, record(v, keep ? e.rec : null, begin, end));
  }

  setLayout(name, value) {
    if (value === null) value = undefined;
    const e = this._entry('layout', name);
    if (!deepEqual(e.raw, value)) this._set(e, value);
  }

  paint(name, ctx, now = performance.now()) {
    const e = this._paint[name] || this._entry('paint', name);
    if (settle(e.rec, now)) return evalRecord(e.spec, e.rec, ctx, now);
    return this._cached(e, ctx);
  }

  layout(name, ctx) {
    return this._cached(this._layout[name] || this._entry('layout', name), ctx);
  }

  _cached(e, ctx) {
    const v = e.rec.v;
    if (v.constant || v.featureDependent) return v.evaluate(ctx);
    if (e.cacheZoom !== ctx.zoom) {
      e.cacheZoom = ctx.zoom;
      e.cacheValue = v.evaluate(ctx);
    }
    return e.cacheValue;
  }

  isFeatureDependent(name, now = performance.now()) {
    return chainFlag(this._find(name).rec, 'featureDependent', now);
  }

  isZoomDependent(name, now = performance.now()) {
    return chainFlag(this._find(name).rec, 'zoomDependent', now);
  }

  usesState(name, now = performance.now()) {
    return chainFlag(this._find(name).rec, 'stateDependent', now);
  }

  isTransitioning(now = performance.now()) {
    for (const name in this._paint) if (settle(this._paint[name].rec, now)) return true;
    return false;
  }
}
