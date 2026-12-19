import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { QuizGame, QuizRace } from '@mapfinder/quiz-kit';

// The round chip's counter writes JSX in a .js file, which only the Next and
// embed builds parse. Its first render is the value itself.
vi.mock('../components/AnimatedCounter.js', () => ({
  default: ({ value }) => createElement('span', { className: 'animated-counter' }, value >= 1000 ? value.toLocaleString() : value),
}));
import PartyQuizRenderer, { PartyReview } from '../components/quiz/PartyQuizRenderer.jsx';

const host = {
  t: (key) => key,
  flagUrl: (code) => `/flag/${code}.png`,
  countriesUrl: '/modes/countries.json',
};

function renderScored(mode, snapshot = {}, blocked = false) {
  const state = {
    gameId: 'room', runId: 'run', mode, region: 'all', state: 'guess', curRound: 1, rounds: 1,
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
    host: { ...host, lang: 'en', renderChip: ({ round, points }) => `Round ${round} · ${points}` },
    myId: 'me', send: () => true, blocked,
    onExit: changes.host === false ? undefined : () => {},
    gameData: {
      gameId: 'room', runId: 'run', mode: 'capitals', region: 'all', host: true, public: false,
      state: 'guess', curRound: 1, rounds: 1, timePerRound: 86_400_000, nextEvtTime: Date.now() + 86_400_000,
      locations: [{ mode: 'capitals', country: 'FR', text: 'Paris', lat: 48.85, long: 2.35 }],
      players: [{ id: 'me', username: 'Maya', score: 50, final: true }, { id: 'other', username: 'Leo', score: 50 }],
      ...changes,
    },
  }));

  it('shows only the timer and compass before a scored quiz', () => {
    const html = scored({ state: 'getready' });
    expectCountdownOnly(html);
    expect(html).not.toContain('wg-quiz-companions--scores');
  });

  it('keeps the Capitals leaders and my tied rank in the score button through the reveal', () => {
    const players = ['Lena', 'Leo', 'Jo', 'Max', 'me'].map((id, i) => ({
      id, username: id, score: [8000, 7500, 7100, 6400, 6400][i],
    }));
    const roundPoints = { round: 1, points: { me: 400 } };
    for (const phase of [{ state: 'guess', curRound: 1 }, { state: 'getready', curRound: 2, roundPoints }]) {
      const html = scored({ players, rounds: 2, ...phase });
      expect(html).toContain('Round 1 · 6400');
      expect(html.match(/wg-quiz-companions--scores/g)).toHaveLength(1);
      const [button, dialog] = html.split('wg-quiz-companions--scores')[1].split('</button>');
      expect(button).toMatch(/aria-haspopup="dialog".*quizPartyPlace.*#4.*Lena.*8,000.*Leo.*Jo.*is-me.*#4.*you.*6,400/);
      expect(button).not.toContain('Max');
      expect(dialog).toMatch(/<dialog.*Max.*is-me.*you/);
    }
    expect(scored({ state: 'end', players })).not.toContain('wg-quiz-companions--scores');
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
    expect(result).toMatch(/<h2>quizCapitals<\/h2>.*results__place">quizPlace_one<.*quizPartyTie.*>1<.*>you<.*>1<.*Leo.*roundBreakdown.*quizPartyBack/);
    const guest = scored({ ...end, host: false });
    expect(guest).toContain('roundBreakdown');
    expect(guest).not.toContain('waitingForHostToStart');
    expect(guest).not.toContain('quizPartyBack');
    expect(scored({ state: 'end' })).not.toContain('roundBreakdown');
  });

  it('shows the capital prompt and restores an unlocked pin from the room', () => {
    const html = renderScored('capitals');
    expect(html).toContain('mf-quiz--capitals');
    expect(html).toContain('Paris');
    expect(html).toMatch(/mf-mission__country">France\s*<img [^>]*src="\/flag\/FR.png"[^>]*><\/span>/);
    expect(html).toMatch(/wg-quiz-party-guess">guess<\/button>/);
    expect(renderScored('capitals', {}, true)).toContain('wg-quiz-party-guess" disabled=""');
    expect(renderScored('capitals', { players: [{ id: 'me', final: true }] })).toContain('Party roster');
  });

  it('reviews the selected round’s pins and scores, including a missed guess and a departed player', () => {
    const location = { country: 'FR', text: 'Paris', lat: 48.85, long: 2.35 };
    const players = {
      me: { lat: 49.85, long: 2.35, points: 4400 },
      gone: { username: 'Lena', lat: 48.85, long: 2.35, points: 5000 },
      missed: { username: 'Jo', lat: null, long: null, points: 0 },
    };
    const gameData = { rounds: 2, roundHistory: [
      { round: 1, location, players },
      { round: 2, location: { ...location, text: 'Rome', country: 'IT' }, players: { me: players.missed } },
    ] };
    const review = index => renderToStaticMarkup(createElement(PartyReview, {
      gameData, index, myId: 'me', host: { ...host, countryName: code => code }, value: p => p.score,
    }));
    expect(review(0)).toMatch(/quizPreviousRound" disabled.*Paris, FR.*Lena.*0 km.*5000.*you.*111 km.*4400.*Jo.*noGuess.*quizPartyStandings/);
    expect(review(1)).toMatch(/nextRound" disabled.*Rome, IT.*you.*noGuess/);
    expect(review(1)).not.toMatch(/Paris|Lena|quizPartyBack/);
  });

  it('does not offer hints in the scored multiplayer renderer', () => {
    const html = renderScored('shapes');
    expect(html).toContain('mf-guess');
    expect(html).not.toMatch(/mf-hint|quizPartyHintCost/);
  });

  it('keeps elapsed time during reconnect grace and counts down the last minute even without a finisher', () => {
    const startAt = Date.now() - 30_000;
    const seats = [{ id: 'me', count: 1, elapsedMs: null }, { id: 'other', count: 2, elapsedMs: 20000 },
      { id: 'away', count: 0, elapsedMs: null }];
    const render = (deadlineAt, racers) => scored({
      mode: 'shapes', players: seats.map(s => ({ id: s.id, disconnected: s.id === 'away' })),
      race: { runId: 'run', order: ['FR', 'JP'], seats: racers, progress: { me: 1 }, startAt, deadlineAt, hardDeadlineAt: deadlineAt },
    });
    expect(render(startAt + 2_000_000, seats)).not.toContain('quizPartyRemaining');
    expect(render(Date.now() + 40_000, [seats[0], seats[2]])).toContain('quizPartyRemaining');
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
    const closing = scored({ ...room, race: { ...race, hardDeadlineAt: race.deadlineAt + 60_000, standings: [{ ...seats[1], elapsedMs: 6000, rank: 1 }, { ...seats[0], rank: 2 }] } });
    expect(closing).toMatch(/quizPartyPlace<.*#2.*quizPartyRemaining</);
    // Half the racers finished within a minute of the hard limit: the server
    // leaves deadlineAt at the limit, and the clock still counts down to it.
    const capped = scored({ ...room, race: { ...race, hardDeadlineAt: race.deadlineAt, seats: [{ ...seats[1], count: 2, elapsedMs: 6000 }, seats[0]] } });
    expect(capped).toMatch(/quizPartyPlace<.*#2.*quizPartyRemaining</);
    expect(html).not.toContain('mf-quiz__chip');
    expect(html).not.toMatch(/wg-quiz-party-guess|wg-quiz-party-end-round|quizPartyHintCost/);
    const standings = [{ ...seats[0], count: 2, rank: 1, elapsedMs: 63456 }, { ...seats[1], rank: 2 }];
    // A finisher sees their final place and everyone's progress in the end card's place.
    const finished = scored({ ...room, race: { ...race, standings } });
    expect(finished).not.toContain('wg-quiz-race-head');
    expect(finished).toMatch(/wg-quiz-party-results__place">quizPlace_one<.*>1m 3s<.*>Leo<.*>quizPartyFoundCount</);
    expect(finished).not.toContain('wg-quiz-party-results__detail');
    expect(finished).not.toContain('wg-quiz-party-results__note');
    const finishedClosing = scored({ ...room, race: { ...race, hardDeadlineAt: race.deadlineAt + 60_000, standings } });
    expect(finishedClosing).toMatch(/wg-quiz-party-results__top">.*wg-quiz-party-results__note">.*quizPartyTimeLeft/);
    expect(scored({ ...room, state: 'end', race: { ...race, standings } })).toContain('1m 3s');
    expect(scored({ ...room, state: 'end', host: false, race: { ...race, standings } }))
      .not.toMatch(/waitingForHostToStart|roundBreakdown|quizPartyBack|mf-recap__actions/);
  });

  it('leads the end card with this player\'s place and one sentence about it', () => {
    const says = { ...host, lang: 'en', t: (key, vars) => (vars ? `${key}(${Object.values(vars).join('|')})` : key) };
    const end = (gameData) => renderToStaticMarkup(createElement(PartyQuizRenderer, {
      host: says, myId: 'me', send: () => true, onExit: () => {},
      gameData: { gameId: 'room', runId: 'run', region: 'all', host: true, state: 'end', curRound: 1, rounds: 1, ...gameData },
    }));
    const race = (seats) => {
      const order = ['FR', 'JP'];
      const r = { runId: 'run', order, seats, progress: {}, startAt: 0, deadlineAt: 1, hardDeadlineAt: 1 };
      return end({ mode: 'shapes', raceCount: 2, race: r, players: seats.map(({ id }) => ({ id, username: id === 'me' ? 'Maya' : 'Leo' })) });
    };
    const leo = { id: 'other', count: 2, advancedAt: 1, elapsedMs: 6000, left: false };
    const behind = race([leo, { id: 'me', count: 2, advancedAt: 2, elapsedMs: 23400, left: false }]);
    expect(behind).toMatch(/results__place">quizPlace_two\(2\)<.*quizPartyBehind\(17\.4s\|Leo\)/);
    const short = race([leo, { id: 'me', count: 1, advancedAt: 2, elapsedMs: null, left: false },
      { id: 'gone', count: 0, advancedAt: null, elapsedMs: null, left: true }]);
    expect(short).toMatch(/quizPartyToGo\(1\).*quizPartyFoundCount\(1\).*quizPartyLeftEarly/);
    const winnerLeft = race([{ ...leo, left: true }, { id: 'me', count: 2, advancedAt: 2, elapsedMs: 23400, left: false }]);
    expect(winnerLeft).toMatch(/quizPlace_two\(2\)<.*quizPartyBehind\(17\.4s\|Leo\)/);
    const nobody = race([{ id: 'other', count: 0, advancedAt: null, elapsedMs: null, left: false }, { id: 'me', count: 0, advancedAt: null, elapsedMs: null, left: false }]);
    expect(nobody).toContain('quizPartyTimesUp');
    expect(nobody).not.toContain('quizPartyTie');
    const close = race([{ ...leo, elapsedMs: 6020 }, { id: 'me', count: 2, advancedAt: 2, elapsedMs: 6000, left: false }]);
    expect(close).toContain('quizPartyWonBy(0.1s)');
    const won = end({ mode: 'capitals', players: [{ id: 'me', username: 'Maya', score: 80 }, { id: 'other', username: 'Leo', score: 50 }] });
    expect(won).toMatch(/quizPlace_one\(1\)<.*quizPartyWonBy\(quizPartyPoints\(30\)\)/);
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
