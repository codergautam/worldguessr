// Client-side glue for the quiz modes (flags / shapes / languages). Pure
// helpers only; anything that touches the browser lives in loadShapes.js and
// preloadStimulus below (guarded). The registry itself is shared/modes/catalog.js.

import { quizOf, flagSrc, QUIZ_IDS } from '../../shared/modes/client.js';

// The pure helpers live in shared/modes/client.js (mobile imports them too).
export {
  quizOf, isFindMode, QUIZ_IDS, quizModeFromPath, quizKey, MODE_LABEL_KEYS, MODE_PROMPT_KEYS, groupKey, flagSrc, quizRoundFields,
} from '../../shared/modes/client.js';

// Shareable landing paths, under the hub's own (pages/quizzes/<mode>.js).
// Locale prefixes are applied at the link or navigation boundary.
export const QUIZ_PATHS = Object.fromEntries(QUIZ_IDS.map((id) => [id, `/quizzes/${id}`]));

export function quizShareImage(slug, lang = 'en') {
  // Keep previews outside /modes/ because robots.txt disallows the /mod prefix.
  const suffix = QUIZ_IDS.includes(slug) && lang !== 'en' ? '-' + lang : '';
  return `/quiz-previews/${slug || 'geography-quizzes'}${suffix}.jpg`;
}

// Keep portal parameters intact when changing boards or leaving the quiz.
export function quizUrl(path, search, islands) {
  const params = new URLSearchParams(search);
  if (islands) params.set('islands', '1');
  else params.delete('islands');
  const query = params.toString();
  return query ? path + '?' + query : path;
}

// Warm whatever the next round will show so it can appear with no cover:
// decode the flag / photo, or fetch the silhouettes. Text needs nothing.
export function preloadStimulus(loc) {
  if (typeof window === 'undefined' || !loc) return Promise.resolve();
  const spec = quizOf(loc.mode);
  if (!spec) return Promise.resolve();
  if (spec.stimulus === 'flag' || spec.stimulus === 'image') {
    // Flags: the round card's size and the reveal marker's size.
    const srcs = spec.stimulus === 'flag' ? [flagSrc(loc.country, 640), flagSrc(loc.country, 80)] : [loc.image?.url];
    return Promise.all(srcs.filter(Boolean).map((src) => {
      const img = new Image();
      img.src = src;
      return (img.decode ? img.decode() : Promise.resolve()).catch(() => {});
    }));
  }
  if (spec.stimulus === 'outline') {
    return import('./loadShapes.js').then((m) => m.loadShapes()).catch(() => {});
  }
  return Promise.resolve();
}
