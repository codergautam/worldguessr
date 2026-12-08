// Merge duplicate CrazyGames accounts into the one account the player signs into.
//
// Why they exist: api/crazyAuth.js used to check for the account and then insert
// it, so two sign-in requests arriving together each created an account for the
// same crazyGamesId (fixed in that file). Each request returned its own secret,
// so for one visit a player could play on a copy that sign-in never returns
// again. That visit's XP, games and maps are stranded on it.
//
// What this does, per crazyGamesId with more than one user row:
//   - keeps the row User.findOne({ crazyGamesId }) returns (what sign-in uses),
//   - adds each other copy's counters, stamps, cosmetics and friends to it,
//   - moves every row that points at the copy (games, maps, daily scores, stamp
//     ledger, reports, ...) to the kept account,
//   - deletes the copy, its userstats snapshots and its stamp quest counters.
// Decisions (owner, 2026-12-08): ELO comes from the copy with the most rated
// games; the Season 1 league grant (100 free stamps per account) is not added
// for the extra copies; a day both copies played keeps the better daily score.
//
// Skipped groups (printed, left untouched): any copy banned, staff, pending
// deletion or pending a name change; a copy that has an email or Apple login;
// a copy seen in the last 24 hours (the player may be on it right now).
//
// Usage (from project root; MONGODB must point at the database):
//   node scripts/mergeCrazyGamesDuplicates.js                  dry run, all groups
//   node scripts/mergeCrazyGamesDuplicates.js --limit 20       dry run, first 20
//   node scripts/mergeCrazyGamesDuplicates.js --cg <id>,<id>   these crazyGamesIds only
//   node scripts/mergeCrazyGamesDuplicates.js --apply --limit 5 --backup-dir merge-backups
//
// --apply writes. Before it changes a group it appends every row it will change
// or delete to <backup-dir>/merge-<time>.jsonl.gz. One group at a time, a pause
// between groups, and a pause when the server has many active operations.
// Re-running is safe: the kept account records each merged copy in mergedFrom
// while the merge runs, so counters are never added twice, and every other step
// can repeat.

import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { pathToFileURL } from 'url';
import mongoose from 'mongoose';

const RECENT_MS = 24 * 60 * 60 * 1000;
const leagueGrantKey = (id) => `a:season1:${id}:league`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const QT = { maxTimeMS: 30000 };

// Indexes every per-group query below relies on. Missing one would turn a
// lookup into a full scan of a large collection on the live server.
const REQUIRED_INDEXES = {
  users: ['crazyGamesId', 'friends', 'sentReq', 'receivedReq'],
  games: ['players.accountId', 'rounds.playerGuesses.accountId'],
  maps: ['created_by'],
  reports: ['reportedUser.accountId', 'reportedBy.accountId'],
  dailychallengescores: ['userId'],
  stampledgers: ['userId', 'idempotencyKey'],
  stampquests: ['userId'],
  userstats: ['userId'],
  namechangerequests: ['user.accountId'],
  moderationlogs: ['targetUser.accountId'],
};

// guestprofiles has no claimedBy index (420K rows in prod), so it is read once
// up front instead of once per copy.
export async function loadGuestClaimers(db) {
  const ids = await db.collection('guestprofiles').distinct('claimedBy', { claimedBy: { $ne: null } }, { maxTimeMS: 120000 });
  return new Set(ids.map(String));
}

export async function checkIndexes(db) {
  const missing = [];
  for (const [coll, fields] of Object.entries(REQUIRED_INDEXES)) {
    const firsts = new Set((await db.collection(coll).indexes()).map((i) => Object.keys(i.key)[0]));
    for (const f of fields) if (!firsts.has(f)) missing.push(`${coll}.${f}`);
  }
  return missing;
}

function skipReason(live, losers, now) {
  for (const d of [live, ...losers]) {
    if (d.banned) return 'a copy is banned';
    if (d.staff || d.admin) return 'a copy is staff';
    if (d.scheduledDeletionAt) return 'a copy is pending deletion';
  }
  for (const d of losers) {
    if (d.email || d.appleId) return 'a copy has an email or Apple login';
    if (d.pendingNameChange) return 'a copy has a pending name change';
    const seen = Math.max(new Date(d.lastSeen || 0).getTime(), new Date(d.lastLogin || 0).getTime());
    if (now - seen < RECENT_MS) return 'a copy was seen in the last 24 hours';
  }
  return null;
}

const better = (a, b) => {
  // Daily score rows for the same day: a real score beats a disqualified one,
  // then the higher score wins.
  if (!!a.disqualified !== !!b.disqualified) return a.disqualified ? b : a;
  return (a.score || 0) >= (b.score || 0) ? a : b;
};

// Everything the merge of one copy adds to the kept account, computed from
// rows read BEFORE anything is written.
export function planCopy(live, copy, { grant, copyDailyDates, liveDailyDates, eloFrom }) {
  const n = (v) => v || 0;
  const inc = {
    totalXp: n(copy.totalXp),
    totalGamesPlayed: n(copy.totalGamesPlayed),
    duels_wins: n(copy.duels_wins),
    duels_losses: n(copy.duels_losses),
    duels_tied: n(copy.duels_tied),
    team2v2_wins: n(copy.team2v2_wins),
    team2v2_losses: n(copy.team2v2_losses),
    team2v2_tied: n(copy.team2v2_tied),
    ratedGames: n(copy.ratedGames),
    profileViews: n(copy.profileViews),
    'reporterStats.helpfulReports': n(copy.reporterStats?.helpfulReports),
    'reporterStats.unhelpfulReports': n(copy.reporterStats?.unhelpfulReports),
    stamps: Math.max(0, n(copy.stamps) - grant),
    dailyDaysPlayed: copyDailyDates.filter((d) => !liveDailyDates.includes(d)).length,
  };
  for (const k of Object.keys(inc)) if (!inc[k]) delete inc[k];

  const ownIds = new Set([String(live._id), String(copy._id)]);
  const others = (arr) => (arr || []).filter((id) => !ownIds.has(String(id)));
  const addToSet = {
    'cosmetics.owned': { $each: copy.cosmetics?.owned || [] },
    friends: { $each: others(copy.friends) },
    sentReq: { $each: others(copy.sentReq) },
    receivedReq: { $each: others(copy.receivedReq) },
    dailyGraceUsedDates: { $each: copy.dailyGraceUsedDates || [] },
    mergedFrom: copy._id,
  };
  for (const k of Object.keys(addToSet)) if (addToSet[k].$each?.length === 0) delete addToSet[k];

  const max = { dailyStreakBest: n(copy.dailyStreakBest) };
  for (const k of ['lastRankedAt', 'lastSeen', 'adFreeUntil']) if (copy[k]) max[k] = copy[k];

  const set = {};
  for (const [k, v] of Object.entries(copy.hearted_maps || {})) set[`hearted_maps.${k}`] = v;
  for (const [k, v] of Object.entries(copy.rated_clues || {})) set[`rated_clues.${k}`] = v;
  if (eloFrom) {
    for (const k of ['elo', 'elo_today', 'elo_history', 'lastEloHistoryUpdate', 'elo_s0', 'seasonPeakElo', 'seasonPeakLeague']) {
      if (copy[k] !== undefined) set[k] = copy[k];
    }
  }
  if (copy.dailyHistory?.length) {
    const byDate = new Map((live.dailyHistory || []).map((h) => [h.date, h]));
    for (const h of copy.dailyHistory) {
      const cur = byDate.get(h.date);
      if (!cur || (h.score || 0) > (cur.score || 0)) byDate.set(h.date, h);
    }
    // Newest first, 30 at most: the order api/dailyChallenge/submit.js keeps.
    set.dailyHistory = [...byDate.values()].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30);
  }

  const update = { $addToSet: addToSet, $max: max };
  if (Object.keys(inc).length) update.$inc = inc;
  if (Object.keys(set).length) update.$set = set;
  return update;
}

async function mergeCopy(db, live, copy, { eloFrom, apply, backup, guestClaimers }) {
  const users = db.collection('users');
  const sid = String(copy._id), lid = String(live._id);

  // Read everything first.
  const ledger = await db.collection('stampledgers').find({ userId: copy._id }, QT).toArray();
  const grantRows = ledger.filter((r) => r.idempotencyKey === leagueGrantKey(sid) && r.applied);
  const grant = grantRows.reduce((s, r) => s + (r.delta || 0), 0);
  const copyDaily = await db.collection('dailychallengescores').find({ userId: copy._id }, QT).toArray();
  const liveDaily = await db.collection('dailychallengescores').find({ userId: live._id }, QT).toArray();
  const gameIds = [
    ...await db.collection('games').distinct('_id', { 'players.accountId': sid }, QT),
    ...await db.collection('games').distinct('_id', { 'rounds.playerGuesses.accountId': sid }, QT),
  ];
  const uniqGames = [...new Map(gameIds.map((g) => [String(g), g])).values()];
  const maps = await db.collection('maps').find({ created_by: sid }, { projection: { _id: 1, map_creator_name: 1 }, ...QT }).toArray();
  const statsCount = await db.collection('userstats').countDocuments({ userId: sid }, QT);
  const update = planCopy(live, copy, {
    grant,
    copyDailyDates: copyDaily.map((d) => d.date),
    liveDailyDates: liveDaily.map((d) => d.date),
    eloFrom,
  });
  const summary = {
    copy: sid, name: copy.username, xp: copy.totalXp || 0, games: uniqGames.length, maps: maps.length,
    daily: copyDaily.length, stamps: update.$inc?.stamps || 0, freeGrantDropped: grant, statsRows: statsCount,
    elo: eloFrom ? copy.elo : undefined,
  };
  if (!apply) return summary;

  // Backup before the first write: rows that get deleted in full, and the ids
  // of rows whose user reference is changed from the copy to the kept account.
  const ids = async (coll, filter) => (await db.collection(coll).distinct('_id', filter, QT));
  backup({
    kind: 'copy', cg: copy.crazyGamesId, live, copy, ledger, copyDaily, liveDaily, maps,
    gameIds: uniqGames,
    userstats: await db.collection('userstats').find({ userId: sid }, QT).toArray(),
    stampquests: await db.collection('stampquests').find({ userId: copy._id }, QT).toArray(),
    dailyleaderboards: await db.collection('dailyleaderboards').find({ 'leaderboard.userId': sid }, { projection: { 'leaderboard.$': 1, date: 1, mode: 1 }, ...QT }).toArray(),
    clueIds: await ids('clues', { created_by: sid }),
    reportsByIds: await ids('reports', { 'reportedBy.accountId': sid }),
    reportsAgainstIds: await ids('reports', { 'reportedUser.accountId': sid }),
    nameChangeIds: await ids('namechangerequests', { 'user.accountId': sid }),
    modLogIds: await ids('moderationlogs', { 'targetUser.accountId': sid }),
    guestProfileIds: guestClaimers.has(sid) ? await ids('guestprofiles', { claimedBy: copy._id }) : [],
    friendOf: await ids('users', { friends: copy._id }),
    sentReqOf: await ids('users', { sentReq: copy._id }),
    receivedReqOf: await ids('users', { receivedReq: copy._id }),
  });

  // 1. Counters onto the kept account. The mergedFrom guard makes this happen
  //    once even if the run stops later and is started again.
  await users.updateOne({ _id: live._id, mergedFrom: { $ne: copy._id } }, update);

  // 2. Move rows that point at the copy.
  if (uniqGames.length) {
    const g = db.collection('games');
    const inGames = { _id: { $in: uniqGames } };
    await g.updateMany(inGames, { $set: { 'players.$[p].accountId': lid, 'players.$[p].username': live.username } }, { arrayFilters: [{ 'p.accountId': sid }] });
    await g.updateMany(inGames, { $set: { 'players.$[p].playerId': lid } }, { arrayFilters: [{ 'p.playerId': sid }] });
    await g.updateMany(inGames, { $set: { 'rounds.$[].playerGuesses.$[q].accountId': lid, 'rounds.$[].playerGuesses.$[q].username': live.username } }, { arrayFilters: [{ 'q.accountId': sid }] });
    await g.updateMany(inGames, { $set: { 'rounds.$[].playerGuesses.$[q].playerId': lid } }, { arrayFilters: [{ 'q.playerId': sid }] });
    await g.updateMany({ ...inGames, 'result.winner': sid }, { $set: { 'result.winner': lid } });
    await g.updateMany({ ...inGames, 'multiplayer.hostPlayerId': sid }, { $set: { 'multiplayer.hostPlayerId': lid } });
  }
  if (maps.length) {
    await db.collection('maps').updateMany({ created_by: sid }, { $set: { created_by: lid, map_creator_name: live.username } });
  }
  await db.collection('clues').updateMany({ created_by: sid }, { $set: { created_by: lid } });
  await db.collection('reports').updateMany({ 'reportedBy.accountId': sid }, { $set: { 'reportedBy.accountId': lid } });
  await db.collection('reports').updateMany({ 'reportedUser.accountId': sid }, { $set: { 'reportedUser.accountId': lid } });
  await db.collection('namechangerequests').updateMany({ 'user.accountId': sid }, { $set: { 'user.accountId': lid } });
  await db.collection('moderationlogs').updateMany({ 'targetUser.accountId': sid }, { $set: { 'targetUser.accountId': lid } });
  if (guestClaimers.has(sid)) {
    await db.collection('guestprofiles').updateMany({ claimedBy: copy._id }, { $set: { claimedBy: live._id } });
  }

  const liveByDate = new Map(liveDaily.map((d) => [d.date, d]));
  for (const row of copyDaily) {
    const other = liveByDate.get(row.date);
    if (!other) {
      await db.collection('dailychallengescores').updateOne({ _id: row._id }, { $set: { userId: live._id } });
    } else if (better(row, other) === row) {
      await db.collection('dailychallengescores').deleteOne({ _id: other._id });
      await db.collection('dailychallengescores').updateOne({ _id: row._id }, { $set: { userId: live._id } });
    } else {
      await db.collection('dailychallengescores').deleteOne({ _id: row._id });
    }
  }
  await db.collection('dailyleaderboards').updateMany({ 'leaderboard.userId': sid }, { $pull: { leaderboard: { userId: sid } } });

  // The free grant was not added to the kept balance, so its row goes too;
  // every other ledger row moves with the stamps it explains.
  await db.collection('stampledgers').deleteMany({ userId: copy._id, idempotencyKey: leagueGrantKey(sid) });
  await db.collection('stampledgers').updateMany({ userId: copy._id }, { $set: { userId: live._id } });
  await db.collection('stampquests').deleteMany({ userId: copy._id });
  await db.collection('userstats').deleteMany({ userId: sid });

  // Other players' friend lists and requests: the copy becomes the kept account.
  for (const f of ['friends', 'sentReq', 'receivedReq']) {
    await users.updateMany({ [f]: copy._id, _id: { $ne: live._id } }, { $addToSet: { [f]: live._id } });
    await users.updateMany({ [f]: copy._id }, { $pull: { [f]: copy._id } });
  }

  // 3. Remove the copy, then the merge marker.
  await users.deleteOne({ _id: copy._id });
  await users.updateOne({ _id: live._id }, { $pull: { mergedFrom: copy._id } });
  await users.updateOne({ _id: live._id, mergedFrom: { $size: 0 } }, { $unset: { mergedFrom: '' } });
  return summary;
}

export async function mergeGroup(db, cg, { apply = false, now = Date.now(), backup = () => {}, guestClaimers = new Set() } = {}) {
  const users = db.collection('users');
  const live = await users.findOne({ crazyGamesId: cg }, QT); // the same query sign-in runs
  const docs = await users.find({ crazyGamesId: cg }, QT).toArray();
  if (!live || docs.length < 2) return { cg, status: 'nothing to merge' };
  const copies = docs.filter((d) => !d._id.equals(live._id));
  const reason = skipReason(live, copies, now);
  if (reason) return { cg, status: 'skipped', reason, live: live.username };

  // ELO comes from the copy with the most rated games (ties keep the account's own).
  let eloSource = live;
  for (const d of copies) if ((d.ratedGames || 0) > (eloSource.ratedGames || 0)) eloSource = d;

  const merged = [];
  for (const copy of copies) {
    const current = (await users.findOne({ _id: live._id }, QT)) || live;
    merged.push(await mergeCopy(db, current, copy, { eloFrom: copy === eloSource, apply, backup, guestClaimers }));
  }
  return { cg, status: apply ? 'merged' : 'would merge', live: live.username, liveId: String(live._id), copies: merged };
}

async function activeOps(db) {
  const r = await db.admin().command({ currentOp: 1, active: true });
  return r.inprog.length;
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => args.includes(name);
  const val = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const apply = flag('--apply');
  const limit = Number(val('--limit') || Infinity);
  const maxActive = Number(val('--max-active') || 60);
  const pauseMs = Number(val('--pause-ms') || 100);
  if (!process.env.MONGODB) { console.error('MONGODB env var not set'); process.exit(1); }

  await mongoose.connect(process.env.MONGODB, { maxPoolSize: 2 });
  const db = mongoose.connection.db;

  const missing = await checkIndexes(db);
  if (missing.length) { console.error('Missing indexes, refusing to run:', missing.join(', ')); process.exit(1); }

  let groups;
  if (val('--cg')) groups = val('--cg').split(',');
  else {
    const rows = await db.collection('users').aggregate([
      { $match: { crazyGamesId: { $nin: ['', null] } } },
      { $group: { _id: '$crazyGamesId', n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
      { $sort: { _id: 1 } },
    ], { allowDiskUse: true, maxTimeMS: 600000 }).toArray();
    groups = rows.map((r) => r._id);
  }
  groups = groups.slice(0, limit);
  const t0 = Date.now();
  console.log('[merge] reading claimed guest profiles (one pass)...');
  const guestClaimers = await loadGuestClaimers(db);
  console.log(`[merge] ${guestClaimers.size} accounts claimed a guest profile (${Date.now() - t0}ms)`);
  console.log(`[merge] ${apply ? 'APPLY' : 'dry run'}: ${groups.length} groups`);

  let file = null;
  if (apply) {
    const dir = val('--backup-dir');
    if (!dir) { console.error('--apply needs --backup-dir'); process.exit(1); }
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, `merge-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl.gz`);
    console.log(`[merge] backup: ${file}`);
  }
  // Synchronous: each copy's backup is on disk before its first write. Every
  // line is its own gzip member; `gunzip -c` and zlib.gunzipSync read them all.
  // EJSON keeps ObjectIds and Dates restorable.
  const { EJSON } = mongoose.mongo.BSON;
  const backup = (row) => fs.appendFileSync(file, zlib.gzipSync(EJSON.stringify(row, { relaxed: false }) + '\n'));

  const totals = { merged: 0, skipped: 0, copies: 0, xp: 0, games: 0, maps: 0, stamps: 0, freeGrantDropped: 0, statsRows: 0 };
  const skips = {};
  const startedAt = Date.now();
  for (let i = 0; i < groups.length; i++) {
    if (i % 200 === 0) {
      while (await activeOps(db) > maxActive) { console.log('[merge] server busy, waiting 30s'); await sleep(30000); }
    }
    const r = await mergeGroup(db, groups[i], { apply, backup: apply ? backup : undefined, guestClaimers });
    if (r.status === 'skipped') { totals.skipped++; skips[r.reason] = (skips[r.reason] || 0) + 1; }
    if (r.copies) {
      totals.merged++;
      for (const c of r.copies) {
        totals.copies++;
        for (const k of ['xp', 'games', 'maps', 'stamps', 'freeGrantDropped', 'statsRows']) totals[k] += c[k] || 0;
      }
    }
    if (groups.length <= 50 || r.status === 'skipped') console.log(JSON.stringify(r));
    const done = i + 1;
    if (done % Math.max(1, Math.min(500, Math.floor(groups.length / 20))) === 0 || done === groups.length) {
      const elapsed = (Date.now() - startedAt) / 1000;
      const eta = Math.round((elapsed / done) * (groups.length - done));
      console.log(`[merge] ${done}/${groups.length} (${Math.floor((done / groups.length) * 100)}%) elapsed ${Math.round(elapsed)}s, eta ${eta >= 60 ? `${Math.floor(eta / 60)}m ${eta % 60}s` : `${eta}s`}`, JSON.stringify(totals));
    }
    await sleep(pauseMs);
  }
  console.log('[merge] done', JSON.stringify(totals), 'skips', JSON.stringify(skips));
  await mongoose.disconnect();
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
