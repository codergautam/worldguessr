import { describe, expect, it } from 'vitest';
import {
  chooseTeammates, chooseTeamPairs, teamWindowFor, pairWins2v2Id,
  TEAM_OPEN_MS,
} from '../ws/matchmakingV2.js';

const NOW = 1_000_000;
const entry = (key, rating, waitedMs = 0) => ({ key, rating, queueTime: NOW - waitedMs });
const keys = (pairs) => pairs.map(([a, b]) => [a.key, b.key]);

describe('chooseTeammates', () => {
  it('pairs the first two solos immediately at any rating and leaves only the newest odd player', () => {
    const solos = [entry('a', 600), entry('b', 2200), entry('c', 610)];
    expect(chooseTeammates(solos.slice(0, 1))).toEqual([]);
    expect(keys(chooseTeammates(solos.slice(0, 2)))).toEqual([['a', 'b']]);
    expect(keys(chooseTeammates(solos))).toEqual([['a', 'b']]);
  });

  it('balances four available solos without holding the next two', () => {
    const solos = [1500, 900, 900, 1500, 600, 2200, 800].map((r, i) => entry(i, r));
    const pairs = chooseTeammates(solos);
    expect(pairs.map(([a, b]) => (a.rating + b.rating) / 2)).toEqual([1200, 1200, 1400]);
    expect(pairs.flat().map(p => p.key).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(pairs.every(([a, b]) => a.key < b.key)).toBe(true);
  });
});

describe('teamWindowFor', () => {
  it('widens every second and opens completely at five seconds', () => {
    expect([0, 999, 1000, 2000, 3000, 4000, 4999, 5000].map(teamWindowFor))
      .toEqual([250, 250, 500, 750, 1000, 1250, 1250, Infinity]);
  });
});

describe('chooseTeamPairs', () => {
  it('pairs the oldest entry with the closest rating, not the next in line', () => {
    const pairs = chooseTeamPairs(
      [entry('old', 1000, 5000), entry('far', 1200), entry('near', 1030)],
      { now: NOW },
    );
    expect(keys(pairs)).toEqual([['old', 'near']]);
  });

  it('holds a fresh pair that is too far apart', () => {
    const pairs = chooseTeamPairs([entry('a', 800), entry('b', 1400)], { now: NOW });
    expect(pairs).toEqual([]);
  });

  it('pairs any two teams once either side has waited the open time', () => {
    const pairs = chooseTeamPairs(
      [entry('a', 600, TEAM_OPEN_MS), entry('b', 2200)],
      { now: NOW },
    );
    expect(keys(pairs)).toEqual([['a', 'b']]);
  });

  it.each([1, 2, 3, 4, 5])('admits the next gap at second %i for either waiting team', second => {
    const pair = (wait) => chooseTeamPairs(
      [entry('a', 600), entry('b', 600 + second * 250 + 1, wait)], { now: NOW },
    );
    expect(pair(second * 1000 - 1)).toEqual([]);
    expect(pair(second * 1000)).toHaveLength(1);
  });

  it('prefers fresh opponents without making the only available rematch wait', () => {
    const isRematch = (a, b) => a.key === 'a' && b.key === 'b';
    const pair = (...extras) => chooseTeamPairs(
      [entry('a', 1000), entry('b', 1000), ...extras], { now: NOW, isRematch },
    );
    expect(keys(pair())).toEqual([['a', 'b']]);
    expect(keys(pair(entry('c', 1200)))).toEqual([['a', 'c']]);
  });

  it('pairs a small pool of six completely once everyone has waited', () => {
    const pool = [1000, 1600, 1100, 900, 2000, 1500].map((r, i) => entry(`t${i}`, r, TEAM_OPEN_MS));
    const pairs = chooseTeamPairs(pool, { now: NOW });
    expect(pairs).toHaveLength(3);
    expect(keys(pairs)[0]).toEqual(['t0', 't2']);
  });
});

describe('pairWins2v2Id', () => {
  it('keeps 2v2 anti-farm rows apart from 1v1 rows', () => {
    expect(pairWins2v2Id('abc')).toBe('2v2:abc');
  });
});
