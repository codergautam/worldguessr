import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { partyMapImage, partyMapCountry, PARTY_STREET_IMAGE } from '../shared/game/partyMapImage.js';
import { applyRaceFrame, buildRaceOrder, partyQuizLabels, resolveQuizOptions } from '../shared/modes/party.js';
import { QUIZ_IDS, quizOf, regionsOf } from '../shared/modes/client.js';
import { prepareQuizOptions } from '../ws/partyOptions.js';
import { raceRounds, seededRng } from '../shared/modes/rounds.js';

const playtest = vi.hoisted(() => ({ QUIZ_TEST_ROUNDS: 0 }));
vi.mock('../shared/dev/quizDevShort.js', () => playtest);

it('keeps the street photo for the game and flags only official country maps', () => {
  expect(partyMapImage('all')).toBe('/world-tile.jpg');
  expect(partyMapImage('custom-world')).toBe('/continents-tile.jpg');
  expect(partyMapImage('jp')).not.toBe(PARTY_STREET_IMAGE);
  expect(partyMapImage()).toBe(PARTY_STREET_IMAGE);
  expect(PARTY_STREET_IMAGE).toBe('/street1.jpg');
  expect(partyMapCountry('JP')).toBe('JP');
  for (const slug of ['all', 'jp', 'custom-world', '12', null, undefined]) {
    expect(partyMapCountry(slug)).toBeNull();
  }
});

it('has a static thumbnail for every party quiz even when the previous map was World', () => {
  for (const id of QUIZ_IDS) {
    const path = partyMapImage('all', id);
    expect(path).toBe(`/modes/party/${id}.png`);
    expect(statSync(new URL('../public' + path, import.meta.url)).size).toBeGreaterThan(0);
  }
});

it('uses a distinct local thumbnail for each States board only', () => {
  const images = new Set();
  for (const region of regionsOf('states')) {
    const path = partyMapImage('all', 'states', region);
    expect(statSync(new URL('../public' + path, import.meta.url)).size).toBeGreaterThan(0);
    images.add(path);
    for (const id of QUIZ_IDS.filter(id => id !== 'states')) {
      expect(partyMapImage('all', id, region)).toBe(partyMapImage('all', id));
    }
  }
  expect(images.size).toBe(regionsOf('states').length);
  expect(partyMapImage('all', 'states', 'XX')).toBe(partyMapImage('all', 'states'));
});

describe('private quiz boards', () => {
  it('limits both the picker and the generated game during a short playtest', ({ onTestFinished }) => {
    playtest.QUIZ_TEST_ROUNDS = 2;
    onTestFinished(() => { playtest.QUIZ_TEST_ROUNDS = 0; });
    for (const mode of QUIZ_IDS) {
      for (const region of regionsOf(mode)) {
        const { lengths, active, order, locations } = prepareQuizOptions(null, { mode, region, lengthChoice: 'all' });
        expect(lengths.map(option => option.count)).toEqual([2]);
        expect(active.raceCount ?? active.rounds).toBe(2);
        expect(order ?? locations).toHaveLength(2);
      }
    }
  });

  it('names the targets and marks only complete boards as All', () => {
    const en = JSON.parse(readFileSync(new URL('../public/locales/en/common.json', import.meta.url)));
    const t = (key, vars) => en[key].replace('{{count}}', vars?.count);
    for (const [mode, region, unit] of [
      ['countries', 'all', 'Countries'], ['shapes', 'Oceania', 'Countries'],
      ['capitals', 'all', 'Capitals'], ['states', 'US', 'States'],
      ['states', 'DE', 'States'], ['states', 'NL', 'Provinces'], ['states', 'CA', 'Regions'],
    ]) {
      const { label, summary, option } = partyQuizLabels(t, mode, region);
      const { eligible, lengths } = resolveQuizOptions(null, { mode, region });
      expect(label).toBe(mode === 'capitals' ? 'Rounds' : unit);
      expect(summary(eligible)).toBe(`${eligible} ${unit.toLowerCase()}`);
      for (const { count } of lengths) {
        expect(option(count, eligible)).toBe(count === eligible ? `All (${count})` : count);
      }
    }
  });

  it('uses party defaults and keeps the timer in seconds until it enters game state', () => {
    expect(resolveQuizOptions(null, { mode: 'countries' }).active).toMatchObject({ raceCount: 50, islands: false });
    expect(resolveQuizOptions(null, { mode: 'states' }).active).toMatchObject({ raceCount: 50, region: 'US' });
    const mode = 'capitals';
    const { active, preference } = resolveQuizOptions(null, { mode, timePerRound: 40 });
    expect(active).toMatchObject({ rounds: 10, timePerRound: 40000 });
    expect(preference.seconds).toBe(40);
    expect(resolveQuizOptions(preference, { mode }).active).toEqual(active);
  });

  it('runs Shapes parties on a shared race board with an outline for every target', () => {
    const mode = 'shapes';
    const { shapes } = JSON.parse(readFileSync(new URL('../public/modes/shapes.json', import.meta.url)));
    expect(quizOf(mode).race).toBeFalsy(); // Solo still scores attempts.
    for (const region of regionsOf(mode)) {
      const { active, eligible, order, locations } = prepareQuizOptions(null, { mode, region, lengthChoice: 'all' });
      expect(active.raceCount).toBe(eligible);
      expect(active.timePerRound).toBeUndefined();
      expect(locations).toEqual([]);
      expect(order.length).toBeGreaterThan(0);
      expect(new Set(order).size).toBe(eligible);
      expect(order.every(code => shapes[code]?.d)).toBe(true);
    }
  });

  it('offers playable, distinct lengths for every board, including the smallest boards', () => {
    for (const mode of QUIZ_IDS) {
      for (const region of regionsOf(mode)) {
        const { active, eligible, lengths } = resolveQuizOptions(null, { mode, region });
        const counts = lengths.map(length => length.count);
        expect(active.raceCount ?? active.rounds).toBe(counts[Math.floor((counts.length - 1) / 2)]);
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

  it('defaults every board to its middle length and keeps explicit choices', () => {
    const mode = 'countries';
    const world = resolveQuizOptions(null, { mode, region: 'all', islands: true, lengthChoice: 'default' });
    expect(world.active.raceCount).toBe(50);
    const africa = resolveQuizOptions(world.preference, { mode, region: 'Africa' });
    expect(africa.active.raceCount).toBe(25);
    expect(resolveQuizOptions(null, { mode: 'capitals', region: 'Oceania' }).active.rounds).toBe(10);
    expect(resolveQuizOptions(null, { mode: 'capitals', region: 'Oceania', lengthChoice: 'all' }).active.rounds).toBe(14);
    expect(resolveQuizOptions(null, { mode: 'capitals', lengthChoice: 'all' }).active.rounds).toBe(20);
    expect(resolveQuizOptions(africa.preference, { mode, region: 'all' }).active).toEqual(world.active);
    const shorter = resolveQuizOptions(world.preference, { mode, lengthChoice: 25 });
    expect(resolveQuizOptions(shorter.preference, { mode }).active.raceCount).toBe(25);
  });

  it('restores a longer request after a small pool and preserves the World island choice', () => {
    const mode = 'shapes';
    const initial = resolveQuizOptions(null, { mode, lengthChoice: 25 });
    const small = resolveQuizOptions(initial.preference, { mode, region: 'Oceania' });
    expect(small.lengths).toEqual([{ count: 6, choice: 'all' }]);
    expect(resolveQuizOptions(small.preference, { mode, region: 'all' }).active.raceCount).toBe(25);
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
    [{ mode: 'shapes', timePerRound: 30 }, 'timerOnRace'],
    [{ mode: 'countries', timePerRound: 30 }, 'timerOnRace'],
    [{ mode: 'states', lengthChoice: -1 }, 'badLength'],
    [{ mode: 'capitals', lengthChoice: 15 }, 'badLength'],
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
