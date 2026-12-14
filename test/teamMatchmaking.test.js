import { describe, expect, it } from 'vitest';
import {
  chooseTeamPairs, teamWindowFor, pairWins2v2Id,
  TEAM_WINDOW_START, TEAM_WINDOW_WIDENED, TEAM_OPEN_MS, TEAMMATE_OPEN_MS,
} from '../ws/matchmakingV2.js';

const NOW = 1_000_000;
const entry = (key, rating, waitedMs = 0) => ({ key, rating, queueTime: NOW - waitedMs });
const keys = (pairs) => pairs.map(([a, b]) => [a.key, b.key]);

describe('teamWindowFor', () => {
  it('starts at the base width, widens with wait, then opens fully', () => {
    expect(teamWindowFor(0, TEAM_OPEN_MS)).toBe(TEAM_WINDOW_START);
    expect(teamWindowFor(TEAM_OPEN_MS / 2, TEAM_OPEN_MS)).toBe((TEAM_WINDOW_START + TEAM_WINDOW_WIDENED) / 2);
    expect(teamWindowFor(TEAM_OPEN_MS, TEAM_OPEN_MS)).toBe(Infinity);
    expect(teamWindowFor(TEAMMATE_OPEN_MS, TEAMMATE_OPEN_MS)).toBe(Infinity);
  });
});

describe('chooseTeamPairs', () => {
  it('pairs the oldest entry with the closest rating, not the next in line', () => {
    const pairs = chooseTeamPairs(
      [entry('old', 1000, 5000), entry('far', 1200), entry('near', 1030)],
      { now: NOW, openAfterMs: TEAM_OPEN_MS },
    );
    expect(keys(pairs)).toEqual([['old', 'near']]);
  });

  it('holds a fresh pair that is too far apart', () => {
    const pairs = chooseTeamPairs([entry('a', 800), entry('b', 1400)], { now: NOW, openAfterMs: TEAM_OPEN_MS });
    expect(pairs).toEqual([]);
  });

  it('pairs any two teams once either side has waited the open time', () => {
    const pairs = chooseTeamPairs(
      [entry('a', 600, TEAM_OPEN_MS), entry('b', 2200)],
      { now: NOW, openAfterMs: TEAM_OPEN_MS },
    );
    expect(keys(pairs)).toEqual([['a', 'b']]);
  });

  it('finds teammates faster than opponents', () => {
    const solos = [entry('a', 600, TEAMMATE_OPEN_MS), entry('b', 2200)];
    expect(chooseTeamPairs(solos, { now: NOW, openAfterMs: TEAMMATE_OPEN_MS })).toHaveLength(1);
    expect(chooseTeamPairs(solos, { now: NOW, openAfterMs: TEAM_OPEN_MS })).toHaveLength(0);
  });

  it('never takes a blocked pair, and takes a fallback pair only when nothing else fits', () => {
    const blocked = (a, b) => [a.key, b.key].sort().join() === 'a,b';
    expect(chooseTeamPairs([entry('a', 1000), entry('b', 1000)], { now: NOW, openAfterMs: TEAM_OPEN_MS, blocked })).toEqual([]);

    const fallback = (a, b) => [a.key, b.key].sort().join() === 'a,b';
    const pairs = chooseTeamPairs(
      [entry('a', 1000, 1000), entry('b', 1000), entry('c', 1200)],
      { now: NOW, openAfterMs: TEAM_OPEN_MS, fallback },
    );
    expect(keys(pairs)).toEqual([['a', 'c']]);
    expect(keys(chooseTeamPairs([entry('a', 1000), entry('b', 1000)], { now: NOW, openAfterMs: TEAM_OPEN_MS, fallback })))
      .toEqual([['a', 'b']]);
  });

  it('pairs a small pool of six completely once everyone has waited', () => {
    const pool = [1000, 1600, 1100, 900, 2000, 1500].map((r, i) => entry(`t${i}`, r, TEAM_OPEN_MS));
    const pairs = chooseTeamPairs(pool, { now: NOW, openAfterMs: TEAM_OPEN_MS });
    expect(pairs).toHaveLength(3);
    expect(keys(pairs)[0]).toEqual(['t0', 't2']);
  });
});

describe('pairWins2v2Id', () => {
  it('keeps 2v2 anti-farm rows apart from 1v1 rows', () => {
    expect(pairWins2v2Id('abc')).toBe('2v2:abc');
  });
});
