import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import QuizResults, { resultLink } from '../components/quiz/QuizResults.jsx';
import { quizUrl } from '../components/modes/quizClient.js';
import en from '../public/locales/en/common.json';

const host = {
  lang: 'en',
  t: (key, args) => en[key].replace(/{{(\w+)}}/g, (_, name) => args[name]),
  countryName: () => 'United States',
};
const render = (mode, result, rank) => renderToStaticMarkup(createElement(QuizResults, {
  host, mode, region: 'all', result, rank,
}));

describe('solo quiz results', () => {
  it('dates share images and includes only top-50 placements', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 19, 12));
      const image = html => html.match(/<canvas[^>]*>/)[0];
      const run = { score: 50000, history: Array(10).fill({ points: 5000 }) };
      const first = render('shapes', run, 1);
      expect(first).toContain('<strong role="status">#1 worldwide today!</strong>');
      expect(image(first)).toContain('#1 worldwide today! Dec 19, 2026');
      expect(image(render('countries', { time: '1:06.5' }, 10))).toContain('#10 worldwide today! Dec 19, 2026');
      expect(image(render('shapes', run, 50))).toContain('#50 worldwide today!');
      const guest = renderToStaticMarkup(createElement(QuizResults, {
        host, mode: 'shapes', region: 'all', result: run, rank: 50, guest: true, onClaim: () => {},
      }));
      expect(image(guest)).toContain('Would rank #50 worldwide today!');
      expect(guest).toContain('Sign in to post this result');
      expect(first).not.toContain('Sign in to post this result');
      for (const rank of [undefined, 51]) {
        const unranked = image(render('shapes', run, rank));
        expect(unranked).toContain('Dec 19, 2026');
        expect(unranked).not.toContain('worldwide');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers a retry only for failed previews and keeps save notices off the share image', () => {
    const result = { time: '0:42.0', first: 6, count: 14 };
    const card = notice => renderToStaticMarkup(createElement(QuizResults, {
      host, mode: 'countries', region: 'Oceania', result, notice, onRetry: () => {},
    }));
    const preview = card('quizTopError');
    expect(preview).toContain(en.quizTopError);
    expect(preview).toContain('>Retry</button>');
    for (const notice of ['quizClaimSaved', 'quizClaimFailed']) {
      const markup = card(notice);
      expect(markup).toContain(en[notice]);
      expect(markup).not.toContain('>Retry</button>');
      expect(markup.match(/<canvas[^>]*>/)[0]).not.toContain(en[notice]);
    }
  });

  it('keeps the World board choice on reload without leaking it into other URLs', () => {
    const path = '/quizzes/countries';
    const selected = quizUrl(path, '?crazygames=true&foo=1', true);
    expect(selected).toBe(path + '?crazygames=true&foo=1&islands=1');
    const search = new URL(selected, 'https://www.worldguessr.com').search;
    expect(quizUrl(path, search, false)).toBe(path + '?crazygames=true&foo=1');
    expect(quizUrl('/quizzes', search)).toBe('/quizzes?crazygames=true&foo=1');
    expect(quizUrl('/', '?islands=1')).toBe('/');
  });

  it('uses the board unit and a single native share action for UK regions', () => {
    const html = renderToStaticMarkup(createElement(QuizResults, {
      host: { ...host, countryName: () => 'United Kingdom' }, mode: 'states', region: 'GB',
      result: { time: '0:25.5', first: 8, count: 12, practice: () => {} }, onShare: () => {},
    }));
    expect(html).toContain('United Kingdom · Regions');
    expect(html).toContain('Share');
    expect(html).toContain('Retry 4 places');
    expect(html).not.toContain('<dialog');
  });

  it('offers a retry before opening the full list', () => {
    const html = render('countries', { time: '12:08.5', first: 113, count: 155, practice: () => {} });
    expect(html).not.toContain('first try');
    expect(html).toContain('You found them all!');
    expect(html).toContain('Share');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Retry 42 places');
    expect(html).not.toContain('<ol');
  });

  it('counts retries from the two places played on a shortened board', () => {
    const html = render('countries', { time: '0:08', first: 1, count: 155, rows: () => [{}, {}], practice: () => {} });
    expect(html).toContain('Retry 1 place');
  });

  it('offers only the places still left after practice', () => {
    const html = render('states', { time: '8:03', first: 6, count: 7, fixing: true, practice: () => {} });
    expect(html).toContain('Retry 1 place');
    expect(html).not.toContain('quizShare');
  });

  it('omits retry after a clean run', () => {
    const html = render('countries', { time: '12:08.5', first: 155, count: 155 });
    expect(html).not.toContain('Retry');
    expect(html).toContain('Share');
  });

  it('uses the mobile save decision even when the kit includes this score in best', () => {
    const run = { score: 10000, best: 10000, history: [{ points: 5000 }, { points: 5000 }] };
    expect(render('capitals', { ...run, newBest: false })).not.toContain('New best');
    expect(render('capitals', { ...run, newBest: true })).toContain('New best');
  });

  it('shows the number of perfect rounds without opening the list', () => {
    const html = render('capitals', { score: 9999, best: 10000, history: [{ points: 5000 }, { points: 4999 }] });
    expect(html).toContain('Full points on 1 of 2');
    expect(html).not.toContain('<ol');
  });

  it('does not share the cumulative time from a practice run', () => {
    const html = render('states', { fixing: true, time: '8:03', first: 4, count: 7 });
    expect(html).toContain('4 of 7 fixed');
    expect(html).not.toContain('8:03');
    expect(html).not.toContain('quizShare');
  });

  it('keeps zero points and the actual maximum visible', () => {
    const html = render('shapes', { score: 0, best: 0, history: [{}, {}] });
    expect(html).toContain('<span class="quizResultMax">/ 10,000</span>');
    expect(html).toContain('Good start!');
    expect(html).not.toContain('New best');
    expect(html).toContain('Share');
  });

  it('links to the same board without including session details', () => {
    expect(resultLink('countries', 'all', true)).toBe('https://www.worldguessr.com/quizzes/countries?islands=1');
    expect(resultLink('states', 'US')).toMatch(/\/us-states-quiz$/);
    expect(resultLink('capitals', 'Europe')).toMatch(/\/europe-capitals-quiz$/);
    expect(resultLink('countries', 'Europe', true)).toMatch(/\/europe-map-quiz$/);
    expect(resultLink('shapes', 'all')).toMatch(/\/quizzes\/shapes$/);
  });
});
