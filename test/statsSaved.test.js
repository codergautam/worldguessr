import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import User from '../models/User.js';
import Game from '../ws/classes/Game.js';
import { players } from '../serverUtils/states.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function socket(id, accountId) {
  const sock = { id, accountId, sent: [], send(message) { this.sent.push(message); } };
  players.set(id, sock);
  return sock;
}

const statsSaved = sock => sock.sent.filter(m => m.type === 'statsSaved').length;

function casualGame() {
  const game = new Game('stats-saved-casual');
  game.players = {
    a: { id: 'a', accountId: 'acc_a', username: 'A', score: 10 },
    g: { id: 'g', accountId: null, username: 'Guest', score: 5 },
  };
  game.persistentPlayerData = {
    a: { username: 'A', accountId: 'acc_a', score: 10 },
    g: { username: 'Guest', accountId: null, score: 5 },
  };
  return game;
}

beforeEach(() => {
  players.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  players.clear();
  vi.restoreAllMocks();
});

describe('statsSaved after a multiplayer game', () => {
  it('waits for a delayed save before telling the player', async () => {
    const a = socket('a', 'acc_a');
    const game = casualGame();
    const save = deferred();
    game.saveUnrankedMultiplayerToMongoDB = () => save.promise;

    game.finishCasual();
    await flush();
    expect(statsSaved(a)).toBe(0);

    save.resolve();
    await flush();
    expect(statsSaved(a)).toBe(1);
  });

  it('still tells the player when the save fails', async () => {
    const a = socket('a', 'acc_a');
    const game = casualGame();
    game.saveUnrankedMultiplayerToMongoDB = () => Promise.reject(new Error('db down'));

    game.finishCasual();
    await flush();
    expect(statsSaved(a)).toBe(1);
    expect(game.saveInProgress).toBe(false);
  });

  it('reaches a player who left the results screen before the save landed', async () => {
    const a = socket('a', 'acc_a');
    const game = casualGame();
    const save = deferred();
    game.saveUnrankedMultiplayerToMongoDB = () => save.promise;

    game.finishCasual();
    delete game.players.a; // back to the home screen, still connected
    save.resolve();
    await flush();
    expect(statsSaved(a)).toBe(1);
  });

  it('skips guests and a socket now signed in to another account', async () => {
    const guest = socket('g', null);
    const other = socket('a', 'acc_someone_else');
    const game = casualGame();
    game.saveUnrankedMultiplayerToMongoDB = () => Promise.resolve();

    game.finishCasual();
    await flush();
    expect(statsSaved(guest)).toBe(0);
    expect(statsSaved(other)).toBe(0);
  });

  it('a 1v1 duel tells the player only after its history row is written', async () => {
    vi.spyOn(User, 'findById').mockReturnValue({ select: () => ({ lean: async () => ({ elo: 900 }) }) });
    vi.spyOn(User, 'updateOne').mockResolvedValue({});
    const p1 = socket('p1', 'acc_p1');
    const game = new Game('stats-saved-duel', { duel: true, public: true });
    Object.assign(game, {
      duel: true,
      isBotGame: true,
      accountIds: { p1: 'acc_p1', p2: null },
      oldElos: { p1: 900, p2: 900 },
      pIds: { p1: 'p1', p2: 'bot' },
      startTime: Date.now() - 60000,
      endTime: Date.now(),
      players: {
        p1: { id: 'p1', tag: 'p1', accountId: 'acc_p1', username: 'P1', score: 9000 },
        bot: { id: 'bot', tag: 'p2', accountId: null, username: 'Bot', score: 100 },
      },
      persistentPlayerData: {
        p1: { username: 'P1', accountId: 'acc_p1', score: 9000, tag: 'p1' },
        bot: { username: 'Bot', accountId: null, score: 100, tag: 'p2' },
      },
    });
    const statsRow = deferred();
    const order = [];
    game.saveDuelToMongoDB = async () => { order.push('game saved'); };
    game.createDuelUserStats = async () => { await statsRow.promise; order.push('stats row'); };

    await game.finishSoloDuel(null, true);
    await flush();
    expect(p1.sent.some(m => m.type === 'duelEnd')).toBe(true);
    expect(statsSaved(p1)).toBe(0);

    statsRow.resolve();
    await flush();
    expect(order).toEqual(['game saved', 'stats row']);
    expect(statsSaved(p1)).toBe(1);
  });
});
