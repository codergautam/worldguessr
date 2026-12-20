// Client-side glue for the quiz modes, shared by web (components/modes/
// quizClient.js re-exports it) and mobile (@shared/modes/client). Pure helpers
// only. The registry itself is catalog.js.

import { MODES, DEFAULT_MODE, REGIONS, getMode, isQuizMode } from './catalog.js';
import { TRY_POINTS } from './score.js';

// Start the round when the hub finishes fading out.
export const HUB_LAUNCH_MS = 320;

// Keep the release speed (px/ms) and accelerate until the sheet clears the screen.
// A cubic with evenly spaced x controls represents this quadratic exactly.
export function sheetDismissal(remaining, velocity) {
  const distance = Math.max(0, remaining);
  const speed = Math.max(0.5, Math.min(4, velocity));
  const endSpeed = Math.sqrt(speed * speed + 2 * 0.012 * distance);
  const slope = 2 * speed / (speed + endSpeed);
  return {
    duration: 2 * distance / (speed + endSpeed),
    curve: [1 / 3, slope / 3, 2 / 3, (1 + slope) / 3],
  };
}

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

// A regional board supplies its own outlines. Passing the world file too
// would draw the surrounding countries as a second border layer.
export function countriesUrlFor(id, url) {
  return quizOf(id)?.pool === 'board' ? undefined : url;
}

// Selectable quiz modes, in menu order.
export const QUIZ_IDS = Object.values(MODES)
  .filter((m) => m.id !== 'classic' && m.enabled)
  .map((m) => m.id);

const PATH_RE = new RegExp(`^/quizzes/(${QUIZ_IDS.join('|')})/?$`);
export function quizModeFromPath(pathname) {
  const m = PATH_RE.exec(pathname || '');
  return m ? m[1] : null;
}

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
export const fmtRaceTime = (v) => `${Math.floor(v / 60000)}:${String(Math.floor((v % 60000) / 1000)).padStart(2, '0')}`;
export const finishTime = (ms) => `${fmtRaceTime(ms)}.${String(Math.floor(ms % 1000)).padStart(3, '0')}`;
export function standingTime(ms) {
  const whole = Math.floor(ms / 1000);
  return whole >= 60 ? `${Math.floor(whole / 60)}m ${whole % 60}s` : `${whole}s`;
}
function preciseStandingTime(lang, ms) {
  const secs = (Math.floor(ms % 60000) / 1000).toLocaleString(lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  return ms >= 60000 ? `${Math.floor(ms / 60000)}m ${secs}s` : `${secs}s`;
}
export function standingTimeTitle(lang, ms, times) {
  const whole = Math.floor(ms / 1000);
  if (!times.some(time => time != null && time !== ms && Math.floor(time / 1000) === whole)) return undefined;
  return preciseStandingTime(lang, ms);
}
export const fmtBest = (id, v) => (quizOf(id)?.race ? fmtRaceTime(v) : v.toLocaleString());
export function leaderboardValue(mode, lang, rows, index) {
  const { value } = rows[index];
  if (!quizOf(mode)?.race) return fmtBest(mode, value);
  const whole = Math.floor(value / 1000);
  const tied = rows.some((row, i) => i !== index && Math.floor(row.value / 1000) === whole);
  return tied ? preciseStandingTime(lang, value) : standingTime(value);
}
// The most a run can score: full points in every round. Null for a race.
export const maxBest = (id) => (!quizOf(id) || quizOf(id).race ? null : quizOf(id).defaultRounds * TRY_POINTS[0]);
// A region's string key (public/locales): the world, or its continent.
export const regionKey = (region) => (region === 'all' ? 'allCountries' : `continent${region.replace(/ /g, '')}`);

// ---- regions ----
// A mode picks from the continents (REGIONS, the world first), or from its
// own list on its spec: States plays one country's board at a time, so its
// regions are the countries that have one. The first entry is the default.
export function regionsOf(id, countryCode) {
  const boards = quizOf(id)?.regions;
  if (!boards) return REGIONS;
  const country = countryCode?.toUpperCase();
  if (!country || boards[0] === country || !boards.includes(country)) return boards;
  return [country, ...boards.filter(r => r !== country)];
}
export const defaultRegion = (id, countryCode) => regionsOf(id, countryCode)[0];
export const isRegionOf = (id, region) => regionsOf(id).includes(region);
// Long country lists use the phone sheet’s country picker.
export const manyRegions = (id) => regionsOf(id).length > 8;
// The hub remembers one region for the continent modes together, and one for
// each mode that has its own list (a country is not a region of Capitals).
export const regionStoreKey = (id) => (quizOf(id)?.regions ? `wg_quiz_region_${id}` : 'wg_quiz_region');
// A region's name: a continent's string, or a country's name from the host
// (web and the app each have their own nameFromCode).
export const regionLabel = (id, region, { t, countryName }) => (quizOf(id)?.regions ? countryName(region) : t(regionKey(region)));
// A race with its own boards (States) has no island setting.
export function islandOption(id, region) {
  const q = quizOf(id);
  return !!q?.race && !q.regions && region === 'all';
}
// What Play starts from the hub's choices. Including small nations is a choice on the
// world board only: a continent is played in full, islands and all, and a
// mode with its own regions has no such choice.
export function playChoice(id, region, islands) {
  const q = quizOf(id);
  const r = q?.supportsRegion && isRegionOf(id, region) ? region : defaultRegion(id);
  return { region: r, islands: !!q?.race && !q.regions && (r !== 'all' || !!islands) };
}
// A mode's line on the hub: the one for the chosen region where a mode with
// its own regions has one (quiz<Id>Ask<Region>: "Find all 50 US states"),
// else the mode's own (quiz<Id>Ask), else the round's prompt.
export function hubAskKeys(id, region) {
  return [quizOf(id)?.regions ? quizKey(id, `Ask${region}`) : null, quizKey(id, 'Ask'), quizKey(id, 'Prompt')].filter(Boolean);
}
