import { readFileSync } from 'fs';
import Game from '../models/Game.js';
import User from '../models/User.js';
import Report from '../models/Report.js';
import ModerationLog from '../models/ModerationLog.js';
import haversineDistance from '../components/utils/haversineDistance.js';

// "AI: 94%" on the mod dashboard: the chance a moderator reviewing this player
// for cheating would ban them. Boosted trees trained offline on 12,625 past
// cheating rulings (cheatModel.json); this file only reads the finished trees.
//
// It learned from moderators, so it repeats their mistakes. It is a hint for a
// person to check: nothing may ban or dismiss on it.
//
// On the newest 900 rulings (players it never saw) mods banned 98% of those it
// put at 90%+, and 16% of those at 15% or less.
//
// It deliberately ignores how many earlier reports on the player were dismissed:
// that helped known players and made new strong players look like cheaters.
//
// Retraining: label a case with the mod's ORIGINAL decision from ModerationLog,
// never the report's actionTaken. takeAction relabels a player's old dismissed
// reports when they are later banned, even for something other than cheating.
//
// cheatModel.json is not in Git: this repo is public, and the file would show
// cheaters how to stay under the score. Copy it to the API server by hand.
// Without it there is no score and the mod dashboard hides everything about it,
// so removing the file and restarting the API turns the feature off.
let model = null;
try {
  model = JSON.parse(readFileSync(new URL('./cheatModel.json', import.meta.url), 'utf8'));
} catch (error) {
  console.warn('[cheatScore] no AI score:', error.code || error.message);
}
export const hasModel = model !== null;

const DAY = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;
const MAX_GAMES = 40;
export const MIN_ROUNDS = 10;
export const CUTS = { obvious: 90, likely: 70, unlikely: 15 };

const BANS = ['ban_permanent', 'ban_temporary'];
const mean = (a) => a.reduce((sum, v) => sum + v, 0) / a.length;
const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map(v => (v - m) ** 2))); };
const quantile = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(p * (a.length - 1))] : 0);

// rounds: { points, meters (null = no guess), time (s), reported, game }.
// Names and order must match the training script: the model reads by position.
export function features({ rounds, wins, games, reporters, reporters30, reporterBans, reporterMisses, priorBans, ageDays }) {
  const n = rounds.length;
  const share = (test) => Math.sqrt(rounds.filter(test).length / n);
  const isHigh = (r) => r.points >= 4900;
  const near = (r, m) => r.meters != null && r.meters < m;
  const points = rounds.map(r => r.points);
  const times = rounds.map(r => Math.max(0, r.time));
  const highTimes = rounds.filter(isHigh).map(r => r.time);
  const otherTimes = rounds.filter(r => !isHigh(r)).map(r => r.time);
  const reported = rounds.filter(r => r.reported);
  const byGame = new Map();
  for (const r of rounds) byGame.set(r.game, [...(byGame.get(r.game) || []), r.points]);
  const gameMeans = [...byGame.values()].map(mean);
  const high = share(isHigh);
  const avg = mean(points) / 5000;
  const logTime = (list) => Math.log1p(quantile(list, 0.5));

  return {
    high,
    near1k: share(r => near(r, 1000)),
    near200: share(r => near(r, 200)),
    near50: share(r => near(r, 50)),
    avg,
    med: quantile(points, 0.5) / 5000,
    p25: quantile(points, 0.25) / 5000,
    sdp: std(points) / 5000,
    bad: share(r => r.points < 2000),
    best: Math.max(...gameMeans) / 5000,
    gsd: std(gameMeans) / 5000,
    win: wins / Math.max(1, games),
    logn: Math.log(n),
    tmed: logTime(times),
    tsd: std(times) / 30,
    thigh: highTimes.length ? logTime(highTimes) : logTime(times),
    tgap: highTimes.length && otherTimes.length ? logTime(highTimes) - logTime(otherTimes) : 0,
    fasthigh: share(r => isHigh(r) && r.time < 10),
    fast1k: share(r => near(r, 1000) && r.time < 15),
    slowhigh: share(r => isHigh(r) && r.time >= 30),
    slow1k: share(r => near(r, 1000) && r.time >= 30),
    reps: Math.log(Math.min(5, Math.max(1, reporters))),
    reps30: Math.log(Math.min(8, Math.max(1, reporters30, reporters))),
    trust: (reporterBans + 1) / (reporterBans + reporterMisses + 2),
    pb: Math.min(priorBans, 3),
    age: Math.log1p(Math.max(0, ageDays)),
    rhigh: reported.length ? reported.filter(isHigh).length / reported.length : high ** 2,
    ravg: reported.length ? mean(reported.map(r => r.points)) / 5000 : avg
  };
}

export function predict(input) {
  const f = features(input);
  const x = model.features.map(name => f[name]);
  let sum = model.base;
  for (const tree of model.trees) {
    let node = tree[0];
    while (node.length > 1) node = tree[x[node[0]] <= node[1] ? node[2] : node[3]];
    sum += node[0];
  }
  return 1 / (1 + Math.exp(-(model.scale * sum + model.shift)));
}

// How often a call this strong was right on rulings the model had not seen:
// about 97% for high, roughly 80% for medium. In between it is close to a coin toss.
export function confidenceOf(chance) {
  if (chance >= 90) return 'high';
  return chance >= 80 || chance <= 30 ? 'medium' : 'low';
}

// Scores a player as of `at`, from every ranked and 2v2 game they played in the
// 30 days before (up to 40), reported or not, plus their report history.
// `filing` is a report about to be saved: { reporterId, gameId }.
// `chance` is a whole percent, or null with too few rounds to judge. Returns
// null without the model.
export async function loadCheatScore(accountId, { at = new Date(), filing = null } = {}) {
  if (!hasModel) return null;
  const since = new Date(at.getTime() - WINDOW_DAYS * DAY);
  const [games, user, reports, priorBans] = await Promise.all([
    Game.find({
      'players.accountId': accountId,
      gameType: { $in: ['ranked_duel', '2v2'] },
      createdAt: { $gte: since, $lte: at }
    })
      .select('gameId result.winner result.winningTeam players.accountId players.team rounds.location.lat rounds.location.long rounds.playerGuesses.accountId rounds.playerGuesses.guessLat rounds.playerGuesses.guessLong rounds.playerGuesses.points rounds.playerGuesses.timeTaken')
      .sort({ createdAt: -1 }).limit(MAX_GAMES).maxTimeMS(3000).lean(),
    User.findById(accountId).select('created_at').lean(),
    Report.find({ 'reportedUser.accountId': accountId, reason: 'cheating', auto: { $ne: true }, createdAt: { $lte: at } })
      .select('reportedBy.accountId gameId status createdAt').maxTimeMS(3000).lean(),
    ModerationLog.countDocuments({ 'targetUser.accountId': accountId, actionType: { $in: BANS }, createdAt: { $lt: at } }).maxTimeMS(3000)
  ]);

  const open = reports.filter(r => r.status === 'pending');
  const idsOf = (list) => [...list.map(r => r.reportedBy?.accountId), filing?.reporterId].filter(Boolean);
  const reporters = [...new Set(idsOf(open))];
  const reportedGames = new Set([...open.map(r => r.gameId), filing?.gameId]);

  const rounds = [];
  let wins = 0;
  games.forEach((game, index) => {
    const me = game.players.find(p => p.accountId === accountId);
    if (game.result?.winner === accountId || (me?.team && game.result?.winningTeam === me.team)) wins++;
    for (const round of game.rounds || []) {
      const guess = (round.playerGuesses || []).find(g => g.accountId === accountId);
      if (!guess) continue;
      rounds.push({
        points: guess.points,
        meters: guess.guessLat == null || guess.guessLong == null ? null
          : Math.round(haversineDistance(round.location.lat, round.location.long, guess.guessLat, guess.guessLong) * 1000),
        time: guess.timeTaken,
        reported: reportedGames.has(game.gameId),
        game: index
      });
    }
  });

  const highTimes = rounds.filter(r => r.points >= 4900).map(r => r.time);
  const score = {
    rounds: rounds.length,
    high: highTimes.length,
    near: rounds.filter(r => r.meters != null && r.meters < 1000).length,
    highTime: highTimes.length ? Math.round(quantile(highTimes, 0.5)) : null, // median seconds
    chance: null
  };
  if (rounds.length < MIN_ROUNDS) return score;

  // How the people behind the open reports did on earlier cheating reports.
  const past = reporters.length ? await Report.find({
    'reportedBy.accountId': { $in: reporters },
    reason: 'cheating',
    actionTaken: { $in: [...BANS, 'ignored', 'resolved_no_action'] },
    reviewedAt: { $lt: at }
  }).select('actionTaken').maxTimeMS(3000).lean() : [];
  const reporterBans = past.filter(r => BANS.includes(r.actionTaken)).length;

  score.chance = Math.round(100 * predict({
    rounds,
    wins,
    games: games.length,
    reporters: reporters.length,
    reporters30: new Set(idsOf(reports.filter(r => r.createdAt > since))).size,
    reporterBans,
    reporterMisses: past.length - reporterBans,
    priorBans,
    ageDays: user?.created_at ? (at - user.created_at) / DAY : 0
  }));
  // Never claim certainty.
  score.chance = Math.min(99, Math.max(1, score.chance));
  return score;
}
