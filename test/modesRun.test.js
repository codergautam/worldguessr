import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import { getMode } from '../shared/modes/catalog.js';
import { bestId, bestBoards, bestIds, hubBoard, isBetter, runBody } from '../shared/modes/run.js';
import { readBest, saveBest } from '../components/quiz/runStore.js';
import {
  fmtBest, regionKey, HUB_ORDER, QUIZ_IDS, regionsOf, defaultRegion, isRegionOf, regionStoreKey, regionLabel, islandOption, playChoice, hubAskKeys,
} from '../shared/modes/client.js';
import en from '../public/locales/en/common.json';
import { REGIONS } from '../shared/modes/catalog.js';

describe('a quiz run (shared by web and mobile)', () => {
  it('a score beats a lower best; a race time beats a slower one', () => {
    expect(isBetter('shapes', 100, 0)).toBe(true);
    expect(isBetter('shapes', 100, 100)).toBe(false);
    expect(isBetter('shapes', 90, 100)).toBe(false);
    expect(isBetter('countries', 60000, 0)).toBe(true);
    expect(isBetter('countries', 50000, 60000)).toBe(true);
    expect(isBetter('countries', 60000, 60000)).toBe(false);
    expect(isBetter('countries', 70000, 60000)).toBe(false);
  });

  it('keeps a best per board: the race with island nations has its own', () => {
    expect(bestId('countries')).toBe('countries');
    expect(bestId('countries', 'all')).toBe('countries');
    expect(bestId('countries', 'islands')).toBe('countries_islands');
    expect(bestId('shapes')).toBe('shapes');
  });

  it('keeps a best per country for States, and lists every board', () => {
    expect(bestId('states', 'US')).toBe('states_US');
    expect(bestId('states', 'DE')).toBe('states_DE');
    // a word that is not one of its regions is not a board
    expect(bestId('states', 'Europe')).toBe('states');
    expect(bestId('countries', 'US')).toBe('countries');
    expect(bestBoards('countries')).toEqual([undefined, 'islands']);
    expect(bestBoards('shapes')).toEqual([undefined]);
    expect(bestBoards('states')).toEqual(regionsOf('states'));
    expect(bestIds('countries')).toEqual(['countries', 'countries_islands']);
    expect(bestIds('states')[0]).toBe('states_US');
    expect(bestIds('states')).toHaveLength(12);
  });

  it('shows the best of the board the hub picks', () => {
    expect(hubBoard('states', 'CA', false)).toBe('CA');
    expect(hubBoard('states', 'CA', true)).toBe('CA');
    expect(hubBoard('countries', 'all', false)).toBeUndefined();
    expect(hubBoard('countries', 'all', true)).toBe('islands');
    // a continent run sets no best, so none shows
    expect(hubBoard('countries', 'Europe', false)).toBeNull();
    expect(hubBoard('shapes', 'Europe', false)).toBeUndefined();
  });

  it('puts the player country first for States only, falling back to the US', () => {
    const boards = [...regionsOf('states')];
    for (const code of boards) {
      expect(defaultRegion('states', code)).toBe(code);
      expect(regionsOf('states', code)).toEqual([code, ...boards.filter(r => r !== code)]);
    }
    expect(defaultRegion('states', 'de')).toBe('DE');
    for (const code of ['JP', '', null, undefined]) {
      expect(regionsOf('states', code)).toEqual(boards);
      expect(defaultRegion('states', code)).toBe('US');
    }
    expect(regionsOf('countries', 'DE')).toBe(REGIONS);
  });

  it('gives States its own regions: countries, the first the default', () => {
    expect(regionsOf('states')).toEqual(['US', 'CA', 'MX', 'BR', 'GB', 'DE', 'FR', 'ES', 'IT', 'NL', 'IN', 'AU']);
    expect(defaultRegion('states')).toBe('US');
    expect(regionsOf('countries')).toBe(REGIONS);
    expect(defaultRegion('countries')).toBe('all');
    expect(isRegionOf('states', 'Europe')).toBe(false);
    expect(isRegionOf('countries', 'US')).toBe(false);
    // the continent modes share one stored choice; States keeps its own
    expect(regionStoreKey('countries')).toBe(regionStoreKey('shapes'));
    expect(regionStoreKey('states')).not.toBe(regionStoreKey('countries'));
    const host = { t: (k) => `t:${k}`, countryName: (c) => `n:${c}` };
    expect(regionLabel('states', 'DE', host)).toBe('n:DE');
    expect(regionLabel('countries', 'Europe', host)).toBe('t:continentEurope');
    expect(regionLabel('countries', 'all', host)).toBe('t:allCountries');
  });

  it('only offers island nations on the Countries world board', () => {
    for (const id of QUIZ_IDS) {
      for (const region of regionsOf(id)) {
        expect(islandOption(id, region), id + region).toBe(id === 'countries' && region === 'all');
      }
    }
  });

  it('starts what the hub picked', () => {
    // States: the country, never island nations
    expect(playChoice('states', 'IN', true)).toEqual({ region: 'IN', islands: false });
    expect(playChoice('states', 'Europe', false)).toEqual({ region: 'US', islands: false });
    // the race's world board takes the check; a continent is played in full
    expect(playChoice('countries', 'all', false)).toEqual({ region: 'all', islands: false });
    expect(playChoice('countries', 'all', true)).toEqual({ region: 'all', islands: true });
    expect(playChoice('countries', 'Asia', false)).toEqual({ region: 'Asia', islands: true });
    expect(playChoice('shapes', 'Asia', true)).toEqual({ region: 'Asia', islands: false });
  });

  it('has a hub line for every States country, and its other strings', () => {
    for (const r of regionsOf('states')) {
      const [own] = hubAskKeys('states', r);
      expect(en[own], own).toContain(String(getMode('states').boardSizes[r]));
    }
    expect(hubAskKeys('shapes', 'Asia')).toEqual(['quizShapesAsk', 'quizShapesPrompt']);
    // no line under its question on the hub (the owner, Dec 9)
    expect(en.quizStatesTagline).toBeUndefined();
    for (const lang of ['de', 'es', 'fr', 'ru']) {
      const t = JSON.parse(fs.readFileSync(new URL(`../public/locales/${lang}/common.json`, import.meta.url), 'utf8'));
      for (const r of regionsOf('states')) {
        expect(t[`quizStatesAsk${r}`], `${lang}: ${r}`).toContain(String(getMode('states').boardSizes[r]));
      }
      for (const k of ['quizStates', 'quizStatesPrompt', 'quizStatesTabTitle', 'quizStatesDescMeta']) {
        expect(t[k], `${lang}: ${k}`).toBeTruthy();
      }
    }
  });

  it('web stores the two race boards apart', () => {
    const kept = new Map();
    vi.stubGlobal('window', { localStorage: { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)) } });
    try {
      saveBest('countries', 600000);
      saveBest('countries', 900000, 'islands');
      expect(readBest('countries')).toBe(600000);
      expect(readBest('countries', 'islands')).toBe(900000);
      // a slower run on the longer board keeps its best; a faster one sets it
      saveBest('countries', 950000, 'islands');
      expect(readBest('countries', 'islands')).toBe(900000);
      saveBest('countries', 800000, 'islands');
      expect(readBest('countries', 'islands')).toBe(800000);
      expect(readBest('countries')).toBe(600000);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('builds the storeGame body from the round records', () => {
    const history = [{
      guessLat: 1, guessLong: 2, lat: 3, long: 4, usedHint: 1, timeTaken: 7, xpEarned: 20, points: 5000,
      country: 'FR', mode: 'shapes',
    }];
    const body = runBody({ spec: getMode('shapes'), region: 'Europe', history });
    expect(body).toMatchObject({ official: true, location: 'all', mode: 'shapes', region: 'Europe' });
    expect(body.rounds[0]).toMatchObject({
      lat: 1, long: 2, actualLat: 3, actualLong: 4, panoId: null, usedHint: true, maxDist: 20000,
      roundTime: 7, xp: 20, points: 5000, country: 'FR', mode: 'shapes',
    });
    // The secret is the caller's to add.
    expect(body.secret).toBeUndefined();
    // A mode without regions sends none.
    expect(runBody({ spec: getMode('languages'), region: 'Europe', history }).region).toBeUndefined();
  });

  it('formats a best and names every region', () => {
    expect(fmtBest('countries', 125000)).toBe('2:05');
    expect(fmtBest('shapes', 0)).toBe('0');
    for (const r of REGIONS) expect(en[regionKey(r)], r).toBeTruthy();
    expect([...HUB_ORDER].sort()).toEqual([...QUIZ_IDS].sort());
    // Languages is a kit mode WorldGuessr does not offer (shared/modes/catalog.js).
    expect(QUIZ_IDS).not.toContain('languages');
    expect(getMode('languages').enabled).toBe(false);
  });
});
