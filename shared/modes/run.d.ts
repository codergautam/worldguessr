import type { ModeSpec } from '@mapfinder/quiz-kit/core';

export interface QuizRunRound {
  lat: number;
  long: number;
  actualLat: number;
  actualLong: number;
  panoId: null;
  usedHint: boolean;
  maxDist: number;
  roundTime: number;
  xp: number;
  points: number;
  country?: string;
  mode?: string;
  lang?: string;
  text?: string;
  choices?: string[];
  label?: string;
  image?: unknown;
  choice?: string;
}
export interface SoloRace {
  elapsedMs: number;
  count: number;
  first: number;
  islands: boolean;
  /** Each find in the order it was made, with the ms since the one before. */
  finds?: { code: string; tier: 'first' | 'few' | 'missed'; took: number }[];
}
export interface QuizRunBody {
  official: true;
  location: 'all';
  mode: string;
  region?: string;
  race?: SoloRace;
  rounds: QuizRunRound[];
}
export declare const QUIZ_RANK_LIMIT: number;
export declare function quizPreview(body: QuizRunBody): {
  mode: string; region?: string; islands: boolean; value: number;
};
export declare function isBetter(mode: string, total: number, had: number): boolean;
export declare function bestId(mode: string, board?: string | null): string;
export declare function bestBoards(mode: string): Array<string | undefined>;
export declare function bestIds(mode: string): string[];
export declare function hubBoard(mode: string, region: string, islands: boolean): string | null | undefined;
export declare function runBody(run: { spec: ModeSpec; region: string; history: any[]; race?: SoloRace }): QuizRunBody;
