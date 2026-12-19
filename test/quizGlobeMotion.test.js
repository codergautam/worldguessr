import { expect, it } from 'vitest';
import { hintPulse, pitchForZoom } from '@mapfinder/quiz-kit';

it('keeps the globe level through high zooms', () => {
  for (const zoom of [0, 3, 4.5, 7, 12, 18]) expect(pitchForZoom(zoom)).toBe(0);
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
