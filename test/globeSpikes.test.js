import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cornerDeg, dropSpikes } from '../scripts/modes/spikes.mjs';
import { SEAS } from '../scripts/modes/seas.mjs';
import { buildCountryIndex, lookupCountry } from '../shared/country/findCountry.js';

// The quiz globe draws a border line round every country ring. A river mouth
// that the simplifier folded flat showed as a stray line out of the country
// (Germany's coast had two). These tests pin the cleanup and the shipped file.

describe('dropSpikes', () => {
  it('removes a folded river mouth from a coast', () => {
    // A 10 x 10 square with a thin cut into its top side.
    const ring = [[0, 0], [10, 0], [10, 10], [5.1, 10], [5, 6], [4.9, 10], [0, 10], [0, 0]];
    expect(dropSpikes(ring)).toEqual([[0, 0], [10, 0], [10, 10], [5.1, 10], [4.9, 10], [0, 10], [0, 0]]);
  });

  it('removes a point that the ring goes out to and comes straight back from', () => {
    const ring = [[0, 0], [10, 0], [10, 10], [5, 10], [5, 14], [5, 10], [0, 10], [0, 0]];
    expect(dropSpikes(ring)).toEqual([[0, 0], [10, 0], [10, 10], [5, 10], [0, 10], [0, 0]]);
  });

  it('keeps the sharp point of a small island', () => {
    // A thin kite: its tips are sharp, but each holds a large part of the island.
    const ring = [[0, 0], [3, 0.2], [6, 0], [3, -0.2], [0, 0]];
    expect(cornerDeg(ring[3], ring[0], ring[1])).toBeLessThan(12);
    expect(dropSpikes(ring)).toEqual(ring);
  });

  it('keeps a triangle', () => {
    const ring = [[0, 0], [5, 0.1], [10, 0], [0, 0]];
    expect(dropSpikes(ring)).toEqual(ring);
  });
});

describe('public/modes/countries.json', () => {
  const borders = JSON.parse(fs.readFileSync(new URL('../public/modes/countries.json', import.meta.url), 'utf8'));

  // The globe tints these seas blue; they must never score as a country.
  it('holds the dark seas as shapes with no country code', () => {
    const seas = borders.features.filter((f) => f.properties.sea);
    expect(seas.map((f) => f.properties.name)).toEqual(SEAS);
    expect(seas.every((f) => f.properties.code === null)).toBe(true);
    // The middle of the Sea of Azov.
    expect(lookupCountry(buildCountryIndex(borders), 46.1, 36.6)).toBe('Unknown');
  });

  it('has no spike in any country ring', () => {
    const spiked = [];
    for (const f of borders.features) {
      const g = f.geometry;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      for (const poly of polys) {
        for (const ring of poly) {
          if (dropSpikes(ring).length !== ring.length) spiked.push(f.properties.name);
        }
      }
    }
    expect(spiked).toEqual([]);
  });
});
