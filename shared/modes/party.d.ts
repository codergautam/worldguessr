import type { ModeSpec, QuizRound } from '@mapfinder/quiz-kit/core';

export declare function partyQuizOf(id: string | null | undefined): ModeSpec | null;
export declare function partyStartStatus(players: readonly { disconnected?: boolean; team?: string | null }[], teamGame: boolean): {
  enoughPlayers: boolean; teamBlocked: boolean;
};

export type PartyExtras = {
  team?: { enabled: boolean; scoring: 'closest' | 'average'; allowTeamPick: boolean };
  allowGuests?: boolean;
};
export declare function partyExtrasApplied(room: {
  mode?: string; configRevision?: number; teamGame?: boolean; teamScoring?: string; allowTeamPick?: boolean; allowGuests?: boolean;
}, acceptedRevision: number | undefined, extras: PartyExtras): boolean;

export declare function canEndQuizRound(game: {
  mode?: string; host: boolean; public: boolean; state: string; timePerRound: number; nextEvtTime: number;
}, serverNow: number): boolean;

export declare function partyQuizLabels(
  t: (key: string, vars?: { count: number }) => string, mode: string, region?: string,
): { label: string; summary(count: number): string; option(count: number, eligible: number): string | number };

export type LengthChoice = 'default' | 'all' | number;
export type QuizPreference = { mode: string; region: string; worldIslands: boolean; lengthChoice: LengthChoice; seconds?: number };
export type PartyQuizOptions = { mode: string; region?: string; islands?: boolean; lengthChoice?: LengthChoice; timePerRound?: number };
type Length = { count: number; choice: LengthChoice };
type Active = PartyQuizOptions & { region: string; islands: boolean; lengthChoice: LengthChoice; raceCount?: number; rounds?: number };
export declare function resolveQuizOptions(saved: QuizPreference | null | undefined, patch: PartyQuizOptions):
  | { error: string; active?: undefined; preference?: undefined; eligible?: undefined; lengths?: undefined }
  | { error?: undefined; active: Active; preference: QuizPreference; eligible: number; lengths: Length[] };
export declare function partyLengths(spec: ModeSpec, eligible: number): Length[];
export declare function partyCountryRounds(options: PartyQuizOptions, rng?: () => number): QuizRound[];
export declare function buildRaceOrder(board: QuizRound[], count: number, rng?: () => number): string[];
export declare function applyRaceFrame<T>(gd: T, frame: object): T;
