import { expect, test } from 'vitest';
import { duoResults } from '../serverUtils/duos.js';

const seat = (accountId, team) => ({ accountId, team });

test('each team of a finished 2v2 is one duo, keyed the same whichever seat each took', () => {
  const players = [seat('z9', 'a'), seat('b2', 'b'), seat('a1', 'a'), seat('c3', 'b')];
  expect(duoResults(players, { winningTeam: 'a', isDraw: false })).toEqual([
    { a: 'a1', b: 'z9', team: 'a', outcome: 'win' },
    { a: 'b2', b: 'c3', team: 'b', outcome: 'loss' },
  ]);
  const swapped = [seat('a1', 'b'), seat('b2', 'a'), seat('z9', 'b'), seat('c3', 'a')];
  expect(duoResults(swapped, { winningTeam: 'a', isDraw: false })[1]).toEqual({ a: 'a1', b: 'z9', team: 'b', outcome: 'loss' });
});

test('a draw is a tie for both duos', () => {
  const players = [seat('1', 'a'), seat('2', 'a'), seat('3', 'b'), seat('4', 'b')];
  expect(duoResults(players, { winningTeam: null, isDraw: true }).map(r => r.outcome)).toEqual(['tie', 'tie']);
});

test('games with a guest or bot seat, or no result, count for nobody', () => {
  const withBot = [seat('1', 'a'), seat('2', 'a'), seat(null, 'b'), seat(null, 'b')];
  expect(duoResults(withBot, { winningTeam: 'a', isDraw: false })).toEqual([]);
  const humans = [seat('1', 'a'), seat('2', 'a'), seat('3', 'b'), seat('4', 'b')];
  expect(duoResults(humans, { winningTeam: null, isDraw: false })).toEqual([]);
});
