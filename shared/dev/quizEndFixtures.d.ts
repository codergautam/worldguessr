export type QuizEndScenario = {
  id: string;
  label: string;
  mode: string;
  region?: string;
  players: number;
  meRank: number;
  tie?: number;
  finishers?: number;
  left?: number;
  raceCount?: number;
};

export const QUIZ_END_SCENARIOS: readonly QuizEndScenario[];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function quizEndGameData(id: string, opts?: { host?: boolean }): any;
