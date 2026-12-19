#!/usr/bin/env node
/**
 * Backfill the Duos board (models/Duo.js) from 2v2 games saved before the live
 * hook in ws/classes/Game.js shipped.
 *
 * Counts every all-human 2v2 saved before --before, which must be the moment
 * the server with the live hook went up: games after it were already counted
 * live, so the two never overlap. A refunded game keeps the offender team's
 * result and drops the other team's loss or tie, as serverUtils/eloRefunds.js
 * does live. Flags come from each account's current User row.
 *
 * Runs once: a marker in the `migrations` collection stops a second run, which
 * would add every game again.
 *
 * Run:  node scripts/backfillDuos.js --before 2026-12-19T03:00:00Z [--dry-run]
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import Game from '../models/Game.js';
import User from '../models/User.js';
import Duo from '../models/Duo.js';
import { duoResults } from '../serverUtils/duos.js';

const MARKER = 'duos_backfill';
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const beforeArg = args[args.indexOf('--before') + 1];
const before = new Date(beforeArg);
if (!args.includes('--before') || Number.isNaN(before.getTime())) {
  console.error('Pass --before <ISO time the live duo hook was deployed>');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB);
const migrations = mongoose.connection.db.collection('migrations');
if (await migrations.findOne({ _id: MARKER })) {
  console.error('Duos backfill already ran. Not running it again.');
  await mongoose.disconnect();
  process.exit(1);
}

const totals = new Map();
let games = 0;
const cursor = Game.find({ gameType: '2v2', createdAt: { $lt: before } })
  .select('+refundOffenderTeam players.accountId players.team result createdAt eloRefunded')
  .lean()
  .cursor({ batchSize: 2000 });
for await (const game of cursor) {
  games++;
  for (const r of duoResults(game.players || [], game.result || {})) {
    if (game.eloRefunded && r.outcome !== 'win' && r.team !== game.refundOffenderTeam) continue;
    const key = `${r.a}:${r.b}`;
    const t = totals.get(key) || { a: r.a, b: r.b, wins: 0, losses: 0, ties: 0, last: null };
    if (r.outcome === 'win') t.wins++;
    else if (r.outcome === 'loss') t.losses++;
    else t.ties++;
    if (!t.last || game.createdAt > t.last) t.last = game.createdAt;
    totals.set(key, t);
  }
}
console.log(`Read ${games} 2v2 games, ${totals.size} duos.`);

const ids = [...new Set([...totals.values()].flatMap(t => [t.a, t.b]))];
const countryById = new Map();
for (let i = 0; i < ids.length; i += 5000) {
  const users = await User.find({ _id: { $in: ids.slice(i, i + 5000) } }).select('countryCode').lean();
  for (const u of users) countryById.set(u._id.toString(), u.countryCode || null);
}

if (dryRun) {
  const top = [...totals.values()].sort((x, y) => y.wins - x.wins || x.losses - y.losses).slice(0, 10);
  console.log('Top duos (dry run):', top);
  await mongoose.disconnect();
  process.exit(0);
}

const ops = [...totals.values()].map(t => {
  const aCountry = countryById.get(t.a) || null;
  const bCountry = countryById.get(t.b) || null;
  return {
    updateOne: {
      filter: { a: t.a, b: t.b },
      update: [{
        $set: {
          a: t.a,
          b: t.b,
          aCountry,
          bCountry,
          country: aCountry && aCountry === bCountry ? aCountry : null,
          wins: { $add: [{ $ifNull: ['$wins', 0] }, t.wins] },
          losses: { $add: [{ $ifNull: ['$losses', 0] }, t.losses] },
          ties: { $add: [{ $ifNull: ['$ties', 0] }, t.ties] },
          lastPlayedAt: { $max: [{ $ifNull: ['$lastPlayedAt', null] }, t.last] },
        },
      }],
      upsert: true,
    },
  };
});
for (let i = 0; i < ops.length; i += 1000) {
  await Duo.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
}
await migrations.insertOne({ _id: MARKER, before, games, duos: totals.size, ranAt: new Date() });
console.log(`Wrote ${ops.length} duos.`);
await mongoose.disconnect();
