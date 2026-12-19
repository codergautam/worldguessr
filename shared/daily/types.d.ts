// Daily Challenge API response contract — the shapes returned by
// /api/dailyChallenge/{locations,results,submit,claimGuestProgress,leaderboard}.
// Single source of truth for the request/response shapes both clients depend
// on. Consumed by the mobile TS app; documents the contract for the web app
// and server.

export interface DailyLocation {
  lat: number;
  long: number;
  heading?: number;
  country?: string;
  panoId?: string;
  /** Reveal tips (scheduled meta days only, see docs/daily-metas.md). */
  metas?: DailyMeta[];
}

/** Where the reveal card points its Street View: the meta, zoomed in. */
export interface DailyMetaView {
  heading: number;
  pitch?: number;
  /** Street View zoom (0 = 180° fov, each +1 halves it). Default 1. */
  zoom?: number;
  /** Only when the meta sits in a different pano than the round's spawn. */
  lat?: number;
  lng?: number;
}

export interface DailyMeta {
  title: string;
  explanation: string;
  /** Short label above the title ("Bollard", "Licence plate"). */
  category?: string;
  view: DailyMetaView;
  /** One-line mnemonic from the pack ("CA-NA-DA = MAX-I-MUM"); not rendered yet. */
  hint?: string;
  /** Optional reference photo URL from the pack; not rendered yet. */
  image?: string;
}

export interface DailyLocationsResponse {
  date: string;
  challengeNumber: number;
  sessionToken: string;
  timePerRound: number;
  totalRounds: number;
  locations: DailyLocation[];
}

export interface DailyDistribution {
  totalPlays: number;
  /**
   * MEDIAN total score of the counted population. The name and the copy
   * ("Today's avg") predate the Sep 3 2026 ruling that the figure must not
   * be skewable; the wire name stays so clients and caches need no change.
   */
  avgScore: number;
  buckets: number[];
  /** Per-round MEDIAN scores, same note as avgScore. */
  roundAverages: number[];
}

export interface DailyLeaderboardEntry {
  rank: number;
  username: string;
  score: number;
  /**
   * Equipped name-glow sku, resolved LIVE by api/dailyChallenge/leaderboard.js
   * rather than frozen into DailyChallengeScore: the row is the day's result,
   * the glow is who the player is today. Null for guest-claimed rows, which
   * carry no userId to resolve against.
   */
  nameGlow?: string | null;
}

// Top-100 board behind the opt-in leaderboard modal/sheet. Pagination is
// client-side — the whole (small) list comes down in one response.
export interface DailyLeaderboardResponse {
  date: string;
  leaderboard: DailyLeaderboardEntry[];
}

export interface DailyOwnRound {
  score: number;
  distance?: number;
  timeMs?: number;
  guessLat?: number;
  guessLng?: number;
  country?: string;
}

export interface DailyUser {
  username?: string;
  streak?: number;
  streakBest?: number;
  daysPlayed?: number;
  graceDay?: boolean;
  /** True once today is locked for this identity — INCLUDING disqualified
   * runs (a DQ still advances the streak; only ranking fields are nulled). */
  playedToday?: boolean;
  disqualifiedToday?: boolean;
  ownScore?: number;
  ownRank?: number;
  ownRounds?: DailyOwnRound[];
  ownTotalTime?: number;
  history?: Array<{ date: string; score: number; rank?: number }>;
  personalBest?: number;
}

export interface DailyResultsResponse {
  date: string;
  distribution?: DailyDistribution;
  user?: DailyUser;
}

export interface DailySubmitRound {
  score: number;
  timeMs: number | null;
  guessLat: number | null;
  guessLng: number | null;
  country: string | null;
}

export interface DailySubmitBody {
  date: string;
  score: number;
  totalTime: number;
  rounds: DailySubmitRound[];
  sessionToken?: string;
  disqualified?: boolean;
  secret?: string;
  guestId?: string;
}

export interface DailySubmitResponse {
  score: number;
  rank?: number;
  totalPlays: number;
  percentile?: number;
  streak?: number;
  streakBest?: number;
  graceUsed?: boolean;
  newPersonalBest?: boolean;
  disqualified?: boolean;
  alreadySubmitted?: boolean;
  guest?: boolean;
}

export interface DailyClaimResponse {
  ok?: boolean;
  mergedDays?: number;
  streak?: number;
  code?: string;
}
