import { afterEach, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { loadCountryData } from '@mapfinder/quiz-kit';
import { loadQuizBoard } from '../components/modes/loadShapes.js';

const geometry = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 1], [0, 0]]] };

afterEach(() => {
  vi.unstubAllGlobals();
});

test('States shares one board between the map and the questions after a dropped request', async () => {
  const board = { type: 'FeatureCollection', board: 'US', features: [{ type: 'Feature', properties: { code: 'US-TX' }, geometry }] };
  const fetchFile = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json(board));
  vi.stubGlobal('fetch', fetchFile);
  await expect(loadQuizBoard('states', 'US')).rejects.toThrow('offline');
  const [host, other] = await Promise.all([loadQuizBoard('states', 'US'), loadQuizBoard('states', 'US')]);
  expect(host.countriesUrl).toBeUndefined();
  expect(host.boardUrl('US')).toBe(other.boardUrl('US'));
  expect((await loadCountryData(host.boardUrl('US'))).data).toEqual(board);
  expect(fetchFile).toHaveBeenCalledTimes(2);
  expect(fetchFile.mock.calls[1][0]).toBe('/modes/states/us.json');
});

test('an invalid countries file can be retried and Shapes reuses the world board', async () => {
  const read = path => readFileSync(new URL('../public' + path, import.meta.url), 'utf8');
  const board = read('/modes/countries.json');
  const fetchFile = vi.fn(path => Promise.resolve(new Response(read(path)))).mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', fetchFile);
  await expect(loadQuizBoard('countries', 'all')).rejects.toThrow();
  const countries = await loadQuizBoard('countries', 'all');
  const shapes = await loadQuizBoard('shapes', 'all');
  // The web globe must draw exactly the polygons the server scores.
  expect(JSON.stringify(countries.countriesUrl) === board).toBe(true);
  expect(gzipSync(read(fetchFile.mock.calls[1][0])).length).toBeLessThan(gzipSync(board).length * 0.6);
  expect(countries.shapesUrl).toBeUndefined();
  expect(shapes.countriesUrl).toBe(countries.countriesUrl);
  expect(shapes.shapesUrl).toMatch(/^blob:/);
  expect(fetchFile).toHaveBeenCalledTimes(3);
});
