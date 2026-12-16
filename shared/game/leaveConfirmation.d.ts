type LeaveGame = {
  code?: string | number | null;
  state: string;
  public: boolean;
  host: boolean;
  duel: boolean;
  duelEnd?: unknown;
  is2v2Lobby?: boolean;
  teamGame?: boolean;
  players: readonly unknown[];
};
export function isLiveDuel(game: LeaveGame | null | undefined): boolean;
export function leaveConfirmation(game: LeaveGame | null | undefined): { messageKey: string; confirmKey: string } | null;
export function partyEntryWarning(game: LeaveGame | null | undefined, code: string | number): string | null;
