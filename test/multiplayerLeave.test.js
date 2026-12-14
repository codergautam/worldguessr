import { describe, expect, it } from 'vitest';
import { leaveConfirmation, partyEntryWarning } from '../shared/game/leaveConfirmation.js';

describe('multiplayer Back', () => {
  const guest = { public: false, state: 'guess', host: false };
  const host = { ...guest, host: true, players: [{}, {}] };

  it('warns about leaving the current room when accepting an invite', () => {
    const next = '111222';
    expect(partyEntryWarning(null, next)).toBeNull();
    expect(partyEntryWarning({ ...host, code: 111222 }, next)).toBeNull();
    expect(partyEntryWarning({ public: true, state: 'end' }, next)).toBeNull();
    expect(partyEntryWarning({ public: true, state: 'guess' }, next)).toBe('leaveMatchWarning');
    expect(partyEntryWarning({ public: true, duel: true, state: 'getready' }, next)).toBe('leaveDuelWarning');
    for (const state of ['waiting', 'getready', 'guess', 'end']) {
      expect(partyEntryWarning({ ...host, state }, next)).toBe('disbandPartyWarning');
      expect(partyEntryWarning({ ...host, state, players: [{}] }, next)).toBe('leavePartySoloWarning');
      expect(partyEntryWarning({ ...guest, state }, next)).toBe('leavePartyWarning');
    }
    expect(partyEntryWarning({ ...host, state: 'waiting', is2v2Lobby: true }, next)).toBe('leavePartyWarning');
  });

  it.each(['waiting', 'getready', 'guess'])('confirms public exits in %s', (state) => {
    const game = { public: true, state };
    expect(leaveConfirmation(game)).toEqual({ messageKey: 'leaveMatchWarning', confirmKey: 'leaveMatch' });
    for (const team2v2 of [false, true]) {
      expect(leaveConfirmation({ ...game, duel: true, team2v2 }))
        .toEqual({ messageKey: 'leaveDuelWarning', confirmKey: 'leaveMatch' });
    }
  });

  it.each(['waiting', 'getready', 'guess', 'end'])('confirms a party member leaving in %s', (state) => {
    expect(leaveConfirmation({ ...guest, state })).toEqual({ messageKey: 'leavePartyWarning', confirmKey: 'leaveParty' });
    expect(leaveConfirmation({ ...guest, teamGame: true, state }).messageKey)
      .toBe(['getready', 'guess'].includes(state) ? 'leaveTeamGameWarning' : 'leavePartyWarning');
  });

  it('distinguishes ending a match from closing a lobby', () => {
    for (const state of ['getready', 'guess']) {
      expect(leaveConfirmation({ ...host, curRound: 1, state }))
        .toEqual({ messageKey: 'endMatchWarning', confirmKey: 'endMatch' });
    }
    expect(leaveConfirmation({ ...host, state: 'waiting' }))
      .toEqual({ messageKey: 'disbandPartyWarning', confirmKey: 'disbandParty' });
    expect(leaveConfirmation({ ...host, state: 'waiting', players: [{}] }))
      .toEqual({ messageKey: 'leavePartySoloWarning', confirmKey: 'leaveParty' });
  });

  it('does not interrupt results navigation, queue cancellation or a partial rejoin', () => {
    for (const game of [
      null, { state: 'waiting' }, { ...host, is2v2Lobby: true, state: 'waiting' },
      { ...host, state: 'end' }, { public: true, state: 'end' }, { public: true, duel: true, state: 'end' },
    ]) expect(leaveConfirmation(game)).toBeNull();
  });
});
