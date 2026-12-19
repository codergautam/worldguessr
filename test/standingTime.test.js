import { expect, test } from 'vitest';
import { standingTime } from '../shared/modes/client.js';

const rows = (...ms) => ms.map(elapsedMs => ({ elapsedMs }));

test('a race standing reads in minutes and seconds', () => {
  expect(standingTime('en', 141230, rows(141230, 158640))).toBe('2m 21s');
  expect(standingTime('en', 48900, rows(48900, null))).toBe('48s');
  expect(standingTime('en', 120000, rows(120000))).toBe('2m 0s');
});

test('milliseconds show only where another finisher has the same whole second', () => {
  const field = rows(141230, 141870, 158640, null);
  expect(standingTime('en', 141230, field)).toBe('2m 21.230s');
  expect(standingTime('en', 141870, field)).toBe('2m 21.870s');
  expect(standingTime('en', 158640, field)).toBe('2m 38s');
  expect(standingTime('de', 41050, rows(41050, 41900))).toBe('41,050s');
  // An exact tie: the digits would not tell them apart.
  expect(standingTime('en', 141230, rows(141230, 141230))).toBe('2m 21s');
});
