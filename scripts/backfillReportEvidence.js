#!/usr/bin/env node
/**
 * Backfill: AI score for pending cheating reports filed before reports carried
 * one (serverUtils/reportEvidence.js), so the mod queue can sort them.
 *
 * Only sets `evidence` on pending reports that lack a score, or on all of them
 * with --all (after the model changes). Reads each reported player's games up to
 * their latest such report. Idempotent.
 *
 * Run:  node scripts/backfillReportEvidence.js [--dry-run] [--all]
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { pathToFileURL } from 'url';
import Report from '../models/Report.js';
import { hasModel } from '../serverUtils/cheatScore.js';
import { TIER, loadEvidence } from '../serverUtils/reportEvidence.js';

const WORKERS = 4; // gentle on the live database

// Uses the current mongoose connection (the caller connects and disconnects).
export async function run({ dryRun = false, all = false } = {}) {
  const filter = { status: 'pending', reason: 'cheating', ...(!all && { 'evidence.chance': { $exists: false } }) };
  const targets = await Report.aggregate([
    { $match: { ...filter, 'reportedUser.accountId': { $ne: null } } },
    { $group: { _id: '$reportedUser.accountId', latest: { $max: '$createdAt' } } }
  ]);

  const summary = { players: targets.length, reports: 0, failed: 0, obvious: 0, likely: 0, normal: 0, weak: 0 };
  const tierName = Object.fromEntries(Object.entries(TIER).map(([name, tier]) => [tier, name]));
  let next = 0;
  const work = async () => {
    while (next < targets.length) {
      const { _id: accountId, latest } = targets[next++];
      try {
        const evidence = await loadEvidence(accountId, { at: latest });
        summary[tierName[evidence.tier]]++;
        if (dryRun) continue;
        // Reports filed since the list was read score themselves.
        const result = await Report.updateMany(
          { ...filter, 'reportedUser.accountId': accountId, createdAt: { $lte: latest } },
          { $set: { evidence } }
        );
        summary.reports += result.modifiedCount;
      } catch (error) {
        summary.failed++;
        console.error('  failed for', accountId, '-', error?.message || error);
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, work));
  return summary;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  if (!process.env.MONGODB) {
    console.error('MONGODB env variable not set');
    process.exit(1);
  }
  if (!hasModel) {
    console.error('serverUtils/cheatModel.json is missing: every report would be saved without a score');
    process.exit(1);
  }
  console.log(`Connecting to MongoDB...${dryRun ? ' (DRY RUN — no writes)' : ''}`);
  await mongoose.connect(process.env.MONGODB, { autoIndex: false });
  console.log(await run({ dryRun, all: process.argv.includes('--all') }));
  await mongoose.disconnect();
}

// Run main() only when invoked directly (node scripts/...), not when imported by a test.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Error:', err);
    process.exit(1);
  });
}
