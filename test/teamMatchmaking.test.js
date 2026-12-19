import { afterEach, describe, expect, it, vi } from 'vitest';
import Game from '../ws/classes/Game.js';
import { games, players } from '../serverUtils/states.js';
import {
  chooseTeammates, chooseTeamPairs, teamWindowFor, pairWins2v2Id,
  TEAM_OPEN_MS, TEAM_REMATCH_COOLDOWN_MS, TEAM_WINDOW_STEP, TEAM_WIDEN_EVERY_MS,
} from '../ws/matchmakingV2.js';

const NOW = 1_000_000;
const entry = (key, rating, waitedMs = 0) => ({ key, rating, queueTime: NOW - waitedMs });
const keys = (pairs) => pairs.map(([a, b]) => [a.key, b.key]);

describe('2v2 lobby handoff', () => {
  afterEach(() => {
    games.clear();
    players.clear();
  });

  function queuedDuo() {
    const lobby = new Game('lobby', { is2v2Lobby: true });
    games.set(lobby.id, lobby);
    const host = { id: 'host', send: vi.fn() };
    const partner = { id: 'partner', send: vi.fn() };
    for (const player of [host, partner]) {
      players.set(player.id, player);
      lobby.addPlayer(player, player === host);
      player.inQueue = true;
    }
    host.send.mockClear();
    partner.send.mockClear();
    return { lobby, host, partner };
  }

  it('moves both teammates to a match without a false departure, lobby or shutdown', () => {
    const { lobby, host, partner } = queuedDuo();
    lobby.shutdown([host.id, partner.id]);
    for (const player of [host, partner]) {
      expect(player.send).not.toHaveBeenCalled();
      expect(player.gameId).toBeNull();
      expect(player.inQueue).toBe(false);
    }
    expect(lobby.players).toEqual({});
  });

  it('still restores the survivor when the host really leaves', () => {
    const { lobby, host, partner } = queuedDuo();
    lobby.removePlayer(host);
    expect(partner.send).toHaveBeenCalledWith(expect.objectContaining({
      type: 'game', state: 'waiting', is2v2Lobby: true, host: true,
    }));
  });

  it('still closes the staging lobby for a player outside the matched roster', () => {
    const { lobby, host, partner } = queuedDuo();
    partner.inQueue = false;
    lobby.shutdown([host.id, 'another-lobby']);
    expect(host.send).not.toHaveBeenCalled();
    expect(partner.send).toHaveBeenCalledWith({ type: 'gameShutdown' });
    expect(partner.gameId).toBeNull();
  });
});

describe('chooseTeammates', () => {
  it('pairs the first two solos immediately at any rating and leaves only the newest odd player', () => {
    const solos = [entry('a', 600), entry('b', 2200), entry('c', 610)];
    expect(chooseTeammates(solos.slice(0, 1))).toEqual([]);
    expect(keys(chooseTeammates(solos.slice(0, 2)))).toEqual([['a', 'b']]);
    expect(keys(chooseTeammates(solos))).toEqual([['a', 'b']]);
  });

  it('balances four available solos without holding the next two', () => {
    const solos = [1500, 900, 900, 1500, 600, 2200, 800].map((r, i) => entry(i, r));
    const pairs = chooseTeammates(solos);
    expect(pairs.map(([a, b]) => (a.rating + b.rating) / 2)).toEqual([1200, 1200, 1400]);
    expect(pairs.flat().map(p => p.key).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(pairs.every(([a, b]) => a.key < b.key)).toBe(true);
  });
});

describe('teamWindowFor', () => {
  it('starts at 100, widens by 50 every three seconds and opens completely at fifteen', () => {
    expect([0, 2999, 3000, 6000, 9000, 12000, 14999, 15000].map(teamWindowFor))
      .toEqual([100, 100, 150, 200, 250, 300, 300, Infinity]);
  });
});

describe('chooseTeamPairs', () => {
  it('pairs the oldest entry with the closest rating, not the next in line', () => {
    const pairs = chooseTeamPairs(
      [entry('old', 1000, TEAM_OPEN_MS), entry('far', 1200), entry('near', 1030)],
      { now: NOW },
    );
    expect(keys(pairs)).toEqual([['old', 'near']]);
  });

  it('holds a fresh pair that is too far apart', () => {
    const pairs = chooseTeamPairs([entry('a', 800), entry('b', 1400)], { now: NOW });
    expect(pairs).toEqual([]);
  });

  it('holds two teams 400 apart until one has waited fifteen seconds', () => {
    const pair = (wait) => chooseTeamPairs([entry('a', 800, wait), entry('b', 1200)], { now: NOW });
    expect(pair(TEAM_OPEN_MS - 1)).toEqual([]);
    expect(pair(TEAM_OPEN_MS)).toHaveLength(1);
  });

  it('pairs any two teams once either side has waited the open time', () => {
    const pairs = chooseTeamPairs(
      [entry('a', 600, TEAM_OPEN_MS), entry('b', 2200)],
      { now: NOW },
    );
    expect(keys(pairs)).toEqual([['a', 'b']]);
  });

  it.each([1, 2, 3, 4])('admits the next gap after step %i for either waiting team', step => {
    const at = step * TEAM_WIDEN_EVERY_MS;
    const pair = (wait) => chooseTeamPairs(
      [entry('a', 600), entry('b', 600 + 100 + step * TEAM_WINDOW_STEP, wait)], { now: NOW },
    );
    expect(pair(at - 1)).toEqual([]);
    expect(pair(at)).toHaveLength(1);
  });

  describe('rematch block', () => {
    const isRematch = (x, y) => [x.key, y.key].sort().join() === 'a,b';
    const pair = (waitA, waitB, ...extras) => chooseTeamPairs(
      [entry('a', 1000, waitA), entry('b', 1000, waitB), ...extras], { now: NOW, isRematch },
    );

    it('never re-pairs two duos that just played while either is under the cooldown', () => {
      expect(pair(0, 0)).toEqual([]);
      expect(pair(TEAM_REMATCH_COOLDOWN_MS, TEAM_REMATCH_COOLDOWN_MS)).toEqual([]);
      expect(pair(TEAM_REMATCH_COOLDOWN_MS + 60000, 5000)).toEqual([]);
      expect(pair(5000, TEAM_REMATCH_COOLDOWN_MS + 60000)).toEqual([]);
    });

    it('re-pairs them once both have waited past the cooldown', () => {
      const waited = TEAM_REMATCH_COOLDOWN_MS + 1;
      expect(keys(pair(waited, waited))).toEqual([['a', 'b']]);
    });

    it('pairs a fresh third duo with one of them immediately', () => {
      const pairs = pair(1000, 500, entry('c', 1000));
      expect(pairs).toHaveLength(1);
      expect(pairs[0].map(e => e.key)).toContain('c');
    });

    it('still prefers a new opponent over a cooled-down rematch', () => {
      const waited = TEAM_REMATCH_COOLDOWN_MS + 1;
      expect(keys(pair(waited, waited, entry('c', 1200)))).toEqual([['a', 'c']]);
    });
  });

  it('pairs a small pool of six completely once everyone has waited', () => {
    const pool = [1000, 1600, 1100, 900, 2000, 1500].map((r, i) => entry(`t${i}`, r, TEAM_OPEN_MS));
    const pairs = chooseTeamPairs(pool, { now: NOW });
    expect(pairs).toHaveLength(3);
    expect(keys(pairs)[0]).toEqual(['t0', 't2']);
  });
});

describe('pairWins2v2Id', () => {
  it('keeps 2v2 anti-farm rows apart from 1v1 rows', () => {
    expect(pairWins2v2Id('abc')).toBe('2v2:abc');
  });
});
