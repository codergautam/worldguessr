// components/modes/quizClient.js: the pure client glue for the quiz modes
// (mode lookup, landing paths, the round record fields, flag URLs).
import {
  describe,
  it,
  expect } from 'vitest';
import fs from 'node:fs';
import { LOCALES, pageLocale, withoutLocale } from '../lib/basePath.js';
import { quizRoutes } from '../lib/quizRoutes.js';
import { QUIZ_LANDINGS, landingPath } from '../shared/modes/landings.js';
import {
  quizOf,
  QUIZ_PATHS,
  quizModeFromPath,
  quizRoundFields,
  flagSrc,
  QUIZ_IDS,
} from '../components/modes/quizClient.js';

describe('quizOf', () => {
  it('is null for classic and missing modes', () => {
    expect(quizOf('classic')).toBeNull();
    expect(quizOf(undefined)).toBeNull();
    expect(quizOf(null)).toBeNull();
  });

  it('returns the spec for a quiz mode', () => {
    expect(quizOf('flags')).toMatchObject({ id: 'flags', input: 'map' });
  });
});

describe('landing paths', () => {
  it('includes each hub and playable board once per language, with English at the root', () => {
    const paths = ['/quizzes', ...Object.values(QUIZ_PATHS), ...QUIZ_LANDINGS.map(landingPath)];
    expect(quizRoutes).toHaveLength(paths.length * LOCALES.length);
    for (const lang of LOCALES) {
      const localized = quizRoutes.filter((r) => r.lang === lang).map((r) => r.path);
      expect(localized).toEqual(paths.map((path) => lang === 'en' ? path : '/' + lang + path));
      expect(localized.map(withoutLocale)).toEqual(paths);
      for (const path of localized) expect(pageLocale(path + '?islands=1')).toBe(lang);
    }
    expect(pageLocale('/quizzes-old')).toBeNull();
    expect(withoutLocale('/france')).toBe('/france');
  });

  it('maps each quiz to its root path', () => {
    expect(QUIZ_PATHS.flags).toBeUndefined(); // merged into countries; pages/quizzes/flags.js opens that screen
    expect(QUIZ_PATHS.countries).toBe('/quizzes/countries');
  });

  it('reads the mode back from a path', () => {
    expect(quizModeFromPath('/quizzes/countries')).toBe('countries');
    expect(quizModeFromPath('/quizzes/countries/')).toBe('countries');
    expect(quizModeFromPath('/quizzes/flags')).toBeNull();
    // The old root paths are not quiz URLs any more.
    expect(quizModeFromPath('/countries')).toBeNull();
  });

  it('ignores localized and unrelated paths', () => {
    expect(quizModeFromPath('/es/flags')).toBeNull();
    expect(quizModeFromPath('/daily')).toBeNull();
    expect(quizModeFromPath(undefined)).toBeNull();
  });
});

describe('quizRoundFields', () => {
  it('adds nothing to a classic round', () => {
    expect(quizRoundFields({ lat: 1, long: 2, panoId: 'p' })).toEqual({});
    expect(quizRoundFields({ lat: 1, long: 2, mode: 'classic' }, { choice: 'fr' })).toEqual({});
  });

  it('keeps mode and country and drops undefined keys on a flags round', () => {
    const out = quizRoundFields(
      { lat: 46, long: 2, mode: 'flags', country: 'FR' },
      { guessCountry: 'BE', choice: undefined },
    );
    expect(out).toEqual({ mode: 'flags', country: 'FR', guessCountry: 'BE' });
    for (const k of ['lang', 'text', 'choices', 'spokenIn', 'label', 'image', 'choice']) {
      expect(Object.prototype.hasOwnProperty.call(out, k)).toBe(false);
    }
  });
});

describe('flagSrc', () => {
  it('builds a flagcdn URL with a lower-case code', () => {
    expect(flagSrc('fr', 40)).toBe('https://flagcdn.com/w40/fr.png');
    expect(flagSrc('FR', 40)).toBe('https://flagcdn.com/w40/fr.png');
  });
});
