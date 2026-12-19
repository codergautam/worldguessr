// lib/globe/style.js: colour parsing, the MapLibre expression subset the quiz
// kit uses, and layer paint/layout properties with MapLibre's transition rules.
// Runs under `node --test` and under the repo's vitest suite.
import assert from 'node:assert/strict';
import { parseColor, compile, LayerProps, featureKey } from '../lib/globe/style.js';

const { describe, it } = process.env.VITEST ? await import('vitest') : await import('node:test');

const near = (actual, expected, eps = 1e-6) => {
  const got = Array.isArray(actual) ? actual : [actual.r, actual.g, actual.b, actual.a];
  assert.equal(got.length, expected.length, `length of ${JSON.stringify(got)}`);
  got.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) <= eps, `${JSON.stringify(got)} vs ${JSON.stringify(expected)}`));
};
const rgb255 = (r, g, b, a = 1) => [r / 255, g / 255, b / 255, a];
const ev = (expr, ctx = {}, type, fallback) => compile(expr, type, fallback).evaluate({ zoom: 0, ...ctx });

describe('parseColor', () => {
  it('parses hex forms', () => {
    near(parseColor('#fff'), [1, 1, 1, 1]);
    near(parseColor('#F008'), [1, 0, 0, 0x88 / 255]);
    near(parseColor('#0b2231'), rgb255(11, 34, 49));
    near(parseColor('#ff000080'), [1, 0, 0, 128 / 255]);
    for (const bad of ['#ff', '#12345', '#1234567', '#ggg', '#']) assert.equal(parseColor(bad), null, bad);
  });

  it('parses rgb() and rgba() in comma and space syntax', () => {
    near(parseColor('rgba(2, 8, 5, 0.95)'), rgb255(2, 8, 5, 0.95));
    near(parseColor('rgb(1,2,3)'), rgb255(1, 2, 3));
    near(parseColor('rgba(1,2,3)'), rgb255(1, 2, 3));
    near(parseColor('rgb(1 2 3)'), rgb255(1, 2, 3));
    near(parseColor('rgb(1 2 3 / 50%)'), rgb255(1, 2, 3, 0.5));
    near(parseColor('rgb( 1 , 2 , 3 , 25% )'), rgb255(1, 2, 3, 0.25));
    near(parseColor('rgb(10%, 20%, 100%)'), [0.1, 0.2, 1, 1]);
    near(parseColor('RGB(300, -5, 1e2, 2)'), [1, 0, 100 / 255, 1]);
    for (const bad of ['rgb(1,2)', 'rgb(1, 2 3)', 'rgb(1 2 3, 0.5)', 'rgba(1,2,3/0.5)', 'rgb(1,2,3,)', 'rgb(10%,2,3)', 'rgb(1 2 3 4)', 'rgb(1.2.3,2,3)', 'rgb()']) {
      assert.equal(parseColor(bad), null, bad);
    }
  });

  it('parses hsl() and hsla()', () => {
    near(parseColor('hsl(120, 100%, 50%)'), [0, 1, 0, 1]);
    near(parseColor('hsla(240deg, 100%, 50%, 0.3)'), [0, 0, 1, 0.3]);
    near(parseColor('hsl(0 0% 50% / 20%)'), [0.5, 0.5, 0.5, 0.2]);
    near(parseColor('hsl(-240, 100%, 50%)'), [0, 1, 0, 1]);
    assert.equal(parseColor('hsl(120, 50, 50%)'), null);
    assert.equal(parseColor('hsl(120%, 50%, 50%)'), null);
  });

  it('parses keywords, caches results and rejects non-strings', () => {
    near(parseColor('transparent'), [0, 0, 0, 0]);
    near(parseColor(' Red '), [1, 0, 0, 1]);
    near(parseColor('rebeccapurple'), rgb255(102, 51, 153));
    near(parseColor('lightgoldenrodyellow'), rgb255(250, 250, 210));
    assert.equal(parseColor('notacolor'), null);
    assert.equal(parseColor(42), null);
    assert.equal(parseColor(null), null);
    const c = parseColor('#3d7a4e');
    assert.equal(parseColor('#3d7a4e'), c);
    assert.ok(Object.isFrozen(c));
    assert.deepEqual(Object.keys(c), ['r', 'g', 'b', 'a']);
  });
});

describe('compile: literals', () => {
  it('compiles plain values to constants', () => {
    for (const [value, type] of [[2.4, 'number'], ['round', 'enum'], [true, 'boolean'], [[2, 1.6], 'array'], [[0, 0.35], 'array'], [['Noto Sans Bold'], 'array']]) {
      const c = compile(value, type);
      assert.equal(c.constant, true);
      assert.equal(c.zoomDependent || c.featureDependent || c.stateDependent, false);
      assert.deepEqual(c.evaluate({ zoom: 3 }), value);
    }
  });

  it('parses colour strings when the expected type is color', () => {
    near(compile('#ffffff', 'color').evaluate({}), [1, 1, 1, 1]);
    assert.equal(compile('#ffffff').evaluate({}), '#ffffff');
    assert.throws(() => compile('nope', 'color'));
    near(compile(['literal', [1, 2]]).evaluate({}), [1, 2]);
  });

  it('falls back on null results and rejects unknown operators inside expressions', () => {
    assert.equal(ev(['get', 'missing'], {}, 'number', 7), 7);
    assert.throws(() => compile(['case', ['nope'], 1, 2], 'number'));
  });
});

describe('compile: operators', () => {
  const props = { a: 3, b: 4, s: 'city', t: true, arr: [5, 6, 7], n: null, num: '12' };
  const at = (expr, type, extra) => ev(expr, { properties: props, ...extra }, type);

  it('reads the feature: get, has, id, feature-state, zoom', () => {
    assert.equal(at(['get', 'a']), 3);
    assert.equal(at(['get', 'zzz']), null);
    assert.equal(at(['case', ['has', 'n'], 1, 0], 'number'), 1);
    assert.equal(at(['case', ['has', 'zzz'], 1, 0], 'number'), 0);
    assert.equal(at(['id'], undefined, { id: 'FR' }), 'FR');
    assert.equal(at(['feature-state', 'hover'], undefined, { state: { hover: true } }), true);
    assert.equal(at(['feature-state', 'hover']), null);
    assert.equal(at(['zoom'], 'number', { zoom: 4.5 }), 4.5);
    const c = compile(['feature-state', 'x']);
    assert.deepEqual([c.featureDependent, c.stateDependent, c.zoomDependent], [true, true, false]);
  });

  it('compares with strict types', () => {
    assert.equal(at(['==', ['get', 'a'], 3], 'boolean'), true);
    assert.equal(at(['==', ['get', 'num'], 12], 'boolean'), false);
    assert.equal(at(['!=', ['get', 't'], true], 'boolean'), false);
    assert.equal(at(['<', ['get', 'a'], ['get', 'b']], 'boolean'), true);
    assert.equal(at(['<=', ['get', 'a'], 3], 'boolean'), true);
    assert.equal(at(['>', 'b', ['get', 's']], 'boolean'), false);
    assert.equal(at(['>=', ['get', 's'], 'city'], 'boolean'), true);
    // An ordered comparison against a missing value is a runtime error: the fallback.
    assert.equal(compile(['<=', ['get', 'zzz'], 2], 'boolean', false).evaluate({ properties: props }), false);
    assert.equal(compile(['<', ['get', 'a'], ['get', 'zzz']], 'boolean', 'err').evaluate({ properties: props }), 'err');
    assert.throws(() => compile(['==', 1, 'a']));
  });

  it('combines booleans: !, all, any', () => {
    assert.equal(at(['!', ['get', 't']], 'boolean'), false);
    assert.equal(at(['all', ['get', 't'], ['==', ['get', 'a'], 3]], 'boolean'), true);
    assert.equal(at(['all'], 'boolean'), true);
    assert.equal(at(['any', false, ['==', ['get', 'a'], 4]], 'boolean'), false);
    assert.equal(at(['any', ['==', ['get', 'a'], 4], ['get', 't']], 'boolean'), true);
  });

  it('branches: case, match, coalesce', () => {
    assert.equal(at(['case', ['==', ['get', 'a'], 1], 'one', ['==', ['get', 'a'], 3], 'three', 'other']), 'three');
    assert.equal(at(['match', ['get', 's'], 'village', 11, 'town', 13, 17], 'number'), 17);
    assert.equal(at(['match', ['get', 'a'], [1, 3], 12, 10], 'number'), 12);
    assert.equal(at(['match', ['get', 'num'], 12, 1, 0], 'number'), 0);
    assert.equal(at(['coalesce', ['get', 'zzz'], ['get', 'n'], ['get', 'b']]), 4);
    assert.equal(at(['coalesce', ['get', 'zzz'], ['get', 'n']]), null);
  });

  it('asserts and converts: boolean, number, string, to-number, to-string, to-color, to-rgba', () => {
    assert.equal(at(['boolean', ['get', 's'], false], 'boolean'), false);
    assert.equal(at(['number', ['get', 's'], ['get', 'a']], 'number'), 3);
    assert.equal(compile(['number', ['get', 's']], 'number', -1).evaluate({ properties: props }), -1);
    assert.equal(at(['string', ['get', 'a'], 'none'], 'string'), 'none');
    assert.equal(at(['to-number', ['get', 'num']], 'number'), 12);
    assert.equal(at(['to-number', ['get', 'n']], 'number'), 0);
    assert.equal(at(['to-number', ['get', 's'], 9], 'number'), 9);
    assert.equal(at(['to-string', ['get', 'a']], 'string'), '3');
    assert.equal(at(['to-string', ['get', 'arr']], 'string'), '[5,6,7]');
    assert.equal(at(['to-string', ['rgba', 10, 20, 30, 0.5]], 'string'), 'rgba(10,20,30,0.5)');
    near(at(['to-color', ['get', 's'], '#00f'], 'color'), [0, 0, 1, 1]);
    // MapLibre reads an array's channels as already multiplied by alpha.
    near(at(['to-color', ['literal', [100, 50, 0, 0.5]]], 'color'), [200 / 255, 100 / 255, 0, 0.5]);
    near(at(['to-rgba', 'rgba(255, 0, 51, 0.5)']), [255, 0, 51, 0.5]);
    near(at(['to-rgba', 'rgba(255, 0, 51, 0)']), [255, 0, 51, 0]);
  });

  it('builds colours: rgb, rgba', () => {
    near(at(['rgb', 255, ['get', 'a'], 0], 'color'), rgb255(255, 3, 0));
    near(at(['rgba', 0, 0, 255, 0.25], 'color'), [0, 0, 1, 0.25]);
    assert.equal(compile(['rgba', 0, 0, 0, ['get', 'b']], 'color', 'fallback').evaluate({ properties: props }), 'fallback');
    assert.throws(() => compile(['rgb', 300, 0, 0], 'color'));
  });

  it('binds and indexes: let, var, at, literal', () => {
    assert.equal(at(['let', 'x', ['get', 'a'], ['*', ['var', 'x'], ['var', 'x']]], 'number'), 9);
    assert.equal(at(['at', 1, ['literal', [5, 6, 7]]], 'number'), 6);
    assert.equal(at(['at', 2, ['get', 'arr']], 'number'), 7);
    assert.equal(compile(['at', 3, ['get', 'arr']], 'number', -1).evaluate({ properties: props }), -1);
    assert.equal(compile(['at', 1.5, ['get', 'arr']], 'number', -1).evaluate({ properties: props }), -1);
  });

  it('does arithmetic: + - * / % ^ min max', () => {
    assert.equal(at(['+', ['get', 'a'], 1, 2], 'number'), 6);
    assert.equal(at(['-', ['get', 'a'], 1], 'number'), 2);
    assert.equal(at(['-', ['get', 'a']], 'number'), -3);
    assert.equal(at(['*', 2, ['get', 'b']], 'number'), 8);
    assert.equal(at(['/', ['get', 'a'], ['get', 'b']], 'number'), 0.75);
    assert.equal(at(['%', ['get', 'b'], 3], 'number'), 1);
    assert.equal(at(['^', ['get', 'a'], 2], 'number'), 9);
    assert.equal(at(['min', 1, ['get', 'a'], -2], 'number'), -2);
    assert.equal(at(['max', ['get', 'a'], ['get', 'b']], 'number'), 4);
    assert.equal(compile(['+', ['get', 'n'], 1], 'number', 'err').evaluate({ properties: props }), 'err');
    assert.equal(compile(['+', 1, 2], 'number').constant, true);
  });

  it('interpolates linearly and exponentially, over numbers, colours and arrays', () => {
    const lin = ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 30];
    assert.equal(at(lin, 'number', { zoom: 0 }), 10);
    assert.equal(at(lin, 'number', { zoom: 3 }), 15);
    assert.equal(at(lin, 'number', { zoom: 9 }), 30);
    const exp = ['interpolate', ['exponential', 2], ['get', 'a'], 0, 0, 4, 15];
    assert.equal(at(exp, 'number'), 7);
    // Unpremultiplied blend: alpha 0 keeps its own rgb.
    near(at(['interpolate', ['linear'], ['zoom'], 0, 'rgba(255, 0, 0, 0)', 10, '#0000ff'], 'color', { zoom: 5 }), [0.5, 0, 0.5, 0.5]);
    near(at(['interpolate', ['linear'], ['zoom'], 0, ['literal', [0, 0]], 10, ['literal', [2, 4]]], 'array', { zoom: 5 }), [1, 2]);
    assert.throws(() => compile(['interpolate', ['linear'], ['zoom'], 5, 1, 2, 3], 'number'));
  });

  it('steps', () => {
    const step = ['step', ['zoom'], 1, 3, 2, 6, 3];
    assert.deepEqual([0, 3, 4, 6, 20].map((zoom) => at(step, 'number', { zoom })), [1, 2, 2, 3, 3]);
    assert.equal(compile(step).zoomDependent, true);
  });
});

describe('compile: the quiz kit expressions', () => {
  const PALETTE = {
    sea: '#0b2231', land: '#2c5638', 'land-muted': '#244237', hover: '#3d7a4e', picked: '#3a8fd6',
    'done-first': '#3f9f62', 'done-few': '#b8952f', 'done-missed': '#b23a49',
  };
  const SAT = {
    sea: 'rgba(25, 95, 121, 0.75)', land: 'rgba(0,0,0,0)', 'land-muted': 'rgba(9,17,29,0.46)', hover: 'rgba(255,255,255,0.16)',
    picked: 'rgba(56,189,248,0.42)', 'done-first': 'rgba(52,211,153,0.45)', 'done-few': 'rgba(251,191,36,0.45)', 'done-missed': 'rgba(244,63,94,0.45)',
  };
  const landExpr = (p) => [
    'case',
    ['==', ['get', 'sea'], true],
    p.sea,
    ['boolean', ['feature-state', 'picked'], false],
    p.picked,
    ['==', ['feature-state', 'done'], 'first'],
    p['done-first'],
    ['==', ['feature-state', 'done'], 'few'],
    p['done-few'],
    ['==', ['feature-state', 'done'], 'missed'],
    p['done-missed'],
    ['boolean', ['feature-state', 'muted'], false],
    p['land-muted'],
    ['boolean', ['feature-state', 'hover'], false],
    ['interpolate', ['linear'], ['number', ['feature-state', 'flare'], 0], 0, ['to-color', p.hover], 1, ['to-color', p.land]],
    p.land,
  ];

  it('landExpr picks the right wash for each state', () => {
    for (const p of [PALETTE, SAT]) {
      const c = compile(landExpr(p), 'color');
      assert.deepEqual([c.featureDependent, c.stateDependent, c.zoomDependent], [true, true, false]);
      const color = (properties, state) => c.evaluate({ zoom: 3, properties, state });
      assert.equal(color({ sea: true }, { picked: true }), parseColor(p.sea));
      assert.equal(color({}, { picked: true }), parseColor(p.picked));
      assert.equal(color({}, { picked: 'yes' }), parseColor(p.land));
      assert.equal(color({}, { done: 'few' }), parseColor(p['done-few']));
      assert.equal(color({}, { done: 'missed', muted: true }), parseColor(p['done-missed']));
      assert.equal(color({}, { muted: true }), parseColor(p['land-muted']));
      assert.equal(color({}, undefined), parseColor(p.land));
      near(color({}, { hover: true }), Object.values(parseColor(p.hover)));
      // ["number", flare, 0] passes over a non-number flare to its 0.
      near(color({}, { hover: true, flare: '0.5' }), Object.values(parseColor(p.hover)));
    }
    near(compile(landExpr(SAT), 'color').evaluate({ properties: {}, state: { hover: true, flare: 0.25 } }), [0.75, 0.75, 0.75, 0.12]);
  });

  it('quiz-flare scales the flare colour alpha from feature state', () => {
    const flare = ['let', 'c', ['to-rgba', ['to-color', ['coalesce', ['feature-state', 'flareColor'], 'rgba(0,0,0,0)']]], ['rgba', ['at', 0, ['var', 'c']], ['at', 1, ['var', 'c']], ['at', 2, ['var', 'c']], ['*', ['at', 3, ['var', 'c']], ['coalesce', ['feature-state', 'flareScale'], 1]]]];
    const c = compile(flare, 'color', parseColor('#000000'));
    assert.equal(c.stateDependent, true);
    const at = (state) => c.evaluate({ zoom: 2, properties: {}, state });
    near(at(undefined), [0, 0, 0, 0]);
    near(at({ flareColor: '#eafff0', flareScale: 0.5 }), rgb255(0xea, 0xff, 0xf0, 0.5));
    near(at({ flareColor: 'rgba(10, 20, 30, 0.4)' }), rgb255(10, 20, 30, 0.4));
    near(at({ flareColor: '#fff', flareScale: 3 }), [0, 0, 0, 1]);
    near(at({ flareColor: 'bad' }), [0, 0, 0, 1]);
  });

  it('borders: line-opacity from feature state and line-width by zoom', () => {
    const opacity = compile(['case', ['boolean', ['feature-state', 'muted'], false], 0.46, 1], 'number', 1);
    assert.equal(opacity.evaluate({ state: { muted: true } }), 0.46);
    assert.equal(opacity.evaluate({ state: { muted: 'x' } }), 1);
    assert.equal(opacity.evaluate({}), 1);
    const width = compile(['interpolate', ['linear'], ['zoom'], 2, 1.3, 6, 2.6], 'number', 1);
    assert.deepEqual([width.zoomDependent, width.featureDependent], [true, false]);
    assert.equal(width.evaluate({ zoom: 1 }), 1.3);
    near([width.evaluate({ zoom: 4 })], [1.95]);
    assert.equal(width.evaluate({ zoom: 7 }), 2.6);
    assert.equal(compile(['interpolate', ['linear'], ['zoom'], 1, 0.4, 5, 1.1], 'number').evaluate({ zoom: 3 }), 0.75);
  });

  it('names: text-size, symbol-sort-key and text-field', () => {
    const size = compile(['interpolate', ['linear'], ['zoom'], 1, ['match', ['get', 'rank'], [1, 2], 12, 10], 4, ['match', ['get', 'rank'], [1, 2], 16, 13], 6, 15], 'number', 16);
    assert.deepEqual([size.zoomDependent, size.featureDependent], [true, true]);
    assert.equal(size.evaluate({ zoom: 0, properties: { rank: 2 } }), 12);
    assert.equal(size.evaluate({ zoom: 2.5, properties: { rank: 1 } }), 14);
    assert.equal(size.evaluate({ zoom: 2.5, properties: { rank: 5 } }), 11.5);
    assert.equal(size.evaluate({ zoom: 2.5, properties: { rank: '1' } }), 11.5);
    assert.equal(size.evaluate({ zoom: 8, properties: {} }), 15);
    const citySize = compile(['interpolate', ['linear'], ['zoom'], 2.5, ['case', ['==', ['get', 'capital'], 2], 12.5, 11.5], 6, ['case', ['==', ['get', 'capital'], 2], 16, 14], 9, ['match', ['get', 'class'], 'village', 11, 'town', 13, 17]], 'number', 16);
    assert.equal(citySize.evaluate({ zoom: 7.5, properties: { capital: 2, class: 'town' } }), 14.5);
    const sortKey = compile(['case', ['==', ['get', 'capital'], 2], 0, ['match', ['get', 'class'], 'village', 200, 'town', 100, ['coalesce', ['get', 'rank'], 50]]], 'number');
    assert.deepEqual([{ capital: 2 }, { class: 'town' }, { class: 'city', rank: 3 }, { class: 'city' }].map((properties) => sortKey.evaluate({ properties })), [0, 100, 3, 50]);
    const field = compile(['coalesce', ['get', 'name:de'], ['get', 'name:latin'], ['get', 'name']], 'formatted', '');
    assert.equal(field.evaluate({ properties: { name: 'Wien', 'name:latin': 'Vienna' } }), 'Vienna');
    assert.equal(field.evaluate({ properties: { name: 7 } }), '7');
    assert.equal(field.evaluate({ properties: {} }), '');
  });

  it('filters: cities by class, rank and zoom; borders; beacons', () => {
    const cities = compile(['any',
      ['all', ['==', ['get', 'class'], 'city'], ['any',
        ['==', ['get', 'capital'], 2],
        ['<=', ['get', 'rank'], 2],
        ['all', ['>=', ['zoom'], 5.5], ['<=', ['get', 'rank'], 4]],
        ['all', ['>=', ['zoom'], 6.5], ['<=', ['get', 'rank'], 6]],
        ['>=', ['zoom'], 8],
      ]],
      ['all', ['==', ['get', 'class'], 'town'], ['>=', ['zoom'], 9]],
      ['all', ['==', ['get', 'class'], 'village'], ['>=', ['zoom'], 11]],
    ], 'boolean', false);
    const show = (zoom, properties) => cities.evaluate({ zoom, properties });
    assert.equal(show(3, { class: 'city', capital: 2 }), true);
    assert.equal(show(3, { class: 'city', rank: 2 }), true);
    assert.equal(show(3, { class: 'city', rank: 4 }), false);
    assert.equal(show(5.5, { class: 'city', rank: 4 }), true);
    assert.equal(show(6.5, { class: 'city', rank: 6 }), true);
    assert.equal(show(8, { class: 'city', rank: 9 }), true);
    assert.equal(show(8.9, { class: 'town', rank: 1 }), false);
    assert.equal(show(9, { class: 'town' }), true);
    assert.equal(show(11, { class: 'village' }), true);
    assert.equal(show(10, { class: 'village' }), false);
    // A city with no rank makes ["<=", rank, 2] a runtime error, which fails the
    // whole filter even at zoom 8 (MapLibre evaluates filters the same way).
    assert.equal(show(8, { class: 'city' }), false);

    const notSea = compile(['!=', ['get', 'sea'], true], 'boolean', false);
    assert.deepEqual([{ sea: true }, { sea: 'true' }, {}].map((properties) => notSea.evaluate({ properties })), [false, true, true]);
    const disc = compile(['==', ['get', 'kind'], 'disc'], 'boolean', false);
    assert.deepEqual([{ kind: 'disc' }, { kind: 'column' }, {}].map((properties) => disc.evaluate({ properties })), [true, false, false]);
    const context = compile(['all', ['!=', ['get', 'sea'], true], ['!=', ['get', 'code'], 'US']], 'boolean', false);
    assert.equal(context.evaluate({ properties: { code: 'US' } }), false);
    assert.equal(context.evaluate({ properties: { code: 'CA' } }), true);
  });

  it('micro and beacon colours come from properties', () => {
    const micro = compile(['coalesce', ['get', 'color'], 'rgba(255, 255, 255, 0.45)'], 'color', parseColor('#000'));
    near(micro.evaluate({ properties: {} }), [1, 1, 1, 0.45]);
    near(micro.evaluate({ properties: { color: '#ff0000' } }), [1, 0, 0, 1]);
    near(micro.evaluate({ properties: { color: 'nope' } }), [0, 0, 0, 1]);
    near(compile(['get', 'color'], 'color').evaluate({ properties: { color: 'lime' } }), [0, 1, 0, 1]);
  });
});

describe('featureKey', () => {
  it('uses the promoted property, else the feature id', () => {
    assert.equal(featureKey({ id: 4, properties: { code: 'FR' } }, 'code'), 'FR');
    assert.equal(featureKey({ id: 4, properties: { code: 'FR' } }), 4);
    assert.equal(featureKey({ properties: {} }, 'code'), undefined);
    assert.equal(featureKey({ properties: {} }), undefined);
  });
});

describe('LayerProps', () => {
  const Z = { zoom: 3 };

  it('returns MapLibre defaults', () => {
    const fill = new LayerProps('fill', {}, {}, 0);
    near(fill.paint('fill-color', Z, 0), [0, 0, 0, 1]);
    assert.equal(fill.paint('fill-opacity', Z, 0), 1);
    assert.equal(fill.paint('fill-layer-opacity', Z, 0), 1);
    assert.equal(fill.paint('fill-antialias', Z, 0), true);
    assert.equal(fill.layout('visibility', Z), 'visible');
    const line = new LayerProps('line', {}, {}, 0);
    assert.deepEqual(['line-opacity', 'line-width', 'line-blur', 'line-dasharray'].map((n) => line.paint(n, Z, 0)), [1, 1, 0, null]);
    assert.deepEqual([line.layout('line-cap', Z), line.layout('line-join', Z)], ['butt', 'miter']);
    const circle = new LayerProps('circle', {}, {}, 0);
    assert.deepEqual(['circle-radius', 'circle-blur', 'circle-opacity', 'circle-pitch-alignment'].map((n) => circle.paint(n, Z, 0)), [5, 0, 1, 'viewport']);
    const ext = new LayerProps('fill-extrusion', {}, {}, 0);
    assert.deepEqual(['fill-extrusion-opacity', 'fill-extrusion-height', 'fill-extrusion-base', 'fill-extrusion-vertical-gradient'].map((n) => ext.paint(n, Z, 0)), [1, 0, 0, true]);
    const symbol = new LayerProps('symbol', {}, {}, 0);
    near(symbol.paint('text-halo-color', Z, 0), [0, 0, 0, 0]);
    assert.deepEqual(['text-opacity', 'text-halo-width', 'text-halo-blur'].map((n) => symbol.paint(n, Z, 0)), [1, 0, 0]);
    assert.deepEqual(['text-size', 'text-field', 'text-max-width', 'text-padding', 'text-anchor', 'symbol-sort-key'].map((n) => symbol.layout(n, Z)), [16, '', 10, 2, 'center', null]);
    assert.deepEqual(symbol.layout('text-font', Z), ['Open Sans Regular', 'Arial Unicode MS Regular']);
    assert.deepEqual(symbol.layout('text-offset', Z), [0, 0]);
    assert.equal(new LayerProps('raster', {}, {}, 0).paint('raster-fade-duration', Z, 0), 300);
    assert.equal(new LayerProps('background', {}, {}, 0).paint('background-opacity', Z, 0), 1);
    assert.throws(() => new LayerProps('heatmap'));
    assert.throws(() => fill.paint('line-width', Z, 0));
  });

  it('applies the initial style without transitions', () => {
    const layer = new LayerProps('line', { 'line-color': 'rgba(6, 20, 12, 0.75)', 'line-opacity': 0.5, 'line-dasharray': [2, 1.6] }, { 'line-join': 'round', visibility: 'none' }, 1000);
    assert.equal(layer.isTransitioning(1000), false);
    near(layer.paint('line-color', Z, 1000), rgb255(6, 20, 12, 0.75));
    assert.equal(layer.paint('line-opacity', Z, 1000), 0.5);
    assert.deepEqual(layer.paint('line-dasharray', Z, 1000), [2, 1.6]);
    assert.equal(layer.layout('line-join', Z), 'round');
    assert.equal(layer.layout('visibility', Z), 'none');
    layer.setLayout('visibility', 'visible');
    assert.equal(layer.layout('visibility', Z), 'visible');
    assert.throws(() => layer.setLayout('visibility', 'hidden'));
  });

  it('fades a colour from rgba(0,0,0,0) over the default 300ms with cubic easing', () => {
    const layer = new LayerProps('background', { 'background-color': 'rgba(0,0,0,0)' }, {}, 0);
    layer.setPaint('background-color', '#ff8000', 1000);
    assert.equal(layer.isTransitioning(1000), true);
    near(layer.paint('background-color', Z, 1000), [0, 0, 0, 0]);
    // Ease at a quarter is 0.0625; the blend is straight, not premultiplied.
    near(layer.paint('background-color', Z, 1075), [0.0625, 0.0625 * 128 / 255, 0, 0.0625]);
    near(layer.paint('background-color', Z, 1150), [0.5, 0.5 * 128 / 255, 0, 0.5]);
    near(layer.paint('background-color', Z, 1300), [1, 128 / 255, 0, 1]);
    assert.equal(layer.isTransitioning(1301), false);
    near(layer.paint('background-color', Z, 1301), [1, 128 / 255, 0, 1]);
  });

  it('uses a -transition set before the change (quiz-answer fill-opacity)', () => {
    const layer = new LayerProps('fill', { 'fill-opacity': 0, 'fill-opacity-transition': { duration: 700, delay: 0 } }, {}, 0);
    layer.setPaint('fill-opacity-transition', { duration: 700, delay: 120 }, 500);
    layer.setPaint('fill-opacity', 1, 1000);
    assert.equal(layer.paint('fill-opacity', Z, 1000), 0);
    assert.equal(layer.paint('fill-opacity', Z, 1119), 0);
    assert.equal(layer.paint('fill-opacity', Z, 1120), 0);
    near([layer.paint('fill-opacity', Z, 1470)], [0.5]);
    near([layer.paint('fill-opacity', Z, 1295)], [0.0625]);
    assert.equal(layer.isTransitioning(1820), true);
    assert.equal(layer.paint('fill-opacity', Z, 1820), 1);
    assert.equal(layer.isTransitioning(1821), false);
  });

  it('snaps with a zero transition (quiz-flare fill-layer-opacity)', () => {
    const layer = new LayerProps('fill', { 'fill-layer-opacity': 0, 'fill-layer-opacity-transition': { duration: 0, delay: 0 } }, {}, 0);
    layer.setPaint('fill-layer-opacity', 1, 100);
    assert.equal(layer.paint('fill-layer-opacity', Z, 100), 1);
    assert.equal(layer.isTransitioning(100), false);
  });

  it('snaps to a data-driven value and holds a data-driven one until the transition ends', () => {
    const layer = new LayerProps('fill', { 'fill-color': '#4ade80' }, {}, 0);
    const red = { zoom: 3, properties: { color: '#ff0000' } };
    layer.setPaint('fill-color', ['get', 'color'], 1000);
    assert.equal(layer.isTransitioning(1000), false);
    assert.equal(layer.isFeatureDependent('fill-color', 1000), true);
    near(layer.paint('fill-color', red, 1000), [1, 0, 0, 1]);
    // Back to a constant: MapLibre keeps the per-feature value for the transition's length.
    layer.setPaint('fill-color', '#fcd34d', 2000);
    assert.equal(layer.isTransitioning(2000), true);
    assert.equal(layer.isFeatureDependent('fill-color', 2150), true);
    near(layer.paint('fill-color', red, 2150), [1, 0, 0, 1]);
    near(layer.paint('fill-color', red, 2301), rgb255(0xfc, 0xd3, 0x4d));
    assert.equal(layer.isFeatureDependent('fill-color', 2301), false);
  });

  it('ignores a repeated value and chains an interrupted transition', () => {
    const layer = new LayerProps('line', { 'line-opacity': 0, 'line-opacity-transition': { duration: 400, delay: 0 } }, {}, 0);
    layer.setPaint('line-opacity', 0.95, 1000);
    layer.setPaint('line-opacity', 0.95, 1200);
    near([layer.paint('line-opacity', Z, 1200)], [0.475]);
    // Interrupted at its midpoint: the old fade keeps running underneath the new one.
    layer.setPaint('line-opacity', 0, 1200);
    near([layer.paint('line-opacity', Z, 1200)], [0.475]);
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const under = 0.95 * ease(300 / 400);
    near([layer.paint('line-opacity', Z, 1300)], [under * (1 - ease(100 / 400))]);
    assert.equal(layer.paint('line-opacity', Z, 1601), 0);
  });

  it('interpolates zoom-dependent values at the current zoom', () => {
    const layer = new LayerProps('line', { 'line-width': 1 }, {}, 0);
    layer.setPaint('line-width', ['interpolate', ['linear'], ['zoom'], 2, 1.3, 6, 2.6], 0);
    near([layer.paint('line-width', { zoom: 6 }, 150)], [1.8]);
    near([layer.paint('line-width', { zoom: 2 }, 150)], [1.15]);
    assert.equal(layer.paint('line-width', { zoom: 6 }, 400), 2.6);
    near([layer.paint('line-width', { zoom: 4 }, 400)], [1.95]);
    assert.equal(layer.isFeatureDependent('line-width'), false);
  });

  it('reports feature and state dependence', () => {
    const layer = new LayerProps('line', { 'line-opacity': ['case', ['boolean', ['feature-state', 'muted'], false], 0.46, 1], 'line-color': ['get', 'color'] }, {}, 0);
    assert.equal(layer.usesState('line-opacity'), true);
    assert.equal(layer.isFeatureDependent('line-opacity'), true);
    assert.equal(layer.usesState('line-color'), false);
    assert.equal(layer.isFeatureDependent('line-color'), true);
    assert.equal(layer.isFeatureDependent('line-width'), false);
    assert.equal(layer.paint('line-opacity', { zoom: 1, state: { muted: true } }, 0), 0.46);
  });

  it('does not transition layout or non-transitionable paint properties', () => {
    const symbol = new LayerProps('symbol', { 'text-opacity': 0, 'text-opacity-transition': { duration: 500, delay: 0 } }, { 'text-size': 11 }, 0);
    symbol.setLayout('text-size', 14);
    assert.equal(symbol.layout('text-size', Z), 14);
    const raster = new LayerProps('raster', { 'raster-fade-duration': 100 }, {}, 0);
    raster.setPaint('raster-fade-duration', 0, 10);
    assert.equal(raster.paint('raster-fade-duration', Z, 10), 0);
    assert.equal(raster.isTransitioning(10), false);
    symbol.setPaint('text-opacity', 1, 1000);
    near([symbol.paint('text-opacity', Z, 1250)], [0.5]);
  });
});
