import { describe, expect, it } from 'vitest';
import { buildSeo } from '../workers/seo-edge/src/index.js';
import { mapQuiz } from '../shared/mapSeo.js';
import { landingKey, landingPath } from '../shared/modes/landings.js';
import maps from '../public/officialCountryMaps.json';
import en from '../public/locales/en/common.json';

const html = map => buildSeo(map, map.slug, { SITE_ORIGIN: 'https://www.worldguessr.com' }).bodyBlock;

describe('regional quizzes on map pages', () => {
  it.each([
    ['europe', 'europe-map-quiz'], ['africa', 'africa-map-quiz'], ['asia', 'asia-map-quiz'],
    ['united-states', 'us-states-quiz'], ['canada', 'canada-provinces-quiz'],
    ['japan', 'asia-map-quiz'], ['kenya', 'africa-map-quiz'],
  ])('links %s to the matching quiz after the map description', (slug, expected) => {
    const map = maps.find(m => m.slug === slug) || { name: slug, slug, plays: 200 };
    const page = mapQuiz(map);
    expect(page.slug).toBe(expected);
    const markup = html({ ...map, description_long: 'About the map.' });
    expect(markup).toContain(`href="${landingPath(page)}"`);
    expect(markup.indexOf(en[landingKey(page, 'Heading')])).toBeGreaterThan(markup.indexOf('About the map.'));
  });

  it('covers every official country and skips unrelated community maps', () => {
    for (const map of maps) expect(html(map).match(/href="\/quizzes\//g)).toHaveLength(1);
    expect(html({ name: 'Africa', slug: 'africa-challenge', plays: 500 })).not.toContain('/quizzes/');
  });
});
