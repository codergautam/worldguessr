// Quiz pages that open a quiz already set to one region, each on its own URL
// (/quizzes/<slug>): "Europe map quiz" is the Countries quiz on Europe. A page
// is one row here plus its four strings (quizLanding<Key>Heading, Intro,
// TabTitle, DescMeta); pages/quizzes/[landing].js, the sitemap and the hub's
// text section follow this list. test/modesCatalog.test.js checks the strings.
// A continent is played in full, its island nations included (as on the hub).

export const QUIZ_LANDINGS = [
  { slug: 'europe-map-quiz', mode: 'countries', region: 'Europe', key: 'EuropeMap' },
  { slug: 'africa-map-quiz', mode: 'countries', region: 'Africa', key: 'AfricaMap' },
  { slug: 'asia-map-quiz', mode: 'countries', region: 'Asia', key: 'AsiaMap' },
  { slug: 'north-america-map-quiz', mode: 'countries', region: 'North America', key: 'NorthAmericaMap' },
  { slug: 'south-america-map-quiz', mode: 'countries', region: 'South America', key: 'SouthAmericaMap' },
  { slug: 'oceania-map-quiz', mode: 'countries', region: 'Oceania', key: 'OceaniaMap' },
];

// What a page hands Home as its initial screen, and back.
export const landingScreen = (slug) => `quizLanding:${slug}`;
export const landingOf = (screen) => QUIZ_LANDINGS.find((l) => landingScreen(l.slug) === screen) || null;
export const landingPath = (l) => `/quizzes/${l.slug}`;
export const landingFromPath = (pathname) => QUIZ_LANDINGS.find((l) => new RegExp(`^/quizzes/${l.slug}/?$`).test(pathname || '')) || null;
export const landingKey = (l, part) => `quizLanding${l.key}${part}`;
