# CLAUDE.md

> **CRITICAL**: Before modifying this repository, read and follow [`AGENT_RULES.md`](./AGENT_RULES.md).

This file provides guidance to Claude Code when working with code in this repository.

## Development Setup

1. **Install Dependencies**:
   `npm install` - Installs all dependencies (Vite 6, React 19, TypeScript 5.7, Cloudflare Workers Types).

2. **Start Development Server**:
   `npm run dev` - Launches the Vite development server on `127.0.0.1:5173`. Serves the internal tool suites (`/curate`, `/admin`, `/reports`, `/ai-judge`, `/categorise`).

3. **Build & Verify Production Bundle**:
   `npm run build` - Executes `tsc && tsc -p tsconfig.functions.json --noEmit && vite build` to compile TypeScript (frontend + Cloudflare Functions) and generate production assets in `dist/`.
   Also run `npm test` (Vitest suites + consensus test runner) and `npx tsx scripts/check-state-writers.ts` before committing.

4. **Preview Production Build**:
   `npm run preview` - Previews the production build locally via Vite preview server.

5. **Run with Cloudflare Bindings (Wrangler)**:
   ```bash
   npm run build
   npx wrangler pages dev dist
   ```
   Tests D1 database (`DB`) and R2 storage (`MEMES_BUCKET`) bindings locally.

6. **Documentation Synchronization**:
   `npm run docs:sync` - Synchronizes project directory maps in `docs/PROJECT_STRUCTURE.md`.

## Code Architecture

### Tech Stack
- **Frontend / Internal Workbenches**: React 19, TypeScript, Vite 6
- **Serverless API**: Cloudflare Pages Functions (`functions/api/`, `functions/reports.ts`) + Standalone Cron Workers (`workers/`)
- **Report removal (local)** requires [individual media review](DATABASE.md#destructive-report-review). Preserve judge evidence, immutable media keys and matching public R2 bases on Pages and the cleanup Worker.
- **Report privacy (Phase 6, local)** uses [manual redaction](DATABASE.md#phase-6-report-privacy-and-monitoring) with an atomic audit guard. Keep the 24-hour retry window, hold protections, memory-only desk token and nonce policy intact.
- **Report delivery (Phase 5, local)** uses the [existing receipt and retry contract](DATABASE.md#phase-3-report-submission). Keep the five Android choices in sync with the reason map and desk filters. Deploy backend support for Violent or Dangerous Content before releasing the client.
- **Database**: Cloudflare D1 (SQLite) with additive migrations through `038` (including [report submission, case review and recovery](DATABASE.md#report-moderation), locally verified), covering 5-state corpus exclusivity (`corpus.ts`), single-AI-Judge curation (`ai-judge`), Android analytics, notification schedules/rotations, Drive/bot schedules, and `v1.2.0` free-tier covering/partial query indexes
- **Object Storage**: Cloudflare R2 bucket (`memes`, bound as `MEMES_BUCKET`)
- **Styling**: Neo-Brutalist Vanilla CSS (`curate.css`, `admin.css`, `cat.css`, `aiJudge.css`)

### Key Directories
- `src/`: Internal Neo-Brutalist workbenches (`curate/`, `admin/`, `cat/`, `ai/`) and shared utilities
- `functions/`: Cloudflare Pages Functions API endpoints
  - `functions/api/`: Public delivery (`random-meme.ts`, `daily-meme.ts`, `like.ts`, `contact.ts`) and Admin APIs
  - `functions/_shared/`: Native D1/R2 database helpers (`d1r2.ts`), auth (`auth.ts`, `catAuth.ts`), and types
- `d1/`: D1 schema definitions and migrations (`000` through `038`)
- `docs/`: Comprehensive project documentation
- `public/`: Static web assets and manifest

## Development Rules
- Follow all permanent instructions in [`AGENT_RULES.md`](./AGENT_RULES.md).
- Do not modify past database migrations (`000_complete_setup.sql` through `034_optimization_indexes.sql`).
- [Migration 049](DATABASE.md#kv-budget-rollout) caps cache writes across deployments. Preserve the paused bot fast path, D1 flag checks and separate moderation revision.
- Multi-bot automation state (`drive_collector` / `ai_curator`) is persisted in D1 `bot_schedules` + `ANALYTICS_KV` (`automation:pause_state_v1`) and toggled via Admin Console; keep bots paused in live D1 by default unless testing/resumed, and use `AUTOMATIONS_PAUSED = "true"` only as an optional emergency env kill-switch.
- Configure the server-side `ANALYTICS_APP_TOKEN` before enabling Android analytics ingestion.
- Always verify changes with `npm run build` and `npm test` before considering any task complete.

### Notifications · 30 December 2026 · local

[Admin notification calendar](NOTIFICATION_CONTROL_ROOM.md) uses additive migration 048 after 043. Verify D1, then update the five-minute Worker before releasing the Pages calendar. Preserve existing schedules, rotations and the global stop state.
