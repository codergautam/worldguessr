export type ProfileMetric = 'xp' | 'elo';
export type Period = 'alltime' | '7days' | '30days' | 'custom';
export interface ProfilePoint { x: number; y: number; gain?: number }
export function profileSeries(rows: readonly { timestamp: string }[], options: {
    mode: ProfileMetric;
    rank: boolean;
    period: Period;
    start?: string;
    end?: string;
    ratingScaleV2?: boolean;
}, now?: number): ProfilePoint[];
export function joinedAgo(createdAt: string | undefined, text: Parameters<typeof import("../time/timeAgo").timeAgo>[0]): string;
export function formatWinRate(wins: number, losses: number): string;
export function ribbonRank(rank: number): string;
interface ChartTick { value: number; label: string }
export function valueAxis(points: readonly ProfilePoint[], rank: boolean, lang: string): {
    low: number; high: number; ticks: ChartTick[];
};
export function dateAxis(start: number, end: number, lang: string): ChartTick[];

export type WinStreak = { current: number; best: number };
export function visibleStreak(streak?: WinStreak | null): WinStreak | null;
export function formatPlayTime(seconds: number | null | undefined, text: (key: string) => string): string;
