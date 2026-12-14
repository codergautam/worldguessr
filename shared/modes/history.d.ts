export interface RaceResult {
  count: number;
  elapsedMs: number | null;
  first?: number;
  left?: boolean;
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
