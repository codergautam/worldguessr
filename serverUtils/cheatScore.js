import { readFileSync } from 'fs';
import Game from '../models/Game.js';
import User from '../models/User.js';
import Report from '../models/Report.js';
import ModerationLog from '../models/ModerationLog.js';
import haversineDistance from '../components/utils/haversineDistance.js';

// "AI: 94%" on the mod dashboard: the chance a moderator reviewing this player
// for cheating would ban them. Boosted trees trained offline on 12,414 past
// cheating rulings (cheatModel.json); this file only reads the finished trees.
//
// It learned from moderators, so it repeats their mistakes. It is a hint for a
// person to check: nothing may ban or dismiss on it.
//
// On the newest 2,700 rulings (players it never saw) mods banned 98% of those it
// put at 90%+, and 9% of those at 15% or less.
//
// It deliberately ignores how many earlier reports on the player were dismissed:
// that helped known players and made new strong players look like cheaters.
//
// Retraining: label a case with the mod's ORIGINAL decision from ModerationLog,
// never the report's actionTaken. takeAction relabels a player's old dismissed
// reports when they are later banned, even for something other than cheating.
// Also add made-up cases (a cheater's games on top of an honest player's long
// history): real ones are too rare to learn from, and it then misses most of them.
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
const MAX_GAMES = 1000; // 99 in 100 players have fewer
const RECENT_GAMES = 40;
export const MIN_ROUNDS = 10;
export const CUTS = { obvious: 90, likely: 70, unlikely: 15 };

const BANS = ['ban_permanent', 'ban_temporary'];
const mean = (a) => a.reduce((sum, v) => sum + v, 0) / a.length;
const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map(v => (v - m) ** 2))); };
const quantile = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(p * (a.length - 1))] : 0);

const isHigh = (r) => r.points >= 4900;

// A guess on the exact spot, too fast to have searched for it. Nearly every player
// with one in a reported game was banned, even those the trees scored low, so one
// is enough for `chance`. Elsewhere in a long history a single one can be luck, so
// only reported games count. The limits { meters, seconds, chance } are in the
// model file to keep them private.
export const isPinpoint = (meters, time) => Boolean(model?.pinpoint)
  && meters != null && meters < model.pinpoint.meters && time < model.pinpoint.seconds;

// rounds: { points, meters (null = no guess), time (s), reported, game }.
// Names must match the training script.
function gameplay(rounds, wins, games) {
  const n = rounds.length;
  const share = (test) => Math.sqrt(rounds.filter(test).length / n);
  const near = (r, m) => r.meters != null && r.meters < m;
  const points = rounds.map(r => r.points);
  const times = rounds.map(r => Math.max(0, r.time));
  const highTimes = rounds.filter(isHigh).map(r => r.time);
  const otherTimes = rounds.filter(r => !isHigh(r)).map(r => r.time);
  const byGame = new Map();
  for (const r of rounds) byGame.set(r.game, [...(byGame.get(r.game) || []), r.points]);
  const gameMeans = [...byGame.values()].map(mean);
  const logTime = (list) => Math.log1p(quantile(list, 0.5));

  return {
    high: share(isHigh),
    near1k: share(r => near(r, 1000)),
    near200: share(r => near(r, 200)),
    near50: share(r => near(r, 50)),
    avg: mean(points) / 5000,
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
    slow1k: share(r => near(r, 1000) && r.time >= 30)
  };
}

// `rounds` are newest game first (`game` counts up from 0) and `wins` lists the
// games won. The latest games are also described on their own, so a long honest
// history cannot hide someone who started cheating recently.
export function features({ rounds, wins, games, reporters, reporters30, reporterBans, reporterMisses, priorBans, ageDays }) {
  const all = gameplay(rounds, wins.length, games);
  const latest = rounds.filter(r => r.game < RECENT_GAMES);
  const recent = latest.length
    ? gameplay(latest, wins.filter(game => game < RECENT_GAMES).length, Math.min(games, RECENT_GAMES))
    : all;
  const reported = rounds.filter(r => r.reported);

  return {
    ...all,
    ...Object.fromEntries(Object.entries(recent).map(([name, value]) => [`recent_${name}`, value])),
    reps: Math.log(Math.min(5, Math.max(1, reporters))),
    reps30: Math.log(Math.min(8, Math.max(1, reporters30, reporters))),
    trust: (reporterBans + 1) / (reporterBans + reporterMisses + 2),
    pb: Math.min(priorBans, 3),
    age: Math.log1p(Math.max(0, ageDays)),
    rhigh: reported.length ? reported.filter(isHigh).length / reported.length : recent.high ** 2,
    ravg: reported.length ? mean(reported.map(r => r.points)) / 5000 : recent.avg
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
// about 98% for high, roughly 87% for medium. In between it is close to a coin toss.
export function confidenceOf(chance) {
  if (chance >= 90) return 'high';
  return chance >= 80 || chance <= 30 ? 'medium' : 'low';
}

// Scores a player as of `at`, from every ranked and 2v2 game they had played by
// then, reported or not, plus their report history.
// `filing` is a report about to be saved: { reporterId, gameId }.
// `chance` is a whole percent, or null with too few rounds to judge and no
// pinpoint guess. Returns
// null without the model.
export async function loadCheatScore(accountId, { at = new Date(), filing = null } = {}) {
  if (!hasModel) return null;
  const monthAgo = new Date(at.getTime() - 30 * DAY);
  // Only this player's own guesses leave the database: a full history is large.
  const mine = (list) => ({ $first: { $filter: { input: { $ifNull: [list, []] }, cond: { $eq: ['$$this.accountId', accountId] } } } });
  const [games, user, reports, priorBans] = await Promise.all([
    Game.aggregate([
      { $match: { 'players.accountId': accountId, gameType: { $in: ['ranked_duel', '2v2'] }, createdAt: { $lte: at } } },
      { $sort: { createdAt: -1 } },
      { $limit: MAX_GAMES },
      { $project: {
        gameId: 1,
        winner: '$result.winner',
        winningTeam: '$result.winningTeam',
        me: mine('$players'),
        rounds: { $map: { input: { $ifNull: ['$rounds', []] }, as: 'round', in: {
          lat: '$$round.location.lat', long: '$$round.location.long', guess: mine('$$round.playerGuesses')
        } } }
      } }
    ]).option({ maxTimeMS: 3000 }),
    User.findById(accountId).select('created_at').lean(),
    Report.find({ 'reportedUser.accountId': accountId, reason: 'cheating', auto: { $ne: true }, createdAt: { $lte: at } })
      .select('reportedBy.accountId gameId status createdAt reviewedAt').maxTimeMS(3000).lean(),
    ModerationLog.countDocuments({ 'targetUser.accountId': accountId, actionType: { $in: BANS }, createdAt: { $lt: at } }).maxTimeMS(3000)
  ]);

  // Still waiting for a decision at `at`, even if a moderator closed them since.
  const open = reports.filter(r => r.status === 'pending' || r.reviewedAt >= at);
  const idsOf = (list) => [...list.map(r => r.reportedBy?.accountId), filing?.reporterId].filter(Boolean);
  const reporters = [...new Set(idsOf(open))];
  const reportedGames = new Set([...open.map(r => r.gameId), filing?.gameId]);

  const rounds = [];
  const wins = [];
  games.forEach((game, index) => {
    if (game.winner === accountId || (game.me?.team && game.winningTeam === game.me.team)) wins.push(index);
    for (const { lat, long, guess } of game.rounds) {
      if (!guess) continue;
      rounds.push({
        points: guess.points,
        meters: guess.guessLat == null || guess.guessLong == null ? null
          : Math.round(haversineDistance(lat, long, guess.guessLat, guess.guessLong) * 1000),
        time: guess.timeTaken,
        reported: reportedGames.has(game.gameId),
        game: index
      });
    }
  });

  const highTimes = rounds.filter(isHigh).map(r => r.time);
  const score = {
    rounds: rounds.length,
    high: highTimes.length,
    near: rounds.filter(r => r.meters != null && r.meters < 1000).length,
    highTime: highTimes.length ? Math.round(quantile(highTimes, 0.5)) : null, // median seconds
    pinpoint: rounds.filter(r => r.reported && isPinpoint(r.meters, r.time)).length,
    chance: null
  };
  if (score.pinpoint) score.chance = model.pinpoint.chance;
  if (rounds.length < MIN_ROUNDS) return score;

  // How the people behind the open reports did on earlier cheating reports.
  const past = reporters.length ? await Report.find({
    'reportedBy.accountId': { $in: reporters },
    reason: 'cheating',
    actionTaken: { $in: [...BANS, 'ignored', 'resolved_no_action'] },
    reviewedAt: { $lt: at }
  }).select('actionTaken').maxTimeMS(3000).lean() : [];
  const reporterBans = past.filter(r => BANS.includes(r.actionTaken)).length;

  const chance = Math.round(100 * predict({
    rounds,
    wins,
    games: games.length,
    reporters: reporters.length,
    reporters30: new Set(idsOf(reports.filter(r => r.createdAt > monthAgo))).size,
    reporterBans,
    reporterMisses: past.length - reporterBans,
    priorBans,
    ageDays: user?.created_at ? (at - user.created_at) / DAY : 0
  }));
  // Never claim certainty.
  score.chance = Math.min(99, Math.max(1, chance, score.chance));
  return score;
}
