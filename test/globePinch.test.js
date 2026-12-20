import { expect, test, vi } from 'vitest';
import { Camera } from '../lib/globe/camera.js';
import { Map as GlobeMap } from '../lib/globe/map.js';

function globe({ onTestFinished }) {
  vi.stubGlobal('window', new EventTarget());
  const el = new EventTarget();
  el.getBoundingClientRect = () => ({ left: 0, top: 0 });
  const map = Object.assign(Object.create(GlobeMap.prototype), {
    _canvasContainer: el, _markers: new Set(),
    _camera: Object.assign(new Camera(), { width: 400, height: 800 }),
    dragPan: { isEnabled: () => true },
    scrollZoom: { isEnabled: () => true, _trackpadRate: 0.02 },
    touchZoomRotate: { isEnabled: () => true },
    triggerRepaint() {},
  });
  map._initInput();
  onTestFinished(() => {
    map.stop();
    map._teardownInput();
    vi.unstubAllGlobals();
  });
  const send = (type, data) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { clientX: 200, clientY: 400 }, data);
    el.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { map, send };
}

test('a Safari trackpad pinch zooms the globe once, including when Ctrl-wheel also fires', (ctx) => {
  const { map, send } = globe(ctx);
  const start = map.getZoom();
  const wheel = { ctrlKey: true, deltaY: -4 };
  expect(send('gesturestart', { scale: 1 })).toBe(true);
  expect(send('gesturechange', { scale: 1.5 })).toBe(true);
  expect(send('wheel', wheel)).toBe(true);
  expect(send('gesturechange', { scale: 2 })).toBe(true);
  expect(map.getZoom()).toBeCloseTo(start + 1);
  expect(send('gesturechange', { scale: 1 })).toBe(true);
  expect(send('gestureend', { scale: 1 })).toBe(true);
  expect(map.getZoom()).toBeCloseTo(start);
  expect(send('wheel', wheel)).toBe(true);
  expect(map.getZoom()).toBeGreaterThan(start);
});

test('an interrupted pinch cannot leave Ctrl-wheel zoom disabled', (ctx) => {
  const { map, send } = globe(ctx);
  const wheel = { ctrlKey: true, deltaY: -4 };
  const start = map.getZoom();
  send('gesturestart', { scale: 1 });
  window.dispatchEvent(new Event('blur'));
  send('wheel', wheel);
  const afterBlur = map.getZoom();
  expect(afterBlur).toBeGreaterThan(start);

  const touches = [150, 250].map((clientX, identifier) => ({ identifier, clientX, clientY: 400 }));
  send('touchstart', { touches, changedTouches: touches });
  send('gesturestart', { scale: 1 });
  send('touchcancel', { touches: [], changedTouches: touches });
  send('wheel', wheel);
  expect(map.getZoom()).toBeGreaterThan(afterBlur);
});

test('iOS taps stay clickable and a pinch zooms once through touch input', (ctx) => {
  const { map, send } = globe(ctx);
  const start = map.getZoom();
  const finger = (identifier, clientX) => ({ identifier, clientX, clientY: 400 });
  const left = finger(1, 150), right = finger(2, 250);
  expect(send('touchstart', { touches: [left], changedTouches: [left] })).toBe(false);
  send('gesturestart', { scale: 1 });
  expect(send('touchstart', { touches: [left, right], changedTouches: [right] })).toBe(true);
  send('gesturechange', { scale: 2 });
  expect(map.getZoom()).toBe(start);
  const moved = [finger(1, 100), finger(2, 300)];
  expect(send('touchmove', { touches: moved, changedTouches: moved })).toBe(true);
  const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 50);
  ctx.onTestFinished(() => clock.mockRestore());
  map._stepGesture();
  expect(map.getZoom()).toBeCloseTo(start + 1);
  expect(map._tapOk).toBe(false);
});
