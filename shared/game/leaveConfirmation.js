function closeParty(game) {
  return game.players?.length > 1
    ? { messageKey: 'disbandPartyWarning', confirmKey: 'disbandParty' }
    : { messageKey: 'leavePartySoloWarning', confirmKey: 'leaveParty' };
}

// Both ranked queues set duel. The server can send duelEnd before state=end.
export function isLiveDuel(game) {
  return !!game?.duel && game.state !== 'end' && !game.duelEnd;
}

// A ranked duel is public. A partial rejoin can omit public, so require
// an explicit false before offering to end a match or disband a party.
export function leaveConfirmation(game) {
  if (!game || game.is2v2Lobby) return null;
  if (game.public) {
    if (game.state === 'end' || game.duel) return null;
    return { messageKey: 'leaveMatchWarning', confirmKey: 'leaveMatch' };
  }
  if (game.public !== false) return null;
  if (game.state === 'waiting' && game.players?.length === 1) return null;

  const live = game.state !== 'waiting' && game.state !== 'end';
  if (!game.host) {
    return live && game.teamGame
      ? { messageKey: 'leaveTeamGameWarning', confirmKey: 'leaveMatch' }
      : { messageKey: 'leavePartyWarning', confirmKey: 'leaveParty' };
  }
  if (live) return { messageKey: 'endMatchWarning', confirmKey: 'endMatch' };
  if (game.state === 'end') return null;
  return closeParty(game);
}

// Switching rooms removes the host from the party even during a match.
// Back during a match would only return everyone to the same lobby.
export function partyEntryWarning(game, code) {
  if (!game || (game.code != null && String(game.code) === String(code))) return null;
  // Joining from a live ranked duel forfeits it on the server.
  if (isLiveDuel(game)) return 'acceptInviteWarning';
  if (game.public !== false) return leaveConfirmation(game)?.messageKey ?? null;
  return game.host && !game.is2v2Lobby ? closeParty(game).messageKey : 'leavePartyWarning';
}
