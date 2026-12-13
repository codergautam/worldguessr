// Quiz pages that open a quiz already set to one region, each on its own URL
// (/quizzes/<slug>): "Europe map quiz" is the Countries quiz on Europe. A page
// is one row here plus its strings (quizLanding<Key>Heading, Intro,
// TabTitle, DescMeta, AboutP1, AboutP2 and Tip). The static
// paths, sitemap and hub links all follow this list.
// A continent is played in full, its island nations included (as on the hub).
// A States page is one country's board (its region is the country's code).

export const QUIZ_LANDINGS = [
  { slug: 'europe-map-quiz', mode: 'countries', region: 'Europe', key: 'EuropeMap' },
  { slug: 'africa-map-quiz', mode: 'countries', region: 'Africa', key: 'AfricaMap' },
  { slug: 'asia-map-quiz', mode: 'countries', region: 'Asia', key: 'AsiaMap' },
  { slug: 'north-america-map-quiz', mode: 'countries', region: 'North America', key: 'NorthAmericaMap' },
  { slug: 'south-america-map-quiz', mode: 'countries', region: 'South America', key: 'SouthAmericaMap' },
  { slug: 'oceania-map-quiz', mode: 'countries', region: 'Oceania', key: 'OceaniaMap' },
  { slug: 'europe-capitals-quiz', mode: 'capitals', region: 'Europe', key: 'EuropeCapitals' },
  { slug: 'africa-capitals-quiz', mode: 'capitals', region: 'Africa', key: 'AfricaCapitals' },
  { slug: 'asia-capitals-quiz', mode: 'capitals', region: 'Asia', key: 'AsiaCapitals' },
  { slug: 'north-america-capitals-quiz', mode: 'capitals', region: 'North America', key: 'NorthAmericaCapitals' },
  { slug: 'south-america-capitals-quiz', mode: 'capitals', region: 'South America', key: 'SouthAmericaCapitals' },
  { slug: 'oceania-capitals-quiz', mode: 'capitals', region: 'Oceania', key: 'OceaniaCapitals' },
  { slug: 'europe-country-shapes-quiz', mode: 'shapes', region: 'Europe', key: 'EuropeShapes' },
  { slug: 'africa-country-shapes-quiz', mode: 'shapes', region: 'Africa', key: 'AfricaShapes' },
  { slug: 'asia-country-shapes-quiz', mode: 'shapes', region: 'Asia', key: 'AsiaShapes' },
  { slug: 'north-america-country-shapes-quiz', mode: 'shapes', region: 'North America', key: 'NorthAmericaShapes' },
  { slug: 'south-america-country-shapes-quiz', mode: 'shapes', region: 'South America', key: 'SouthAmericaShapes' },
  { slug: 'oceania-country-shapes-quiz', mode: 'shapes', region: 'Oceania', key: 'OceaniaShapes' },
  // (A slug never starts with ru, es, fr or de: getLangFromPath matches "/fr"
  // anywhere in the path.)
  { slug: 'us-states-quiz', mode: 'states', region: 'US', key: 'UsStates' },
  { slug: 'canada-provinces-quiz', mode: 'states', region: 'CA', key: 'CanadaProvinces' },
  { slug: 'mexico-states-quiz', mode: 'states', region: 'MX', key: 'MexicoStates' },
  { slug: 'brazil-states-quiz', mode: 'states', region: 'BR', key: 'BrazilStates' },
  { slug: 'uk-regions-quiz', mode: 'states', region: 'GB', key: 'UkRegions' },
  { slug: 'germany-states-quiz', mode: 'states', region: 'DE', key: 'GermanyStates' },
  { slug: 'regions-of-france-quiz', mode: 'states', region: 'FR', key: 'FranceRegions' },
  { slug: 'spain-regions-quiz', mode: 'states', region: 'ES', key: 'SpainRegions' },
  { slug: 'italy-regions-quiz', mode: 'states', region: 'IT', key: 'ItalyRegions' },
  { slug: 'netherlands-provinces-quiz', mode: 'states', region: 'NL', key: 'NetherlandsProvinces' },
  { slug: 'india-states-quiz', mode: 'states', region: 'IN', key: 'IndiaStates' },
  { slug: 'australia-states-quiz', mode: 'states', region: 'AU', key: 'AustraliaStates' },
];

// What a page hands Home as its initial screen, and back.
export const landingScreen = (slug) => `quizLanding:${slug}`;
export const landingOf = (screen) => QUIZ_LANDINGS.find((l) => landingScreen(l.slug) === screen) || null;
export const landingForBoard = (mode, region) => QUIZ_LANDINGS.find((l) => l.mode === mode && l.region === region);
export const landingPath = (l) => `/quizzes/${l.slug}`;
export const landingFromPath = (pathname) => QUIZ_LANDINGS.find((l) => new RegExp(`^/quizzes/${l.slug}/?$`).test(pathname || '')) || null;
export const landingKey = (l, part) => `quizLanding${l.key}${part}`;
