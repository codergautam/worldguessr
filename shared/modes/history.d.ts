export declare const GAME_TYPES: Record<string, { labelKey: string; icon: string; color: string }>;
export declare function historyType(game: { gameType: string; settings?: { mode?: string } }): string;
export declare function historyFilters(counts: Record<string, number>): { value: string; labelKey: string; count: number }[];

export interface RaceResult {
  count: number;
  elapsedMs: number | null;
  first?: number;
  left?: boolean;
  /** A solo race whose finds were saved: it opens from history. */
  replay?: boolean;
}
export declare function raceHistory(
  game: {
    userStats: { race?: RaceResult; finalRank?: number };
    settings: { mode?: string; region?: string | null; rounds: number };
    multiplayer?: { playerCount: number } | null;
  },
  t: (key: string) => string,
  countryName: (code: string) => string,
): { stats: [string, string][]; details: [string, string][] } | null;

export declare function canOpenHistory(game: {
  gameType: string; settings: { mode?: string }; userStats: { race?: RaceResult };
}): boolean;

export declare function opensAsQuiz(game: {
  gameType: string; settings: { mode?: string }; userStats?: { race?: RaceResult };
}): boolean;

export interface SavedQuizParty {
  gameData: { gameId: string; runId: string; mode: string; region: string; history: true; state: 'end' };
  seat: string;
  blocked: true;
  timeOffset: 0;
}
export declare function savedPartyQuiz(game: {
  gameType: string; gameId: string; currentUserId: string; settings: object; players: object[]; rounds: object[];
}): SavedQuizParty | null;
