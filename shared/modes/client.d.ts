import type { ModeSpec, QuizRound } from '@mapfinder/quiz-kit/core';

export declare const HUB_LAUNCH_MS: number;
export declare function sheetDismissal(remaining: number, velocity: number): { duration: number; curve: [number, number, number, number] };
export declare function quizOf(id: string | null | undefined): ModeSpec | null;
export declare function isFindMode(id: string | null | undefined): boolean;
export declare function countriesUrlFor(id: string | undefined, url: string): string | undefined;
export declare const QUIZ_IDS: string[];
export declare function quizModeFromPath(pathname: string): string | null;
export declare function quizKey(id: string, part?: string): string;
export declare const MODE_LABEL_KEYS: Record<string, string>;
export declare const MODE_PROMPT_KEYS: Record<string, string>;
export declare const groupKey: (group: string) => string;
export declare function flagSrc(code: string, width?: number): string;
export declare function quizRoundFields(
  loc: QuizRound | null | undefined,
  answer?: { guessCountry?: string; choice?: string },
): Record<string, unknown>;
export declare const HUB_GROUPED: boolean;
export declare const HUB_GROUPS: Array<string | null>;
export declare const HUB_ORDER: string[];
export declare const fmtRaceTime: (ms: number) => string;
export declare const finishTime: (ms: number) => string;
export declare function standingTime(ms: number): string;
export declare function standingTimeTitle(lang: string, ms: number, times: (number | null | undefined)[]): string | undefined;
export declare const fmtBest: (id: string, v: number) => string;
export declare function leaderboardValue(mode: string, lang: string, rows: { value: number }[], index: number): string;
export declare const maxBest: (id: string) => number | null;
export declare const regionKey: (region: string) => string;
export declare const regionsOf: (id: string, countryCode?: string | null) => readonly string[];
export declare const defaultRegion: (id: string, countryCode?: string | null) => string;
export declare const isRegionOf: (id: string, region: string | null | undefined) => boolean;
export declare const manyRegions: (id: string) => boolean;
export declare const regionStoreKey: (id: string) => string;
export declare const regionLabel: (
  id: string,
  region: string,
  host: { t: (key: string) => string; countryName: (code: string) => string },
) => string;
export declare function islandOption(id: string, region: string): boolean;
export declare function playChoice(id: string, region: string, islands: boolean): { region: string; islands: boolean };
export declare function hubAskKeys(id: string, region: string): string[];
