import { expect, test } from 'vitest';
import { Map as GlobeMap } from '../lib/globe/map.js';

function labelPlacement() {
  const first = { pt: { lng: 0, lat: 0 }, ctx: {}, text: 'First' };
  const second = { pt: { lng: 1, lat: 0 }, ctx: {}, text: 'Second' };
  const positions = [100, 150];
  const layer = {
    source: 'names',
    props: { paint: () => undefined, layout: (name) => name === 'text-size' ? 12 : undefined },
  };
  const map = Object.assign(Object.create(GlobeMap.prototype), {
    _camera: {
      occluded: (lng) => positions[lng] > 200,
      project: (lng) => ({ x: positions[lng], y: 100 }),
    },
    _sources: new Map([['names', { vector: true }]]),
    _labelItems: () => [first, second],
    _symbols: { label: (name) => ({ name, w: 20, h: 12 }) },
  });
  const frame = (now) => {
    const view = { now, W: 200, H: 200, cx: 100, cy: 100, globeR: 100, dpr: 1, zoom: 1 };
    const quads = map._placeLayers(view, [layer]).get(layer);
    return {
      second: quads.find((q) => q.g.name === 'Second')?.opacity,
      fading: Boolean(view.labelsFading),
    };
  };
  return { positions, frame };
}

test('a collision fades after an idle frame and can reverse mid-fade', () => {
  const { positions, frame } = labelPlacement();
  expect(frame(0)).toEqual({ second: 1, fading: false });
  positions[1] = 110;
  expect(frame(1000)).toEqual({ second: 1, fading: true });
  expect(frame(1060)).toEqual({ second: 0.5, fading: true });
  positions[1] = 150;
  expect(frame(1061)).toEqual({ second: 0.5, fading: true });
  expect(frame(1121)).toEqual({ second: 1, fading: false });
  positions[1] = 110;
  frame(1200);
  expect(frame(1320)).toEqual({ second: undefined, fading: false });
});

test('labels fade into the edge of the globe before being occluded', () => {
  const { positions, frame } = labelPlacement();
  positions[1] = 198;
  expect(frame(0)).toEqual({ second: 0.4, fading: false });
  positions[1] = 201;
  expect(frame(16)).toEqual({ second: undefined, fading: false });
});
