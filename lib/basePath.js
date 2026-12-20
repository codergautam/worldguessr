// Poki serves every deploy from an unpredictable nested folder
// (https://<sub>.gdn.poki.com/<uuid>/index.html), so a build-time basePath is
// impossible there — derive it at runtime from the entry document's directory.
// The 6x zip has no known mount path either, so it uses the same mode.
// Frozen at module init, so later history.pushState navigation can't skew it.
// Returns '' on the server (SSG prerender); the exported HTML's absolute refs
// are rewritten to document-relative by scripts/packageEmbed.mjs instead.
// (GameDistribution's zip mounts at its STABLE gameId path, so build:gd sets
// NEXT_PUBLIC_BASE_PATH instead and never derives.)
function derivePokiBase() {
  if (typeof window === 'undefined') return '';
  const dir = window.location.pathname.replace(/\/[^/]*$/, '');
  return dir === '/' ? '' : dir;
}

const basePath =
  process.env.NEXT_PUBLIC_BASE_PATH ||
  (process.env.NEXT_PUBLIC_POKI === 'true' || process.env.NEXT_PUBLIC_6X === 'true'
    ? derivePokiBase()
    : '');
export const LOCALES = ['en', 'es', 'fr', 'de', 'ru'];

// A bare quiz URL is the English edition. It must stay English even if
// another language was saved on a previous visit.
export function pageLocale(path) {
  const first = path.split(/[/?#]/, 2)[1];
  if (first === 'quizzes') return 'en';
  return LOCALES.includes(first) ? first : null;
}

// Canonical language paths also work during static rendering, before window exists.
export function localizedPath(path, lang) {
  if (lang === 'en' || !LOCALES.includes(lang)) return path;
  return '/' + lang + (path === '/' ? '' : path);
}

export function withoutLocale(path) {
  const first = path.split('/')[1];
  return LOCALES.includes(first) ? path.slice(first.length + 1) || '/' : path;
}

// For static assets: asset('/icon.ico') → '/subpath/icon.ico'
export function asset(path) {
  return basePath + path;
}

// For window.location navigation: navigate('/banned') → '/subpath/banned'
export function navigate(path) {
  return basePath + path;
}

// Strip basePath from pathname for comparisons
// stripBase('/subpath/map/foo') → '/map/foo'
export function stripBase(pathname) {
  if (basePath && pathname.startsWith(basePath)) {
    return pathname.slice(basePath.length) || '/';
  }
  return pathname;
}

// Returns the current locale prefix ('fr', 'en', …) derived from the URL,
// or '' if there is none. Client-side only — returns '' on the server.
export function getCurrentLocale() {
  if (typeof window === 'undefined') return '';
  const first = stripBase(window.location.pathname).split('/').filter(Boolean)[0];
  return LOCALES.includes(first) ? first : '';
}

// Build a locale-aware path. localePath('/map') on `/fr` → '/fr/map'; on `/`
// it stays '/map'. Always passes through `navigate()` so basePath is applied.
export function localePath(path) {
  const locale = getCurrentLocale();
  if (!locale) return navigate(path);
  // Avoid '/fr/' if caller passed '/'
  if (path === '/' || path === '') return navigate('/' + locale);
  return navigate('/' + locale + (path.startsWith('/') ? path : '/' + path));
}

export { basePath };
