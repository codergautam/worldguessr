// Used both for the moderator's confirmation and when reading the audit log.
export function eloRefundSummary({ totalRefunded, opponentsAffected, gamesProcessed, refundDetails, refundDetails2v2 }) {
  const amount = `${totalRefunded} ELO`;
  // Older logs omitted 2v2 recipients and counted each credit as a game.
  if (!refundDetails2v2 && Object.values(refundDetails || {}).reduce((sum, n) => sum + n, 0) !== totalRefunded) {
    return amount;
  }
  return `${amount} to ${opponentsAffected} ${opponentsAffected === 1 ? 'player' : 'players'}` +
    ` across ${gamesProcessed} ${gamesProcessed === 1 ? 'game' : 'games'}`;
}
