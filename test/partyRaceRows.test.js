import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The round chip's counter writes JSX in a .js file, which only the Next and
// embed builds parse. Races never show it.
vi.mock('../components/AnimatedCounter.js', () => ({ default: () => null }));

import PartyQuizRenderer, { RaceRowDetail } from '../components/quiz/PartyQuizRenderer.jsx';
import { acceptPick, createRace, finalStandings, raceSnapshot } from '../ws/partyRace.js';

const t = (key, vars) => (vars ? `${key}(${Object.values(vars).join('|')})` : key);
const host = {
  t, lang: 'en',
  flagUrl: (code) => `/flag/${code}.png`,
  countryName: (code) => `name-${code}`,
  countriesUrl: '/modes/countries.json',
};
const unit = (code) => ({ name: `name-${code}`, flag: `/flag/${code}.png` });
const order = ['FR', 'JP', 'BR', 'CA'];
const race = { runId: 'run', order, startAt: 0, deadlineAt: 600_000, hardDeadlineAt: 600_000 };

const detail = (row, props = {}) => renderToStaticMarkup(createElement(RaceRowDetail, {
  row, race, total: order.length, unit, host, live: false, timeOffset: 0, ...props,
}));
// One row of facts as the markup prints it: the label, then what it says.
const fact = (html, label) => html.match(new RegExp(`<dt>${label}</dt><dd>(.*?)</dd>`))?.[1];

describe('race standings rows', () => {
  const seats = [
    { id: 'me', username: 'Maya', count: 4, advancedAt: 40_000, elapsedMs: 40_000, left: false },
    { id: 'lena', username: 'Lena', count: 4, advancedAt: 30_000, elapsedMs: 30_000, left: false },
    { id: 'leo', username: 'Leo', count: 2, advancedAt: 20_000, elapsedMs: null, left: false },
  ];
  const room = (state, seatList = seats) => renderToStaticMarkup(createElement(PartyQuizRenderer, {
    host, myId: 'me', send: () => true,
    gameData: {
      gameId: 'room', runId: 'run', mode: 'countries', region: 'all', host: true, state, raceCount: order.length,
      players: seatList.map(({ id, username }) => ({ id, username })),
      race: { ...race, raceCount: order.length, seats: seatList, progress: {}, standings: null },
    },
  }));

  it('opens rows only once this player is done, never mid-race', () => {
    const finished = room('guess');
    expect(finished.match(/class="wg-quiz-roster__row" aria-expanded="false"/g)).toHaveLength(3);
    // Closed rows render no details until opened.
    expect(finished).not.toContain('wg-quiz-race-detail');
    expect(room('end')).toContain('wg-quiz-roster__row');
    const racing = room('guess', seats.map(seat => (seat.id === 'me' ? { ...seat, count: 1, elapsedMs: null } : seat)));
    expect(racing).not.toContain('wg-quiz-roster__row');
    expect(racing).not.toContain('wg-quiz-roster--details');
  });

  it('gives a finisher their pace, gap to 1st and fastest and slowest find', () => {
    const lena = { id: 'lena', count: 4, elapsedMs: 30_000 };
    const html = detail({ id: 'me', count: 4, elapsedMs: 40_000, findMs: [12_000, 4_000, 15_000, 9_000] }, { leader: lena });
    expect(fact(html, 'quizPartyPerFind')).toBe('10.0s');
    expect(fact(html, 'quizPartyBehindFirst')).toBe('+10.0s');
    expect(fact(html, 'quizPartyFastest')).toMatch(/JP\.png.*name-JP.*4\.0s/);
    expect(fact(html, 'quizPartySlowest')).toMatch(/BR\.png.*name-BR.*15\.0s/);
    // A finisher found everything: no list of flags.
    expect(html).not.toContain('wg-quiz-race-found');
    // The leader is not behind anyone; without splits there is no fastest or slowest.
    const leader = detail(lena, { leader: lena });
    expect(fact(leader, 'quizPartyBehindFirst')).toBeUndefined();
    expect(fact(leader, 'quizPartyFastest')).toBeUndefined();
  });

  it('shows what a racer is looking for, their last find and what they found, in order', () => {
    const leo = { id: 'leo', count: 2, advancedAt: 20_000, elapsedMs: null, left: false };
    const live = detail(leo, { live: true });
    expect(fact(live, 'quizPartyLookingFor')).toMatch(/BR\.png.*name-BR/);
    expect(fact(live, 'quizPartyLastFind')).toMatch(/quizPartyAgo\(/);
    expect(fact(live, 'quizPartyPerFind')).toBe('10.0s');
    expect(live).toMatch(/wg-quiz-race-found__flags"><img src="\/flag\/FR\.png"[^>]*><img src="\/flag\/JP\.png"/);
    const over = detail(leo);
    expect(fact(over, 'quizPartyStoppedAt')).toMatch(/name-BR/);
    expect(fact(over, 'quizPartyLastFind')).toBeUndefined();
    const left = detail({ ...leo, left: true }, { live: true });
    expect(fact(left, 'quizPartyLookingFor')).toBeUndefined();
    const none = detail({ id: 'x', count: 0, advancedAt: null, elapsedMs: null, left: false }, { live: true });
    expect(fact(none, 'quizPartyLookingFor')).toMatch(/name-FR/);
    expect(none).not.toContain('wg-quiz-race-found');
  });

  it('sends each player\'s find times with the final standings only', () => {
    let state = createRace({ runId: 'run', order: ['US', 'CA'], starterIds: ['a', 'b'], startAt: 1_000 });
    state = acceptPick(state, 'a', { runId: 'run', index: 0, choice: 'US' }, 3_000);
    expect(raceSnapshot(state, 1).standings).toBeNull();
    expect(state.seats.some(seat => 'findMs' in seat)).toBe(false);
    state = acceptPick(state, 'a', { runId: 'run', index: 1, choice: 'CA' }, 7_000);
    state = { ...state, endedAt: 7_000 };
    const rows = finalStandings(state);
    expect(rows.find(row => row.id === 'a').findMs).toEqual([2_000, 4_000]);
    expect(rows.find(row => row.id === 'b').findMs).toBeNull();
    expect(raceSnapshot(state, 2).standings).toEqual(rows);
  });
});
