// Thin wrapper: the quiz core lives in @mapfinder/quiz-kit/core (one source of
// truth for WG and MapFinder). Keep this path: ws/, api/, scripts/, mobile and
// tests import it.
import { MODES as KIT_MODES, DEFAULT_MODE } from '@mapfinder/quiz-kit/core';

export {
  DEFAULT_MODE, NO_TIMER_SECONDS, REGIONS, effectiveTimePerRound, isRegion,
} from '@mapfinder/quiz-kit/core';

// Kit modes WorldGuessr does not offer: off on the hubs (web and mobile), for
// parties, in the sitemap. They stay known, so a game saved while one was on
// still reads in history. Languages: removed by the owner, Nov 30.
const NOT_OFFERED = ['languages'];

// WG's menu order (the owner, Dec 8): these first, the rest in the kit's
// order. Every list of quizzes (hubs, links, sitemap) follows MODES.
const MENU_ORDER = ['countries', 'states', 'capitals', 'shapes'];
const menuAt = (id) => (MENU_ORDER.includes(id) ? MENU_ORDER.indexOf(id) : MENU_ORDER.length);

export const MODES = Object.freeze(Object.fromEntries(Object.entries(KIT_MODES)
  .map(([id, spec], i) => [id, NOT_OFFERED.includes(id) ? Object.freeze({ ...spec, enabled: false }) : spec, i])
  .sort((x, y) => (x[0] === DEFAULT_MODE ? -1 : y[0] === DEFAULT_MODE ? 1 : menuAt(x[0]) - menuAt(y[0]) || x[2] - y[2]))
  .map(([id, spec]) => [id, spec])));

// The kit's own lookups, over WG's list.
export function getMode(id) {
  if (id == null || id === '') return MODES[DEFAULT_MODE];
  return Object.prototype.hasOwnProperty.call(MODES, id) ? MODES[id] : null;
}
export function isQuizMode(id) {
  const s = getMode(id);
  return !!s && s.id !== DEFAULT_MODE;
}
export function usesPanorama(id) {
  return (getMode(id) || MODES[DEFAULT_MODE]).stimulus === 'pano';
}
export function isSelectableMode(id) {
  const s = getMode(id);
  return !!s && s.enabled;
}

// Quiz parties are switched off for now (singleplayer first). True brings back
// the Party button on the quiz hub, the Game row in the party options and the
// server accepting a quiz mode for a party.
export const QUIZ_PARTIES = false;
