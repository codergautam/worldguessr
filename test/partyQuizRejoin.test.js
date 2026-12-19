import { afterEach, expect, test, vi } from 'vitest';
import Game from '../ws/classes/Game.js';
import { players } from '../serverUtils/states.js';

afterEach(() => {
  players.clear();
  vi.restoreAllMocks();
});

function race() {
  const game = new Game('quiz-rejoin', {});
  Object.assign(game, {
    mode: 'countries', region: 'all', raceCount: 1, sendStateUpdate: vi.fn(), sendAllPlayers: vi.fn(),
    partyQuizBlocked: () => false, refreshPartyLocations: vi.fn(),
    players: { a: { id: 'a', username: 'Host', host: true }, b: { id: 'b', username: 'Guest' } },
  });
  players.set('a', { ws: {}, disconnected: false });
  players.set('b', { ws: {}, disconnected: false });
  game.raceOrder = ['US'];
  game.start();
  return game;
}

test('a race starts with a seat still in its reconnect grace', () => {
  const game = race();
  const { startAt, runId } = game.race;
  players.set('b', { ws: null, disconnected: true });
  game.stepPartyRace(startAt);
  expect(game.state).toBe('guess');
  expect(game.runId).toBe(runId);
  expect(game.race.seats.map(seat => seat.id)).toEqual(['a', 'b']);
});

test('a race resets when its second seat is gone', () => {
  const game = race();
  players.delete('b');
  game.stepPartyRace(game.race.startAt);
  expect(game.state).toBe('waiting');
  expect(game.race).toBeNull();
  expect(game.sendAllPlayers).toHaveBeenCalledWith(expect.objectContaining({ key: 'needMorePlayers' }));
});

test('a quiz run keeps a dropped seat past the grace while anyone else plays', () => {
  const game = race();
  game.stepPartyRace(game.race.startAt);
  players.set('b', { ws: null, disconnected: true, disconnectTime: Date.now() - 60_000 });
  expect(game.keepsDroppedQuizSeat('b')).toBe(true);
  players.set('a', { ws: null, disconnected: true });
  expect(game.keepsDroppedQuizSeat('b')).toBe(false);
  players.set('a', { ws: {}, disconnected: false });
  for (const state of ['end', 'waiting']) {
    game.state = state;
    expect(game.keepsDroppedQuizSeat('b')).toBe(false);
  }
});

test('a long-dropped seat does not hold an untimed scored round open', () => {
  const game = new Game('quiz-rounds', {});
  Object.assign(game, {
    mode: 'capitals', runId: 'run', state: 'guess', nextEvtTime: Date.now() + 86_400_000, sendStateUpdate: vi.fn(),
    players: { a: { id: 'a', final: true }, b: { id: 'b', final: false } },
  });
  players.set('a', { ws: {}, disconnected: false, send: vi.fn() });
  players.set('b', { ws: null, disconnected: true, disconnectTime: Date.now() - 10_000, send: vi.fn() });
  game.checkRemaining();
  // Within the grace the dropout still holds the round, as the last player.
  expect(game.nextEvtTime - Date.now()).toBeGreaterThan(1000);
  players.get('b').disconnectTime = Date.now() - 31_000;
  game.checkRemaining();
  expect(game.nextEvtTime - Date.now()).toBeLessThanOrEqual(1000);
});
