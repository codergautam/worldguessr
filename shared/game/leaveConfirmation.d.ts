type LeaveGame = {
  code?: string | number | null;
  state: string;
  public: boolean;
  host: boolean;
  duel: boolean;
  is2v2Lobby?: boolean;
  teamGame?: boolean;
  players: readonly unknown[];
};
export function leaveConfirmation(game: LeaveGame | null | undefined): { messageKey: string; confirmKey: string } | null;
export function partyEntryWarning(game: LeaveGame | null | undefined, code: string | number): string | null;
