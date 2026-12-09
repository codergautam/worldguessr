import { describe, it, expect, vi } from 'vitest';
import { getMode } from '../shared/modes/catalog.js';
import { bestId, isBetter, runBody } from '../shared/modes/run.js';
import { readBest, saveBest } from '../components/quiz/runStore.js';
import { fmtBest, regionKey, HUB_ORDER, QUIZ_IDS } from '../shared/modes/client.js';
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
