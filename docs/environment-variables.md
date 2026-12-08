# Environment Variables Documentation

This document lists all supported environment variables for the WorldGuessr project. Environment variables should be set in a `.env.local` file in the project root for local development, or configured in your deployment environment.

## 🚨 Required Variables

These variables are essential for the application to function properly:

### Database Configuration

```bash
# MongoDB connection string
MONGODB=mongodb://localhost:27017/worldguessr
# OR for MongoDB Atlas:
# MONGODB=mongodb+srv://username:password@cluster.mongodb.net/worldguessr

# Redis connection string for caching and sessions
REDIS_URI=redis://localhost:6379
# OR for Redis Cloud:
# REDIS_URI=redis://username:password@host:port
```

### Google Authentication (Required for multiplayer)

```bash
# Google OAuth Client ID (publicly visible)
NEXT_PUBLIC_GOOGLE_CLIENT_ID=your_google_client_id.apps.googleusercontent.com

# Google OAuth Client Secret (server-side only)
GOOGLE_CLIENT_SECRET=your_google_client_secret
```

### Email login codes (AWS SES)

The email + code login (`api/emailLogin.js`, `api/emailVerify.js`, `api/checkUsername.js`; served by both `server.js` and `authServer.js`) mails 6-digit codes over SMTP (`serverUtils/sendLoginCode.js`, nodemailer). Today the SMTP endpoint is the Amazon SES SMTP interface.

```bash
# Sender shown to players. Unset OUTSIDE production = codes are printed to the
# auth server console instead of being mailed (local testing). Unset IN
# production = email login fails closed with emailSendFailed.
EMAIL_FROM="WorldGuessr <noreply@worldguessr.com>"

# SMTP endpoint + credentials (SES: SMTP credentials, NOT IAM access keys)
SMTP_HOST=email-smtp.us-east-1.amazonaws.com
SMTP_PORT=587
SMTP_USER=your_smtp_username
SMTP_PASS=your_smtp_password
```

Before the first real send: the sending domain must be a verified SES identity (Easy DKIM CNAMEs), with SPF + DMARC records published, and the SES account out of the sandbox (the sandbox only delivers to verified addresses).

Which addresses may **create** an account is decided by `serverUtils/emailDomainPolicy.js`: static consumer/school lists → `EmailDomainRule` rows in Mongo (`{ domain, status: 'allow'|'block', source }`, cached 5 min per process; an `allow` on a registrable domain such as `lausd.net` covers every sub-domain) → throw-away check → "looks like a school" name heuristic (the domain contains k12 / school / isd / academy / student / edu …) → otherwise refused. Auto-allows are recorded as `source: 'auto-token'` and both auto-allows and refusals are pinged once to `DISCORD_WEBHOOK`, so flip a bad auto-allow to `block`, or add a refused school as `allow`, in the collection. Seed the rules with `scripts/emailDomains/fromUsers.mjs` (your own users' domains) and `scripts/emailDomains/seedDatasets.mjs` (Hipo universities, UK GIAS, NCES CCD); both take `MONGODB_URI` on the command line.

### Support agent API

`api/support/*` lets a support agent look up accounts and make a few owner-verified changes (see `docs/support-agent-api.md`). It is off unless this is set; it reuses the SMTP settings above to mail codes and data exports.

```env
# Long random string. The agent sends it as the x-support-key header. Unset = every support route answers 503.
SUPPORT_AGENT_KEY=generate_a_long_random_string
```

### Sign in with Apple on the web

The login modal shows an Apple button when the client has a Services ID, and the server must accept that Services ID as a token audience (web tokens are NOT signed for the iOS bundle id):

```bash
# Client (baked at build time): the Services ID from Apple Developer -> Identifiers -> Services IDs,
# configured with the site's domain verified and the page origin (e.g. https://www.worldguessr.com)
# listed as a Return URL. Unset = no Apple button on web. Apple refuses localhost.
NEXT_PUBLIC_APPLE_CLIENT_ID=com.example.worldguessr.web

# Server: the same Services ID, so api/googleAuth.js accepts the web token's audience
APPLE_WEB_CLIENT_ID=com.example.worldguessr.web
```

`DISCORD_WEBHOOK` (below) also receives one message per email domain the signup allowlist refuses or auto-allows, so the `EmailDomainRule` collection can grow with real schools and providers.

## 🌐 Server Configuration

### Daily challenge schedule

```bash
# Keep the existing value identical across daily API/scoring workers.
# Do not rotate it as part of a schedule rollout.
DAILY_SECRET=your-existing-private-daily-secret

# Optional override; defaults to the committed data/daily-metas.json.
# Overrides must be absolute; paths inside the checkout are supported.
# This example requires a separately provisioned persistent file/mount.
DAILY_META_SCHEDULE_PATH=/var/lib/worldguessr/daily/daily-metas.json
```

`serverUtils/dailyChallenge.js` and `scripts/importDailyMetaPack.mjs` use the
same default file and optional schedule variable. Local Node processes load
the override from `.env`; production workers can set it in their deployment
environment. Unset or empty uses `data/daily-metas.json` from the checkout.
A missing/invalid file keeps a warm worker's last valid schedule;
a cold worker fails the daily request rather than serving a different puzzle.
Deploy the same committed schedule or override file to every daily worker.
Keep raw packs out of Git and public assets. See [daily meta rollout](daily-metas.md#publication-and-rollout)
for atomic publication, historical preservation, and the three-UTC-day lead.

### Port Configuration

```bash
# API server port (default: 3001)
API_PORT=3001

# WebSocket server port (default: 3002)
WS_PORT=3002

# Next.js development server runs on port 3000 by default
```

### Environment Mode

```bash
# Node.js environment mode
NODE_ENV=development
# OR
NODE_ENV=production
```

## 🌍 Client Configuration (Public Variables)

These variables are exposed to the browser and must be prefixed with `NEXT_PUBLIC_`:

### API Endpoints

```bash
# API server URL (publicly visible)
NEXT_PUBLIC_API_URL=localhost:3001
# OR for production:
# NEXT_PUBLIC_API_URL=api.yourwebite.com

# WebSocket server host (publicly visible)
NEXT_PUBLIC_WS_HOST=localhost:3002
# OR for production:
# NEXT_PUBLIC_WS_HOST=ws.yourwebsite.com
```

### Platform Integrations

```bash
# Enable CoolMath Games mode
NEXT_PUBLIC_COOLMATH=true

# Enable Poki.com integration
NEXT_PUBLIC_POKI=true

# Enable DuckMath build (an unblocked-games embed). DuckMath ships as a Poki
# variant, so build:duckmath sets BOTH flags:
#   NEXT_PUBLIC_POKI=true NEXT_PUBLIC_DUCKMATH=true
# NEXT_PUBLIC_POKI gives it Poki's accountless / relative-nested-zip-asset /
# no-Playwire behavior; NEXT_PUBLIC_DUCKMATH's only job is to suppress the Poki
# ad SDK loader (components/headContent.js), so DuckMath has no accounts, no
# ads, and no third-party SDK. Backend stays on worldguessr.com. Build with:
#   pnpm build:duckmath   (outputs builds-submission/worldguessr-duckmath.zip)
# NOTE: any future Poki ad code NOT gated on window.poki/window.PokiSDK must
# also be guarded with !NEXT_PUBLIC_DUCKMATH.
NEXT_PUBLIC_DUCKMATH=true

# Maps.co API key for geocoding (if using)
NEXT_PUBLIC_MAPSCO=your_mapsco_api_key
```

## 🔧 Optional Features

### Discord Integration

```bash
# Discord webhook URL for main server notifications
DISCORD_WEBHOOK=https://discord.com/api/webhooks/your_webhook_url

# Discord webhook URL for WebSocket server notifications
DISCORD_WEBHOOK_WS=https://discord.com/api/webhooks/your_ws_webhook_url
```

### AI Features (Currently Disabled)

```bash
# OpenAI API key for AI-generated clues (feature currently commented out)
# OPENAI_API_KEY=your_openai_api_key
```

### Maintenance Mode

```bash
# Secret key for enabling/disabling maintenance mode
MAINTENANCE_SECRET=your_secure_maintenance_secret
```

### Duel Bots (WebSocket Server)

Bot backfill for ranked 1v1 and 2v2 matchmaking (`ws/botUtils.js`). ⚠️ **Both flags are ON by default** — leaving them unset means bots are live in production; set them to `off` to disable. Read once at ws server boot.

```bash
# Bot backfill for struggling/new players:
#   (unset)           - bots ENABLED (default): newbies (0 wins, or a winrate
#                       of ≤10% in ranked / ≤20% in 2v2) whom the pairing
#                       pass couldn't serve get a bot opponent (1v1) or a
#                       full bot opposing team (2v2). Humans always get
#                       first refusal.
#   DUEL_BOTS=off     - no bot backfill at all
#   DUEL_BOTS=instant - TESTING ONLY, never set in prod: skips every
#                       eligibility gate (guests included) — anyone left
#                       unmatched after a pairing pass gets a bot immediately
DUEL_BOTS=off

# Bot country flags. ON by default (weighted toward the game's real player
# countries); set to off to spawn bots flagless (renders exactly like a user
# who never set a flag).
DUEL_BOT_FLAGS=off
```

## 📱 Platform-Specific Configuration

### CoolMath Games

When deploying to CoolMath Games, set:

```bash
NEXT_PUBLIC_COOLMATH=true
```

This enables:
- CoolMath Games specific UI modifications
- Ad integration handling
- Username filtering and guest name handling
- Disabled community features

### Poki.com

When deploying to Poki.com, set:

```bash
NEXT_PUBLIC_POKI=true
```

This enables:
- Poki SDK integration (Playwire/AdInPlay are skipped entirely)
- `PokiSDK.commercialBreak()` interstitials at the same break points as the CrazyGames midgame ads
- Account features hidden (same treatment as CoolMathGames): no login button, no ranked/2v2, no suggest-login modals, no social/external links
- GA events tagged with `platform: "poki"` via `getPlatform()`

Build with `pnpm build:poki`. The static export lands in `.next-poki/`, and the Poki-ready archive is written to `builds-submission/worldguessr-poki.zip`.

Poki hosting constraints the build/packaging pipeline handles (all were 404-everything bugs at some point):

1. **Nested per-deploy path**: Poki serves each upload from `https://<sub>.gdn.poki.com/<uuid>/index.html` where the `<uuid>` changes per version, so nothing can be root-absolute and no basePath can be hardcoded. `next.config.js` sets `assetPrefix: '.'` for Poki builds (relative `./_next/...` script/css refs, webpack publicPath `./_next/`), and `lib/basePath.js` derives the deploy folder at runtime from the entry document's directory so `asset()`/`navigate()` resolve correctly.
2. **CSS `url()` resolves relative to the CSS file**, not the page — `scripts/packagePoki.mjs` rewrites `url(_next/static/media/...)` in exported CSS to `url(../media/...)` (fonts, Leaflet icons) and fails the build if any such ref survives.
3. **Prerendered HTML** bakes root-absolute public asset refs (`/street2.webp`, `/loader.webp`, `/icon.ico`) — the packager rewrites them document-relative, depth-aware, only when the target is a real exported file (route links are left alone).
4. **Prod endpoints must be baked at build time**: `build:poki` pins `NEXT_PUBLIC_API_URL=api.worldguessr.com`, `NEXT_PUBLIC_AUTH_URL=gauth.worldguessr.com`, `NEXT_PUBLIC_WS_HOST=server.worldguessr.com` so a dev `.env` (LAN IPs) can never leak into a platform submission.
5. **ZIP entry paths must use forward slashes**: the packager writes them itself and rejects backslashes. Do not re-zip with PowerShell's `Compress-Archive` — on Windows it records `_next\static\...` entries and every nested asset 404s on Poki.

Warning: with `output: 'export'`, Next still writes build internals to `.next` regardless of `NEXT_DIST_DIR`, so never run any build while `pnpm dev` is running — it corrupts the dev server (stop dev, delete `.next`, restart to recover).

### 6x

When building for the 6x portal, set:

```bash
NEXT_PUBLIC_6X=true
```

Build with `pnpm build:6x` (or run the manual "6x Build" GitHub Actions workflow and download the artifact). The static export lands in `.next-6x/`, and the submission archive is written to `builds-submission/worldguessr-6x.zip`.

What the flag does:
- `getPlatform()` reports `"6x"` to the server; Google Analytics is disabled in this build.
- Accountless portal treatment (`HIDE_ACCOUNT_UI`): no login, no ranked/2v2 CTAs, no suggest-login modals, no profile links, no social/footer links, no community maps, party invites share the raw code
- **Playgama Bridge v2 startup** follows the [required integration steps](https://wiki.playgama.com/playgama/bridge-sdk/api). `PlaygamaBootstrap` loads the stable CDN script, awaits `bridge.initialize()`, then restores Bridge storage before mounting the game. Neither step can block play (Playgama's technical requirements reject "technical messages, errors, crashes, freezing"): an unavailable SDK or an unreadable save mounts the game in memory-only storage mode with Bridge writes disabled, so defaults can never overwrite an unread cloud save, and the read is retried in the background (30s, 60s, 120s, 240s, 480s). On recovery the cloud save is the base and the session's changes overlay it. The loader shown before initialization carries no text because the platform language is not known yet. Verified against Bridge SDK 2.2.0 (Sep 2026). Bridge owns platform detection even if a host passes a legacy `crazygames` query parameter. Playwire and separate portal SDK initializers are skipped.
- **Language and progress**: `bridge.platform.language` (read once after initialization, as the docs require) is the first-launch default, mapped to English, Spanish, French, German or Russian with English as the fallback. A language the player picks in the settings menu is saved through Bridge storage as `lang` together with an explicit-choice marker (`wg_6x_lang_explicit`) and wins on later launches (owner ruling 2026-09-18); without the marker the platform language applies on every launch, because Home saves `lang` on every load. If the SDK only becomes available after the game mounted (`headContent.js` retries the load), the save is attached then and the platform language applied. In-game language switching stays within the embed URL. The synchronous `gameStorage` interface uses a hydrated in-memory mirror backed by `bridge.storage` in 6x. One versioned save (`wg_6x_save_v1`) holds preferences, onboarding and streaks; the seen-locations cache (`wg_seen`, ~25 KB, changes every round) is session-only and never written to Bridge. First launch migrates known local keys without copying account secrets; subsequent saves go only through Bridge. Writes serialize and retry on subsequent changes, visibility changes, page hide or connectivity restoration.
- **Pause and audio**: initial SDK states apply before gameplay; platform mute and pause events remain authoritative even with a visible tab. Pauses block game input and preserve remaining single-player/Daily/tutorial time, including tutorial auto-advance. Multiplayer deadlines remain server-controlled. Focusing our visible panorama iframe re-synchronizes only Bridge's visibility reason, preserving independent host/ad pauses; the replay runs from both the window blur and the SDK's pause event, so it does not depend on the SDK's internal event timing. A mute requested before the audio engine exists also applies to its first sound.
- **Ads and lifecycle**: interstitials remain at natural game breaks, requested with the placement id `round_end` that the config declares (`interstitial.placements`, `preloadOnStart`, `placementFallback` per the docs' config shape), paced by the config (30 seconds between ads, no initial delay). Unsupported ads skip immediately; failed starts release after 15 seconds. Open ads wait for the terminal event (`closed`/`failed`) and platform resume before callbacks run; an ad that reports `opened` and never sends a terminal event releases the game's own latch after 120 seconds, while the platform pause flag stays authoritative. Duplicate requests share completion. SDK overlay banners appear on the home menu and hide when it unmounts, including banners that load late. `game_ready` fires once at the first interactive frame; `level_started/completed/failed/paused/resumed` report actual round transitions after readiness. The game's pause cover stays below SDK overlays. `disableLoadingLogo` uses the game's own startup screen.
- The SDK's config lives at `scripts/embed-assets/6x/playgama-bridge-config.json` and is copied by `scripts/packageEmbed.mjs` to the zip root, next to `index.html` — the SDK fetches it as `./playgama-bridge-config.json` relative to the entry document. Never move it into `public/`: that directory ships to every build, worldguessr.com included. `saas.publicToken` is the app's public token from the developer dashboard's Leaderboards tab (client-side by design; only needed for Playgama SaaS features, not ads).
- Ads only serve when the Bridge detects a real platform. A plain self-hosted iframe of the zip gets the SDK's mock platform and serves NOTHING. Either upload the zip to developer.playgama.com (served by Playgama, platform `playgama`), or the host site follows Playgama's "deploy by yourself" guide: load `playgama.com/ads/common.v0.2.js` + `platform-sdk/wrap-host.v1.js`, init `PlaygamaWrapHost` with its `clid` + `gameId`, and embed the game with `?platform_id=standalone` on the iframe src.
- Poki-style relative assets (`assetPrefix: '.'` + runtime base derivation): the zip works at any mount depth, so locale URL redirects are skipped like on Poki. `skipTrailingSlashRedirect` is set for the same reason: the router would otherwise rewrite `/dir/` to `/dir` on hydration and every lazy chunk would 404 at the root. Hosting contract: load `index.html` as `<dir>/` or `<dir>/index.html`; a host that serves `<dir>` without redirecting to `<dir>/` breaks every relative asset.

Endpoints are pinned by `build:6x` to the schoolguessr domains (`api.schoolguessr.com`, `server.schoolguessr.com`, `gauth.schoolguessr.com`) because school network filters block the worldguessr.com domains.

Rewarded ads, purchases, SaaS leaderboards and other optional modules are not enabled: the accountless 6x game has no corresponding reward/purchase flow. These are not part of Bridge's mandatory steps.

Before portal submission, verify a hosted preview with the production config: supported/unsupported ad paths, Play Again after an ad, mute and tab/app switching, a timed round and tutorial resumed after pause, saved settings/streaks after reload, platform language, banners leaving the menu, and desktop/touch panorama focus. Local SDK mocks cannot verify real ad delivery or portal moderation. The config is copied during packaging; `dev:6x` alone does not serve that file. Do not run a production build while a development server is active.

### CrazyGames

CrazyGames integration is detected automatically via URL parameters (`?crazygames=true`), no environment variable needed.

## 🚀 Example Configuration Files

### Development (.env.local)

```bash
# Database
MONGODB=mongodb://localhost:27017/worldguessr
REDIS_URI=redis://localhost:6379

# Google Auth
NEXT_PUBLIC_GOOGLE_CLIENT_ID=123456789-abcdefghijk.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-your_client_secret

# Server Configuration
API_PORT=3001
WS_PORT=3002
NODE_ENV=development

# Client Configuration
NEXT_PUBLIC_API_URL=localhost:3001
NEXT_PUBLIC_WS_HOST=localhost:3002

# Optional: Discord notifications
DISCORD_WEBHOOK=https://discord.com/api/webhooks/your_webhook_url
DISCORD_WEBHOOK_WS=https://discord.com/api/webhooks/your_ws_webhook_url

# Optional: Maintenance mode
MAINTENANCE_SECRET=your_secure_secret
```

### Production (.env.production)

```bash
# Database (production URLs)
MONGODB=mongodb+srv://username:password@cluster.mongodb.net/worldguessr
REDIS_URI=redis://username:password@redis-host:port

# Google Auth (production credentials)
NEXT_PUBLIC_GOOGLE_CLIENT_ID=prod_client_id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=prod_client_secret

# Server Configuration
API_PORT=3001
WS_PORT=3002
NODE_ENV=production

# Client Configuration (production URLs)
NEXT_PUBLIC_API_URL=api.worldguessr.com
NEXT_PUBLIC_WS_HOST=ws.worldguessr.com

# Discord notifications
DISCORD_WEBHOOK=https://discord.com/api/webhooks/prod_webhook
DISCORD_WEBHOOK_WS=https://discord.com/api/webhooks/prod_ws_webhook

# Maintenance mode
MAINTENANCE_SECRET=production_maintenance_secret
```

### Platform-Specific: CoolMath Games

```bash
# All standard variables plus:
NEXT_PUBLIC_COOLMATH=true

# Note: Some features are automatically disabled in CoolMath mode:
# - Community maps
# - Chat functionality
# - User-generated content features
```

## 🛠️ Variable Usage by Component

### Server Components (`server.js`)
- `MONGODB` - Database connection
- `API_PORT` - Server port
- `NODE_ENV` - Environment mode
- `DISCORD_WEBHOOK` - Discord notifications
- `NEXT_PUBLIC_GOOGLE_CLIENT_ID` - OAuth validation
- `GOOGLE_CLIENT_SECRET` - OAuth server-side

### WebSocket Server (`ws/ws.js`)
- `MONGODB` - Database connection
- `REDIS_URI` - Session storage
- `WS_PORT` - WebSocket port
- `NODE_ENV` - Environment mode
- `DISCORD_WEBHOOK_WS` - WebSocket notifications
- `MAINTENANCE_SECRET` - Maintenance mode control
- `DUEL_BOTS` / `DUEL_BOT_FLAGS` - Duel bot backfill toggles (ON unless `off`)
- `DEBUG_ELO_CHANGES` - set to `true` to log ELO wiring at match creation

### Client Configuration (`clientConfig.js`)
- `NEXT_PUBLIC_API_URL` - API endpoint
- `NEXT_PUBLIC_WS_HOST` - WebSocket endpoint

### Authentication (`api/googleAuth.js`)
- `NEXT_PUBLIC_GOOGLE_CLIENT_ID` - OAuth client ID
- `GOOGLE_CLIENT_SECRET` - OAuth validation

### Platform Integration (`components/headContent.js`)
- `NEXT_PUBLIC_COOLMATH` - CoolMath Games mode
- `NEXT_PUBLIC_POKI` - Poki.com integration

## 🔍 Debugging Environment Issues

### Common Issues

1. **Database Connection Failed**
   - Check `MONGODB` connection string
   - Ensure database is running and accessible
   - Verify network connectivity

2. **Authentication Not Working**
   - Verify `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set
   - Check `GOOGLE_CLIENT_SECRET` is correct
   - Ensure Google OAuth is configured properly

3. **WebSocket Connection Issues**
   - Check `WS_PORT` matches client expectations
   - Verify `NEXT_PUBLIC_WS_HOST` is accessible
   - Ensure `REDIS_URI` is working for session storage

4. **Platform-Specific Features Not Working**
   - Verify platform environment variables are set correctly
   - Check if features are properly gated behind environment checks

### Environment Validation

The application will log warnings for missing critical environment variables:
- `[MISSING-ENV WARN] MONGODB env variable not set`
- `[MISSING-ENV WARN] REDIS_URI env variable not set`
- `[MISSING-ENV WARN] NEXT_PUBLIC_GOOGLE_CLIENT_ID env variable not set`
- `[MISSING-ENV WARN] GOOGLE_CLIENT_SECRET env variable not set`

### Maintenance Mode Usage

To enable maintenance mode (requires `MAINTENANCE_SECRET` to be set):

```bash
# Enable maintenance mode
curl http://your-ws-server.com/setmaintenance/your_secret/true

# Disable maintenance mode
curl http://your-ws-server.com/setmaintenance/your_secret/false
```

## 📋 Quick Setup Checklist

For a minimal working setup, ensure these variables are set:

- [ ] `MONGODB` - Database connection
- [ ] `REDIS_URI` - Redis connection
- [ ] `NEXT_PUBLIC_GOOGLE_CLIENT_ID` - Google OAuth client
- [ ] `GOOGLE_CLIENT_SECRET` - Google OAuth secret
- [ ] `NEXT_PUBLIC_API_URL` - API server URL
- [ ] `NEXT_PUBLIC_WS_HOST` - WebSocket server URL

Optional but recommended:
- [ ] `DISCORD_WEBHOOK` - For monitoring and notifications
- [ ] `MAINTENANCE_SECRET` - For emergency maintenance mode

## 🔐 Security Notes

- **Never commit `.env` files to version control**
- **Use different credentials for development and production**
- **Rotate secrets regularly, especially `MAINTENANCE_SECRET`**
- **Monitor Discord webhooks for unusual activity**
- **Ensure `GOOGLE_CLIENT_SECRET` is never exposed to clients**

---

For additional help with environment configuration, check the application startup logs for specific warnings about missing or misconfigured variables.
