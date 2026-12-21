import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { hintPulse, pitchForZoom } from '@mapfinder/quiz-kit';
import { Camera, latScale } from '../lib/globe/camera.js';
import { LngLat, Map as GlobeMap } from '../lib/globe/index.js';

it('keeps the globe level through high zooms', () => {
  for (const zoom of [0, 3, 4.5, 7, 12, 18]) expect(pitchForZoom(zoom)).toBe(0);
});

// Run the kit's standby and first-question effects against the real globe camera.
const kit = readFileSync(new URL('../node_modules/@mapfinder/quiz-kit/dist/index.js', import.meta.url), 'utf8');
const sizing = kit.slice(kit.indexOf('const openingZoom ='), kit.indexOf('const fitBox ='));
const standby = kit.slice(kit.indexOf('const lastInsets ='), kit.indexOf('const applyInsets ='));
const opening = kit.slice(kit.indexOf('const openKey ='), kit.indexOf('\n', kit.indexOf('[openKey, ready]')));
it('keeps the globe the same size when the intro finishes measuring after a polar drag', () => {
  const zoom = runInNewContext(`${sizing}\nopeningZoom`, {
    live: { current: { insets: {} } }, startScale: 0, latScale,
    ins: () => ({}), homeZoom: map => 1 + latScale(map.getCenter().lat),
  });
  for (const lat of [18, 85, -85]) {
    expect(zoom({ getCenter: () => ({ lat }) }) - latScale(lat)).toBeCloseTo(1);
  }
});

function landing(lat) {
  const map = Object.assign(Object.create(GlobeMap.prototype), {
    _camera: Object.assign(new Camera(), { lat }), _markers: new Set(), triggerRepaint() {},
  });
  const startCenter = [15, 18];
  const refs = [];
  let index;
  const render = runInNewContext(`(props) => { ${standby}\n${opening} }`, {
    s: { map, home: 2 + latScale(lat), homeNorm: 2, framedFor: '' },
    ready: true, frameKey: '', startCenter, LngLat, latScale,
    ins: () => ({}), partyRng: () => () => 0.5,
    useEffect2: fn => fn(), useRef2: current => refs[index++] ??= { current },
  });
  const update = (idle, openAt) => {
    index = 0;
    render({ idle, introCenter: startCenter, openAt });
  };
  update(true, null);
  const play = openAt => update(false, openAt);
  return { map, play };
}

const question = { lat: 40, lng: -4 };
it.each(['_wheel', '_inertia', '_zoomCoast'])('Play takes over from landing motion (%s)', motion => {
  const { map, play } = landing(18);
  map[motion] = {};
  play(question);
  map._stepAnim(Infinity);
  expect(map.getCenter()).toMatchObject(question);
});

it('opening from a pole gives the same zoom as an untouched globe', () => {
  const zoom = lat => {
    const { map, play } = landing(lat);
    play(question);
    map._stepAnim(Infinity);
    return map.getZoom();
  };
  expect(zoom(85)).toBeCloseTo(zoom(18));
});

it('a new drag after Play keeps control when the question arrives late', () => {
  const { map, play } = landing(18);
  play(null);
  map._inertia = {};
  play(question);
  expect(map._inertia).toBeTruthy();
  map.stop();
  play(question);
  expect(map._anim).toBeFalsy();
});

it('fades a hint in once without blinking before it settles', () => {
  expect(hintPulse(0)).toBe(0);
  let previous = 0;
  for (let ms = 16; ms < 2000; ms += 16) {
    const opacity = hintPulse(ms);
    if (opacity == null) break;
    expect(opacity).toBeGreaterThanOrEqual(previous);
    previous = opacity;
  }
  expect(previous).toBeCloseTo(0.9);
  expect(hintPulse(2000)).toBeNull();
});
