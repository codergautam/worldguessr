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
export interface QuizRunBody {
  official: true;
  location: 'all';
  mode: string;
  region?: string;
  rounds: QuizRunRound[];
}
export declare function isBetter(mode: string, total: number, had: number): boolean;
export declare function bestId(mode: string, board?: string): string;
export declare function runBody(run: { spec: ModeSpec; region: string; history: any[] }): QuizRunBody;
