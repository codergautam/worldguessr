// Client-side glue for the quiz modes, shared by web (components/modes/
// quizClient.js re-exports it) and mobile (@shared/modes/client). Pure helpers
// only. The registry itself is catalog.js.

import { MODES, DEFAULT_MODE, getMode, isQuizMode } from './catalog.js';
import { TRY_POINTS } from './score.js';

// The quiz spec for a mode id, or null for classic / unknown / missing.
export function quizOf(id) {
  return isQuizMode(id) ? getMode(id) : null;
}

// Singleplayer rounds where a click on a country is the answer (Flags,
// Shapes) play on QuizFind; every other round on QuizGame.
export function isFindMode(id) {
  const spec = quizOf(id);
  return !!spec && spec.input === 'map' && spec.target === 'country';
}

// Selectable quiz modes, in menu order.
export const QUIZ_IDS = Object.values(MODES)
  .filter((m) => m.id !== 'classic' && m.enabled)
  .map((m) => m.id);

// A mode's strings follow one convention, so a new mode only adds its text
// (public/locales/en/common.json): quiz<Id> (its name), quiz<Id>Prompt (the
// round's question and the one line on the Quizzes page), quiz<Id>TabTitle and quiz<Id>DescMeta (its landing page).
// test/modesCatalog.test.js fails when an enabled mode lacks one.
export function quizKey(id, part = '') {
  return `quiz${id[0].toUpperCase()}${id.slice(1)}${part}`;
}
const QUIZ_ALL_IDS = Object.keys(MODES).filter((id) => id !== DEFAULT_MODE);
const keysFor = (part) => Object.fromEntries(QUIZ_ALL_IDS.map((id) => [id, quizKey(id, part)]));
export const MODE_LABEL_KEYS = keysFor('');
export const MODE_PROMPT_KEYS = keysFor('Prompt');
// A group's heading on the Quizzes page: quizGroup<Group>.
export const groupKey = (group) => `quizGroup${group[0].toUpperCase()}${group.slice(1)}`;

export function flagSrc(code, width = 160) {
  return `https://flagcdn.com/w${width}/${String(code || '').toLowerCase()}.png`;
}

// The quiz fields a singleplayer round record carries into storeGame and the
// summary: what was shown plus what the player answered. Undefined values are
// dropped so classic records never grow keys.
export function quizRoundFields(loc, { guessCountry, choice } = {}) {
  if (!loc || !isQuizMode(loc.mode)) return {};
  const out = {
    mode: loc.mode,
    country: loc.country,
    lang: loc.lang,
    text: loc.text,
    choices: loc.choices,
    spokenIn: loc.spokenIn,
    label: loc.label,
    image: loc.image,
    guessCountry,
    choice,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

// ---- the Quizzes page ----
// Past this many modes the rows fall into groups (the catalog's `group`).
const GROUP_AFTER = 5;
export const HUB_GROUPED = QUIZ_IDS.length > GROUP_AFTER;
export const HUB_GROUPS = HUB_GROUPED ? [...new Set(QUIZ_IDS.map((id) => quizOf(id).group))] : [null];
export const HUB_ORDER = HUB_GROUPS.flatMap((g) => QUIZ_IDS.filter((id) => !g || quizOf(id).group === g));
// A race's record is a time; every other mode's is a score.
export const fmtBest = (id, v) => (quizOf(id)?.race ? `${Math.floor(v / 60000)}:${String(Math.floor((v % 60000) / 1000)).padStart(2, '0')}` : v.toLocaleString());
// The most a run can score: full points in every round. Null for a race.
export const maxBest = (id) => (!quizOf(id) || quizOf(id).race ? null : quizOf(id).defaultRounds * TRY_POINTS[0]);
// A region's string key (public/locales): the world, or its continent.
export const regionKey = (region) => (region === 'all' ? 'allCountries' : `continent${region.replace(/ /g, '')}`);
