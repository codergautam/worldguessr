#!/usr/bin/env node
// One-command setup for new developers and coding agents.
// Usage:  node scripts/setup.mjs
//
// What it does:
//   1. Checks Node >= 20
//   2. Installs dependencies (pnpm@9.15.9)
//   3. Starts MongoDB via Docker Compose (if not already running)
//   4. Copies .env.example to .env (if .env doesn't exist)
//   5. Seeds the database
//
// After this, run `pnpm dev` and open http://localhost:3000.

import { execSync } from 'child_process';
import { existsSync, copyFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

function run(cmd, opts = {}) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { stdio: 'inherit', cwd: root, ...opts });
}

function check(cmd) {
  try {
    return execSync(cmd, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

// ── 1. Node version ─────────────────────────────────────────────────
const major = Number(process.version.slice(1).split('.')[0]);
if (major < 20) {
  console.error(`Node ${process.version} detected. Node 20+ is required.`);
  process.exit(1);
}
console.log(`Node ${process.version} OK`);

// ── 2. Install dependencies ─────────────────────────────────────────
console.log('\nInstalling dependencies...');
run('npx -y pnpm@9.15.9 install');

// ── 3. MongoDB via Docker Compose ───────────────────────────────────
const dockerUp = check('docker compose ps --services --filter status=running');
if (dockerUp && dockerUp.includes('mongo')) {
  console.log('\nMongoDB container already running.');
} else {
  if (!check('docker --version')) {
    console.error('\nDocker is not installed or not in PATH.');
    console.error('Install Docker Desktop: https://www.docker.com/products/docker-desktop/');
    console.error('Then re-run this script.');
    process.exit(1);
  }
  console.log('\nStarting MongoDB...');
  run('docker compose up -d');
  // Wait for Mongo to accept connections before seeding.
  console.log('Waiting for MongoDB to be ready...');
  for (let i = 0; i < 30; i++) {
    if (check('docker compose exec mongo mongosh --eval "db.runCommand({ping:1})" --quiet')) break;
    execSync('node -e "setTimeout(()=>{},1000)"', { stdio: 'ignore' });
  }
}

// ── 4. Copy .env ────────────────────────────────────────────────────
const envPath = resolve(root, '.env');
const examplePath = resolve(root, '.env.example');
if (existsSync(envPath)) {
  console.log('\n.env already exists, skipping copy.');
} else {
  copyFileSync(examplePath, envPath);
  console.log('\nCopied .env.example to .env');
  console.log('NOTE: Edit .env to add your Google OAuth credentials for login.');
}

// ── 5. Seed database ────────────────────────────────────────────────
console.log('\nSeeding database...');
run('node scripts/seed.mjs');

console.log('\n──────────────────────────────────────');
console.log('Setup complete! Run:  pnpm dev');
console.log('Then open:  http://localhost:3000');
console.log('──────────────────────────────────────\n');
