# Meme Capsule — Ultimate Minimalist Meme PWA

A high-performance, minimalist curated meme platform built with **Vite + React + TypeScript** and powered by **Cloudflare R2 + D1**.

**GitHub Repo:** [https://github.com/editorav010-dev/Meme-Capsule](https://github.com/editorav010-dev/Meme-Capsule)

See [KV cache rollout](DATABASE.md#kv-budget-rollout) before deploying the backend with migration 049. The [resource audit](CLOUDFLARE_RESOURCE_AUDIT.md#18-kv-budgets) explains per-component limits and D1 fallback costs.

## Development Team & Engineering Division

Meme Capsule is a collaborative project developed by three individuals with distinct and complementary ownership areas:

- **Anmol Verma** (Lead Backend Developer — GitHub: [`editorav010-dev`](https://github.com/editorav010-dev)):
  Full backend engineering, Cloudflare serverless architecture, core algorithms, AI tools implementation, security, curation pipelines, and all internal backend workbenches (/admin, /curate, /reports, /ai-judge).

- **Pratham Pandey** (Lead Frontend Developer & Original Ideator — GitHub: [`bbethical010-glitch`](https://github.com/bbethical010-glitch)):
  Original concept and founding idea behind Meme Capsule. Leads frontend landing pages, Android APK development (com.meme.capsule), app theme and typography, UI/UX, Java Android bridge, MediaStore integrations, and consumer-facing client setup.

- **Faraz Ahmed** (Social Media & Marketing Lead):
  Manages all official social media handles, content planning, niche analysis, scripting, quality control, and marketing campaigns.

**Official App Email (User Support & Marketing):** `support@memecapsule.wtf`

**Official Social Media:**
- Instagram: https://www.instagram.com/capsule.meme/
- X: https://x.com/memecapsule_
- Threads: https://www.threads.com/@capsule.meme

## Ecosystem Overview: Three Decoupled Codebases

Meme Capsule operates across three decoupled codebases:
1. **Public Android Mobile Application (`com.meme.capsule`)**: Maintained in a companion Android repository. Features Capacitor 8 Android app, `HIT ME` single-item drops, 7-meme FIFO prefetch buffer, native Android Scoped MediaStore image saving, Mood Boards, Meme Vault, AdMob monetization, and Google Play In-App Purchases.
2. **Promotional, Press & Web Platform (`memecapsule.wtf`)**: Multi-page, statically prerendered web platform featuring live interactive drop preview simulator, 3D device mockups, Section 04.5 Under the Hood technical transparency, Press Kit, and Google AdSense (`meme1`).
3. **Developer / Serverless Edge Backend (This Repository)**: Deployed on Cloudflare Pages (`https://meme-capsule-eww.pages.dev`). Serves the serverless API (`functions/api/`), Cloudflare D1/R2 storage, and the internal Neo-Brutalist workbenches (`/curate`, `/admin`, `/reports`, `/ai-judge`, `/categorise`). The discontinued legacy root landing UI has been completely removed.

## Core Documentation Index (All Documentation Lives in `/docs`)

- [`STATE.md`](./STATE.md) — Current implementation snapshot, active production status, and live endpoints.
- [`AGENT_RULES.md`](./AGENT_RULES.md) — Mandatory operating guidelines, protected areas, and testing protocols.
- [`CLOUDFLARE_RESOURCE_AUDIT.md`](./CLOUDFLARE_RESOURCE_AUDIT.md) — Authoritative Cloudflare Free-Tier baseline & measured per-workflow resource audit (`v1.2.10`).
- [`OPTIMIZATION_PROPOSALS.md`](./OPTIMIZATION_PROPOSALS.md) — Implementation status & preservation record for `OPT-01`..`OPT-09` (`v1.1.0`).
- [`MEME_CAPSULE_KNOWLEDGE.md`](./MEME_CAPSULE_KNOWLEDGE.md) — Master product & technical specification, core product FAQs, and multi-codebase architecture.
- [`PRIVACY_COOKIES_AND_DATA_FLOWS.md`](./PRIVACY_COOKIES_AND_DATA_FLOWS.md) — Exhaustive audit of website cookies, Formspree contact form, GA4 telemetry, AdMob integration, and Google Play Data Safety declarations.
- [`DATABASE.md`](./DATABASE.md) — Cloudflare D1 SQLite database schemas, migrations (`000` through `042` locally), 5-state corpus rules, and R2 media bucket architecture.
- [Post-retirement release audit](BACKEND_POST_ANALYTICS_AUDIT.md) — hold deployment pending four fixes, retention checks and staging.
- [Six backend fixes and test results](BACKEND_P0_P1_P2_PREDEPLOYMENT_AUDIT.md) and [041–042 rollout instructions](DATABASE.md#cleanup-and-history-migrations-041-and-042). Verify on staging before deployment.
- [Full capacity comparison](D1-Capacity-Comparison.md) preserves the original projections, including P1 assumptions. See [P0 migration and release checks](DATABASE.md#migration-039-and-p0-release-checks), [P1 release checks](DATABASE.md#migration-040-and-p1-release-checks) and [P2 dashboard checks](DATABASE.md#p2-release-checks) for the actual scope.
- [`majority-consensus-curation-walkthrough.md`](./majority-consensus-curation-walkthrough.md) — detailed walkthrough of the three-judge consensus implementation, architecture diagrams, changed-file inventory, and acceptance evidence.
- [`PROJECT_STRUCTURE.md`](./PROJECT_STRUCTURE.md) — Detailed directory mapping, route mappings, and component hierarchy.
- [Analytics retirement and Drive rollout](ANALYTICS_RETIREMENT.md) — current local candidate. Application analytics designs below are historical.
- [`ANALYTICS_PRODUCTION_IMPLEMENTATION_PLAN.md`](./ANALYTICS_PRODUCTION_IMPLEMENTATION_PLAN.md) — Phased path from the current analytics foundation to Android integration and production release.
- [`report.md`](./report.md) — Google Lighthouse audit analysis, Core Web Vitals, accessibility, and backend caching remediation report.
- [`REPORTS_PREDEPLOYMENT_AUDIT.md`](./REPORTS_PREDEPLOYMENT_AUDIT.md) — Four locally verified fixes, six-phase test results and remaining rollout checks.
- [`REPORTS_BACKEND_AUDIT.md`](./REPORTS_BACKEND_AUDIT.md) — Deep structural audit of report ingestion, moderation actions, D1 schema parity, risks, and remediation.
- [`CHANGELOG.md`](./CHANGELOG.md) — Release history and migration milestones.
- [`CLAUDE.md`](./CLAUDE.md) — Local development, Wrangler commands, and environment settings.
- [`AGENTS.md`](./AGENTS.md) — AI agent workflow summary.
- [`MEME_CAPSULE_KNOWLEDGE.md`](./MEME_CAPSULE_KNOWLEDGE.md) — Master product & technical specification, core product FAQs, and multi-codebase architecture.
- [`GEMINI.md`](./GEMINI.md) — Project context for Gemini models.
- [`planning/`](./planning/) — Architecture planning documents, roadmaps, and specifications.
- [`scripts/`](./scripts/) — Setup and utility guide documentation.

## What Is Implemented In This Repository

- **Curation & Categorization Engine (`/curate`, `/categorise`)**:
  - Multi-judge consensus system with token authentication (`cat_users`).
  - Layer 0 editorial keyboard shortcuts (`K` keep, `E` exclude, `D` duplicate, `L` review later).
  - Three-human majority consensus (`POST /api/curate/approve`) with blind independent votes, 2:1/3:0 finalization, and SuperAdmin arbitration for unresolved splits.
  - Permanent Force Remove hotkeys (`Shift+Delete` instant purge, `Shift+X` modal with reason) purging D1 metadata, R2 objects, and logging to `meme_force_removals`.
  - Multi-topic taxonomy tagging, tone labeling, and humour mechanism tagging.
  - Superadmin resolution dashboard for arbitrating conflicting judge votes.
  - Former analytics bookmarks open the curator application.
- **AI Pre-Judge Assisted Loop (`/ai-judge`)**:
  - LLM-assisted batch evaluation of unreviewed memes.
  - Automatic confidence-scored recommendation generation for human approval.
- **Admin Dashboard (`/admin`)**:
  - Cloudflare D1 database management and R2 storage sync.
  - Raw SQL query runner with safe execution guards.
  - Reorganized Collection, Curation, and Operations navigation with responsive keyboard-accessible sidebar controls.
  - Meme Vault and Add Memes workspace with local/backend collection editing and CSV/Excel-style JSON exports.
  - Durable bulk image intake with drag/drop review, stable content IDs, duplicate warnings, server-side image validation, bounded uploads, resumable D1 progress, and retry-only-failed processing.
  - Human Curation, AI Judge Workflow, and Reports / Moderation links to their existing protected workbenches.
  - [Push Notifications](NOTIFICATION_CONTROL_ROOM.md) with manual broadcasts, automation, collection imports, calendar exceptions and dispatch history. The calendar requires migration 048 and the updated Worker.
  - Scheduled Drops panel with reusable message templates and recurring timezone-aware delivery schedules.
  - Permanent JSON/CSV/TXT content-library upload with random message selection, file-level delete controls, and in-use schedule protection. Catalog TXT files may use section headings, numbered entries, and two lines per entry.
- App event dashboards and aggregation are retired in this candidate. The category-review console and privacy operations remain available.
- **Moderation Dashboard (`/reports`)**:
  - [How reports work in Meme Capsule](./REPORTS_QUICK_GUIDE.md) covers reporting in the app, reviewing cases, choosing an action, privacy and troubleshooting.
  - Token-protected review interface for user-reported content.
  - [Destructive review](DATABASE.md#destructive-report-review) checks the selected R2 version and preserves judge evidence. Verify the public base in both Pages and the maintenance Worker.
  - The desk previews catalog media only. **Permanently Remove** and **Blacklist + Remove** purge the meme and retain the reports. **Mark NSFW** keeps the meme and excludes it from default public delivery.
  - **Quarantine** and **Restore** control delivery independently of approval. **History** shows decisions for the report and linked meme. **Storage cleanup** lists incomplete removals and offers guarded retries.
  - **Redaction review** lists closed reports outside the 24-hour retry window with no active hold. Confirm one item at a time. [Review what remains after redaction](DATABASE.md#phase-6-report-privacy-and-monitoring). The desk locks on reload or after 15 idle minutes. Pending age counts follow the current search.
  - Phase 5 includes **Violent or Dangerous Content** in both ingestion and filtering. Update the backend before releasing the Android client. Confirm delivery using the returned report ID and check the duplicate flag.
  - Public submissions use [bounded JSON and idempotent retries](DATABASE.md#phase-3-report-submission). Respect HTTP 429 and the `Retry-After` response header.
  - Start with **Cases by meme** to review pending reports. Filter by reason or status, search by title, meme ID, report number, author or comment, and choose Most devices, Newest first or Oldest first. **Review case** opens the full set of linked reports. **Back to cases** restores the previous filters and page.
  - Review [migrations 035–038 and storage cleanup](DATABASE.md#report-moderation) before rollout.
- **Edge Serverless API (`functions/api/`)**:
  - `GET /api/random-meme` & `GET /api/daily-meme` (dual-source delivery with fallback).
  - `POST /api/events` (telemetry queue flusher).
  - `POST /api/report` (user safety reporting).
  - Legacy Admin analytics URLs return HTTP 410.
  - `POST /api/admin/notifications/send` and `GET /api/admin/notifications/stats` (protected FCM HTTP v1 dispatch and device metrics).

## Admin Dashboard

The root URL presents an internal portal landing page with links to the
`SUPERADMIN` curation workbench (`/curate`), the `ADMIN` operations console
(`/admin`), and the red `REPORTS` moderation desk (`/reports`). The individual
workbench routes retain their existing authentication and behavior.

Open:

```text
http://127.0.0.1:5173/admin
```

The admin dashboard supports:

- `Add Meme to Collection`
- `View Meme Collection`
- `Edit Meme Details`
- `Delete Meme`
- Direct URL input
- Google Drive link input
- Local image/video upload for draft preview
- Exporting the local collection as JSON

Important: the current admin dashboard stores collection drafts in browser `localStorage`. Active local admin memes are used by the public app in the same browser for testing. This is intentionally a zero-cost Phase 1.5 workflow, not the final production storage layer.

For production, `/admin` connects to Cloudflare Pages Functions backed by R2 (file storage) and D1 (meme metadata database) as described in [DATABASE.md](./DATABASE.md).

Backend mode requires this server-side environment variable:

- `ADMIN_API_TOKEN`

D1 and R2 are accessed via native Cloudflare bindings defined in `wrangler.toml` — no additional URL or key variables needed.

Admin backend routes:

- `GET /api/admin/memes` - list all meme records
- `POST /api/admin/memes` - create meme metadata
- `PATCH /api/admin/memes` - update meme metadata, including safe ID edits
- `DELETE /api/admin/memes` - archive a meme by setting `status = archived` and `is_active = 0`
- `POST /api/admin/upload` - upload image/video files to R2
- `POST /api/admin/ingestion/batches` - create or resume an idempotent bulk image batch
- `GET /api/admin/ingestion/batches?id=...` - read durable batch, upload, and AI states
- `POST /api/admin/ingestion/upload` - validate and upload one private intake image
- `POST /api/admin/ingestion/process` - run bounded single active AI Judge (`judge4`) advisory processing for one item
- `POST /api/admin/ingestion/retry` - reset selected failed intake jobs
- `GET/POST /api/curate/failures` - inspect and retry failed AI Judge evaluations per queue or batch
- `POST /api/admin/notifications/send` - dispatch an FCM notification to active devices, a topic, or a single token
- `GET /api/admin/notifications/stats` - return registered-device totals and app/platform breakdowns
- `GET /api/catalog` - return the active curated meme index for client-side shuffled deck delivery
- `GET/POST /api/admin/notifications/messages` - list and create reusable notification messages
- `GET/POST/PATCH /api/admin/notifications/schedules` - manage recurring schedules; GET also returns the latest 50 detailed delivery runs, including saved entry snapshots after Migration 030
- `GET/POST/DELETE /api/admin/notifications/content-files` - list, permanently store, and delete validated JSON/CSV/TXT message libraries. JSON uploads may be a flat array of `{ "title": "...", "body": "..." }` entries, an `{ "entries": [...] }` wrapper, or the sectioned catalog shape with `sections[].entries[]`; UTF-8 BOMs are accepted. Deletes are blocked while a library is attached to any schedule.
- `POST /api/admin/rebalance-random-keys` - authenticated redistribution of active meme random keys.
- `GET/PUT/POST /api/admin/ingestion/drive-config`, `/api/admin/ingestion/drive-bridge`, `/api/admin/ingestion/bot-status`, `/api/admin/ingestion/drive-cron`, `/api/admin/ingestion/drive-dedup`, `/api/admin/ingestion/drive-notifications` - Google Apps Script Drive bridge (`scripts/apps-script/meme-capsule-drive-sync.gs`, WebP-in-`.jpg` normalized, batched `confirm_relocated_batch`), GitHub Actions AI Curator (`.github/workflows/autonomous-curator.yml`, `:00/:30 UTC`), rolling 1,000-meme batch packer, non-overlapping bot locks & live `HH:MM:SS` countdowns, strict duplicate safety checker, and Admin alert inbox (**persisted KV+D1 Pause/Resume controls** keeping paused `check_only=1` pollers at `0` D1 reads; live D1 bots remain paused at rest until resumed in `/admin`).

The admin token is not bundled into the frontend. Type it into the `/admin` backend panel when you want to manage R2/D1 content.

The Scheduled Drops panel filters delivery logs by status and previews the
exact sent title/body plus per-run counts, timestamps, errors, and content
rotation/repeat metadata. Existing runs created before Migration 030 may not
have saved content snapshots.

`GET /api/random-meme` and `GET /api/memes/random` accept an optional
comma-separated `exclude` list (maximum 100 sanitized meme IDs). Both use
indexed `random_key` range sampling with wraparound over active, authoritative
keep rows; the request path does not scan with `COUNT(*)` or `OFFSET`. If the
exclusions exhaust the eligible pool, selection retries without them. Random
responses use explicit JSON content type and
`Cache-Control: no-store, no-cache, must-revalidate`.

Library-backed schedules require only a time, timezone/days, and an uploaded
content file. At delivery time, the notification Worker reads the R2 library
and rotates through every entry exactly once before any entry is reused. Each
delivery run logs selection telemetry (`selected_entry_index`, cycle/position,
repeat marker, and repeat gap), so repetition frequency can be measured from
`notification_delivery_runs`. A fallback message is retained only for the
existing database foreign-key contract.

### Background notification Worker setup

The admin UI stores schedules in D1; it does not run the scheduler, and a Pages
deployment does not deploy the separate Worker. Deploy
`workers/notificationScheduler.ts` with `workers/wrangler.notifications.toml`.
Before deployment, verify the production D1 schema includes migrations 023,
024, 026, and 030: `notification_content_rotation_state`, the rotation fields
on `notification_delivery_runs`, and `selected_title` / `selected_body`.
Check with `PRAGMA table_info(notification_delivery_runs)` and
`PRAGMA table_info(notification_content_rotation_state)` before applying
migrations; do not blindly apply them if the schema is already present.
Configure the `FIREBASE_SERVICE_ACCOUNT` and `NOTIFICATION_WORKER_TOKEN`
Worker secrets. Verify a new run records a selected content snapshot and
advances rotation state before enabling broadcast delivery. The Scheduled
Drops panel displays failed run errors from D1.

Check Worker secrets and redeploy after changing them:

```bash
npx wrangler secret list --config workers/wrangler.notifications.toml
npx wrangler deploy --config workers/wrangler.notifications.toml
```

The Worker retries failed or interrupted occurrences for a short delayed-cron
window, so a transient configuration or FCM outage does not permanently consume
the scheduled occurrence.

## Run Locally

```bash
npm.cmd install
npm.cmd run dev
```

Open the printed localhost URL.

To open the admin dashboard, go to `/admin` on the same local server.

To test with D1 + R2 bindings locally:

```bash
npx wrangler pages dev dist
```

## Build & Verify

```bash
npx tsx scripts/check-state-writers.ts
npm.cmd test
npm.cmd run build
```

*`npm run build` executes `tsc && tsc -p tsconfig.functions.json --noEmit && vite build` (output directory: `dist`).*

## Deploy To Cloudflare Pages

Build command:

```bash
npm.cmd run build
```

Build output directory:

```text
dist
```

Add the admin token in Cloudflare Pages environment settings:

- `ADMIN_API_TOKEN`
- `FIREBASE_SERVICE_ACCOUNT` (Cloudflare Pages secret containing the Firebase service-account JSON)

D1 database and R2 bucket bindings are configured in `wrangler.toml` and applied automatically during deployment.

## Current Storage Reality

Right now there are three storage layers:

1. Static starter memes in `src/data/fallbackMemes.ts`.
2. Admin draft memes in browser `localStorage`.
3. Production memes in Cloudflare R2 (files) + D1 (metadata).

The live app retrieval order is:

1. Active local admin memes, for local testing.
2. Cloudflare D1/R2 API, when deployed and configured.
3. Static fallback starter memes.
