import { afterEach, expect, it, vi } from 'vitest';
import { installCloseAdGuard } from '../components/utils/closeAdGuard';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('hides only small visible Close Ad overlays and restores display on cleanup', () => {
  vi.useFakeTimers();
  vi.stubGlobal('innerHeight', 600);
  vi.stubGlobal('innerWidth', 800);
  vi.stubGlobal('getComputedStyle', el => el);
  class Box {
    constructor(position = 'fixed', height = 80) {
      this.position = position;
      this.getBoundingClientRect = () => ({ width: 200, height, bottom: height, top: 0, left: 0, right: 200 });
    }
    isConnected = true;
    matches = selector => this.slot && selector.includes(this.slot);
    querySelector = () => null;
    style = {
      getPropertyValue: () => this.display,
      getPropertyPriority: () => this.priority,
      setProperty: (_, value, priority) => { this.display = value; this.priority = priority; },
      removeProperty: () => { delete this.display; },
    };
  }
  vi.stubGlobal('HTMLElement', Box);
  const labels = [];
  function add(box, textContent = '× Close Ad') {
    labels.push(Object.assign(new Box('static'), { children: [], textContent, parentElement: box }));
    return box;
  }
  vi.stubGlobal('document', { body: { querySelectorAll: () => labels } });
  const overlay = add(Object.assign(new Box(), { display: 'flex', priority: 'important' }));
  const safe = [
    ...['.home_ad', '#adBanner', '.playwire-ad-slot'].map(slot => add(Object.assign(new Box(), { slot }))),
    add(new Box('fixed', 300)), add(new Box('relative')), add(new Box(), 'Close Ad Settings'),
    add(Object.assign(new Box(), { querySelector: () => ({}) })),
  ];
  safe.push(add(new Box()));
  labels.at(-1).getBoundingClientRect = () => ({ width: 100, height: 20, bottom: -1 });
  overlay.parentElement = safe[2];
  const stop = installCloseAdGuard();
  expect(overlay.display).toBe('none');
  overlay.display = 'block';
  const late = add(new Box('sticky'), '✕ CLOSE   AD');
  vi.advanceTimersByTime(2000);
  for (const box of [overlay, late]) expect(box).toMatchObject({ display: 'none', priority: 'important' });
  for (const box of safe) expect(box.display).toBeUndefined();
  stop();
  expect(vi.getTimerCount()).toBe(0);
  expect(overlay).toMatchObject({ display: 'flex', priority: 'important' });
  expect(late.display).toBeUndefined();
});
