#!/usr/bin/env node
// Seed the local MongoDB with enough data for a dev to play singleplayer.
// Usage:  node scripts/seed.mjs
//
// Requires: local MongoDB running (docker compose up -d).
// Safe to run multiple times -- upserts only.

import 'dotenv/config';
import mongoose from 'mongoose';

const MONGO = process.env.MONGODB || 'mongodb://127.0.0.1:27017/worldguessr';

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

  // Seed a RatingConfig so ranked play doesn't crash on missing config.
  const rc = db.collection('ratingconfigs');
  const existing = await rc.findOne({});
  if (!existing) {
    await rc.insertOne({
      scale: 340,
      baselineRating: 670,
      kBase: 40,
      kFloor: 10,
      kDecayGames: 50,
      placementGames: 5,
      placementDamage: 1000,
      createdAt: new Date(),
    });
    console.log('  Seeded RatingConfig');
  }

  console.log('Done. You can run `pnpm dev` now.');
  await mongoose.disconnect();
}

seed().catch(err => {
  console.error(err);
  process.exit(1);
});
