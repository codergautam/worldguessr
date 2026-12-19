import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/eloRank.js', async (importOriginal) => ({
  ...(await importOriginal()),
  setElo2v2: vi.fn(async () => {}),
}));

import Game, { pendingResults } from '../ws/classes/Game.js';
import PairWins from '../models/PairWins.js';
import { setElo2v2 } from '../api/eloRank.js';
import { calculateTeamTransfer } from '../components/utils/eloSystem.js';
import { games, players } from '../serverUtils/states.js';

const seats = [
  { id: 'a1', accountId: 'acc_a1', team: 'a', rating: 1000, ratedGames: 50 },
  { id: 'a2', accountId: 'acc_a2', team: 'a', rating: 1100, ratedGames: 50 },
  { id: 'b1', accountId: 'acc_b1', team: 'b', rating: 1050, ratedGames: 50 },
  { id: 'b2', accountId: 'acc_b2', team: 'b', rating: 1050, ratedGames: 50 },
];

function rankedGame({ rated = true } = {}) {
  const game = new Game('g1', { public: true, teamDuel: true });
  games.set(game.id, game);
  game.startTime = 0;
  game.endTime = 1000;
  for (const s of seats) {
    game.players[s.id] = { id: s.id, accountId: s.accountId, username: s.id, team: s.team };
    game.persistentPlayerData[s.id] = { accountId: s.accountId, username: s.id, team: s.team };
    const sent = [];
    players.set(s.id, { id: s.id, accountId: s.accountId, send: (m) => sent.push(m), sent });
  }
  if (rated) {
    const teamA = seats.filter((s) => s.team === 'a');
    const teamB = seats.filter((s) => s.team === 'b');
    game.ratingTeam = {
      old: Object.fromEntries(seats.map((s) => [s.id, s.rating])),
      accountIds: Object.fromEntries(seats.map((s) => [s.id, s.accountId])),
      outcomes: {
        a: calculateTeamTransfer({ teamA, teamB, outcome: 1 }).deltas,
        b: calculateTeamTransfer({ teamA, teamB, outcome: 0 }).deltas,
        draw: calculateTeamTransfer({ teamA, teamB, outcome: 0.5 }).deltas,
      },
    };
  }
  vi.spyOn(game, 'saveTeamDuelToMongoDB').mockResolvedValue();
  vi.spyOn(game, 'sendPlayAgainState').mockImplementation(() => {});
  vi.spyOn(PairWins, 'findOneAndUpdate').mockResolvedValue({ wins: 1 });
  return game;
}

const duelEndFor = (id) => players.get(id).sent.find((m) => m.type === 'duelEnd');

afterEach(() => {
  vi.restoreAllMocks();
  setElo2v2.mockClear();
  games.clear();
  players.clear();
});

describe('ranked 2v2 rating at game end', () => {
  it('applies the winning team\'s outcome to every seat and reports it per player', async () => {
    const game = rankedGame();
    game.teamScores = { a: 1200, b: 0 };
    await game.finishTeamDuel(null);

    const expected = game.ratingTeam.outcomes.a;
    for (const s of seats) {
      const end = duelEndFor(s.id);
      expect(end.oldElo).toBe(s.rating);
      expect(end.newElo).toBe(s.rating + expected[s.id]);
      expect(end.winner).toBe(s.team === 'a');
      // A delta plus the seed, never an absolute rating.
      expect(setElo2v2).toHaveBeenCalledWith(s.accountId, expected[s.id], s.rating);
    }
    expect(expected.a1).toBeGreaterThan(0);
    expect(expected.b1).toBeLessThan(0);
    // One anti-farm win per cross-team pair, under the 2v2 prefix.
    expect(PairWins.findOneAndUpdate).toHaveBeenCalledTimes(4);
    expect(PairWins.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ winner: '2v2:acc_a1', loser: '2v2:acc_b1' });
  });

  it('a fully quit team loses, and its departed members still take the loss', async () => {
    const game = rankedGame();
    game.teamScores = { a: 300, b: 4000 };
    delete game.players.a1;
    delete game.players.a2;
    await game.finishTeamDuel('a');

    const expected = game.ratingTeam.outcomes.b;
    expect(setElo2v2).toHaveBeenCalledWith('acc_a1', expected.a1, 1000);
    expect(setElo2v2).toHaveBeenCalledWith('acc_a2', expected.a2, 1100);
    expect(expected.a1).toBeLessThan(0);
    expect(duelEndFor('b1').newElo).toBe(1050 + expected.b1);
  });

  it('a draw applies the draw outcome and books no anti-farm wins', async () => {
    const game = rankedGame();
    game.teamScores = { a: 2000, b: 2000 };
    await game.finishTeamDuel(null);

    expect(setElo2v2).toHaveBeenCalledTimes(4);
    expect(duelEndFor('a1').draw).toBe(true);
    expect(duelEndFor('a1').newElo).toBe(1000 + game.ratingTeam.outcomes.draw.a1);
    expect(PairWins.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('reports local bot match Elo but only writes the human account and skips pair wins', async () => {
    const game = rankedGame();
    game.isBotGame = true;
    for (const id of ['a2', 'b1', 'b2']) game.ratingTeam.accountIds[id] = null;
    game.teamScores = { a: 1200, b: 0 };
    await game.finishTeamDuel(null);

    const delta = game.ratingTeam.outcomes.a.a1;
    expect(duelEndFor('a1')).toMatchObject({ oldElo: 1000, newElo: 1000 + delta });
    expect(setElo2v2).toHaveBeenCalledTimes(1);
    expect(setElo2v2).toHaveBeenCalledWith('acc_a1', delta, 1000);
    expect(PairWins.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('an unrated game (bots, guests) writes no rating and sends no ELO fields', async () => {
    const game = rankedGame({ rated: false });
    game.teamScores = { a: 1200, b: 0 };
    await game.finishTeamDuel(null);

    expect(setElo2v2).not.toHaveBeenCalled();
    expect(duelEndFor('a1').oldElo).toBeUndefined();
    expect(duelEndFor('a1').newElo).toBeUndefined();
  });

  // The stamp's start rating can predate another result (an overlapping
  // match, a refund, a second device); the stored rating is the truth.
  it('shows and keeps the stored rating each write moved between', async () => {
    const game = rankedGame();
    game.teamScores = { a: 1200, b: 0 };
    const delta = game.ratingTeam.outcomes.a.a1;
    setElo2v2.mockImplementation(async (accountId, change) => (accountId === 'acc_a1'
      ? { oldElo: 1030, newElo: 1030 + change, ratedGames: 61 }
      : null));
    await game.finishTeamDuel(null);

    expect(duelEndFor('a1')).toMatchObject({ oldElo: 1030, newElo: 1030 + delta });
    expect(game.lastTeamEnd.ratingResults.a1).toEqual({ oldElo: 1030, newElo: 1030 + delta });
    expect(players.get('a1')).toMatchObject({ elo2v2: 1030 + delta, ratedGames2v2: 61 });
    // A failed write falls back to the stamp.
    expect(duelEndFor('b1')).toMatchObject({ oldElo: 1050, newElo: 1050 + game.ratingTeam.outcomes.a.b1 });
    setElo2v2.mockImplementation(async () => {});
  });

  it('shows results from the start ratings when the writes are too slow', async () => {
    const game = rankedGame();
    game.teamScores = { a: 1200, b: 0 };
    const writes = [];
    setElo2v2.mockImplementation(() => new Promise((resolve) => writes.push(resolve)));
    const started = Date.now();
    await game.finishTeamDuel(null);

    expect(Date.now() - started).toBeLessThan(2500);
    expect(duelEndFor('a1')).toMatchObject({ oldElo: 1000, newElo: 1000 + game.ratingTeam.outcomes.a.a1 });
    expect(pendingResults.size).toBeGreaterThan(0);
    writes.forEach((land) => land(null));
    setElo2v2.mockImplementation(async () => {});
  });

  it('keeps a finished match\'s rating writes pending until they land', async () => {
    const game = rankedGame();
    game.teamScores = { a: 1200, b: 0 };
    const writes = [];
    setElo2v2.mockImplementation(() => new Promise((resolve) => writes.push(resolve)));
    const ending = game.end();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(writes).toHaveLength(4);
    expect(pendingResults.size).toBeGreaterThan(0);
    writes.forEach((land) => land(null));
    setElo2v2.mockImplementation(async () => {});
    await ending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pendingResults.size).toBe(0);
  });

  it('replays the player\'s own rating change to an end-state rejoin', async () => {
    const game = rankedGame();
    game.teamScores = { a: 1200, b: 0 };
    await game.finishTeamDuel(null);
    expect(game.lastTeamEnd.ratingResults.b2).toEqual({
      oldElo: 1050, newElo: 1050 + game.ratingTeam.outcomes.a.b2,
    });
  });
});

it.each([
  ['2v2 lobby', { is2v2Lobby: true }, 1005, 1005],
  ['team duel', { teamDuel: true, public: true }, 1005, 1005],
  ['first 2v2 lobby', { is2v2Lobby: true }, null, 500],
  ['first team duel', { teamDuel: true, public: true }, null, 500],
  ['regular party', {}, 1005, 1000],
])('shows the right rating in the %s roster', (_, options, elo2v2, expected) => {
  const game = new Game('room', options);
  const player = { id: 'p', username: 'Player', elo: 1000, elo2v2, send: vi.fn() };
  game.addPlayer(player, true);
  expect(player.send.mock.calls[0][0].players[0].elo).toBe(expected);
});
