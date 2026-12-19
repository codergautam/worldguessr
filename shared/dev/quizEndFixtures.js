// Fake finished party quizzes for the dev gallery (pages/quiz-ends-dev.js and
// the app's app/dev/quiz-ends.tsx). Rounds and race orders come from the real
// generators, and the fields match what the server sends at state 'end'
// (ws/classes/Game.js getSendableState, ws/partyRace.js raceSnapshot).
import { generateRounds, raceRounds, seededRng } from '../modes/rounds.js';
import { buildRaceOrder } from '../modes/party.js';
import { standings } from '../modes/partyRaceStandings.js';

const ME = 'p0';
const NAMES = ['Explorer42', 'Lena', 'Schwarzwaldkuckuck99', 'jo', 'QuizMaster9000', 'Åse_Ålesund', 'pierre', 'BigGeographyEnjoyer'];
const US_STATES = 'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'
  .split(' ').map(s => ({ country: `US-${s}` }));

export const QUIZ_END_SCENARIOS = [
  { id: 'capitals-2', label: 'Capitals · 2 players · you win', mode: 'capitals', players: 2, meRank: 1 },
  { id: 'capitals-8', label: 'Capitals · 8 players · you 7th', mode: 'capitals', players: 8, meRank: 7 },
  { id: 'capitals-2-lose', label: 'Capitals · 2 players · you lose', mode: 'capitals', players: 2, meRank: 2 },
  { id: 'capitals-tie', label: 'Capitals · 3-way tie for 1st', mode: 'capitals', players: 4, meRank: 2, tie: 3 },
  { id: 'capitals-solo', label: 'Capitals · only you', mode: 'capitals', players: 1, meRank: 1 },
  { id: 'languages-4', label: 'Languages · 4 players', mode: 'languages', players: 4, meRank: 2 },
  { id: 'countries-5', label: 'Countries race · 5 players · you 2nd, one left', mode: 'countries', players: 5, meRank: 2, finishers: 2, left: 1 },
  { id: 'countries-2-win', label: 'Countries race · 2 players · you win, both finished', mode: 'countries', players: 2, meRank: 1, finishers: 2 },
  { id: 'countries-mostfound', label: 'Countries race · time is up, you found the most', mode: 'countries', players: 3, meRank: 1, finishers: 0 },
  { id: 'countries-timeup', label: 'Countries race · time is up, nobody finished', mode: 'countries', players: 3, meRank: 2, finishers: 0 },
  { id: 'countries-tie', label: 'Countries race · tie for 1st', mode: 'countries', players: 3, meRank: 1, finishers: 2, tie: 2 },
  { id: 'shapes-solo', label: 'Shapes race · only you', mode: 'shapes', players: 1, meRank: 1, finishers: 1 },
  { id: 'shapes-8', label: 'Shapes race · 8 players · you 7th', mode: 'shapes', players: 8, meRank: 7, finishers: 3, left: 1 },
  { id: 'states-3', label: 'States race (US) · 3 players', mode: 'states', region: 'US', players: 3, meRank: 1, finishers: 1, raceCount: 50 },
];

// The NAMES list with this player at `meRank` (1-based).
function seatIds(count, meRank) {
  const ids = Array.from({ length: count - 1 }, (_, i) => `p${i + 1}`);
  ids.splice(meRank - 1, 0, ME);
  return ids;
}
const nameOf = id => NAMES[Number(id.slice(1))];

function scored(s, host) {
  const rng = seededRng(s.id.length * 7919 + s.players);
  const rounds = 5;
  const region = s.region || 'all';
  const locations = generateRounds({ mode: s.mode, count: rounds, region, rng });
  const ids = seatIds(s.players, s.meRank);
  // Descending totals in seat order; the first `tie` seats share the top total.
  const perRound = ids.map((_, i) => locations.map(() => Math.max(0, Math.round(4800 - i * 600 - rng() * 900))));
  for (let i = 1; i < (s.tie || 0); i++) perRound[i] = [...perRound[0]];
  const players = ids.map((id, i) => ({
    id, username: nameOf(id), countryCode: null, host: host ? id === ME : i === (ids[0] === ME ? 1 : 0),
    score: perRound[i].reduce((a, b) => a + b, 0), final: true, guess: null, latLong: null,
  }));
  const roundHistory = locations.map((location, r) => ({
    round: r + 1,
    location,
    players: Object.fromEntries(ids.map((id, i) => {
      const points = perRound[i][r];
      const off = (5000 - points) / 400;
      const row = { username: nameOf(id), countryCode: null, points, final: true, timeTaken: 4 + rng() * 20 };
      if (location.choices) row.choice = points > 0 ? location.lang : location.choices.find(c => c !== location.lang);
      return [id, { ...row, lat: location.lat + off, long: location.long - off }];
    })),
  }));
  const last = roundHistory[rounds - 1].players;
  return {
    rounds,
    curRound: rounds,
    timePerRound: 30000,
    locations,
    players,
    finalPlayers: players,
    roundHistory,
    roundPoints: {
      round: rounds,
      points: Object.fromEntries(ids.map(id => [id, last[id].points])),
      correct: Object.fromEntries(ids.map(id => [id, last[id].points > 4000])),
    },
    raceCount: null,
    race: null,
  };
}

function race(s, host, now) {
  const rng = seededRng(s.id.length * 104729 + s.players);
  const region = s.region || 'all';
  const board = s.mode === 'states' ? US_STATES : raceRounds({ mode: s.mode, region, micro: false });
  const raceCount = s.raceCount || 25;
  const order = buildRaceOrder(board, raceCount, rng);
  const left = s.left || 0;
  const ids = seatIds(s.players, s.meRank);
  // Seat order is the finishing order: finishers, then by count, leavers last.
  const seats = ids.map((id, i) => {
    if (i < s.finishers) {
      const tied = i < (s.tie || 0);
      return { id, count: raceCount, advancedAt: now - 60000, elapsedMs: tied ? 141230 : 141230 + i * 17410, left: false };
    }
    const leaver = i >= ids.length - left;
    const count = Math.max(1, Math.round(raceCount * (0.85 - (i / ids.length) * 0.6)));
    return { id, count, advancedAt: now - 90000 + i * 1000, elapsedMs: null, left: leaver };
  });
  const snapshot = {
    runId: `run-${s.id}`,
    seq: 40,
    order,
    raceCount,
    startAt: now - 300000,
    deadlineAt: now - 2000,
    hardDeadlineAt: now - 2000,
    seats,
    progress: Object.fromEntries(seats.map(seat => [seat.id, seat.count])),
  };
  // Splits as the server sends them with the final standings: each find's
  // share of the finisher's time.
  snapshot.standings = standings(snapshot).map(row => {
    if (row.elapsedMs == null) return { ...row, findMs: null };
    const weights = order.map(() => 0.3 + rng() * 1.7);
    const sum = weights.reduce((a, b) => a + b, 0);
    return { ...row, findMs: weights.map(w => Math.round(row.elapsedMs * w / sum)) };
  });
  const players = ids.map((id, i) => ({
    id, username: nameOf(id), countryCode: null, host: host ? id === ME : i === (ids[0] === ME ? 1 : 0), score: 0,
  }));
  return { rounds: 1, curRound: 1, timePerRound: 0, locations: [], players, roundHistory: [], raceCount, race: snapshot };
}

// The gameData a client holds once this party's quiz has ended. `host`: this
// player hosts (Back to lobby) or waits for the host.
export function quizEndGameData(id, { host = true } = {}) {
  const s = QUIZ_END_SCENARIOS.find(row => row.id === id) || QUIZ_END_SCENARIOS[0];
  const now = Date.now();
  const body = s.mode === 'capitals' || s.mode === 'languages' ? scored(s, host) : race(s, host, now);
  return {
    type: 'game',
    gameId: `dev-${s.id}`,
    code: '123456',
    runId: `run-${s.id}`,
    mode: s.mode,
    region: s.region || 'all',
    islands: false,
    state: 'end',
    nextEvtTime: now,
    public: false,
    duel: false,
    configRevision: 1,
    myId: ME,
    host,
    ...body,
  };
}
