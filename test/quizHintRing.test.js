// The quiz hint circle holds the target's whole main landmass, for every
// country on the board, Russia and the other antimeridian countries included.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { createCountryData, hintCircle, haversineKm, polygonsOf, primaryCluster, QUIZ_COUNTRIES, seededRng } from '@mapfinder/quiz-kit/core';

const data = JSON.parse(fs.readFileSync(new URL('../public/modes/countries.json', import.meta.url), 'utf8'));
const countries = createCountryData(data);

const outside = (code, seed) => {
  const at = QUIZ_COUNTRIES.find((c) => c.code === code);
  const ring = hintCircle('k', countries.reach(code), at.lat, at.long, seededRng(seed));
  const pts = primaryCluster(polygonsOf(countries.features([code])).polygons).flatMap((p) => p.ring);
  return { ring, missed: pts.filter(([lng, lat]) => haversineKm(lat, lng, ring.lat, ring.lng) > ring.km + 0.5).length };
};

describe('quiz hint circle', () => {
  it('holds all of Russia', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { ring, missed } = outside('RU', seed);
      expect(missed).toBe(0);
      expect(ring.km).toBeGreaterThan(4000);
    }
  });

  it('holds every quiz country\'s main landmass', () => {
    const codes = QUIZ_COUNTRIES.map((c) => c.code).filter((c) => countries.reach(c));
    expect(codes.length).toBeGreaterThan(190);
    const bad = codes.filter((code) => [1, 2, 3].some((seed) => outside(code, seed).missed > 0));
    expect(bad).toEqual([]);
  });
});
