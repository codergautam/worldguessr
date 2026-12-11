// public/modes/facts/<lang>.json: the round screens' facts and capital names
// in each language (components/quiz/translatedHost.js). The kit picks a
// country fact by its index, so every list keeps the English count and order.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { CAPITALS } from '@mapfinder/quiz-kit/core';

const LANGS = ['de', 'es', 'fr', 'ru'];
const dist = path.resolve('node_modules/@mapfinder/quiz-kit/dist');
const chunk = (prefix) => import(`file:///${path.join(dist, fs.readdirSync(dist).find((f) => f.startsWith(prefix))).replace(/\\/g, '/')}`).then((m) => m.default);
const capitalKey = (code) => `${CAPITALS[code][0]}|${CAPITALS[code][1]}`.toLowerCase();

describe('translated quiz facts', async () => {
  const countryFacts = await chunk('countryFacts-');
  const capitalFacts = await chunk('capitalFacts-');
  for (const lang of LANGS) {
    it(`${lang}: has every capital name and fact list, at the English counts`, () => {
      const file = JSON.parse(fs.readFileSync(new URL(`../public/modes/facts/${lang}.json`, import.meta.url), 'utf8'));
      expect(Object.keys(file)).toEqual(['capitalNames', 'countries', 'capitals']);
      expect(Object.keys(file.capitalNames).sort()).toEqual(Object.keys(CAPITALS).sort());
      expect(Object.keys(file.countries).sort()).toEqual(Object.keys(countryFacts).sort());
      expect(Object.keys(file.capitals).sort()).toEqual(Object.keys(CAPITALS).sort());
      const bad = [];
      for (const [code, list] of Object.entries(file.countries)) if (list.length !== countryFacts[code].length) bad.push(`countries.${code}`);
      for (const [code, list] of Object.entries(file.capitals)) if (list.length !== capitalFacts[capitalKey(code)].length) bad.push(`capitals.${code}`);
      for (const s of [...Object.values(file.capitalNames), ...Object.values(file.countries).flat(), ...Object.values(file.capitals).flat()]) {
        if (typeof s !== 'string' || !s.trim() || /[–—]/.test(s)) bad.push(JSON.stringify(s).slice(0, 60));
      }
      expect(bad).toEqual([]);
    });
  }
});
