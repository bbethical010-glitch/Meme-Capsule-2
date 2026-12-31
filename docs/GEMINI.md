# Meme Capsule - Project Context

> **CRITICAL**: All AI coding agents must read and adhere to [`AGENT_RULES.md`](./AGENT_RULES.md) before making changes.

[Migration 049](DATABASE.md#kv-budget-rollout) enables D1-backed revisions for public delivery, private curation and app config. Keep the moderation revision check and reserve shared KV operations in `functions/_shared/cacheBudget.ts`.

## Project Overview
**Meme Capsule** is an anti-algorithm meme discovery platform developed collaboratively by **Anmol Verma** ([@editorav010-dev](https://github.com/editorav010-dev)) as Lead Backend Developer, **Pratham Pandey** ([@bbethical010-glitch](https://github.com/bbethical010-glitch)) as Lead Frontend Developer & Original Ideator, and **Faraz Ahmed** as Social Media & Marketing Lead. Official App Contact: `support@memecapsule.wtf`.

The public end-user mobile experience (Android APK `com.meme.capsule` and promotional web landing `https://memecapsule.wtf/`) is maintained in a companion mobile repository.

**This repository** serves as the **Serverless Edge Backend, Curation Engine, Moderation Hub, and Administration Portal** deployed on Cloudflare Pages (`https://meme-capsule-eww.pages.dev`). The root `/` presents an internal portal selector linking to the separately authenticated `/curate`, `/admin`, and `/reports` workbenches.

**Tech Stack:**
- **Frontend / Internal Workbenches:** React 19, TypeScript, Vite (`/curate`, `/admin`, `/reports`, `/ai-judge`, `/categorise`)
- **Styling:** Neo-Brutalist CSS (`curate.css`, `admin.css`, `cat.css`, `aiJudge.css`) with bold typography (`Anton`, `Oswald`, `Chivo`)
- **Backend/API:** Cloudflare Pages Functions (`functions/api/`, `functions/reports.ts`) + Standalone Cron Workers (`workers/`)
- **Report removal (local)** requires [individual media review](DATABASE.md#destructive-report-review). Preserve judge evidence, immutable media keys and matching public R2 bases on Pages and the cleanup Worker.
- **Report privacy (Phase 6, local)** uses [manual redaction](DATABASE.md#phase-6-report-privacy-and-monitoring) with an atomic audit guard. Keep the 24-hour retry window, hold protections, memory-only desk token and nonce policy intact.
- **Report delivery (Phase 5, local)** uses the [existing receipt and retry contract](DATABASE.md#phase-3-report-submission). Keep the five Android choices in sync with the reason map and desk filters. Deploy backend support for Violent or Dangerous Content before releasing the client.
- **Database:** Cloudflare D1 (SQLite) with migrations through [042](DATABASE.md#cleanup-and-history-migrations-041-and-042) in the local release candidate ([report queue](DATABASE.md#phase-4-report-queue), locally verified). Review [quarantine and recovery](DATABASE.md#report-moderation) before deploying Pages and the hourly worker.
- **Storage:** Cloudflare R2 (`MEMES_BUCKET`) for media assets
- **Hosting:** Cloudflare Pages

**Architecture Highlights:**
- **Three Decoupled Codebases:**
  1. **Public Android Mobile Application**: Capacitor 8 Android app (`com.meme.capsule`), single-tap capsule drops ("HIT ME"), 7-meme FIFO prefetch buffer, native Scoped MediaStore image saving, Mood Boards, Meme Vault, AdMob, and Google Play In-App Purchases.
  2. **Promotional & Press Web Platform**: Multi-page statically prerendered web platform at `https://memecapsule.wtf/` with live preview simulator, 3D device mockups, and Press Kit.
  3. **Developer / Internal Backend (This Repo)**: Multi-judge consensus curation (`/curate`), D1/R2 administrative management (`/admin`), token-gated user safety moderation (`/reports`), and AI-assisted pre-curation loop (`/ai-judge`).
- **Data Fallbacks:** Dual-source meme delivery (Cloudflare D1 repository + Reddit gateway), with static offline fallbacks (`src/data/fallbackMemes.ts`).
- **Admin Console Phase 3:** `/admin` now uses grouped Collection, Curation, and Operations navigation with accessible collapsible desktop and mobile drawer behavior. The retired Admin Analytics and legacy Admin AI Categorisation React views are removed; notification delivery and review workflows remain independent.
- **Backend safety (local only)** — Commit cleanup jobs before storage deletion. Protect both history tables. [Release evidence](BACKEND_P0_P1_P2_PREDEPLOYMENT_AUDIT.md).
- **[Post-retirement backend audit](BACKEND_POST_ANALYTICS_AUDIT.md)** — Review four release blockers before publishing the combined candidate.
- **[Analytics retirement and Drive matching](ANALYTICS_RETIREMENT.md)** — Use indexed prefix pages for carousel matches. Application event uploads are ignored. Do not restore archived reporting code or its schedule. Keep privacy deletion, category review, shared KV and historical expiry separate.
- **5-State Corpus, Durable Intake & Free-Tier Efficiency (`v1.2.0` — Migration `034`, separate delivery and private curation cache epochs in local P1, isolate telemetry rate limits, incremental `sync-r2`, zero-R2-GET intake, `ETag` `304` catalog, and `*/5` + KV notification worker):** Migration `029` enforces 5 mutually exclusive states (`draft`, `archive`, `active`, `conflict`, `excluded`) via the single authoritative writer (`functions/_shared/corpus.ts::transitionMeme`) and unified intake (`functions/_shared/intake.ts::intakeMeme`). Migration `025` + `027` + `031`–`033` track durable batches (rolling up to `1,000` memes), single-AI-Judge (`user-judge4` / `ai-judge`; Judge 5 retired) advisory evaluations, Google Apps Script Drive Bridge, and GitHub Actions AI Curator (`autonomous-curator.yml`). **Note:** Pause/resume per bot is persisted in D1 `bot_schedules` + Workers KV (`automation:pause_state_v1`, keeping scheduled polling at `0` D1 reads while paused), and live bots remain paused by default at rest until explicitly resumed in `/admin`. See [`docs/CLOUDFLARE_RESOURCE_AUDIT.md`](./docs/CLOUDFLARE_RESOURCE_AUDIT.md) and [`docs/OPTIMIZATION_PROPOSALS.md`](./docs/OPTIMIZATION_PROPOSALS.md).

## Building and Running

**Prerequisites:** Node.js (npm). The project uses `npm.cmd` in its documentation for Windows environments.

- **Install Dependencies:**
  ```bash
  npm install
  ```

- **Run Frontend Locally (Vite):**
  ```bash
  npm run dev
  ```
  *This runs the Vite server on 127.0.0.1. Access the public app at `/` and the admin dashboard at `/admin`.*

- **Run Full Stack Locally (with Cloudflare Bindings):**
  To test D1 + R2 bindings locally via Wrangler:
  ```bash
  npm run build
  npx wrangler pages dev dist
  ```

- **Build & Verify for Production:**
  ```bash
  npx tsx scripts/check-state-writers.ts
  npm test
  npm run build
  ```
  *`npm run build` runs `tsc && tsc -p tsconfig.functions.json --noEmit && vite build` (output directory: `dist`).*

## Development Conventions

- **Code Style:** TypeScript with React Functional Components and Hooks. No heavy state management libraries; uses Context API and Local Storage.
- **Styling:** Vanilla CSS is preferred over complex frameworks (e.g., no Tailwind). Maintain the mobile-first, minimalist design aesthetic.
- **Documentation:** Primary project documentation is kept in the `docs/` folder. Be sure to reference `./README.md`, `./PROJECT_STRUCTURE.md`, and `./DATABASE.md` for in-depth architectural choices.
- **Environment Variables:** Backend mode for the admin dashboard requires `ADMIN_API_TOKEN` configured in Cloudflare Pages. It is not bundled into the frontend. D1 and R2 are accessed natively via bindings in `wrangler.toml`.

### Notifications · 30 December 2026 · local

[Admin notification calendar](NOTIFICATION_CONTROL_ROOM.md) uses additive migration 048 after 043. Verify D1, then update the five-minute Worker before releasing the Pages calendar. Preserve existing schedules, rotations and the global stop state.
