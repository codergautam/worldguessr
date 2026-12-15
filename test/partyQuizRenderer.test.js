import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { QuizGame, QuizRace } from '@mapfinder/quiz-kit';
import PartyQuizRenderer from '../components/quiz/PartyQuizRenderer.jsx';

const host = {
  t: (key) => key,
  flagUrl: (code) => `/flag/${code}.png`,
  countriesUrl: '/modes/countries.json',
};

function renderScored(mode, snapshot = {}, blocked = false) {
  const state = {
    gameId: 'room', runId: 'run', mode, state: 'guess', curRound: 1, rounds: 1,
    timePerRound: 60_000, nextEvtTime: Date.now() + 60_000,
    locations: [{ mode, country: 'FR', text: 'Paris', lat: 48.85, long: 2.35 }],
    players: [{ id: 'me', score: 0, guess: [48.86, 2.35] }],
    ...snapshot,
  };
  const mp = { state, myId: 'me', blocked, send: () => true, renderWaiting: () => 'Party roster' };
  return renderToStaticMarkup(createElement(QuizGame, { ...host, mode, mp }));
}

function expectCountdownOnly(html) {
  expect(html).toMatch(/class="wg-quiz-countdown" role="status">gameStartingIn<span aria-hidden="true"[^>]*><\/span><\/div>/);
}

describe('party quiz kit rendering', () => {
  const scored = (changes, blocked = false) => renderToStaticMarkup(createElement(PartyQuizRenderer, {
    host, myId: 'me', send: () => true, blocked, onReview: () => {},
    onExit: changes.host === false ? undefined : () => {},
    gameData: {
      gameId: 'room', runId: 'run', mode: 'capitals', host: true, public: false,
      state: 'guess', curRound: 1, rounds: 1, timePerRound: 86_400_000, nextEvtTime: Date.now() + 86_400_000,
      locations: [{ mode: 'capitals', country: 'FR', text: 'Paris', lat: 48.85, long: 2.35 }],
      players: [{ id: 'me', username: 'Maya', score: 50, final: true }, { id: 'other', username: 'Leo', score: 50 }],
      ...changes,
    },
  }));

  it('shows only the timer and compass before a scored quiz', () => {
    expectCountdownOnly(scored({ state: 'getready' }));
  });

  it('lets an untimed private host end the round even after locking in', () => {
    expect(scored({})).toContain('wg-quiz-party-end-round');
    expect(scored({}, true)).toMatch(/wg-quiz-party-end-round" disabled/);
    for (const change of [{ host: false }, { public: true }, { timePerRound: 60_000 }, { nextEvtTime: Date.now() + 1000 }]) {
      expect(scored(change)).not.toContain('wg-quiz-party-end-round');
    }
  });

  it('uses the same final standings and review action for hosts and guests with completed rounds', () => {
    const end = { state: 'end', roundHistory: [{ round: 1, players: {} }] };
    const result = scored(end);
    expect(result).toMatch(/finalScores.*>1<.*Maya.*>1<.*Leo.*roundBreakdown.*quizPartyBack/);
    const guest = scored({ ...end, host: false });
    expect(guest).toMatch(/roundBreakdown.*waitingForHostToStart/);
    expect(guest).not.toContain('quizPartyBack');
    expect(scored({ state: 'end' })).not.toContain('roundBreakdown');
  });

  it('shows the capital prompt and restores an unlocked pin from the room', () => {
    const html = renderScored('capitals');
    expect(html).toContain('mf-quiz--capitals');
    expect(html).toContain('Paris');
    expect(html).toMatch(/wg-quiz-party-guess">guess<\/button>/);
    expect(renderScored('capitals', {}, true)).toContain('wg-quiz-party-guess" disabled=""');
    expect(renderScored('capitals', { players: [{ id: 'me', final: true }] })).toContain('Party roster');
  });

  it('does not offer hints in the scored multiplayer renderer', () => {
    const html = renderScored('shapes');
    expect(html).toContain('mf-guess');
    expect(html).not.toMatch(/mf-hint|quizPartyHintCost/);
  });

  it('uses the race countdown, live standings and finish times for Shapes', () => {
    const seats = [{ id: 'me', username: 'Maya', count: 1 }, { id: 'other', username: 'Leo', count: 0 }];
    const race = { runId: 'run', order: ['FR', 'JP'], seats, progress: { me: 1 }, startAt: Date.now(), deadlineAt: Date.now() + 60_000 };
    const room = { mode: 'shapes', raceCount: 2, race };
    expectCountdownOnly(scored({ ...room, state: 'getready' }));
    const html = scored(room);
    expect(html).toContain('mf-quiz--race');
    const header = html.split('wg-quiz-race-head')[1].split('wg-quiz-companions__entries')[0];
    expect(header).toMatch(/quizPartyStandings.*quizPartyPlace<.*#1.*quizPartyFound<.*1 \/ 2.*>time<.*0:00/);
    const closing = scored({ ...room, race: { ...race, standings: [{ ...seats[1], elapsedMs: 6000, rank: 1 }, { ...seats[0], rank: 2 }] } });
    expect(closing).toMatch(/quizPartyPlace<.*#2.*quizPartyRemaining</);
    expect(html).not.toContain('mf-quiz__chip');
    expect(html).not.toMatch(/wg-quiz-party-guess|wg-quiz-party-end-round|quizPartyHintCost/);
    const standings = [{ ...seats[0], count: 2, rank: 1, elapsedMs: 63456 }, { ...seats[1], rank: 2 }];
    const finished = scored({ ...room, race: { ...race, standings } });
    expect(finished.split('</button>')[0]).toMatch(/>1:03</);
    expect(finished).toContain('1:03.456');
    expect(scored({ ...room, state: 'end', race: { ...race, standings } })).toContain('1:03.456');
  });

  it('shows the clock when the host closes an untimed scored round', () => {
    const timePerRound = 86_400_000;
    const now = Date.now();
    expect(renderScored('capitals', { timePerRound, nextEvtTime: now + timePerRound })).not.toContain('mf-quiz-chip--timed');
    expect(renderScored('capitals', { timePerRound, nextEvtTime: now + 1000 })).toContain('mf-quiz-chip--timed');
  });

  it('keeps the race countdown visible while the States geometry loads', () => {
    const party = {
      order: ['US-CA', 'US-NY'], confirmed: 0, playing: false, blocked: false,
      canPick: () => false, sendPick: () => false, renderStatus: (index, total) => `Race status ${index}/${total}`,
    };
    const html = renderToStaticMarkup(createElement(QuizRace, { ...host, mode: 'states', region: 'US', party }));
    expect(html).toContain('Race status 0/2');
    expect(html).not.toContain('mf-race-prompt');
  });

  it('shows the server-selected targets for a States race and rejects a mismatched board frame', () => {
    const board = JSON.parse(readFileSync(new URL('../public/modes/states/us.json', import.meta.url), 'utf8'));
    const all = [...new Set(board.features.map(feature => feature.properties.code))];
    const players = [
      { id: 'me', username: 'Maya', count: 5, elapsedMs: null },
      { id: 'other', username: 'Sandra', count: 3, elapsedMs: null },
      { id: 'third', username: 'Lukas', count: 1, elapsedMs: null },
    ];
    const renderRace = ({ order, raceCount, state, runId = 'race-1', raceRunId = runId }) => renderToStaticMarkup(createElement(PartyQuizRenderer, {
      myId: 'me', send: () => true,
      host,
      gameData: {
        gameId: 'room', mode: 'states', region: 'US', raceCount, state, runId, players,
        race: { runId: raceRunId, raceCount, order, seats: players, progress: { me: 5, other: 3, third: 1 }, startAt: Date.now(), deadlineAt: Date.now() + 60_000 },
      },
    }));
    const short = { order: all.slice(0, 20), raceCount: 20 };
    expectCountdownOnly(renderRace({ ...short, state: 'getready' }));
    const playing = renderRace({ ...short, state: 'guess' });
    const preview = html => html.split('wg-quiz-companions__entries')[1].split('</button>')[0];
    expect(preview(playing)).toMatch(/is-me.*Maya.*you.*Sandra.*Lukas/);
    players.unshift(
      { id: 'leader', username: 'Jules', count: 9, elapsedMs: null },
      { id: 'second', username: 'Rosa', count: 8, elapsedMs: null },
      { id: 'third-place', username: 'Ali', count: 7, elapsedMs: null },
    );
    const inTopFive = preview(renderRace({ ...short, state: 'guess' }));
    expect(inTopFive).toMatch(/Jules.*Rosa.*Ali.*is-me.*#4.*Maya.*Sandra/);
    expect(inTopFive.match(/Maya/g)).toHaveLength(1);
    expect(inTopFive).not.toContain('Lukas');
    players.push(
      { id: 'fourth', username: 'Jin', count: 6, elapsedMs: null },
      { id: 'fifth', username: 'Aria', count: 6, elapsedMs: null },
      { id: 'sixth', username: 'Zoe', count: 6, elapsedMs: null },
    );
    const outsideTopFive = preview(renderRace({ ...short, state: 'guess' }));
    expect(outsideTopFive).toMatch(/Jules.*Rosa.*Ali.*Jin.*Aria.*is-me.*#7.*Maya/);
    expect(outsideTopFive).not.toContain('Zoe');
    expect(playing).toContain('3 / 20');
    expect(playing).toMatch(/#2.*Sandra.*#3.*Lukas/);
    expectCountdownOnly(renderRace({ order: all, raceCount: 50, runId: 'race-2', state: 'getready' }));
    expect(renderRace({ ...short, order: all, state: 'guess' })).not.toContain('mf-quiz--race');
    expect(renderRace({ ...short, runId: 'race-2', raceRunId: 'race-1', state: 'guess' })).not.toContain('mf-quiz--race');
  });
});
