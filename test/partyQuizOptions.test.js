import { describe, expect, it } from 'vitest';
import { partyMapImage, partyMapCountry, PARTY_STREET_IMAGE } from '../shared/game/partyMapImage.js';
import { applyRaceFrame, buildRaceOrder, resolveQuizOptions } from '../shared/modes/party.js';
import { QUIZ_IDS, regionsOf } from '../shared/modes/client.js';
import { raceRounds, seededRng } from '../shared/modes/rounds.js';

it('keeps the street photo for the game and flags only official country maps', () => {
  expect(partyMapImage('all')).toBe('/initialGlobe.png');
  expect(partyMapImage('custom-world')).toBe(PARTY_STREET_IMAGE);
  expect(partyMapImage()).toBe(PARTY_STREET_IMAGE);
  expect(PARTY_STREET_IMAGE).toBe('/street1.jpg');
  expect(partyMapCountry('JP')).toBe('JP');
  for (const slug of ['all', 'jp', 'custom-world', '12', null, undefined]) {
    expect(partyMapCountry(slug)).toBeNull();
  }
});

describe('private quiz boards', () => {
  it('uses short defaults and keeps the timer in seconds until it enters game state', () => {
    expect(resolveQuizOptions(null, { mode: 'countries' }).active).toMatchObject({ raceCount: 50, islands: false });
    expect(resolveQuizOptions(null, { mode: 'states' }).active).toMatchObject({ raceCount: 20, region: 'US' });
    for (const mode of ['shapes', 'capitals']) {
      const { active, preference } = resolveQuizOptions(null, { mode, timePerRound: 40 });
      expect(active).toMatchObject({ rounds: 10, timePerRound: 40000 });
      expect(preference.seconds).toBe(40);
      expect(resolveQuizOptions(preference, { mode }).active).toEqual(active);
    }
  });

  it('offers playable, distinct lengths for every board, including the smallest boards', () => {
    for (const mode of QUIZ_IDS) {
      for (const region of regionsOf(mode)) {
        const { active, eligible, lengths } = resolveQuizOptions(null, { mode, region });
        const counts = lengths.map(length => length.count);
        expect(counts).toContain(active.raceCount ?? active.rounds);
        expect([...new Set(counts)].sort((a, b) => a - b)).toEqual(counts);
        for (const { count, choice } of lengths) {
          const result = resolveQuizOptions(null, { mode, region, lengthChoice: choice });
          expect(result.active.raceCount ?? result.active.rounds).toBe(count);
          expect(count).toBeLessThanOrEqual(eligible);
        }
      }
    }
    expect(resolveQuizOptions(null, { mode: 'states', region: 'AU' }).lengths).toEqual([{ count: 8, choice: 'all' }]);
  });

  it('restores a longer request after a small pool and preserves the World island choice', () => {
    const mode = 'shapes';
    const initial = resolveQuizOptions(null, { mode, lengthChoice: 20 });
    const small = resolveQuizOptions(initial.preference, { mode, region: 'Oceania' });
    expect(small.lengths.map(l => l.count)).toEqual([5, 6]);
    expect(resolveQuizOptions(small.preference, { mode, region: 'all' }).active.rounds).toBe(20);
    const world = resolveQuizOptions(null, { mode: 'countries', lengthChoice: 'all', islands: false });
    const europe = resolveQuizOptions(world.preference, { mode: 'countries', region: 'Europe' });
    expect(europe.active).toMatchObject({ islands: true, raceCount: 44 });
    expect(resolveQuizOptions(europe.preference, { mode: 'countries', region: 'all' }).active).toEqual(world.active);
    expect(resolveQuizOptions(world.preference, { mode: 'countries', islands: true }).eligible).toBeGreaterThan(world.eligible);
  });

  it.each([
    [null, 'badPatch'],
    [{ mode: 'languages' }, 'badMode'],
    [{ mode: 'classic' }, 'badMode'],
    [{ mode: 'states', region: 'Europe' }, 'badRegion'],
    [{ mode: 'shapes', islands: true }, 'badIslands'],
    [{ mode: 'countries', islands: 'false' }, 'badIslands'],
    [{ mode: 'countries', timePerRound: 30 }, 'timerOnRace'],
    [{ mode: 'states', lengthChoice: -1 }, 'badLength'],
    [{ mode: 'capitals', lengthChoice: 'all' }, 'badLength'],
    [{ mode: 'capitals', timePerRound: 30000 }, 'badTimer'],
  ])('rejects %j', (patch, error) => {
    expect(resolveQuizOptions(null, patch)).toEqual({ error });
  });

  it('samples the ranked board once, without repeats, keeping its first three', () => {
    const board = raceRounds({ mode: 'countries', region: 'all', micro: false, rng: seededRng(5) });
    const all = board.map(row => row.country);
    const codes = buildRaceOrder(board, 50, seededRng(10));
    expect(codes.slice(0, 3)).toEqual(all.slice(0, 3));
    expect(codes).toHaveLength(50);
    expect(new Set(codes).size).toBe(50);
    expect(codes).toEqual(all.filter(code => codes.includes(code)));
    expect(buildRaceOrder(board, board.length)).toEqual(all);
    expect(() => buildRaceOrder(board, board.length + 1)).toThrow();
    expect(() => buildRaceOrder([...board, board[0]], 10)).toThrow();
  });
});

describe('private race updates before or after the map mounts', () => {
  const gd = { state: 'guess', runId: 'run' };
  const snapshot = { type: 'raceSnapshot', runId: 'run', seq: 1, seats: [{ id: 'a', count: 0 }], progress: { a: 0 } };
  const progress = { type: 'raceProgress', runId: 'run', seq: 2, changes: [{ id: 'a', count: 1 }], deadlineAt: 99 };

  it('merges once and rolls an optimistic pick back on an authoritative replay', () => {
    const start = applyRaceFrame(gd, snapshot);
    const advanced = applyRaceFrame(start, progress);
    expect(advanced.race).toMatchObject({ seats: [{ id: 'a', count: 1 }], progress: { a: 1 }, deadlineAt: 99, snapshotVersion: 1 });
    expect(start.race.progress.a).toBe(0);
    expect(applyRaceFrame(advanced, progress)).toBe(advanced);
    expect(applyRaceFrame(advanced, snapshot)).toBe(advanced);
    expect(applyRaceFrame(start, snapshot).race.snapshotVersion).toBe(2);
  });

  it('waits for a snapshot after a gap instead of overwriting missing seats', () => {
    const start = applyRaceFrame(gd, snapshot);
    const gap = applyRaceFrame(start, { ...progress, seq: 3 });
    expect(gap.race.needsSync).toBe(true);
    expect(applyRaceFrame(gap, progress)).toBe(gap);
    const restored = applyRaceFrame(gap, { ...snapshot, seq: 3, progress: { a: 2 } });
    expect(restored.race.needsSync).toBeFalsy();
    expect(restored.race.progress.a).toBe(2);
  });

  it('ignores prior runs, lobby updates and progress after the finish', () => {
    expect(applyRaceFrame(gd, progress)).toBe(gd);
    expect(applyRaceFrame(gd, { ...snapshot, runId: 'stale' })).toBe(gd);
    const lobby = { ...gd, state: 'waiting' };
    expect(applyRaceFrame(lobby, snapshot)).toBe(lobby);
    const end = applyRaceFrame(applyRaceFrame(gd, snapshot), { type: 'raceFinish', runId: 'run', standings: [], seq: 2 });
    expect(applyRaceFrame(end, { ...progress, seq: 3 })).toBe(end);
  });
});
