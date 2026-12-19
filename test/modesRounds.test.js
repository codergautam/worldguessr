// shared/modes/rounds.js: the shared round generator (server parties and
// browser singleplayer draw from the same function).
import { describe, it, expect } from 'vitest';
import { generateRounds, pickLanguageChoices, choicePoint, seededRng } from '../shared/modes/rounds.js';
// The race's order comes straight from the kit (WG has no wrapper for it).
import { haversineKm, raceRounds, MICRO_STATES } from '@mapfinder/quiz-kit/core';
import { QUIZ_COUNTRIES, QUIZ_COUNTRY_BY_CODE } from '../shared/modes/data/countries.js';
import { QUIZ_LANGUAGES, QUIZ_LANGUAGE_BY_ID } from '../shared/modes/data/languages.js';

const codes = (rounds) => rounds.map((r) => r.country);

describe('generateRounds', () => {
  it('is deterministic for a seed and honours count', () => {
    const a = generateRounds({ mode: 'flags', count: 10, rng: seededRng(1) });
    const b = generateRounds({ mode: 'flags', count: 10, rng: seededRng(1) });
    expect(a).toEqual(b);
    expect(a).toHaveLength(10);
    for (const r of a) {
      expect(r.mode).toBe('flags');
      expect(QUIZ_COUNTRY_BY_CODE[r.country]).toBeTruthy();
      expect(r.lat).toBe(QUIZ_COUNTRY_BY_CODE[r.country].lat);
      expect(r.long).toBe(QUIZ_COUNTRY_BY_CODE[r.country].long);
    }
  });

  it('never repeats while the pool lasts, and only repeats after exhausting it', () => {
    const easyEurope = QUIZ_COUNTRIES.filter((c) => c.continent === 'Europe' && c.tier <= 2).length;
    const allEurope = QUIZ_COUNTRIES.filter((c) => c.continent === 'Europe').length;
    const distinct = generateRounds({ mode: 'flags', count: allEurope, region: 'Europe', rng: seededRng(3) });
    expect(new Set(codes(distinct)).size).toBe(allEurope);
    // The first draws come from the easy tiers before any micro-state appears.
    const firstEasy = codes(distinct).slice(0, easyEurope);
    expect(firstEasy.every((c) => QUIZ_COUNTRY_BY_CODE[c].tier <= 2)).toBe(true);
    const over = generateRounds({ mode: 'flags', count: allEurope + 5, region: 'Europe', rng: seededRng(3) });
    expect(over).toHaveLength(allEurope + 5);
  });

  it('respects the region filter', () => {
    const rounds = generateRounds({ mode: 'flags', count: 20, region: 'Africa', rng: seededRng(9) });
    expect(codes(rounds).every((c) => QUIZ_COUNTRY_BY_CODE[c].continent === 'Africa')).toBe(true);
  });

  it('skips excluded codes', () => {
    const rounds = generateRounds({ mode: 'flags', count: 30, region: 'South America', rng: seededRng(2), exclude: ['BR', 'AR'] });
    expect(codes(rounds)).not.toContain('BR');
    expect(codes(rounds)).not.toContain('AR');
  });

  it('shapes only draws countries whose silhouette is usable', () => {
    const rounds = generateRounds({ mode: 'shapes', count: 40, rng: seededRng(5) });
    expect(codes(rounds).every((c) => QUIZ_COUNTRY_BY_CODE[c].shapeOk)).toBe(true);
  });

  it('language rounds carry text, 6 unique choices including the answer, and a pool country', () => {
    const rounds = generateRounds({ mode: 'languages', count: 10, rng: seededRng(11) });
    for (const r of rounds) {
      const lang = QUIZ_LANGUAGE_BY_ID[r.lang];
      expect(lang).toBeTruthy();
      expect(r.text).toBe(lang.text);
      expect(r.choices).toHaveLength(6);
      expect(new Set(r.choices).size).toBe(6);
      expect(r.choices).toContain(r.lang);
      expect(r.country).toBe(lang.country);
      expect(QUIZ_COUNTRY_BY_CODE[r.country]).toBeTruthy();
      expect(r.spokenIn).toEqual(lang.spokenIn);
    }
    expect(new Set(rounds.map((r) => r.lang)).size).toBe(10);
  });

  it('ignores region for modes without regions', () => {
    const a = generateRounds({ mode: 'languages', count: 5, region: 'Africa', rng: seededRng(4) });
    const b = generateRounds({ mode: 'languages', count: 5, region: 'all', rng: seededRng(4) });
    expect(a).toEqual(b);
  });

  it('manifest modes need a pool and map items to rounds', () => {
    expect(() => generateRounds({ mode: 'landmarks', count: 1, rng: seededRng(1) })).toThrow(/empty pool/);
    const pool = [{ id: 'eiffel', country: 'FR', lat: 48.8584, long: 2.2945, label: 'Eiffel Tower', image: { url: 'https://x/y.jpg' } }];
    const [r] = generateRounds({ mode: 'landmarks', count: 1, pool, rng: seededRng(1) });
    expect(r).toMatchObject({ mode: 'landmarks', id: 'eiffel', country: 'FR', lat: 48.8584, long: 2.2945, label: 'Eiffel Tower' });
  });

  it('refuses classic, unknown modes and bad counts', () => {
    expect(() => generateRounds({ mode: 'classic', count: 5 })).toThrow(/not a quiz mode/);
    expect(() => generateRounds({ mode: 'nope', count: 5 })).toThrow(/not a quiz mode/);
    expect(() => generateRounds({ mode: 'flags', count: 0 })).toThrow(/bad count/);
  });
});

describe('pickLanguageChoices', () => {
  it('prefers the same script for distractors', () => {
    let sameScript = 0, total = 0;
    for (let seed = 0; seed < 50; seed++) {
      const choices = pickLanguageChoices('ru', 6, seededRng(seed));
      expect(choices).toHaveLength(6);
      expect(new Set(choices).size).toBe(6);
      expect(choices).toContain('ru');
      for (const id of choices) {
        if (id === 'ru') continue;
        total++;
        if (QUIZ_LANGUAGE_BY_ID[id].script === 'Cyrl') sameScript++;
      }
    }
    // Four other Cyrillic languages exist; they should dominate the picks.
    expect(sameScript / total).toBeGreaterThan(0.5);
  });

  it('works for every language in the pool', () => {
    for (const l of QUIZ_LANGUAGES) {
      const choices = pickLanguageChoices(l.id, 6, seededRng(1));
      expect(choices).toContain(l.id);
      expect(new Set(choices).size).toBe(6);
    }
  });
});

describe('choicePoint', () => {
  it('returns the label point of the chosen language country, null otherwise', () => {
    expect(choicePoint('languages', 'fr')).toEqual({ lat: QUIZ_COUNTRY_BY_CODE.FR.lat, long: QUIZ_COUNTRY_BY_CODE.FR.long });
    expect(choicePoint('languages', 'zz')).toBeNull();
    expect(choicePoint('flags', 'fr')).toBeNull();
  });
});

describe('raceRounds', () => {
  const GIANTS = ['US', 'CA', 'MX', 'BR', 'AR', 'RU', 'CN', 'IN', 'AU', 'JP', 'GB', 'FR', 'DE', 'IT', 'ES', 'EG', 'ZA'];

  it('offers 40 small nations on World and keeps them on their continent boards', () => {
    const standard = codes(raceRounds({ micro: false }));
    const full = codes(raceRounds({ micro: true }));
    const optional = [...MICRO_STATES, 'BN', 'TL', 'GM', 'DJ', 'GW', 'GQ'];
    // The hub explains the split using the map's under-10,000 km² tier.
    expect(optional.filter((c) => QUIZ_COUNTRY_BY_CODE[c].tier === 3)).toHaveLength(31);
    for (const c of ['GM', 'FJ']) expect(QUIZ_COUNTRY_BY_CODE[c].tier).toBe(2);
    expect(standard).toHaveLength(155);
    expect(standard).toEqual(expect.arrayContaining(['ME', 'LU']));
    expect(full).toHaveLength(195);
    expect(full.filter((c) => !standard.includes(c)).sort()).toEqual(optional.sort());
    for (const region of ['Asia', 'Africa']) {
      const board = codes(raceRounds({ region, micro: true }));
      expect(board).toEqual(expect.arrayContaining(optional.filter((c) => QUIZ_COUNTRY_BY_CODE[c].continent === region)));
    }
  });

  it('plays every country of the board once, the same way for a seed', () => {
    const a = codes(raceRounds({ rng: seededRng(1) }));
    expect(a).toEqual(codes(raceRounds({ rng: seededRng(1) })));
    expect(a).not.toEqual(codes(raceRounds({ rng: seededRng(2) })));
    expect(new Set(a).size).toBe(a.length);
    expect([...a].sort()).toEqual(codes(raceRounds({ rng: seededRng(2) })).sort());
  });

  it('keeps most consecutive World targets on the same side of the globe', () => {
    for (const micro of [false, true]) {
      let jumps = 0;
      let steps = 0;
      for (let seed = 1; seed <= 50; seed++) {
        const order = raceRounds({ micro, rng: seededRng(seed) });
        for (let i = 1; i < order.length; i++) {
          const a = order[i - 1], b = order[i];
          if (haversineKm(a.lat, a.long, b.lat, b.long) > 10000) jumps++;
          steps++;
        }
      }
      expect(jumps / steps).toBeLessThan(0.1);
    }
  });

  it('starts with the countries everyone knows and ends with the hardest', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const order = codes(raceRounds({ rng: seededRng(seed) }));
      // Most of the first ten are giants, and every giant is out early.
      expect(order.slice(0, 10).filter((c) => GIANTS.includes(c)).length).toBeGreaterThanOrEqual(7);
      expect(Math.max(...GIANTS.map((c) => order.indexOf(c)))).toBeLessThan(40);
      // No tiny state before the last quarter of the run.
      const firstTiny = order.findIndex((c) => QUIZ_COUNTRY_BY_CODE[c].tier === 3);
      expect(firstTiny).toBeGreaterThan(order.length * 0.75);
    }
  });

  it('keeps the order easy to hard on a region board and with the islands on', () => {
    const tier = (c) => QUIZ_COUNTRY_BY_CODE[c].tier;
    const mean = (list) => list.reduce((s, c) => s + tier(c), 0) / list.length;
    const europe = codes(raceRounds({ region: 'Europe', rng: seededRng(5) }));
    expect(mean(europe.slice(0, 10))).toBeLessThan(mean(europe.slice(-10)));
    const all = codes(raceRounds({ micro: true, rng: seededRng(5) }));
    expect(mean(all.slice(0, 40))).toBeLessThan(mean(all.slice(-40)));
    expect(all.slice(-20).every((c) => tier(c) >= 2)).toBe(true);
  });

  it('builds the Easy and Medium boards as the first steps of the All board', () => {
    const easy = codes(raceRounds({ level: 'easy', rng: seededRng(3) }));
    const medium = codes(raceRounds({ level: 'medium', rng: seededRng(3) }));
    const all = codes(raceRounds({ level: 'all', rng: seededRng(3) }));
    expect(easy).toHaveLength(50);
    expect(medium).toHaveLength(100);
    expect(easy.every((c) => medium.includes(c))).toBe(true);
    expect(medium.every((c) => all.includes(c))).toBe(true);
    expect(GIANTS.every((c) => easy.includes(c))).toBe(true);
    // Well-known countries are on the beginner board, the obscure ones are not.
    for (const c of ['LK', 'BD', 'IR', 'NZ', 'CH']) expect(easy).toContain(c);
    for (const c of ['ER', 'KG', 'TD', 'DJ']) expect(easy).not.toContain(c);
  });

  it('brings big well-known countries out early on the All board', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const order = codes(raceRounds({ rng: seededRng(seed) }));
      // Sri Lanka and Bangladesh used to come after Eritrea and Kyrgyzstan.
      for (const c of ['LK', 'BD']) {
        expect(order.indexOf(c)).toBeLessThan(order.indexOf('ER'));
        expect(order.indexOf(c)).toBeLessThan(order.indexOf('KG'));
      }
    }
  });

  it('puts well-known countries before unfamiliar ones after the first 100', () => {
    const known = ['QA', 'SK', 'CR', 'LB', 'GE'];
    const unfamiliar = ['TD', 'BF', 'NE', 'CF', 'ER', 'BJ', 'GA', 'TJ'];
    const sum = { known: 0, unfamiliar: 0 };
    for (let seed = 1; seed <= 100; seed++) {
      const order = codes(raceRounds({ rng: seededRng(seed) }));
      // Never an unfamiliar country in the first 100 of the world board.
      for (const c of unfamiliar) expect(order.indexOf(c)).toBeGreaterThanOrEqual(100);
      for (const c of known) sum.known += order.indexOf(c) / known.length;
      for (const c of unfamiliar) sum.unfamiliar += order.indexOf(c) / unfamiliar.length;
    }
    // The bands blend a little run to run; on average the known ones lead by far.
    expect(sum.unfamiliar / 100 - sum.known / 100).toBeGreaterThan(15);
  });

  it('keeps island states off Easy and Medium, and tops a small continent up', () => {
    const easyIslands = codes(raceRounds({ level: 'easy', micro: true }));
    expect(easyIslands.some((c) => MICRO_STATES.includes(c))).toBe(false);
    expect(codes(raceRounds({ level: 'easy', region: 'Africa' }))).toHaveLength(10);
    expect(codes(raceRounds({ level: 'easy', region: 'South America' })).length).toBeGreaterThanOrEqual(10);
    // An unknown level is the full board.
    expect(codes(raceRounds({ level: 'nope' }))).toHaveLength(codes(raceRounds()).length);
  });
});
