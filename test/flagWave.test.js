import { describe, expect, it } from 'vitest';
import { FLAG_WAVE_MS, flagWave } from '../shared/modes/flagWave.js';

describe('carousel flag wave', () => {
  it('travels towards the free edge and settles before the next card', () => {
    const samples = (x) => Array.from({ length: 221 }, (_, i) => flagWave(x, i * 10).y);
    const peaks = [0, 0.5, 1].map((x) => {
      const y = samples(x);
      return y.indexOf(Math.min(...y));
    });
    expect(peaks[0]).toBeLessThan(peaks[1]);
    expect(peaks[1]).toBeLessThan(peaks[2]);
    expect(Math.min(...samples(1))).toBeLessThan(Math.min(...samples(0)) * 2);
    expect(Math.max(...samples(1))).toBeGreaterThan(0);
    expect(FLAG_WAVE_MS + 40).toBeLessThan(2200);
  });

  it('starts and ends flat with the shading gone, including at each delayed edge', () => {
    for (let i = 0; i <= 14; i++) {
      const x = i / 14;
      for (const t of [-1, 0, FLAG_WAVE_MS, FLAG_WAVE_MS + 1]) {
        expect(flagWave(x, t)).toEqual({ y: 0, shade: 0 });
      }
    }
  });
});
