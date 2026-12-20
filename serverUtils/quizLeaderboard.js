import { QUIZ_RANK_LIMIT } from '../shared/modes/run.js';
import Game from '../models/Game.js';
import User from '../models/User.js';
import { isRegionOf, playChoice, quizOf } from '../shared/modes/client.js';
import { generateRounds, poolSize } from '../shared/modes/rounds.js';
import { scoreGuess, TRY_POINTS } from '../shared/modes/score.js';

export function quizBoard(mode, region, islands) {
  if (typeof mode !== 'string' || !quizOf(mode)?.enabled || !isRegionOf(mode, region) ||
      playChoice(mode, region, islands).islands !== islands) return null;
  return [mode, region, Number(islands)].join(':');
}

// Draw the whole pool once per board to check the targets against the kit.
const pools = new Map();
export function rankedBoard({ mode, region, official, race, rounds }, replay) {
  const board = quizBoard(mode, region, race?.islands ?? false);
  if (!board || official !== true) return null;
  const spec = quizOf(mode);
  // Require a complete replay and at least 100 ms per find on average.
  if (spec.race) return replay && race.elapsedMs >= race.count * 100 ? board : null;
  if (rounds.length !== spec.defaultRounds) return null;
  if (!pools.has(board)) {
    const count = poolSize({ mode, region });
    pools.set(board, new Map(generateRounds({ mode, region, count }).map(r => [r.country, r])));
  }
  const pool = pools.get(board);
  const seen = new Set();
  for (const r of rounds) {
    const target = pool.get(r.country);
    if (!target || target.lat !== r.actualLat || target.long !== r.actualLong ||
        !Number.isFinite(r.lat) || !Number.isFinite(r.long) ||
        (seen.size < pool.size && seen.has(r.country))) return null;
    seen.add(r.country);
    if (spec.target === 'point') {
      if (r.points !== scoreGuess({ mode, location: target, guess: { lat: r.lat, lng: r.long } })) return null;
    } else if (r.points !== 0 && !TRY_POINTS.some(p => r.points === (r.usedHint ? p / 2 : p))) return null;
  }
  return board;
}

const BOARD_WINDOW_MS = 86400000;
export function quizTopRows(board, mode, now = new Date()) {
  const race = quizOf(mode).race;
  const order = { value: race ? 1 : -1, endedAt: -1, _id: -1 };
  return Game.aggregate([
    { $match: { gameType: 'singleplayer', quizBoard: board,
      endedAt: { $gt: new Date(now.getTime() - BOARD_WINDOW_MS), $lte: now } } },
    { $project: {
      gameId: 1, endedAt: 1,
      account: { $convert: { input: { $first: '$players.accountId' }, to: 'objectId', onError: null } },
      value: { $first: race ? '$players.race.elapsedMs' : '$players.totalPoints' },
    } },
    { $sort: order },
    { $group: { _id: '$account', run: { $first: '$$ROOT' } } },
    { $replaceWith: '$run' },
    { $sort: order },
    { $lookup: { from: User.collection.name, localField: 'account', foreignField: '_id', as: 'player' } },
    { $unwind: '$player' },
    { $match: { 'player.banned': { $ne: true }, 'player.pendingNameChange': { $ne: true }, 'player.username': { $type: 'string', $ne: '' } } },
    { $limit: QUIZ_RANK_LIMIT },
    { $project: { _id: 0, account: 1, gameId: 1, endedAt: 1, value: 1, username: '$player.username', countryCode: '$player.countryCode' } },
  ]).option({ maxTimeMS: 2000 });
}

// Every hub open and every ranked save reads the board, so keep each board's
// top 50 for 30s. A save that could place refreshes it, so its rank is exact.
const TOP_TTL_MS = 30000;
const tops = new Map();
export async function cachedTopRows(board, mode, submittedValue) {
  const hit = tops.get(board);
  if (hit && Date.now() - hit.at < TOP_TTL_MS) {
    const top = await hit.rows;
    const cutoff = Date.now() - BOARD_WINDOW_MS;
    if (top.every(row => row.endedAt > cutoff) &&
        (submittedValue === undefined || previewRank(top, mode, submittedValue) === null)) return top;
  }
  // A fresh query after a save already includes the new run, even in the last spot.
  const rows = quizTopRows(board, mode).exec();
  tops.set(board, { at: Date.now(), rows });
  rows.catch(() => { if (tops.get(board)?.rows === rows) tops.delete(board); });
  return rows;
}

// The newest run wins ties. A preview never changes the cached standings.
export function previewRank(top, mode, value) {
  const race = quizOf(mode).race;
  const index = top.findIndex(row => race ? value <= row.value : value >= row.value);
  if (index !== -1) return index + 1;
  return top.length < QUIZ_RANK_LIMIT ? top.length + 1 : null;
}
