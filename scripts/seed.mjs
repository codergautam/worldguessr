#!/usr/bin/env node
// Seed the local MongoDB with enough data for a dev to play singleplayer.
// Usage:  node scripts/seed.mjs
//
// Requires: local MongoDB running (docker compose up -d --wait mongo).
// Safe to run multiple times -- upserts only.

import 'dotenv/config';
import mongoose from 'mongoose';
import { leaguesV2 } from '../components/utils/leagues.js';

const MONGO = 'mongodb://127.0.0.1:27017/worldguessr';
if (process.env.MONGODB && process.env.MONGODB !== MONGO) {
  throw new Error('Local seed requires MONGODB=' + MONGO);
}

async function seed() {
  await mongoose.connect(MONGO);
  const db = mongoose.connection.db;
  console.log(`Connected to ${MONGO}`);

  // Ensure the collections and indexes the app expects exist so first
  // requests don't fail with slow implicit creation.
  const collections = await db.listCollections().toArray();
  const names = new Set(collections.map(c => c.name));

  for (const col of ['users', 'games', 'maps', 'ratingconfigs']) {
    if (!names.has(col)) {
      await db.createCollection(col);
      console.log(`  Created collection: ${col}`);
    }
  }

  // Preserve any local changes to league thresholds on subsequent runs.
  await db.collection('ratingconfigs').updateOne(
    { key: 'leagues' },
    { $setOnInsert: { tiers: Object.values(leaguesV2), updatedAt: new Date() } },
    { upsert: true }
  );

  console.log('Done. You can run `pnpm dev` now.');
  await mongoose.disconnect();
}

seed().catch(err => {
  console.error(err);
  process.exit(1);
});
