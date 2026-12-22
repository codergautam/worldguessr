import { afterEach, describe, expect, it, test, vi } from 'vitest';
import { findDeadLocations, hasStreetView, hasTooFewLocations, liveLocations } from '../serverUtils/deadLocations.js';
import MapModel from '../models/Map.js';
import Game from '../ws/classes/Game.js';

const data = [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, { lat: 0, lng: 3 }];
// Stands in for Google: Times Square plus the listed keys have imagery.
const google = (...live) => async (lat, lng) => (lat === 40.758 ? true : live.includes(`${lat},${lng}`));

afterEach(() => vi.unstubAllGlobals());

describe('liveLocations', () => {
  it('drops only the dead locations', () => {
    expect(liveLocations({ data, deadLocs: ['2,2'] })).toEqual([data[0], data[2]]);
  });
  it('returns everything for an unchecked map and for one with nothing left', () => {
    expect(liveLocations({ data })).toBe(data);
    expect(liveLocations({ data, deadLocs: ['1,1', '2,2', '0,3'] })).toBe(data);
  });
});

test('a map is too small once fewer than 5 locations have imagery', () => {
  const six = [1, 2, 3, 4, 5, 6].map((n) => ({ lat: n, lng: n }));
  expect(hasTooFewLocations({ data: six })).toBe(false);
  expect(hasTooFewLocations({ data: six, deadLocs: ['1,1'] })).toBe(false);
  expect(hasTooFewLocations({ data: six, deadLocs: ['1,1', '2,2'] })).toBe(true);
});

describe('findDeadLocations', () => {
  it('lists locations without imagery and broken coordinates', async () => {
    const rows = [...data, null, { lat: 95, lng: 0 }, { lat: 1 }];
    const dead = await findDeadLocations(rows, [], { lookup: google('1,1', '0,3') });
    expect(dead.sort()).toEqual(['1,undefined', '2,2', '95,0', 'undefined,undefined']);
  });
  it('keeps the previous verdict when there is no usable answer', async () => {
    const lookup = async (lat) => (lat === 40.758 ? true : null);
    expect(await findDeadLocations(data, ['2,2'], { lookup })).toEqual(['2,2']);
  });
  it('clears a location whose imagery came back', async () => {
    expect(await findDeadLocations(data, ['2,2'], { lookup: google('1,1', '2,2', '0,3') })).toEqual([]);
  });
  it('throws instead of marking a map dead when the lookup breaks', async () => {
    await expect(findDeadLocations(data, [], { lookup: async () => false })).rejects.toThrow('not answering');
  });
});

describe('hasStreetView', () => {
  const answer = (body, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => body })));
  it('reads a hit and a miss', async () => {
    answer([[0], [[1], [2, 'pano']]]);
    expect(await hasStreetView(1, 1)).toBe(true);
    answer([[5, 'generic', 'Search returned no images.']]);
    expect(await hasStreetView(1, 1)).toBe(false);
  });
  it('treats errors and unknown answers as no answer, after retrying', async () => {
    answer({ error: { code: 429 } }, false);
    expect(await hasStreetView(1, 1, 0)).toBe(null);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

test('a party on a community map never gets a dead location', async () => {
  const lookup = vi.spyOn(MapModel, 'findOne').mockResolvedValue({ data, deadLocs: ['2,2'], maxDist: 100 });
  try {
    const game = new Game('dead-location-party', { location: 'some-map', rounds: 5 });
    await game.refreshPartyLocations([]);
    expect(game.locations).toHaveLength(5);
    expect(game.locations.some((l) => l.lat === 2)).toBe(false);
  } finally {
    lookup.mockRestore();
  }
});
