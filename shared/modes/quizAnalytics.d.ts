type Send = (name: string, params: Record<string, string | number>) => void;
type Board = { mode: string; region?: string; islands?: boolean };
export declare function soloQuizAnalytics(send: Send, board: Board): {
  start(): void;
  replay(): void;
  finish(): void;
};
export declare function partyQuizAnalytics(send: Send): (game: Partial<Board> & {
  runId?: string | null;
  gameId?: string;
  myId: string;
  state: string;
  race?: {
    runId: string;
    order: string[];
    progress: Record<string, number>;
    standings?: { id: string; elapsedMs: number | null }[];
  } | null;
}) => void;
