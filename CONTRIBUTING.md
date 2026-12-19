# Contributing to WorldGuessr

## Prerequisites

- **Node.js** 20+
- **pnpm 9.15.9** (the repo enforces this exact version)
- **Docker** (for MongoDB)
- **Git**

## First-time setup (one command)

```bash
git clone https://github.com/codergautam/worldguessr.git
cd worldguessr
node scripts/setup.mjs
```

This installs dependencies, starts MongoDB via Docker, copies `.env.example` to `.env`, and seeds the database. After it finishes, edit `.env` to add Google OAuth credentials (needed for login), then:

```bash
pnpm dev
```

<details>
<summary>Manual step-by-step (if you prefer)</summary>

```bash
npx -y pnpm@9.15.9 install
docker compose up -d
cp .env.example .env
# Edit .env with your Google OAuth credentials
node scripts/seed.mjs
pnpm dev
```

</details>

The app opens at **http://localhost:3000**. The API server runs on :3001 and the WebSocket server on :3002.

## Dev commands

| Command | What it runs |
|---------|-------------|
| `pnpm dev` | All 5 processes (ws, api, auth, cron, next) |
| `pnpm devclient` | Everything except the WebSocket server |
| `pnpm dev:light` | Just the API server + Next.js (fastest startup) |
| `pnpm test` | Vitest test suite |
| `pnpm test:watch` | Vitest in watch mode |

For portal-specific development: `pnpm dev:poki`, `pnpm dev:gd`, `pnpm dev:duckmath`, `pnpm dev:6x`.

## Project structure

```
worldguessr/
  components/     # React components (Next.js pages import from here)
  pages/          # Next.js pages and API routes (pages/api/)
  api/            # Express API route handlers (mounted by server.js)
  ws/             # WebSocket server (uWebSockets.js) -- multiplayer
  serverUtils/    # Shared server-side utilities
  models/         # Mongoose models
  shared/         # Code shared between client and server
  styles/         # CSS/SCSS
  public/         # Static assets
  data/           # Location data files (world-main.json, etc.)
  scripts/        # Build and dev scripts
  mobile/         # React Native app (Expo)
  embed/          # Portal embed entry points
  vendor/         # Vendored packages (quiz-kit)
  test/           # Vitest tests
```

## Important rules

- **Never run `pnpm update`** or a global pnpm. Always use `npx -y pnpm@9.15.9 install`.
- **Never run `pnpm build`** while the dev server is running.
- **Don't modify `.env`** beyond your local needs. Secrets stay out of commits.
- Match existing code style. No reformatting adjacent code.
- Test your changes: `pnpm test` before opening a PR.
