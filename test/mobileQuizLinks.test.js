import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { QUIZ_IDS, playChoice, regionsOf } from '../shared/modes/client.js';
import { resultLink } from '../components/quiz/QuizResults.jsx';

vi.mock('@shared/modes/client', () => import('../shared/modes/client.js'));
vi.mock('@shared/modes/landings', () => import('../shared/modes/landings.js'));
const { redirectSystemPath } = await import('../mobile/app/+native-intent.tsx');

describe('incoming screen links', () => {
  it.each([
    ['https://www.worldguessr.com/map?s=rochester-mn&v=50cd0734e', '/map/rochester-mn'],
    ['https://worldguessr.com/map?slug=rochester-mn', '/map/rochester-mn'],
    ['https://worldguessr.com/?map=rochester-mn', '/map/rochester-mn'],
    ['worldguessr://map/rochester-mn', '/map/rochester-mn'],
    ['worldguessr:///map?s=rochester-mn', '/map/rochester-mn'],
    ['/de/map/rochester-mn', '/map/rochester-mn'],
    ['/es/map/?s=rochester-mn', '/map/rochester-mn'],
    ['/fr/?map=rochester-mn', '/map/rochester-mn'],
    ['/en/daily', '/daily'],
    ['/ru/user?id=123&u=Test', '/user?id=123&u=Test'],
    ['worldguessr://user/Test', '/user/Test'],
  ])('routes %s on cold and warm opens', (path, target) => {
    for (const initial of [true, false]) expect(redirectSystemPath({ path, initial })).toBe(target);
  });

  it('leaves invitations, sign-in callbacks and unrelated hosts alone', () => {
    for (const path of ['/?party=391272&map=test', '/?code=test', 'https://elsewhere.example/map?s=test']) {
      expect(redirectSystemPath({ path, initial: true })).toBe(path);
    }
  });
});

describe('incoming quiz links', () => {
  it('keeps the board and options when sharing in another language', () => {
    const url = resultLink('capitals', 'Europe', false, 'es');
    expect(url).toBe('https://www.worldguessr.com/es/quizzes/europe-capitals-quiz');
    expect(redirectSystemPath({ path: url, initial: true })).toBe('/quiz/capitals?region=Europe');
    const world = resultLink('countries', 'all', true, 'fr');
    expect(world).toBe('https://www.worldguessr.com/fr/quizzes/countries?islands=1');
    expect(redirectSystemPath({ path: world, initial: false })).toBe('/quiz/countries?islands=1');
  });

  it('round trips every shared board, including small nations, on cold and warm opens', () => {
    for (const initial of [true, false]) for (const mode of QUIZ_IDS) {
      for (const region of regionsOf(mode)) for (const islands of [true, false]) {
        const board = playChoice(mode, region, islands);
        const path = resultLink(mode, region, board.islands);
        const target = new URL(redirectSystemPath({ path, initial }), 'https://app.local');
        expect(target.pathname, path).toBe('/quiz/' + mode);
        expect(playChoice(mode, target.searchParams.get('region'), target.searchParams.get('islands') === '1')).toEqual(board);
      }
    }
  });

  it('supports both domains and the app scheme, drops unrelated params and rejects unknown boards', () => {
    const route = path => redirectSystemPath({ path, initial: false });
    expect(route('https://worldguessr.com/quizzes/')).toBe('/quiz');
    expect(route('worldguessr://quizzes/countries?islands=1&mode=states')).toBe('/quiz/countries?islands=1');
    expect(route('/quizzes/asia-map-quiz/?region=Europe')).toBe('/quiz/countries?region=Asia');
    expect(route('/quizzes/languages')).toBe('/quiz');
    expect(route('/quizzes/countries/extra')).toBe('/quiz');
    for (const url of ['/daily', '/?party=123456', 'worldguessr://party/123456', 'https://elsewhere.example/quizzes/countries', '/quizzes-old']) {
      expect(route(url)).toBe(url);
    }
  });

  it('registers both domains for the hub and its children with the release package', () => {
    const json = file => JSON.parse(readFileSync(file, 'utf8'));
    const { ios, android } = json('mobile/app.json').expo;
    const links = json('public/.well-known/apple-app-site-association').applinks.details;
    const { target } = json('public/.well-known/assetlinks.json')[0];
    expect(target.package_name).toBe(android.package);
    expect(target.sha256_cert_fingerprints[0]).toMatch(/^([\dA-F]{2}:){31}[\dA-F]{2}$/);
    // Held back until the app with quiz routes is in the store: the AASA reaches
    // every installed version, and the current store app would open quiz links
    // only to drop them on its home screen.
    expect(links.find(link => link.appID.endsWith('.' + ios.bundleIdentifier)).paths)
      .not.toEqual(expect.arrayContaining(['/quizzes']));
    const filters = android.intentFilters.filter(f => f.autoVerify).flatMap(f => f.data);
    for (const host of ['worldguessr.com', 'www.worldguessr.com']) {
      expect(ios.associatedDomains).toContain('applinks:' + host);
      expect(filters).toContainEqual({ scheme: 'https', host, path: '/quizzes' });
      expect(filters).toContainEqual({ scheme: 'https', host, pathPrefix: '/quizzes/' });
    }
  });
});
