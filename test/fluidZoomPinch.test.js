import { expect, it, vi } from 'vitest';
import L from 'leaflet';
import FluidWheelZoom from '@/lib/leafletFluidZoom';

vi.mock('@/lib/leafletGroupedTiles', () => ({}));
vi.mock('leaflet', () => ({
  default: {
    Map: class {
      static mergeOptions(options) { this.options = options; }
      static addInitHook() {}
    },
    Handler: { extend: methods => methods },
    Browser: { mac: true, any3d: true },
    DomEvent: {
      getWheelDelta: e => -e.deltaY,
      preventDefault() {},
      stopPropagation() {},
    },
  },
}));

it('speeds up Mac pinch only and restores ordinary scrolling within the same glide', ({ onTestFinished }) => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  onTestFinished(() => clock.mockRestore());
  let zoom = 10;
  const handler = Object.create(FluidWheelZoom);
  handler._map = {
    options: L.Map.options,
    getZoom: () => zoom,
    getMinZoom: () => 1,
    getMaxZoom: () => 18,
    mouseEventToContainerPoint() {},
    containerPointToLatLng() {},
  };
  handler._goalZoom = handler._segGoal = zoom;
  const wheel = (ctrlKey, deltaY = -2) => {
    handler._onWheeling({ ctrlKey, deltaY, deltaMode: 0 });
    clearTimeout(handler._timeoutId);
    return handler._segDur;
  };

  expect(wheel(false)).toBe(300);
  expect(wheel(true)).toBeCloseTo(240);
  expect(handler._glideState(handler._segT0 + 240)).toEqual([11, 0]);
  expect(wheel(false)).toBe(300);
  expect(wheel(true, 2)).toBeCloseTo(240);
  expect(handler._glideState(handler._segT0 + 240)).toEqual([9, 0]);
  const swipe = (ctrlKey, deltaY, interval = 16) => {
    handler._pinching = false;
    handler._goalZoom = handler._segGoal = zoom = 10;
    handler._segDur = 0;
    for (let t = 0; t < 512; t += interval) {
      clock.mockReturnValue(t);
      const previous = zoom;
      zoom = handler._glideState(t)[0];
      if (t > 0) expect((previous - zoom) * deltaY).toBeGreaterThan(0);
      wheel(ctrlKey, deltaY);
    }
    return handler._glideState(1000)[0];
  };
  for (const interval of [8, 16, 32]) {
    expect(swipe(true, interval / 64, interval)).toBe(8);
    expect(swipe(true, -interval / 64, interval)).toBe(12);
  }
  expect(swipe(true, 2)).toBe(6);
  expect(swipe(true, -2)).toBe(14);
  expect(swipe(false, 2)).toBe(7);
  expect(swipe(false, -2)).toBe(13);
  // Switch mid-pinch, both continuing and reversing direction.
  for (const delta of [2, -2]) {
    swipe(true, 2);
    clock.mockReturnValue(512);
    zoom = handler._glideState(512)[0];
    const scroll = () => {
      wheel(false, delta);
      return [0, 16, 100, 200, 300].map(ms => handler._glideState(512 + ms));
    };
    const afterPinch = scroll();
    handler._goalZoom = handler._segGoal = zoom;
    handler._segDur = 0;
    expect(afterPinch).toEqual(scroll());
  }
  L.Browser.mac = false;
  expect(wheel(true)).toBe(300);
});
