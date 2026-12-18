export const DEFAULT_POST_GUESS_SECONDS = 20;
export const RANKED_DUEL_POST_GUESS_SECONDS = 15;
export const CAPITALS_PARTY_POST_GUESS_SECONDS = 15;

// Ranked 1v1 uses the faster GeoGuessr-style finish, and a Capitals party's
// round is one quick pick, so its last guesser gets 15 seconds too. Team modes
// and other multiplayer keep the 20-second window.
export function postGuessSecondsFor(game) {
  if (game?.runId && game?.mode === 'capitals') return CAPITALS_PARTY_POST_GUESS_SECONDS;
  const ranked1v1 = game?.public === true
    && game?.duel === true
    && game?.teamDuel !== true
    && game?.teamGame !== true;
  return ranked1v1 ? RANKED_DUEL_POST_GUESS_SECONDS : DEFAULT_POST_GUESS_SECONDS;
}
