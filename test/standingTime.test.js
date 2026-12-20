import { expect, test } from 'vitest';
import { leaderboardValue, standingTime, standingTimeTitle } from '../shared/modes/client.js';
import { standings } from '../shared/modes/partyRaceStandings.js';

test('a race standing reads in minutes and seconds', () => {
  expect(standingTime(141230)).toBe('2m 21s');
  expect(standingTime(48900)).toBe('48s');
  expect(standingTime(120000)).toBe('2m 0s');
});

test('solo leaderboards show all three decimal places only for shared seconds', () => {
  const rows = [8000, 8001, 8999, 9000, 59999, 60001, 60001, 68050, 68100].map(value => ({ value }));
  expect(rows.map((_, i) => leaderboardValue('countries', 'en', rows, i))).toEqual([
    '8.000s', '8.001s', '8.999s', '9s', '59s', '1m 0.001s', '1m 0.001s', '1m 8.050s', '1m 8.100s',
  ]);
  expect(leaderboardValue('states', 'de', rows, 7)).toBe('1m 8,050s');
  expect(leaderboardValue('capitals', 'en', rows, 0)).toBe((8000).toLocaleString());
});

test('party finishes rank by exact time and show milliseconds only on hover', () => {
  const rows = standings({ seats: [{ elapsedMs: 312882 }, { elapsedMs: 312288 }] });
  const times = rows.map(row => row.elapsedMs);
  expect(rows.map(({ rank, elapsedMs }) => [rank, standingTime(elapsedMs), standingTimeTitle('en', elapsedMs, times)])).toEqual([
    [1, '5m 12s', '5m 12.288s'],
    [2, '5m 12s', '5m 12.882s'],
  ]);
  expect(standingTimeTitle('de', 41050, [41050, 41900])).toBe('41,050s');
  expect(standingTimeTitle('en', 141230, [141230, 141230, 142000, null])).toBeUndefined();
});
