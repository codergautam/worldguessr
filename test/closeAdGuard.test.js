import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installCloseAdGuard } from '../components/utils/closeAdGuard';

class Box {
  constructor(position = 'fixed', rect = {}) {
    this.position = position;
    this.rect = { width: 320, height: 80, bottom: 80, top: 0, left: 0, right: 320, ...rect };
  }
  children = [];
  getBoundingClientRect() { return this.rect; }
  matches(selector) { return selector.split(', ').includes(this.slot); }
  querySelector(selector) { return this.children.find(child => child.matches(selector) || child.querySelector(selector)); }
  add(child) {
    this.children.push(child);
    child.parentElement = this;
    return child;
  }
  remove() {
    this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
  }
  get isConnected() { return this === document.body || !!this.parentElement?.isConnected; }
}

function inject(parent, root = new Box(), textContent = '× Close Ad') {
  parent.add(root);
  const label = root.add(Object.assign(new Box('static'), { textContent, click: vi.fn() }));
  const frame = root.add(Object.assign(new Box('static'), { textContent: '' }));
  return { root, label, frame };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('innerHeight', 600);
  vi.stubGlobal('innerWidth', 800);
  vi.stubGlobal('getComputedStyle', el => el);
  vi.stubGlobal('HTMLElement', Box);
  const body = new Box('static');
  const descendants = el => el.children.flatMap(child => [child, ...descendants(child)]);
  body.querySelectorAll = () => descendants(body);
  vi.stubGlobal('document', { body });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('removes the translated .ttx-lb subtree using the counter-translated visible label', () => {
  const root = new Box('fixed', { top: 600, bottom: 712, height: 112 });
  const { label, frame } = inject(document.body, root);
  Object.assign(label.rect, { top: 488, bottom: 512, height: 24 });
  const stop = installCloseAdGuard();
  expect(label.click).not.toHaveBeenCalled();
  expect(root.isConnected).toBe(false);
  expect(frame.isConnected).toBe(false);
  stop();
  expect(root.isConnected).toBe(false);
});

it.each(['.home_ad', '#adBanner', '.playwire-ad-slot', '[id^="pw-home-ad-"]', '[id^="pw-game-ad-"]'])('preserves %s and its banner during repeated injections', slot => {
  const wrapper = inject(document.body);
  const banner = inject(wrapper.root, Object.assign(new Box(), { slot }));
  const stop = installCloseAdGuard();
  for (const position of ['sticky', 'fixed', 'fixed']) {
    const overlay = inject(banner.root, new Box(position), '✕ CLOSE   AD');
    vi.advanceTimersByTime(2000);
    expect(overlay.frame.isConnected).toBe(false);
    expect(banner.frame.isConnected).toBe(true);
    expect(wrapper.root.isConnected).toBe(true);
  }
  stop();
  expect(vi.getTimerCount()).toBe(0);
  const late = inject(banner.root);
  vi.advanceTimersByTime(4000);
  expect(late.root.isConnected).toBe(true);
});

it('ignores large, non-floating, offscreen and unrelated elements', () => {
  const safe = [
    inject(document.body, new Box('fixed', { height: 300 })),
    inject(document.body, new Box('relative')),
    inject(document.body, new Box(), 'Close Ad Settings'),
    inject(document.body),
  ];
  safe.at(-1).label.rect.bottom = -1;
  const stop = installCloseAdGuard();
  for (const { frame } of safe) expect(frame.isConnected).toBe(true);
  stop();
});
