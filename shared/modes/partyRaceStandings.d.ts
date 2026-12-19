export type PartyRaceSeat = {
  id: string;
  username?: string;
  count: number;
  advancedAt: number | null;
  elapsedMs: number | null;
  left: boolean;
};

export function standings<T extends PartyRaceSeat>(race: { seats: readonly T[] }): Array<T & { rank: number | null }>;
