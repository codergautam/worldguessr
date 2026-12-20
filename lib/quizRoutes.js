import { QUIZ_IDS } from '../shared/modes/client.js';
import { QUIZ_LANDINGS } from '../shared/modes/landings.js';
import { LOCALES, localizedPath } from './basePath.js';

// One list for the static export and sitemap. English has its own page files.
export const quizRoutes = LOCALES.flatMap((lang) =>
  ['', ...QUIZ_IDS, ...QUIZ_LANDINGS.map((page) => page.slug)].map((slug) => ({
    lang, slug, path: localizedPath(slug ? `/quizzes/${slug}` : '/quizzes', lang),
  }))
);
