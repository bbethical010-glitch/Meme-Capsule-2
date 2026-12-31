---
project: Meme Capsule — Serverless Edge Backend & Curation Engine
status: production
current_phase: Corpus Restructure v2, Autonomous Multi-Bot Controls & Free-Tier Resource Optimization (v1.2.0 / Migration 034)
architecture: Cloudflare Pages + Functions + D1 (SQLite) + R2 Media CDN + Workers KV
deployed_url: https://meme-capsule-eww.pages.dev
mobile_companion_app: com.meme.capsule (v3.8 / versionCode 29; v3.7 / versionCode 28 on Google Play)
web_companion_platform: https://memecapsule.wtf
updated: 2026-12-31
---

# Project State: Meme Capsule (Serverless Edge Backend & Curation Engine)

## 1. Executive Snapshot

### KV usage · 2026-12-31 · local candidate

[Migration 049](DATABASE.md#kv-budget-rollout) enables D1 revision checks and shared cache budgets. The guarded path removes per-vote KV writes, preserves moderation checks and limits public KV reads to 80,000 and total cache puts to 800 per UTC day. [Measured results and exclusions](CLOUDFLARE_RESOURCE_AUDIT.md#18-kv-budgets) include bot reads and privacy actions. Local Wrangler and SQLite passed. Production access remains unverified.

### Notification redesign · 2026-12-30 · local candidate

[Send now and Automation](NOTIFICATION_CONTROL_ROOM.md) are implemented in the admin dashboard. Migration 048, the scheduler Worker and Pages require coordinated rollout. Local tests passed. Remote D1 inspection returned 7403. No production state or deployment was changed.

### Notification Control Room Legacy Reconciliation & Hardening · 2026-12-25 · local candidate

Implemented [`functions/_shared/notificationMigration.ts`](../functions/_shared/notificationMigration.ts), `action: "reconcile"` in [`functions/api/admin/notifications/control.ts`](../functions/api/admin/notifications/control.ts), and the **Preview & Reconcile Legacy Data** modal in [`src/admin/NotificationRoom.tsx`](../src/admin/NotificationRoom.tsx) to non-destructively migrate R2 `notification_content_files`, legacy `notification_schedules` (disabling quiet-hour/cap conflicts automatically while preserving inactive entries), and `notification_content_rotation_state` (`order_json`/`cursor`/`cycle`) into `043` Control Room tables without auto-enabling sends. Retired `POST /api/admin/send-push` (`410`) and raised `deliver()` `pageSize` to `35` (`<=36` subrequests/tick). Verified via `npm run build` and `notificationControl.test.ts`.

### Production Readiness Checklist Hardening · 2026-12-23 · local candidate

Completed a full backend and internal workbench readiness audit and implemented:
- **CI/CD & Health Readiness**: Added [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (typecheck, Vite build, Vitest/node regression + AI eval suite, tracked-file secret scan, and `npm audit`) and `GET /api/health` ([`functions/api/health.ts`](../functions/api/health.ts)) for uptime probes (`200`/`503`, `Cache-Control: no-store`).
- **Auth & Rate-Limit Hardening**: Secured `GET /api/curate/export` and `GET /api/curate/list` behind session/admin authentication, updated [`CurationStatsModal.tsx`](../src/curate/CurationStatsModal.tsx) to export via authenticated `fetch`, added per-IP memory rate limiting (`429` + `Retry-After`) + input caps on `/api/notifications/register`, `/api/like`, and `/api/contact`, and added baseline security headers in [`public/_headers`](../public/_headers).
- **AI Judge Resilience & Evals**: Added prompt-injection title sanitization (`sanitizeMemeTitleForPrompt`, `buildVisionUserPrompt`) and an `8 MiB` image payload guard (`MAX_VISION_IMAGE_BYTES`) in [`functions/_shared/aiVisionEvaluator.ts`](../functions/_shared/aiVisionEvaluator.ts), plus [`tests/aiJudgeEvals.test.ts`](../tests/aiJudgeEvals.test.ts) and [`tests/smokeAndSecurity.test.ts`](../tests/smokeAndSecurity.test.ts).
- **UI States & Accessibility**: Added [`src/components/RouteStates.tsx`](../src/components/RouteStates.tsx) (`AppErrorBoundary` 500 fallback, `NotFoundPage` 404 route, `RouteLoadingState` `Suspense` fallback) and `:focus-visible` focus rings in [`src/base.css`](../src/base.css).

### `getCorpusSummary()` SQL/Index & Dashboard Fetch Optimization (`Migration 046`) · 2026-12-23 · local candidate

Eliminated the top two D1 row-read spikes in [`functions/_shared/corpus.ts`](../functions/_shared/corpus.ts) (`Consolidated Query C` `ai_ready`/`ai_failed` and `Consolidated Query E` `consensus_breakdown`) by removing redundant `OR m.corpus_status IS NULL` clauses, replacing correlated `ingestion_ai_evaluations` subqueries with a single `LEFT JOIN`, applying unary `+` + non-`DISTINCT` aggregates on `meme_curation`, and adding covering indexes [`046_summary_query_indexes.sql`](../d1/migrations/046_summary_query_indexes.sql) (`idx_memes_corpus_id`, `idx_ingestion_ai_meme_judge_state`). Added isolate single-flight coalescing in [`functions/_shared/corpusCache.ts`](../functions/_shared/corpusCache.ts), removed duplicate `getCorpusSummary()` fetches on Admin Vault loads (`src/admin/AdminApp.tsx`, `src/hooks/useCorpusSummary.ts`), and decoupled SuperAdmin filter/sort/page/search reloads from `/api/curate/super/summary` (`src/curate/super/CurateSuperDashboard.tsx`). Verified locally via `npm run build` and `198/198` Vitest checks across 8 suites.

### Remote App Version Gate (`GET /api/app-config`) · 2026-12-23 · local candidate

Added `GET /api/app-config` ([`functions/api/app-config.ts`](../functions/api/app-config.ts)) and [`functions/_shared/appConfig.ts`](../functions/_shared/appConfig.ts) to serve the Android client's `src/services/appUpdate.ts` contract (`minVersionCode: 31`, `latestVersionCode: 31`, `latestVersionName: "3.9"`, `forceUpdate: false`) with `Cache-Control: no-store, no-cache, must-revalidate` and standard CORS headers (`GET, OPTIONS`). Reads through `ANALYTICS_KV` (`public:app_config:v1`, 300s TTL) backed by D1 `app_config` ([`044_app_config.sql`](../d1/migrations/044_app_config.sql), [`045_app_config_play_sync.sql`](../d1/migrations/045_app_config_play_sync.sql)) with fail-open fallback to code `31`, plus Play Console production-track auto-sync (`POST /api/admin/app-config/sync-play`, [`.github/workflows/play-console-sync.yml`](../.github/workflows/play-console-sync.yml)) enforcing a 24-hour crash-testing stability buffer (`buffer_hours = 24`, auto-cancelled if `halted`) before dispatching a once-per-version FCM notification over existing `notification_tokens`, and the **App Version Gate** panel in `/admin` (`src/admin/AppConfigPanel.tsx`). Verified locally via 8 tests in `tests/appConfig.test.ts` and `npm run build`.

### Release hold · 22 December 2026

The [post-retirement audit](BACKEND_POST_ANALYTICS_AUDIT.md) reproduced shared media deletion, inconsistent force-removal visibility, stale delivery and partial bulk commits. The local build and 354 tests passed twice. Resolve the four blockers and verify historical expiry and staging before deployment.

### Application analytics retirement and Drive fix · 2026-12-22 · local candidate

[Cutover guide](ANALYTICS_RETIREMENT.md) supersedes prior analytics deployment plans. Drive now follows indexed prefix pages and stops on incomplete results. The current build ignores event uploads, retires reporting APIs and removes the LIVE UI. The corrected feed is in the [archive](../archive/analytics/README.md). Preserve shared KV and SuperAdmin deletion. Before release, arrange expiry of existing records and retire the standalone aggregation Worker separately. No remote operation or mobile release is included.

### Backend safety fixes · 2026-12-22 · verified locally, pending staging

The [six audit fixes](BACKEND_P0_P1_P2_PREDEPLOYMENT_AUDIT.md) passed 340 automated checks. Storage cleanup follows a committed, guarded receipt. Historical judge evidence is protected. Android quota reservation, LIVE event-minute replacement and ranking publication are transactional. The [041 and 042 release steps](DATABASE.md#cleanup-and-history-migrations-041-and-042) are mandatory for the follow-up code. Production schema, R2 ownership and account usage remain unverified. See the later carousel and archived feed checks above.

### Backend P2 verified locally (2026-12-22)

The internal analytics dashboard requests visible panels, reuses rollups and stops background polling. Drive shares one pending count. Vault and SuperAdmin reuse filtered totals. [Measurements](CLOUDFLARE_RESOURCE_AUDIT.md#12-backend-p2) show 30,171 initial cold Overview reads versus 752,705 previously in a local replay. All 326 automated tests passed. [Release checks](DATABASE.md#p2-release-checks) remain pending on staging. No additional migration or APK is required for P2.

### Backend P1 verified locally (2026-12-21)

[Migration 040 and release checks](DATABASE.md#migration-040-and-p1-release-checks) cover four retired Android indexes and two new log indexes. Uploads check quotas in groups. Maintenance groups expiry deletes, bounds work and shares archive tallies with bulk resolution. Private votes and drafts refresh curation caches only. The local curation and Drive Worker configurations now include the existing Pages KV binding. [Local results and limitations](CLOUDFLARE_RESOURCE_AUDIT.md#11-backend-p1) include the 90,000-event test. Remote checks, migrations and deployment remain pending.

### Backend P0 changes verified locally (2026-12-21)

The analytics worker uses bounded time-ordered expiry, conditional rollups and guarded legacy totals. The worker and manual recalculation share ranking and global-stat writes. Drive duplicate lookups now batch reads and fail closed if a batch is incomplete. [Migration 039](DATABASE.md#migration-039-and-p0-release-checks) and production checks are pending. [The original capacity comparison](D1-Capacity-Comparison.md) also models changes beyond P0.

### Report fixes verified locally (2026-12-21)

All four [release blockers](REPORTS_PREDEPLOYMENT_AUDIT.md) passed local regression checks. The 287 automated tests include all twelve destructive-action checks. Before deployment verify live D1, the public R2 base in Pages and the maintenance Worker, immutable keys for external uploads, and staging recovery. The [native Android offline and replay smoke test](REPORTS_PREDEPLOYMENT_AUDIT.md#native-offline-recovery) passed on a disposable API 37 emulator. Local scheduled cleanup and recovery also passed. Live checks remain deferred.

### Report privacy and monitoring Phase 6 (2026-12-20, local verification only)

The report desk uses an in-memory token with a 15-minute idle lock, per-response CSP, pending age summaries and [manual redaction](DATABASE.md#phase-6-report-privacy-and-monitoring). Closed reports must be at least 24 hours past creation and last update, with no active hold. The audit history survives redaction. No automatic deletion, new schema or production rollout was performed. Local verification covered 261 backend tests, Chrome with Miniflare and the Android report contract.

### Report delivery Phase 5 (2026-12-20, local verification only)

The Android client distinguishes a local block, pending delivery, a confirmed report, a duplicate and a failed submission. All five client reasons now work with the public handler and the desk filters. Release the backend first. This change uses the existing migrations through 038. Live D1, physical-device delivery and rollout remain unverified.

### Report desk Phase 4 (2026-12-20, local verification only)

The desk opens on pending cases grouped by meme, with a single preview for linked complaints, status totals across pages, search and cursor navigation. The local build, 245 automated tests and Chrome checks against the Cloudflare emulator passed. [Migration 038 and queue behavior](DATABASE.md#phase-4-report-queue) remain unverified in production.

### Report submission Phase 3 (2026-12-19, local verification only)

The public handler validates bounded JSON, normalizes supported client formats, timestamps submissions on receipt, limits bursts and prevents duplicate or excess writes in D1. The [submission contract](DATABASE.md#phase-3-report-submission) includes migration 037. The build and 231 tests passed locally. Production schema and client compatibility remain unverified.

### Report moderation Phase 2 (2026-12-19, local verification only)

The report desk supports quarantine and restore, an append-only history, stale decision checks and a queue for storage retries. The existing hourly worker recovers interrupted removals. The build and 174 automated tests passed, including 45 report tests. Live D1 verification remains blocked by Cloudflare 7403. Neither migration nor service has been deployed as part of this work. See the [rollout sequence](DATABASE.md#report-moderation).

### Report moderation Phase 1 (2026-12-19, local verification only)

The report desk now uses canonical media, keeps linked reports after purges, writes typed bans and refreshes NSFW-sensitive delivery caches. A 202 with `cleanup_pending` requires storage verification. See [the moderation contract](DATABASE.md#report-moderation). Migration 035 is in the repository. Neither a live D1 schema check nor deployment was completed.

This repository serves as the **Serverless Edge Backend, Multi-Judge Curation Engine, Moderation Hub, and Administration Portal** for the Meme Capsule ecosystem. It is deployed on Cloudflare Pages at `https://meme-capsule-eww.pages.dev`.

### Latest Implementation (`2026-12-17` — Archive 4-Judge Visibility, Consensus Overview, Hold-to-Resolve & >7d 2:0 Keep Settlement):
- **Archive Human-Vote Visibility & AI Separation (`functions/api/curate/super/memes.ts`, `CuratorComparisonTable.tsx`, `CuratorResolveModal.tsx`)**:
  - Separated Human Judges 1–3 cleanly from AI Judge (`judge4` / `ai-judge`) in `/api/curate/super/memes` so `judges[]` / `human_votes_count` reflect genuine `0..3` human ballots (fixing false `"1/3 Human Votes"` when only AI Judge reviewed a meme) and populated `ai_judge` from `meme_curation` + `ingestion_ai_evaluations`.
  - Updated `CuratorComparisonTable.tsx` to render explicit 4-slot decision cards (`Judge One`, `Judge Two`, `Judge Three` with `PENDING` indicator when unreviewed, plus separate dashed `AI JUDGE` advisory card) and prioritized human-voted memes upfront (`human_vote_count DESC`) when viewing `Archive`.
- **Consensus Breakdown, Hold-to-Confirm Bulk Keep & >7d Maintenance (`corpus.ts`, `bulk-resolve.ts`, `HoldToConfirmButton.tsx`, `CurateSuperDashboard.tsx`, `AdminApp.tsx`, `workers/curationMaintenance.ts`)**:
  - Added cached `consensus_breakdown` (`2:0 Keep Ready`, `2:0 Excl Lead`, `2:0 Dup Lead`, `1:1 Split`, `1/3 Votes`, `0/3 AI-Only`, `Has Human Votes`, `3/3 Backlog`, and `>7d` stale Keep count) inside `getCorpusSummary()` (`corpus:epoch:v1` KV cache).
  - Added clickable Consensus Overview filter bar + `HoldToConfirmButton` (`1.4s` hold or `Shift+B` hold with early-release cancel & `STOP` support) in `CurateSuperDashboard.tsx`, plus a read-only Archive Voting Status strip in `/admin` (`AdminApp.tsx`) with direct link to `/curate`.
  - Extended `applyConsensus(..., { allowTwoZeroKeep })` and `bulk-resolve.ts` (`mode='majority_keep'` in chunks of `<=50`) to settle mathematically decided `2:0 Keep` (`-> active`) and `3/3` backlogs while keeping `0:2 Exclude` (`3:0` Purge vs `2:1` Soft Exclude) and `1:1` Splits waiting for Judge 3; updated `workers/curationMaintenance.ts` Step 2b to auto-settle `>=7 day` old `2:0 Keep` leads safely.
- **Earlier Same-Day Consensus Hardening (`5d03f1b`)**:
  - Audited live D1 (`applyConsensus` active), fixed `isDesignatedHumanVote()` / `cat_users.username` alignment across `super/memes.ts`, `bulk-resolve.ts`, `curationMaintenance.ts`, duplicate-target split arbitration, `super/resolve.ts` metadata & `edit_vote` across `conflict`/`excluded`, auth hardening on `/curate/save` & `/approve`, and `runLegacyDataMigration()` (`23` legacy `meme_curation_final` contradictions).

### Earlier Implementation (`2026-12-15` — Migration `034` & Cloudflare Free-Tier Optimization Rollout `OPT-01..OPT-09`):
- **Migration `034_optimization_indexes.sql` & Zero-Data-Loss Rollout (`docs/CLOUDFLARE_RESOURCE_AUDIT.md` v1.2.0)**:
  - Applied 5 additive covering/partial indexes live via `/api/admin/sql` (`idx_memes_storage_path`, `idx_memes_is_nsfw`, `idx_memes_delivery_random`, `idx_curation_user_status_meme`, `idx_curation_meme_user_status`), maintaining 100% live data parity (`3,201` memes: `780` active, `1,495` archive, `926` draft; all judge votes, `573` historical `judge5` rows, and `22` `meme_force_removals` rows intact; `drive_collector` & `ai_curator` paused at rest).
  - **Analytics KV & Polling (`OPT-01`, `OPT-05`)**: Added isolate-memory rate limiting (`functions/_shared/rateLimitMemory.ts`), replaced per-request `ANALYTICS_KV` writes/lists/deletes with O(1) `analytics:epoch` versioning, raised live KV TTL (`3s -> 15s`), derived live health counts from D1 `android_live_minute`, skipped idle aggregator busts, and slowed passive `AnalyticsPreviewPage` polling (`10s ?fresh=1` -> `30s` cached).
  - **Corpus Cache, Consolidated Queries & Admin Vault (`OPT-02`, `OPT-03`)**: Added O(1) `corpus:epoch:v1` read-through KV caching (`functions/_shared/corpusCache.ts`) on `getCorpusSummary()`, `/api/admin/corpus/summary`, `/api/curate/super/summary`, `/api/curate/stats`, and `/api/curate/batches` (invalidated atomically on every vote/intake/purge/sync); consolidated `getCorpusSummary()` (`52ms` warm KV vs `1,547ms` cold); switched `AdminApp.tsx` passive pagination to `?stats=0`.
  - **Incremental `sync-r2` & Zero-Redundant-GET Intake (`OPT-06`, `OPT-07`)**: Replaced non-dry-run `sync-r2.ts` full-table path loads with indexed `WHERE storage_path IN (...)` lookups (`2` rows read for missing keys); extracted `verifyMediaBytes()` in `functions/_shared/intake.ts` (`preverifiedBytes` internal fast-path eliminating R2 `GET` after R2 `PUT` in `drive-bridge.ts` & `gdrivePipeline.ts`); upgraded `scripts/apps-script/meme-capsule-drive-sync.gs` to Drive REST v3 (`md5Checksum`) with `DriveApp` fallback.
  - **Public Delivery & Notification Cron Optimization (`OPT-04`, `OPT-08`, `OPT-09`)**: Eliminated `TEMP B-TREE` sort in `getRandomMeme()` using `m.is_nsfw = 0` (`idx_memes_delivery_random`: `2` rows, `0.80ms`), added KV cache + weak-safe `ETag`/`304` on `/api/catalog` (`62ms`), KV-cached `getDailyMeme()` (`82ms` warm), staged `notificationScheduler.ts` on `*/5 * * * *` with `-4..0` catch-up window + KV `notif:schedules:v1` cache, and commented out redundant `wrangler.drive.toml` cron.

### Earlier Synchronization & Collaborator Updates (`2026-12-11` — PR #24 / #65 D1 Read Budget Optimization):
- **Analytics D1 Read Reduction (`a72d600`, `functions/api/analytics/live/*`, `AnalyticsPreviewPage.tsx`, `workers/analyticsAggregator.ts`)**:
  - Updated live analytics readers (`/api/analytics/live/health`, `/insights`, `/rebuild`, `/summary`) to query `received_at` directly on `idx_android_events_received_at` instead of non-indexable `COALESCE(received_at, timestamp_utc)` scans, and routed `/api/analytics/live/summary` today totals through `android_live_minute` / `android_live_presence` rollups.
  - Raised `ANALYTICS_KV` TTL for Android summary readers (`ANDROID_ANALYTICS_TTL`) from `60s` to `300s` (`functions/_shared/analyticsCache.ts`) and ensured `AnalyticsPreviewPage` auto-refresh respects KV cache (bypassing cache only on explicit manual refresh).
  - Updated `workers/analyticsAggregator.ts` to filter `android_analytics_daily_summary` cleanly with `received_at >= date('now', '-1 day')`, dropped a stray unused `.bind()`, and gated the legacy `meme_events` full-scan pass (skipped when `MAX(id)` is unchanged within 6 hours unless triggered manually or reset).

### Latest Implementation (`2026-12-13` — Cloudflare Resource Audit, Persisted Bot Controls, MIME Fix & Rolling Batch Ledger):
- **Cloudflare Free-Tier Audit & Optimization Backlog (`docs/CLOUDFLARE_RESOURCE_AUDIT.md`, `docs/OPTIMIZATION_PROPOSALS.md`)**:
  - Measured live D1 metrics (`2,676` active+archive+draft memes, `17.86 MB` DB size), full per-workflow row read/write counts, and documented `9` non-destructive optimization proposals (`OPT-01`..`OPT-09`) strictly **awaiting owner review & approval** before altering any caching or query trade-offs.
- **True Persisted Pause / Resume (`functions/_shared/driveConfig.ts`, `bot-status.ts`, `drive-bridge.ts`, `drive-cron.ts`, `workers/driveAutomationWorker.ts`, `DriveAutomationPanel.tsx`)**:
  - Removed the compile-time `AUTOMATIONS_GLOBALLY_PAUSED = true` lockout (`4cc3389`) that blocked Admin UI `▶ Resume` buttons (`HTTP 423`) and hid real telemetry behind fake zeros.
  - Replaced it with D1 `bot_schedules.enabled` + Workers KV (`ANALYTICS_KV` key `automation:pause_state_v1`) fast-path caching: paused external checks (`?check_only=1`, Apps Script preflight, GitHub Actions `.github/workflows/autonomous-curator.yml`, `drive-cron`) exit with `0` D1 reads while full Admin Console requests still display accurate `run_count`, rolling batch capacity, and `drafts_awaiting_ai`. Both `drive_collector` and `ai_curator` remain **PAUSED (`enabled = 0`) in live D1 by default** until clicked **`▶ Resume`** / **`▶ Resume All Bots`** in Admin Control. Emergency env flag `AUTOMATIONS_PAUSED = "true"` remains supported.
- **Strict Bot Schedule Separation & Accurate Countdowns (`computeNextRunAtIso`, `.github/workflows/autonomous-curator.yml`, `scripts/apps-script/meme-capsule-drive-sync.gs`)**:
  - Aligned `github_actions` (`ai_curator`) countdowns to real `:00/:30 UTC` cron ticks (plus `>= 100` Draft threshold wake-up when Bot 2 is armed), and decoupled `runAutonomousDrivePulse(trigger="cron")` / `driveAutomationWorker` (`mode="ingest_only"`) so Drive Collector never silently steals AI Judge work.
  - Added mid-loop pause checks inside `gdrivePipeline.ts` and `aiVisionEvaluator.ts`.
- **Apps Script Throughput, WebP-in-`.jpg` Normalization & Batch Ledger Clarity (`drive-bridge.ts`, `gdrivePipeline.ts`, `functions/_shared/ingestion.ts`, `batches.ts`, `BatchHistoryDrawer.tsx`, `BatchInfoModal.tsx`)**:
  - Normalized R2 storage extensions to match sniffed magic bytes (`MIME_BY_EXT[sniffedMime]`, fixing `.webp`-in-`.jpg` `mime_mismatch` false rejections while keeping original filenames), eliminated per-upload `refreshBatchStatus` D1 scans (~`796+` wasted rows/upload), raised safe Apps Script throughput (`MAX_PRECHECK_PER_RUN = 80`, `MAX_UPLOADS_PER_RUN = 35`), and batched relocation confirmations into `confirm_relocated_batch`.
  - Updated `buildBatchPresentation()` + Batch Ledger UI so rolling Drive batches (`746 / 1,000` slots used = `694 live + 52 curated-purged`, ignoring historical pre-intake `mime_mismatch` rows) show clear `OPEN` status, source badges (`Google Drive Bot`, `Wrangler / R2 Sync`, `Admin Portal Upload`), readable names, and creation/update timestamps.

### Latest Implementation (Apps Script + GitHub Actions Autonomy, Rolling 1,000-Meme Batches & Live Bot Countdowns):
1. **Database Schema & Free-Tier Index Optimization (`d1/migrations/033_bot_schedules_and_rolling_batches.sql`, `functions/_shared/rollingBatch.ts`)**:
   - Added `batch_kind`, `max_items` (`1000`), and `batch_sealed` to `ingestion_batches`, plus `bot_schedules` for per-bot lease locking (`drive_collector`, `ai_curator`) and live next-run countdown timestamps.
   - Added read-reduction indexes (`idx_memes_source_link`, `idx_memes_corpus_draft_queue`, `idx_ingestion_jobs_orig_filename`, `idx_ingestion_jobs_meme_id`, `idx_meme_purge_log_content_hash`, `idx_ingestion_ai_eval_judge_state`) and `WeakSet<D1Database>` DDL guards across `driveConfig.ts` and `system-logs.ts`.
   - `claimRollingBatchSlot()` atomically assigns validated uploads into the oldest open `rolling_drive` batch up to `1,000` memes across any span of hours/days, spilling `#1,001` cleanly into Batch #Next (with optional Admin **Seal Early**).
2. **Zero-GCP Apps Script Bridge & GitHub Actions AI Curator (`drive-bridge.ts`, `bot-status.ts`, `scripts/apps-script/meme-capsule-drive-sync.gs`, `.github/workflows/autonomous-curator.yml`)**:
   - Implemented `POST /api/admin/ingestion/drive-bridge` (`precheck` via targeted indexed lookup reading ~15–60 rows instead of full-table scans, `upload_one` with magic-byte/SHA-256/`meme_purge_log` validation before claiming R2/batch slots, `confirm_relocated`, and `report_error`).
   - Implemented `GET / POST /api/admin/ingestion/bot-status` enforcing strictly non-overlapping bot leases (`409 busy` guard) and tracking `server_now_utc` + `next_run_at`.
   - Optimized `aiVisionEvaluator.ts` to cache decrypted Judge 4 presets once per pulse, skip redundant `COUNT(*)` scans when drained, and batch post-AI D1 writes cleanly while still halting strictly at `corpus_status = 'archive'` for Human Judges.
3. **Live Per-Bot Countdowns & Deferred Backlog (`src/admin/DriveAutomationPanel.tsx`, `docs/FUTURE_ENHANCEMENTS_AND_SCALING_BACKLOG.md`)**:
   - Added live `1s` local countdown timers (`MM:SS` / `HH:MM:SS`) synced to `server_now_utc` (zero per-second API polling), Active Rolling Batch slot meter (`X / 1,000`), Apps Script + GitHub quick setup checklist, and threshold configuration (`100` Drafts).
   - Captured future capacity & feature ideas in dedicated [FUTURE_ENHANCEMENTS_AND_SCALING_BACKLOG.md](./FUTURE_ENHANCEMENTS_AND_SCALING_BACKLOG.md).

### Earlier Implementation (Multi-Folder Drive Control, Duplicate Safety Checker & Clear 403 Diagnostics):
1. **Multi-Folder Source Configuration & Migration 032 (`d1/migrations/032_drive_multi_folder_and_dedup.sql`, `functions/_shared/driveConfig.ts`)**:
   - Extended `drive_ingestion_config` (`extra_folder_ids`, `scan_subfolders`) and `drive_file_ledger` (`match_confidence`, `match_reason`, `matched_meme_id`) cleanly on live D1.
   - Added `parseMemeFilename()` to preserve underscore shortcodes and carousel slide suffixes (`_1`, `_2`, ...) separately from inherently ambiguous timestamp-only filenames.
2. **Strict Duplicate Checker & API Diagnostics (`functions/_shared/driveDedup.ts`, `functions/_shared/gdrivePipeline.ts`, `functions/api/admin/ingestion/drive-dedup.ts`)**:
   - Added `formatDriveApiError()` so HTTP 403 responses caused by a disabled Google Cloud Drive API (`SERVICE_DISABLED`) surface the direct Cloud Console Enable link instead of misleading sharing errors.
   - Added `POST /api/admin/ingestion/drive-dedup` supporting `offline_reference_check` (`.txt` list vs D1 with zero Drive calls), `dry_run` preview, bounded `hash_check_uncertain`, and safe `move_confirmed` (relocates only strictly verified already-uploaded items into `already_uploaded` / configured archive subfolder without touching existing `memes` rows or uncertain items).
3. **Simplified Admin Control Panel (`src/admin/DriveAutomationPanel.tsx`)**:
   - Decluttered UI into plain-English Steps (Folders & Access, Everyday Import/Review actions, collapsible Duplicate Safety Checker, and collapsible Advanced Options drawer).

### Earlier Implementation (Autonomous Multi-Bot Google Drive → Archive Pipeline):
1. **Database Schema & Hybrid Shield (`d1/migrations/031_gdrive_autonomy_and_notifications.sql`, `functions/_shared/driveConfig.ts`, `functions/_shared/intake.ts`)**:
   - Added `drive_ingestion_config`, `drive_file_ledger`, and `admin_notifications` D1 tables with defensive runtime auto-initialization (`ensureDriveAutomationTables`) for Zero Schema Drift.
   - Added URL/ID extraction (`extractDriveFolderId`), false-positive-safe structured shortcode extraction (`extractStructuredShortcode`), optional encrypted custom Google Drive Service Account storage in D1 (`AES-256-GCM`), and extended `intakeMeme()` with `source: "google_drive"`, `initialJobState: "queued"`, and `rejectPreviouslyPurged` checks.
2. **Modular 6-Bot Conveyor & AI Failover (`functions/_shared/gdrivePipeline.ts`, `functions/_shared/aiVisionEvaluator.ts`)**:
   - `driveWatcherBot`, `dedupSecurityBot`, `storageBatchPackerBot`, `driveRelocatorBot`, `autoAiReviewerBot`, and `watchdogNotifierBot` run in bounded Cloudflare Free-Tier micro-pulses (`maxFiles = 4`, `maxAi = 2`) with lease locking and starvation prevention.
   - Files move to `_Uploaded_Memes` **only after** R2 write and D1 Draft creation succeed; duplicates and previously purged files move to `_Duplicates_Skipped` (configurable) with temp R2 cleanup.
   - Bot 5 evaluates verified Drafts using Judge 4's `cat_judge_ai_presets` with automatic multi-model failover, promotes passing items cleanly into `archive` via `transitionMeme()`, and stops strictly before human judging.
3. **Standalone Cron Worker, API Endpoints & Live Admin UI**:
   - Added `/api/admin/ingestion/drive-config`, `/api/admin/ingestion/drive-notifications`, upgraded `/api/admin/ingestion/drive-cron`, and standalone cron Worker (`workers/driveAutomationWorker.ts`, `workers/wrangler.drive.toml`).
   - Added `DriveAutomationPanel` in Admin **Add Memes** (zero-Wrangler Folder ID config, Service Account email copy, live folder connection test, one-click auto-loop runner, and per-bot step feed) plus live unread alerts & notifications inbox in **Notifications & Logs** (`AutomationLogsTab.tsx`, `AdminApp.tsx`).

### Recent Critical Fixes (Curation Counter, Queue & Failures Synchronization):
1. **Unified Counter Alignment (`getCorpusSummary`, `/api/curate/next`, `/api/curate/batches`)**:
   - Fixed the AI Judge Draft Queue counter (`1309 / 1590`) to stop mixing lifetime historical `archive`/`active` evaluations into the queue denominator; the header now shows **`{remaining} AWAITING AI`** plus a clickable **`{failed} FAILURES`** badge and modal (`GET/POST /api/curate/failures`), while **Batches Queue** (`ai_remaining`, `ai_failed`) sums 1:1 with the active Draft Queue (`281 awaiting AI · 13 failed`).
   - Added `draft_breakdown` (`ready`, `failed`, `force_removed`) and `archive_breakdown` (`ready`, `force_removed`) to `getCorpusSummary()` and `CorpusCategoryCards.tsx` while keeping `draft + archive + active + conflict + excluded = total` intact (`integrity.ok === true`).
   - Aligned Human Judge `queue_left` and `/api/curate/next` (`remaining`, `pool_total`, `reviewed` within live `archive`) so Human Judges 1/2/3 match Admin Dashboard 1:1, and removed the legacy `m.curation_status IS NULL` filter so unfinalized 2-vote archive memes are reachable.
2. **Eliminated False `"MEME ALREADY CURATED"` Queue Locks & Repeat Loops**:
   - Prevented historical Sept 2026 `meme_curation` rows for `user-judge4` on `draft` memes from locking AI Judge behind `"MEME ALREADY CURATED"` (returning `curation: null` on AI queues while preserving historical hints in `ai_judgements.judge4` without deleting D1 data).
   - Added tie-safe keyset cursoring `(m.uploaded_at, m.id)` + `exclude_ids` filtering in `/api/curate/next` and `pendingApprovalIdsRef` in `CurateApp.tsx` so async votes and buffered prefetch never wrap back onto just-curated memes.
   - Wired browser AI loop errors (`useAiJudgeLoop.ts`) through `POST /api/curate/advisory-save` (`status: 'failed'`) so AI failures persist on `ingestion_ai_evaluations` and can be inspected and retried individually or in bulk from `/api/curate/failures`.
3. **Removed API Encryption Password Lock from AI Judge Console**:
   - Removed the API encryption password prompt (`API ENCRYPTION PASSWORD REQUIRED`), `ENCRYPTED (PROTECTED)` lock/masking UI, and password checks in `AiJudgeConsole.tsx`, `CurateAccountModal.tsx`, `/api/curate/ai-presets`, and `/api/curate/account` while preserving all existing D1 presets, stored API keys, and schema columns intact.

### Earlier Critical Fixes (Corpus Restructure v2 Stabilization):
1. **Machine 7: The Recycling Furnace — Ghost Row Purge & R2 Physical Reconciliation**:
   - **Root Cause of D1 (5,503) vs R2 (2.65k) Discrepancy**: Live audits revealed 939 `intake-%` rows and ~1,900 legacy draft rows in D1 whose corresponding media files in R2 return HTTP 404 (files were never retained or were removed during earlier cleanup batches).
   - **Thumbnail Sluggishness & Connection Pool Freezing**: Attempting to load 40+ non-existent images on page load saturated browser connection queues (6 concurrent TCP connections per origin), delaying valid active meme image loading.
   - **Machine 7 Implementation**: Added `reconcileR2Corpus` and `purgeGhostMemes` in `functions/_shared/corpus.ts` and created `POST /api/admin/corpus/reconcile-r2`. Machine 7 paginates the entire R2 bucket (`MEMES_BUCKET.list({ limit: 1000 })`), builds a physical existence set, identifies ghost rows, cascades deletions across all 12 child tables (`DEPENDENT_CHILD_TABLES`), removes them from `memes`, and logs every deletion to `meme_purge_log` with reason `ghost_row_missing_r2`.
   - **Frontend Action & Performance Optimizations**:
     - Added `[🔥 PURGE GHOST ROWS]` action button in both Admin Meme Vault and SuperAdmin Command Center.
     - Added `loading="lazy"` and `decoding="async"` to image tags in `AdminApp.tsx` and `CuratorComparisonTable.tsx`.
     - Added `onError` fallback handlers to gracefully swap broken images for a clean "Missing Media" indicator without layout shifts or connection stalls.
     - Fixed `corpus_status` badge display in `AdminApp.tsx` (previously displaying legacy `m.status` which caused cards in `DRAFT` to show `ARCHIVED` or `ACTIVE` badges).
2. **Root Cause Resolution for Blank Blocks (`—`) Across Dashboards**:
   - Diagnosed presumptive querying on `corpus_status`: When edge code was deployed before migration 029 was executed on the remote production D1, endpoints threw `no such column: corpus_status` and returned HTTP 500.
   - Built dynamic schema-resilient detection (`hasCorpusStatusColumn`) with fallback to legacy `status` / `is_active` / `curation_status` fields, ensuring zero dashboard blanking even before remote D1 migration runs.
   - Fixed Admin API token authentication in `/api/admin/corpus/summary` to support both `Bearer` and `X-Admin-Token` via `requireAdmin`.
   - Resolved token key naming discrepancy: `useCorpusSummary.ts` and `curateSuperApi.ts` now simultaneously check `meme-capsule:admin-api-token`, `curator_token`, and `admin_token` across browser sessions.
   - Wired `refreshCorpusSummary()` trigger into `loadBackend` and `saveToken` in `AdminApp.tsx`.
3. **Resolution of 5–10+ Minute SuperAdmin Loading Hang / Timeout**:
   - Identified unindexed Cartesian product: `LEFT JOIN ingestion_jobs ij` across 5,503 rows with no index on `ij.meme_id` and subquery scans on `NOT IN (SELECT meme_id FROM meme_force_removals)`.
   - Removed obsolete `ingestion_jobs` join and replaced `NOT IN` with high-performance `NOT EXISTS`.
   - Replaced quadratic judge queue count (`NOT IN`) with relational anti-joins (`LEFT JOIN ... WHERE c.id IS NULL`), reducing query latency from minutes to <15ms.
   - Replaced fragile `Promise.all` with `Promise.allSettled` in `CurateSuperDashboard` to guarantee that summary cards and table listings render independently and never block each other.
4. **Draft Action Controls & Legacy Corpus Classification (Plan Steps 4, 6, 10, 11)**:
   - Added `POST /api/admin/intake/verify` to verify physical R2 objects (MIME sniff, SHA-256, duplicate check).
   - Added `POST /api/admin/intake/run-ai` to manually execute AI Judge 4 advisory evaluations and promote verified drafts to `archive` via `transitionMeme`.
   - Added `POST /api/admin/corpus/migrate-legacy` and `runLegacyDataMigration` in `functions/_shared/corpus.ts` to classify legacy default 'draft' memes into their true states (active, archive, conflict, excluded, draft).
   - Added interactive `[⚡ RUN AI JUDGE]`, `[🔍 VERIFY INTAKE]`, and `[🚀 CLASSIFY LEGACY CORPUS]` buttons in both the Admin Meme Vault and the SuperAdmin Command Center when filtering by `DRAFT`.
   - Documented the entire industrial conveyor belt architecture and step-by-step migration guide in `docs/WALKTHROUGH_ARCHITECTURE_AND_CONVEYOR_BELT.md`.

The legacy prototype landing UI (`src/App.tsx`, `src/styles.css`) has been permanently discontinued and removed. The default root `/` and hash routes serve the internal Neo-Brutalist tool suites (`/curate`, `/admin`, `/reports`, `/ai-judge`, `/categorise`). The public consumer mobile application is maintained in a companion Android repository (`com.meme.capsule`), and the promotional web platform is at `https://memecapsule.wtf`.

### Engineering Leadership & Division
- **Anmol Verma** (`editorav010-dev`): **Lead Backend Developer** — Full backend engineering, serverless Cloudflare architecture, core algorithms, database migrations, security, curation systems, and all internal backend workbenches.
- **Pratham Pandey** (`bbethical010-glitch`): **Lead Frontend Developer & Original Ideator** — Founding concept, frontend landing pages, Android APK development (`com.meme.capsule`), app theme, typography, UI/UX, Java Android bridge, and client integrations.
- **Faraz Ahmed**: **Social Media & Marketing Lead** — Social media handles management, content planning, niche analysis, scripting, and marketing campaigns.

**Official App Contact:** `support@memecapsule.wtf` (with legacy fallback `memecapsule.app@gmail.com`)  
**Official Social Media:**  
- Instagram: https://www.instagram.com/capsule.meme/  
- X: https://x.com/memecapsule_  
- Threads: https://www.threads.com/@capsule.meme

---

## 2. Implemented Architecture & Current Features

### A. Edge Serverless API (`functions/api/`)
- **Public Meme Delivery**:
  - `GET /api/random-meme`: Dual-source meme delivery with fallback (`fallbackMemes.ts`).
  - `GET /api/daily-meme`: Scheduled 24-hour deterministic daily drop.
  - `POST /api/like`: Edge real-time global like counters synchronized with Cloudflare D1.
  - `GET /api/likes`: Batch likes retrieval for pre-liked client state caching.
  - `POST /api/report`: User safety reporting endpoint.
  - `POST /api/contact`: Public and advertiser inquiry endpoint with Cloudflare Pages Functions.
  - `POST /api/events`: Batched client telemetry event ingestion.
  - `POST /api/notifications/register`: Android app device-token registration for Firebase push delivery using D1 persistence.
  - `POST /api/admin/notifications/send`: Admin-only Firebase Cloud Messaging dispatch to all active devices, a topic, or one test token.
  - `GET /api/admin/notifications/stats`: Protected active-device and app-version/platform breakdown.
  - `GET/POST /api/admin/notifications/messages`: Admin-managed reusable notification message templates.
  - `GET/POST /api/admin/notifications/schedules`: Admin-managed timezone-aware recurring schedules and delivery history.
  - `GET/POST/DELETE /api/admin/notifications/content-files`: Admin upload/list/delete endpoints for persistent random notification content libraries with schedule-link safety checks.
  - `POST /api/analytics/events`: Authenticated, consented Android event ingestion with event-id deduplication.
  - `GET /api/analytics/overview`, `GET /api/analytics/trends`: Curator-session-protected live Android KPI reads.
  - `GET /api/analytics/retention`, `/funnel`, `/content`, `/audience`, `/ai-insights`: Aggregate dashboard analytics for the remaining live tabs.
  - Analytics dashboard surfaces use live API responses only; loading, empty, and unsupported-metric states are explicit and never replaced with mock values.
  - Phase 6 performance controls: migration 020 adds bounded daily Android summaries; the analytics worker refreshes them and invalidates one-minute KV caches for aggregate dashboard reads.
  - Phase 7 verification: `npm run test:analytics` covers ingestion contract and privacy rejection paths; staging execution is documented in `docs/ANALYTICS_STAGING_VERIFICATION.md`.
- **Admin Collection & Database APIs (`functions/api/admin/`)**:
  - `/api/admin/memes`: Prepared-statement D1 CRUD for meme metadata.
  - `/api/admin/upload`: Multi-part media upload streaming directly to Cloudflare R2 bucket.
  - `/api/admin/ingestion/batches`, `/upload`, `/process`, and `/retry`: token-protected durable image-batch intake with resumable upload and advisory AI state.
  - `/api/admin/sync-r2`: Two-way reconciliation scanning R2 bucket objects into D1 rows.
  - `/api/admin/sql`: Token-protected raw SQL console execution engine with safety guards.
  - `/api/admin/memes/hard-delete`: Destructive cleanup endpoint for removing invalid records.
  - `/api/admin/analytics/*`: Retained legacy ranking, trend, overview, and reset endpoints; the former Admin Analytics React tab was retired in Phase 3.
- **Curation & Consensus APIs (`functions/api/curate/`)**:
  - `/api/curate/list`, `/api/curate/next`, `/api/curate/save`, `/api/curate/stats`: Multi-judge voting operations.
  - `/api/curate/approve`: Atomic single-judge adoption and authoritative finalization (writes to `meme_curation_final` and `memes`).
  - `/api/curate/force-remove`: Destructive cleanup endpoint permanently purging non-memes from R2 and D1.
  - `/api/curate/account`: Self-service judge credential management.
  - `/api/curate/ai-presets`: Judge-isolated vision model configurations.
  - `/api/curate/super/*`: SuperAdmin conflict resolution, bulk resolution, and summary stats.
- **Categorization & Force Removal APIs (`functions/api/cat/`)**:
  - `/api/cat/decide`, `/api/cat/next`, `/api/cat/login`, `/api/cat/logout`, `/api/cat/me`: Taxonomy tagging operations.
  - `/api/cat/force-remove`: Irreversible purge deactivating D1, logging `meme_force_removals` audit row, and physically deleting media from R2 bucket. See [FORCE_REMOVE_FEATURE.md](file:///c:/Users/avspn/Desktop/projects/meme%20application/docs/FORCE_REMOVE_FEATURE.md).
  - `/api/cat/admin/force-removals`: Superadmin audit viewer for inspecting all force-removed media, judge attribution, and R2 deletion status.
- **AI Pre-Curator APIs (`functions/api/ai-judge/`)**:
  - `/api/ai-judge/classify`, `/api/ai-judge/run/start`, `/api/ai-judge/run/stop`, `/api/ai-judge/run/progress`: Autonomous multimodal evaluation loop.

### B. Cloudflare D1 Database & Migrations (`d1/migrations/`)
The database `meme-capsule-db` (SQLite at the edge) operates under additive migrations through `034` (`d1/migrations/000_complete_setup.sql` through `034_optimization_indexes.sql`):
1. `000_complete_setup.sql`: Core schema initialization.
2. `002_analytics.sql`: Event tracking, interactions, and ranking tables.
3. `003_categorisation.sql`: Multi-judge accounts and editorial taxonomy.
4. `004_ai_judge.sql`: AI judge operator tables and evaluation logs.
5. `004_curation.sql`: Multi-judge consensus tracking tables.
6. `005_curation_final.sql`: SuperAdmin authoritative resolution tables.
7. `006_judge_ai_presets.sql`: Private AI vision presets per judge.
8. `007_add_judge4_judge5.sql`: Expansion of judge accounts for majority consensus.
9. `008_optimize_curation_indexes.sql`: High-performance composite indexes.
10. `009_add_api_password_to_users.sql`: SHA-256 hashed API passwords for judge sessions.
11. `010_enforce_superadmin_active_and_cleanup_judges.sql`: Session cleanup and active role enforcement.
12. `011_force_removals.sql`: Audit table `meme_force_removals` and indexes for irreversible media purges.
13. `011_reconcile_active_and_curation_sync.sql`: Synchronization of active counts between Admin and Curation portals.
14. `012_add_curation_status_to_memes.sql`: 3-tier partitioning architecture introducing `curation_status` (`active`, `excluded`, `backlog`).
15. `013_add_nsfw_flag.sql`, `014_add_resolved_curation_fields.sql`, `015_android_analytics_events.sql`, `016_android_analytics_schema_version.sql`, `017_android_analytics_query_indexes.sql`, and `018_android_analytics_deletion_audit.sql`: NSFW metadata, resolved curation fields, isolated consented Android telemetry, versioned analytics payloads, KPI indexes, and deletion auditing.
16. `021_create_device_tokens.sql` and `022_rename_device_tokens_to_notification_tokens.sql`: FCM device registration storage and the canonical `notification_tokens` table name.
17. `023_scheduled_notifications.sql`: Reusable notification messages, recurring schedules, and idempotent delivery-run audit records.
18. `024_notification_content_files.sql`: Persistent R2-backed JSON/CSV content libraries attachable to schedules.
19. `025_durable_meme_ingestion.sql`: Idempotent bulk image batches, upload/retry leases, independent AI advisory evaluation state, and the human-ready gate.
20. `026_notification_content_rotation.sql` & `026_system_event_logs.sql`: Notification R2 library cycle rotation state and centralized admin automation/event telemetry logs (`system_event_logs`).
21. `027_retire_judge5_rename_ai_judge.sql`: Permanently retires `user-judge5`, renames `user-judge4` to `ai-judge` (`AI Judge`), and auto-promotes completed single-AI drafts.
22. `028_assign_legacy_batches.sql`: Assigns legacy pre-ingestion memes into synthetic reviewable batches (`Legacy Batch 1`–`5`, max 1,000 each) without altering decisions.
23. `029_corpus_restructure.sql`: Enforces the 5-state mutually exclusive corpus (`corpus_status`: `draft`, `archive`, `active`, `conflict`, `excluded`), `content_hash`, 7-day exclusion purge fields, `meme_state_log`, `meme_purge_log`, `corpus_maintenance_runs`, and `curation_legacy_later_votes`.
24. `030_notification_delivery_content_snapshots.sql`: Snapshots exact `selected_title` and `selected_body` onto `notification_delivery_runs`.
25. `031_gdrive_autonomy_and_notifications.sql`, `032_drive_multi_folder_and_dedup.sql`, & `033_bot_schedules_and_rolling_batches.sql`: Autonomous Google Drive config/multi-folder ledger/admin notifications, `bot_schedules` leases/countdowns, rolling `1,000`-meme `ingestion_batches`, and D1 free-tier read-optimization indexes.
26. `034_optimization_indexes.sql`: Additive partial and covering indexes (`idx_memes_storage_path`, `idx_memes_is_nsfw`, `idx_memes_delivery_random`, `idx_curation_user_status_meme`, `idx_curation_meme_user_status`) eliminating full-table scans on `sync-r2`, Admin NSFW counts, consolidated judge tallies, and `TEMP B-TREE` sorts on `/api/random-meme`.

### C. Cloudflare R2 Media Storage
- Bucket `memes` configured with public access enabled.
- Zero egress fees for high-volume WebP image and MP4/GIF delivery.
- Media synchronization engine in `/admin` ensuring D1 metadata matches physical R2 storage objects.

- **`/curate`**: Multi-judge consensus curation dashboard with keyboard shortcuts (`K`, `X`, `D`, `R`), fast-approval of AI Consensus (`Space`/`Enter`), instant single-AI adoption, three-human majority finalization (`POST /api/curate/approve`) with arbitration on unresolved outcomes, destructive Force Remove (`Shift+Delete` / `POST /api/curate/force-remove`), Superadmin dashboard view with force removal audit, judge account management, judge-isolated AI presets, and CSV/JSON export. Deeply integrates the **AI-Judgement Review Workflow** with AI Judges 4 and 5.
  - **Majority Consensus Batch Resolution**: Superadmin dashboard includes `[⚡ INSTANT RESOLVE MAJORITY KEEPS]` and `[⚡ INSTANT RESOLVE MAJORITY EXCLUDES]` CTA buttons calling `/api/curate/super/bulk-resolve` with `majority_keep` and `majority_exclude` actions to batch-resolve 2:1 human consensus memes without individual manual arbitration.
  - **Cumulative Judge Actions Preservation**: Lifetime judge actions aggregate active votes and purged memes (`active_reviewed + force_removed`), ensuring reviewed counts remain accurate and never regress when non-memes are purged.
  - **Manual Refresh & Ctrl+R Interception**: Background auto-refresh intervals completely removed from both Curate Super Dashboard and Admin Portal; replaced with instant `[🔄 REFRESH (Ctrl+R)]` manual trigger that intercepts browser refresh commands.
  - **Already Curated Detection & "Re-curate" Overlay**: When navigating through history, already-curated memes display a neon lock overlay showing the curator's saved decision, topics, and tone, with `[✏️ RE-CURATE THIS MEME]` and `[SKIP TO UNREVIEWED ➔]` actions; mutation hotkeys and swipe gestures are locked to prevent accidental overwrites.
  - **Mobile Curation Experience (<768px)**: Seamless, touch-first responsive curation preserving desktop experience pixel-for-pixel:
    - **APK-Style Stacked Card Deck**: Active card interacts with swipe gestures while preloaded next card (`prefetchQueueRef.current[0]`) sits visible behind it (scaling up from 0.94 to 1 and opacity from 0.65 to 1 dynamically as the user drags).
    - **Touch Gesture Engine**: Swipe Right to adopt AI Judge 4, Swipe Left to adopt AI Judge 5, Double-Tap to trigger Force Remove modal (with haptic vibration). Vertical swipe-up hijacking removed to allow smooth, native scrolling.
    - **Server-Confirmed Advancement**: Card transitions only execute after successful `POST /api/curate/approve` response, snapping back with an error toast on network failure.
    - **Dynamic Aspect Ratio**: Cards render at natural image dimensions with a safe viewport cap instead of desktop fixed 68vh boxes.
    - **Compact AI Preview Strip**: Displays consensus verdicts and directional hints above the meme stage.
    - **Role-Based AI Console Gating**: Continuous AI Judge Console is hidden from human judges (1–3) on all viewports, visible to judge4/5 operators on desktop only.
    - **Quick Action Bar & Gesture Footer**: Complete touch alternatives for non-gesture accessibility; 3-column layout featuring `[✏️ MANUAL OVERRIDE]`, `[🔞 TAG NSFW]` (toggling client-gated 18+ tag matching desktop logic with real-time neon active state), and `[🗑️ FORCE REMOVE]`.
- **`/admin`**: Administration console with grouped Collection/Curation/Operations navigation, D1 SQL console, R2 media sync, 5-metric status bar, local/backend meme editing, durable bulk image intake, manual `[🔄 REFRESH (Ctrl+R)]` control, and dark mode. The legacy Admin Analytics and Admin AI Categorisation views are retired; their uncertain/external backend routes remain preserved.
  - **High-Throughput Intake Pipeline & Zero Lock Contention**: `functions/api/admin/ingestion/upload.ts` returns lightweight receipts for individual uploads without running heavy D1 table scans or multi-record serializations mid-batch. Full batch refresh is executed once upon batch completion, completely eliminating SQLite lock exhaustion, 503 errors, and unlocking true ~4 MB/s network upload speeds (uploading 110 MiB in ~25 seconds).
  - **Decoupled Bulk Intake & Telemetry**: Add Memes workflow strictly decouples Stage 1 file ingestion (uploading media to Cloudflare R2 and creating D1 `memes` draft rows) from Stage 2 AI advisory evaluations (Judges 4 & 5). Upload completion is officially established the instant all file bytes reach R2 and D1 draft rows are created, immediately freeing admin controls and enabling `[Start new batch]` and `[Open Drafts in Meme Vault ↗]`.
  - **Resilient IndexedDB Intake Caching & Auto-Resumption (`intakeStorage.ts`)**: Binary `Blob`/`File` instances are safely cached in client-side IndexedDB (`meme_capsule_intake_db`, store `intake_blobs`). In-flight uploads survive tab switching and backgrounding (persisted via DOM `display: none` mount in `AdminApp.tsx`), and survive complete page reloads or browser restarts with 1-click automatic resumption without manual file re-selection. Local storage is automatically pruned once uploads are confirmed and finalized.
  - **Windows File Explorer-Style Conflict Resolver (`DuplicateConflictModal.tsx`)**: High-contrast, compact scrollable table displaying all conflicted items simultaneously with 52px preview thumbnails, filenames, file sizes, existing meme statuses, and match reasons. Includes per-row toggle buttons (`[Keep Existing]` / `[Replace Media]`) and global bulk controls (`[Keep All Existing]`, `[Replace All with New]`) for fast resolution.
  - **Prominent CTA Button Ergonomics**: Primary action buttons (`Confirm & Upload Batch`, `Start Fresh Batch`, `Clear Staged Files`) are positioned directly beneath the Drag and Drop Portal (above the file list) with matching footer controls, completely eliminating the need to scroll through hundreds of rows.
  - **Subrequest-Safe Batch R2 Deletion**: Batch purging utilizes Cloudflare R2 array deletion (`bucket.delete(chunk)` with 100 keys per subrequest), reducing 700 sequential requests to 7 batch calls, finishing in $<300$ ms and preventing browser timeouts. Includes live stage indicators (`Connecting...`, `Purging R2 storage...`, `Done!`).
  - **Server-Side Conflict Gate & Batch Completion Fix (`functions/api/admin/ingestion/batches.ts`)**: Preflight `check_duplicates` action verifies batch items against D1 in bounded chunks ($\le 40$ parameters) to prevent SQLite variable limits. `refreshBatchStatus` accounts for skipped duplicate items (`uploaded + skipped >= total`), correctly marking completed batches as `"complete"` instead of getting stuck in `"processing"`.
  - **Collapsible Batch History & Activity Drawer (`BatchHistoryDrawer.tsx`)**: Right-side collapsible drawer querying `GET /api/admin/ingestion/batches` with persistent batch records, live status badges, total jobs, uploaded byte totals, and creation timestamps.
  - **Batch Info Telemetry Modal (`BatchInfoModal.tsx`)**: Dedicated modal rendering granular batch metrics, job breakdowns (drafts created, duplicates skipped, failed uploads), retry logs, and lifecycle timestamps without heavy JSON overhead.
  - **Two-Step Safe Batch Purge Modal (`BatchDeleteModal.tsx`)**: Deep intake purge removing uncurated draft rows and batch-owned R2 files while strictly guaranteeing that active, finalized memes (`is_active = 1`) are never deleted.
  - **Deep-Linked Vault Provenance Inspection (`functions/api/admin/memes.ts`)**: Meme Vault supports filtering by batch ID (`WHERE j.batch_id = ?`) with dedicated filter chip, batch clear button, and Provenance Card in Details panel displaying origin batch ID, upload timestamp, and original filename.
  - **Reactive Collection Counters**: `onMemeIngested` callback triggers immediate updates to top-level collection draft/active counters without full-table polling or page reload.
  - **Blended Telemetry & Progress Bar**: Real-time upload speed blends instantaneous EMA rate with the overall session transfer rate to eliminate erratic swings and stabilize ETA calculations. Telemetry remains sticky after upload completion with a solid green summary confirmation instead of unmounting prematurely.
  - **Isolated Retry Controls & Badges**: Media rows maintain two distinct badge indicators: Primary Upload Status (`UPLOADED (DRAFT)` in emerald vs `UPLOAD FAILED` in coral) and Secondary AI Advisory Status (`AI READY`, `AI PREPROCESSING`, `AI OFFLINE / RETRY`). AI evaluation errors never turn the upload badge or the batch status red. Discrete retry triggers allow retrying failed network uploads independently from failed AI vision prompts.
- **Analytics route**: The Super Admin CTA opens `#/curate/analytics`, where the KPI cards and engagement trend read live consented Android analytics through curator-session-protected APIs. Secondary design panels remain preview-only until their backend contracts are implemented.
- **Live Android analytics path**: Migration 015 adds `android_analytics_events`; `POST /api/analytics/events` accepts authenticated, consented Android batches, and curator-session-protected `/api/analytics/overview` plus `/api/analytics/trends` provide low-latency KPI reads. The analytics route refreshes these values every 30 seconds. Configure `ANALYTICS_APP_TOKEN` before enabling ingestion.
- **Phase 1 contract freeze**: Migration 016 adds required `schema_version = 1` validation to Android event ingestion. The Android client must include this field on every event before production telemetry is enabled.
- **Analytics ingestion hardening**: The Android ingestion endpoint now enforces JSON content type, a 2 MiB body limit, bounded optional fields/properties, nested PII/secret-key rejection, fixed-window per-IP/per-token rate limits through `ANALYTICS_KV`, `Retry-After` responses, and aggregate operational counters that exclude payloads, hashes, IPs, and tokens.
- **Raw-event retention**: The scheduled analytics worker purges up to 10,000 expired Android events per run. Retention defaults to 90 days and can be configured with `ANALYTICS_RAW_RETENTION_DAYS` (clamped to 1–365 days).
- **Worker trigger protection**: Manual analytics-worker `POST` execution now requires the separate `ANALYTICS_WORKER_TOKEN`; scheduled execution remains internal.
- **Scheduled notifications**: `workers/notificationScheduler.ts` runs every five minutes, evaluates D1 schedules in their configured IANA timezones, claims each occurrence once, dispatches through FCM, deactivates unregistered tokens, and records delivery outcomes. It is an independently deployed Worker; deploying the Pages app does not update it.
- **Scheduler diagnostics**: Failed runs are retried safely within a short delayed-cron window, and the admin Scheduled Drops panel displays attempted/sent counts and stored FCM or configuration errors.
- **Random content libraries and delivery log preview (migrations 026/030)**: Admins can upload validated JSON/CSV libraries to R2, or the sectioned catalog TXT format, attach one to a schedule, and have the Worker send every entry once before any entry is repeated (cycle-based shuffled rotation). Migration 030 snapshots the exact title/body used in each delivery run. Production D1 has the rotation table and snapshot columns, but recent pre-deployment runs have NULL selection fields and no rotation-state rows. Root cause was a stale Worker deployment (last deployment 2026-11-02); the current `workers/notificationScheduler.ts` was deployed to `meme-capsule-notifications` on 2026-12-03. Post-deployment run verification is pending because the D1 free-tier daily row-read quota was exhausted. Historical runs cannot be reliably reconstructed if their sent payload was not captured.
- **Phase 3 query performance**: Migration 017 adds composite indexes for time-bounded Android KPI queries. Overview and trends responses now include explicit freshness and empty-state metadata.
- **Phase 4 deletion lifecycle**: Migration 018 adds `android_analytics_deletion_audit`; superadmins can process verified anonymous-hash deletion requests through `POST /api/analytics/deletion`, with audit listing through the protected `GET` route.
- **Phase 4 consent lineage**: Migration 019 stores `consent_version` with each Android event, defaulting legacy clients to `v1`. Consent denial/revocation remains local and must not emit behavioral telemetry.
- **Production rollout plan**: The remaining work is tracked phase-by-phase in [ANALYTICS_PRODUCTION_IMPLEMENTATION_PLAN.md](./ANALYTICS_PRODUCTION_IMPLEMENTATION_PLAN.md), covering Android instrumentation, delivery reliability, ingestion hardening, lifecycle controls, dashboard completion, scale testing, and staged release gates.
 - **`/admin`**: Administration console with grouped navigation, D1 SQL console, R2 media sync, 5-metric status bar, meme collection editing, dark mode, and manual refresh controls. Android telemetry, notification delivery, scheduled workers, and retained backend analytics contracts remain outside the retired UI.
 - **Random meme repetition controls (production deployed)**: `/api/random-meme` and `/api/memes/random` accept up to 100 excluded meme IDs, use indexed `random_key` range sampling with wraparound (no request-time count/offset scan), and retry without exclusions when they exhaust the eligible pool. Both routes require active state and authoritative `f.corpus_status = 'keep'` and disable response caching. Production verification confirmed distinct IDs with `?exclude=`.
 - **Production random-key maintenance**: Rebalanced the 762 eligible active keep rows in live D1 to evenly spaced `random_key` values; the confirmed adjacent gap is `1 / 762`. The authenticated `POST /api/admin/rebalance-random-keys` now applies the same maintenance operation.
 - **Catalog schema fix (production deployed)**: `/api/catalog` no longer selects the nonexistent live-D1 column `memes.likes_count`; production returns HTTP 200 with 762 entries.
 - **R2 CORS (production applied and verified)**: The `memes` bucket permits `GET`/`HEAD` from Capacitor localhost, `https://localhost`, `https://memecapsule.wtf`, and the Pages deployment origins.
- **`/categorise`**: Multi-topic taxonomy tagging, tone labeling, and humor mechanism tagging.
- **`/ai-judge`**: Multimodal AI pre-curator loop powered by NVIDIA NIM Llama 3.2 Vision and universal vision models.
- **`/reports`**: Token-gated content safety moderation desk.

---

## 3. Active Cross-Codebase Synchronization

The single source of truth across all 3 codebases lives in `docs/MEME_CAPSULE_KNOWLEDGE.md`, synchronized through `editorav010-dev/meme-capsule-sync`.
- **Fetch Script**: `powershell -ExecutionPolicy Bypass -File .knowledge/fetch-knowledge.ps1` (or `bash .knowledge/fetch-knowledge.sh` on macOS/Linux).
- **Update Script**: `powershell -ExecutionPolicy Bypass -File .knowledge/update-knowledge.ps1` (or `bash .knowledge/update-knowledge.sh` on macOS/Linux).
- Local sync metadata is tracked in `.knowledge/.knowledge_meta.json`.
- All sync scripts and metadata are cleanly organized in `.knowledge/`.

---

## 4. Current Verification & Build Status

- **State-Writer Static Audit**: `npx tsx scripts/check-state-writers.ts` (0 unauthorized state writers).
- **Automated Test Suite**: `npm test` — **15** Vitest test files (**108 tests**) + **9** Node consensus tests (`tests/curationConsensus.test.mjs`) = **117/117 passing**.
- **Typecheck & Production Build**: `npm run build` (`tsc && tsc -p tsconfig.functions.json --noEmit && vite build`) — passes cleanly with 0 TypeScript or Vite bundling errors into `dist/`.
- **Production Hosting**: Cloudflare Pages (`https://meme-capsule-eww.pages.dev`).

---

## 5. October 2026 Incident Resolution & Hardening (Option B Executed)

### Root Cause Analysis:
1. **500 Error Outage on `/api/curate/next`**: Edge code referenced `m.nsfw_flagged_by` from `013_add_nsfw_flag.sql`. The live D1 production database only had `is_nsfw` applied, missing `nsfw_flagged_by`. This crashed the endpoint with `D1_ERROR: no such column: m.nsfw_flagged_by`, prevented memes from loading, and displayed `0/4485 (0%)`.
2. **SuperAdmin Missing AI Judges**: Query was filtering `WHERE u.username IN ('judge1', 'judge2', 'judge3')` in `summary.ts` and `memes.ts`, hiding Judge 4 and Judge 5 from progress reporting.
3. **Data Integrity Confirmed**: All 7,183 reviews in `meme_curation` and 1,343 authoritative records in `meme_curation_final` remained 100% intact throughout.

### Implemented Hardening & Option B Fixes:
1. **Live D1 Schema Repair**: Applied `ALTER TABLE memes ADD COLUMN nsfw_flagged_by TEXT;` on live production D1. Verified column presence with `PRAGMA table_info(memes);`.
2. **Full 5-Judge Visibility**: Updated `summary.ts` and `memes.ts` to query all 5 configured judges (`judge1` through `judge5`) using `LEFT JOIN cat_users u`, guaranteeing all judges appear with their review stats.
3. **Strict Human Consensus Separation**: Consensus metrics (conflicts, unanimous keep, unanimous exclude, arbitration queue) are strictly calculated among human judges (`judge1`, `judge2`, `judge3`). AI Judges (4 & 5) provide reference votes only and **NEVER push conflicts or trigger arbitration**.
4. **Guaranteed Exclude & Force-Remove Auditing**: All 5 judges have their Exclude votes (`{j.excluded}`) and Force Remove purges (`{j.force_removed}`) counted and visibly displayed. Total Exclude Votes and Total Force Removals are added as top-level KPI cards. `hardRemoveMeme` writes immutable audit entries to `meme_force_removals`.
5. **Zero-Tolerance Schema Drift Rule**: Inscribed into `AGENT_RULES.md`, `AGENTS.md`, and `MEME_CAPSULE_KNOWLEDGE.md`, prohibiting agents from querying unverified columns.

---

## 6. SuperAdmin Curation Logic & Live Auto-Refresh (October 2026)

1. **2:1 Majority vs 1:1:1 Conflict Separation**:
   - Fixed `functions/api/curate/super/memes.ts` to properly differentiate between 2:1 human majority votes (`majority_keep`, `majority_exclude`, `majority_duplicate`, `majority_review_later`) and true 1:1:1 splits.
   - Updated SuperAdmin UI with dedicated badges: `2:1 MAJORITY KEEP` (blue `#007AFF`), `2:1 MAJORITY EXCLUDE` (orange `#FF9500`), and reserved `⚠️ 1:1:1 CONFLICT` (red `#FF453A`) only for genuine 3-way deadlocks.
2. **Dedicated "FINAL EXCLUDED" KPI Metric**:
   - Separated the `917 EXCL` badge out of the `ACTIVE RESOLVED` card into its own dedicated `FINAL EXCLUDED: {summary.resolved_excluded_count}` card.
3. **GitHub Actions-Style Silent Auto-Refresh Control**:
   - Implemented `AutoRefreshControl.tsx` matching GitHub Actions' workflow dropdown.
   - Configurable intervals (`Every 10 seconds`, `Every 30 seconds`, `Every minute`, `Every 5 minutes`, `Off`, plus `🔄 Refresh now`).
   - Integrated into both `/curate` SuperAdmin Command Center and `/admin` Administration Console.
   - Performs silent background data fetching without reloading the browser tab or disrupting active input.

---

## 7. Zero-Cost D1 Read Optimization (October 2026)

1. **Elimination of Per-Swipe Full-Table Scans**:
   - Replaced un-cached per-swipe `COUNT(*)` and correlated subqueries in [`functions/api/curate/next.ts`](file:///c:/Users/avspn/Desktop/projects/meme%20application/functions/api/curate/next.ts) with an in-memory isolate cache (15-minute TTL).
   - Heavy table scans are now completely bypassed when `include_stats=false`.
2. **Client-Side Optimistic Progress Incrementation**:
   - [`src/curate/CurateApp.tsx`](file:///c:/Users/avspn/Desktop/projects/meme%20application/src/curate/CurateApp.tsx) and [`src/curate/curateApi.ts`](file:///c:/Users/avspn/Desktop/projects/meme%20application/src/curate/curateApi.ts) updated to fetch next memes with `include_stats=false` during continuous swiping.
---

## 8. High-Performance Instant Curation Engine & Zero-Scan Edge Architecture (October 2026)

1. **Total Elimination of D1 Limit Exhaustion**:
   - **Guarded DDL Operations**: `ensureCurationTables`, `ensureAIPredictionTable`, and `ensureForceRemovalsTable` are guarded by module-level isolate flags (`tablesEnsured`), preventing redundant SQLite schema reads on every request.
   - **Zero-Scan Swiping**: `GET /api/curate/next` completely skips `COUNT(*)` calculations when `include_stats` is false, dropping row reads per swipe to **0 rows for stats**.
   - **Indexed Point Queries**: When `include_stats=true` (initial load/queue switch), replaced the 25,000-row correlated `WHERE EXISTS (...)` subquery with an indexed point scan on `meme_curation WHERE user_id = ?` (~200 rows read).
   - **Indexed Anti-Join**: Replaced `NOT IN (SELECT meme_id FROM meme_force_removals)` with an indexed `LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id WHERE fr.meme_id IS NULL`.
2. **Instant 0ms Curation Latency with Prefetch Buffer**:
   - Implemented client-side **Prefetch Queue Buffer (3–5 memes)** in [`src/curate/CurateApp.tsx`](file:///c:/Users/avspn/Desktop/projects/meme%20application/src/curate/CurateApp.tsx).
   - Buffered memes automatically preload image assets in browser memory (`new Image().src = meme.image_url`).
   - Every swipe or button click instantly transitions to the next meme (0ms perceived latency).
   - `POST /api/curate/approve` and `POST /api/curate/force-remove` run asynchronously in the background without locking buttons.
3. **Fully Functional `← PREV` & `NEXT →` Navigation**:
   - Implemented in-memory `historyStack` and `historyIndex` in [`src/curate/CurateApp.tsx`](file:///c:/Users/avspn/Desktop/projects/meme%20application/src/curate/CurateApp.tsx).
   - `← PREV` and `NEXT →` buttons (and `ArrowLeft` / `ArrowRight` keyboard shortcuts) instantly traverse previously reviewed memes with 0ms delay.
   - Backend `direction=prev` in [`functions/api/curate/next.ts`](file:///c:/Users/avspn/Desktop/projects/meme%20application/functions/api/curate/next.ts) fixed to accurately query reviewed memes from `meme_curation`.
4. **Reliable Real-Time Reviewed Count**:
   - Fixed count overwriting bug: local counter increments on every action and is no longer overwritten by stale cache data from `next.ts`.
5. **AI Advisor Exclude Styling (Desktop & Mobile)**:
   - When AI pre-judge advises `excluded`, the container borders (`#FF3B30`), glow shadow (`#FF3B30`), status badges, and Adopt CTA buttons render in vibrant `#FF3B30` red with white text across desktop single AI, consensus differing details, and mobile cards.
6. **Clean Mobile Quick Action Layout**:
   - Removed distracting and redundant `ADOPT J4` and `ADOPT J5` buttons from mobile view (gestures already handle them).
   - Upgraded `.curate-mobile-quick-actions` to a 2-column grid (`grid-template-columns: repeat(2, 1fr)`) with enlarged 54px touch targets for `[✏️ MANUAL OVERRIDE]` and `[🗑️ FORCE REMOVE]`.


   - The UI optimistically advances the judge's reviewed counter (`reviewed + 1`, `remaining - 1`), eliminating wait times and dropping per-swipe D1 reads from **~10,000 to ~2 rows (99.97% drop)**.
   - Increases daily curation capacity from **166 memes/day to over 25,000 memes/day** under Cloudflare's Free tier with 0 cost.

---

## 9. Admin Overhaul Phase 4 — Durable Bulk Intake (November 3, 2026)

- Migration `025_durable_meme_ingestion.sql` adds durable batch, item, and
  independent advisory-evaluation state without changing publication or human
  consensus tables.
- `/admin` Add Memes now supports image-only multi-select/drag-drop review,
  stable SHA-256 intake IDs, editable titles, duplicate warnings, bounded
  concurrency, persisted progress, and failed-item retry.
- New uploads create archived/inactive D1 metadata and cannot publish, activate,
  create a final keep, or create a human vote. Curation routes expose a new
  intake item only after both Judge 4 and Judge 5 evaluations reach `succeeded`
  and the job transitions to `human_ready`.
- The processor uses the existing encrypted `cat_judge_ai_presets` rows keyed by
  `judge4` and `judge5`; it remains advisory and never writes `meme_curation`.
- Local migration execution, schema PRAGMA checks, frontend build, ingestion
  tests, analytics tests, and consensus tests passed. Remote PRAGMA verification
  and production migration remain blocked by missing Cloudflare credentials.


---

## 10. Admin Overhaul Phase 5 — Meme Vault, Details Panel & Data Access (November 3, 2026)

- **Server-Side Data Access & Bounded Query Contracts**:
  - `GET /api/admin/memes` enhanced with parameterized SQL query parsing supporting `page`, `per_page` (clamped 1–100), `q` (searching across title, ID, category, and tags), `status` (`all`, `active`, `draft`, `archived`), `curation_status` (`all`, `keep`, `excluded`, `review_later`, `unreviewed`), `nsfw` (`all`, `safe`, `nsfw`), and whitelisted sorting (`uploaded_at`, `title`, `id`, `likes_count`).
  - Single-scan corpus statistics aggregation in D1 calculates global counts for `total`, `active`, `drafts`, `archived`, `excluded`, and `nsfw` without requiring the client to load or scan the entire corpus in memory.
  - Backward compatibility preserved: unbounded legacy requests without pagination parameters continue to return the full array as expected.
- **Five Approved Vault View Modes**:
  - Implemented the 5 view modes specified in the Master Implementation Plan:
    1. **Extra-Large Grid (`extra-large-grid`)**: Prominent 240px card previews with media focus and quick action bar.
    2. **Medium Grid (`medium-grid`)**: Balanced card grid (160px thumbs) with status badges and quick actions.
    3. **Compact Grid (`compact-grid`)**: High-density 110px square grid with badge overlays.
    4. **List (`list`)**: Single-line compact tabular rows with inline thumbnail, ID, title, and actions.
    5. **Detailed List (`detailed-list`)**: Expanded row cards featuring full metadata, tags, rarity, and action buttons.
  - View mode state persisted in `localStorage` under `mc_admin_vault_view_mode`.
- **Contextual Details Panel (Inspector)**:
  - Slide-out / docked inspector panel accessible on click of any meme in the vault.
  - Displays high-resolution preview, immutable Meme ID with one-click copy, lifecycle status, curation status, NSFW flag, category, rarity, likes, media type, and storage path.
  - Integrated quick actions: Edit Metadata, deep-link Re-Curate (`/curate#id=...`), Archive / Restore toggle, and permanent Hard Delete with confirmation dialog.
  - Multi-select mode displays a Bulk Actions summary showing count of selected items, bulk archive, and bulk hard delete.
- **Immutable Meme ID Enforcement**:
  - Server-side validation in `PATCH /api/admin/memes` rejects any modification where `meme.id !== originalId` with HTTP 400.
  - Admin edit form locks the Meme ID field (`readOnly` / `disabled`) when editing existing memes, preventing accidental ID tampering.
- **Transparent Hard Delete Reporting**:
  - `functions/api/admin/memes/hard-delete.ts` checks both `env.MEMES_BUCKET` and `env.R2_BUCKET` bindings and returns structured results reporting deleted count, affected IDs, and any per-item R2 deletion errors.
- **Verification**: `npm run test:vault` (5/5 tests passing), `npm run test:ingestion` (4/4 tests passing), `npm run test:analytics` (5/5 tests passing), `node --test tests/curationConsensus.test.mjs` (9/9 tests passing), and `npm run build` pass with 0 errors.

---

## 11. Phase 0.5 — Pre-Flight Verification & Advisory Boundary Security Fix (November 3, 2026)

- **Bug 1 Resolved (AI Loop Advisory Boundary Enforcement)**:
  - Verified that `useAiJudgeLoop` in `src/curate/CurateApp.tsx` was previously wired to `onAdvance: async (decision) => handleApproveAndAdvance("manual", undefined, decision)`, which caused background AI processing to submit votes through `/api/curate/approve` and forge human ballots under the logged-in curator's identity in `meme_curation`.
  - Severed the link: implemented `handleAiAdvisoryAdvance` via `aiAdvanceRef` which cleanly advances the queue pointer and buffers the next meme without ever calling `approveCuration`, `handleApproveAndAdvance`, or modifying `meme_curation`.
  - Human curators retain full ability to manually adopt AI recommendations via the explicit "ADOPT J4" (`4`) or "ADOPT J5" (`5`) actions.
- **Bug 2 Resolved (Local Migration 008 Bootstrap)**:
  - Verified that running `npx wrangler d1 migrations apply meme-capsule-db --local` failed at `008_optimize_curation_indexes.sql` with `SQLITE_ERROR: no such table: main.ai_curation_predictions`.
  - Resolved via new additive migration `007b_create_ai_curation_predictions.sql` (sorting immediately before `008` in Wrangler without editing historical migration `008`), creating `ai_curation_predictions` and `ai_cat_decisions` tables with `IF NOT EXISTS`.
  - Successfully executed local migration chain through `025_durable_meme_ingestion.sql`.
  - Physically verified the schema with `PRAGMA table_info(ingestion_batches)`, `PRAGMA table_info(ingestion_jobs)`, and `PRAGMA table_info(ingestion_ai_evaluations)`.
- **Git Coordination & Sync**:
  - Rebased cleanly over merged PR #51 (`1dc0845`) and pushed commit `4e35bfe` to `origin/main`.
- **Verification**: `npm run build` passed with zero errors; all 23 unit tests passed across `test:vault`, `test:ingestion`, `test:analytics`, and `curationConsensus`.

---

## 12. Admin Overhaul Phase 6 & Phase 7 — Human-Judge Image Editor & End-to-End Verification (November 3, 2026)

- **Phase 6: Human-Judge Image Editor (`/curate`)**:
  - Implemented client-side Neo-Brutalist Image Editor for human judges (Judges 1–3 and SuperAdmin) with tools for:
    - Region-specific in-place Mosaic/Pixelation (`applyMosaicToImageData`) with true cell-averaged pixel downsampling.
    - Region-specific in-place 1D separable box blur (`applyBlurToImageData`) with true canvas pixel modification.
    - Source-resolution crop and 90°/180°/270° rotations (`calculateTransformedDimensions`).
    - Freehand drawing brush with configurable stroke color palette and brush width slider.
    - Geometric shapes (rectangles, ellipses) with configurable stroke color and thickness.
    - Text overlay with high-contrast font and positioning.
    - Full undo/redo history stack for all drawing and annotation operations.
    - Live export preview dialog displaying modified image dimensions and file size.
  - Offscreen Canvas rendering engine (`exportCanvas.ts`): renders source image at native full-resolution, applies crop/rotation, paints blur/mosaic layers directly onto ImageData, composites Konva stage vector layers, and outputs high-fidelity WebP/PNG Blob without display-scaling blur or quality degradation.
  - UI Integration in `src/curate/CurateApp.tsx`:
    - Responsive accessibility: `[🎨 EDIT IMAGE]` CTA button integrated into both the desktop curator actions strip and the mobile quick-action bar.
    - Global keyboard shortcut: pressing `E` / `e` opens the editor directly for the currently inspected meme.
    - Code splitting: Dynamic `React.lazy` loading ensures `konva` and `react-konva` (360 kB) are only loaded on-demand when the editor is opened.
  - Backend CAS Protocol (`functions/api/curate/media/edit.ts`):
    - Strict authorization: Authenticates session and permits only human judges or superadmins; explicitly rejects advisory AI judges (`judge4`, `judge5`) with HTTP 403.
    - Compare-and-Swap (CAS) revision check: Validates `expected_storage_path` against current D1 `memes.storage_path`. If stale or concurrently modified, rejects with HTTP 409 Conflict.
    - Uploads edited media under unique key (`memes/edited-${memeId}-${timestamp}-${uuid}.${ext}`).
    - Updates `memes` pointer atomically: `UPDATE memes SET storage_path = ?, image_url = ?, updated_at = ... WHERE id = ? AND storage_path = ?`.
    - If atomic update changes 0 rows, rolls back the uploaded R2 object and returns 409.
    - Audit logging: Logs edit history into `media_operations` (`id`, `meme_id`, `actor_id`, `actor_name`, `old_storage_path`, `new_storage_path`, `operation_type`, `created_at`).
    - Recovers old storage objects safely without breaking active sessions.
  - **Same-Origin Media Proxy (`functions/api/curate/media/proxy.ts`)**:
    - Resolves browser CORS restrictions when fetching remote R2 / custom-domain media for canvas pixel manipulation (`getImageData`, `toBlob`).
    - Multi-tier loader in `ImageEditorModal.tsx` fetches through the same-origin proxy (reading directly from `env.MEMES_BUCKET` or edge upstream fetch), converts to local `Blob` / `objectURL`, and draws to canvas without canvas tainting.
- **Phase 7: End-to-End Verification & Rollout**:
  - Full automated test suite passing (27/27 tests across 5 test suites):
    - `npm run test:editor` (4/4 tests): tests mosaic pixelation, box blur convolution, source rotation/crop coordinate transforms, and out-of-bounds safety.
    - `npm run test:vault` (5/5 tests): tests vault view modes, pagination clamping, and filter predicates.
    - `npm run test:ingestion` (4/4 tests): tests batch creation, upload concurrency, duplicate warnings, and job states.
    - `npm run test:analytics` (5/5 tests): tests ingestion analytics, queue depth, and metrics aggregation.
    - `node --test tests/curationConsensus.test.mjs` (9/9 tests): verifies 3-human consensus rules, advisory AI Judge 4/5 fallbacks, arbitration splits, and duplicate reconciliation.
  - Production build: `tsc && vite build` succeeded with zero TypeScript errors and bundle chunks properly code-split (`ImageEditorModal-COG5_ldu.js` 360 kB).
  - Ingestion & Add Memes Status:
    - Local D1 schema verified against migration `025_durable_meme_ingestion.sql` (`ingestion_batches`, `ingestion_jobs`, `ingestion_ai_evaluations`).
    - Live Cloudflare Pages production environment gracefully returns 503 on ingestion endpoints due to `hasIngestionSchema` safety guard pending production `wrangler d1 migrations apply meme-capsule-db --remote` execution with user Cloudflare credentials.

---

## 13. Admin Overhaul Phase 1 Corrections, Telemetry & Drive Intake Automation (November 4, 2026)

- **Archived-at-Intake Fix**:
  - `functions/api/admin/ingestion/upload.ts`: Changed initial intake insertion from `status = 'archived'` to `status = 'draft'`. Newly uploaded records remain drafts with `is_active = 0` and `curation_status = NULL`.
  - `functions/api/admin/ingestion/process.ts`: Promotes meme record to `status = 'archived'` ONLY when both AI Judge 4 and Judge 5 advisory evaluations succeed (`allSucceeded = true`). Failed or unreviewed batches never appear under the Vault's "Archived" filter.
- **Legacy Upload Portal Removal (`src/admin/AdminApp.tsx`)**:
  - `Add Memes` tab: Rendered strictly with `BulkIngestionWorkspace` full-width; subordinate single-item upload portal removed.
  - `Meme Vault` tab: Removed legacy creation portal (`<label>Media Asset</label>`, `DROP FILE HERE`, `Media URL` inputs) from right pane. When not editing a meme (`!editingOriginalId`), Vault operates in full width. When editing an existing meme (`editingOriginalId`), right pane renders an "Edit Meme" metadata editor with a read-only preview of the current canonical media.
- **Client-Side Real-Time Upload Telemetry**:
  - `src/lib/adminApi.ts`: Updated `uploadIngestionItem` using `XMLHttpRequest.upload.onprogress` to emit progress events.
  - `src/admin/BulkIngestionWorkspace.tsx`: Real-time telemetry bar tracks upload speed (`MB/s` or `KB/s`), cumulative bandwidth transferred (`MB/total MB`), and dynamic Estimated Time Remaining (`ETA`).
- **D1 R2 Space Utilization Running Total**:
  - Evaluates total uploaded storage size from D1 `ingestion_jobs` (`upload_state = 'uploaded'`) in `functions/_shared/ingestion.ts` (`getBatchStatus`).
  - Displays persistent R2 storage usage badge in the Bulk Intake limits strip.
- **Phase 1.5: Automated Google Drive Intake**:
  - `functions/_shared/googleDriveAuth.ts`: Pure Web Crypto RSASSA-PKCS1-v1_5 JWT signing for Google Drive API v3 OAuth2 token exchange with `https://www.googleapis.com/auth/drive.readonly` scope.
  - `functions/api/admin/ingestion/drive-cron.ts`: Incremental scheduled intake endpoint for Cloudflare Cron Triggers (`[triggers] crons = ["*/15 * * * *"]`). Polls `GOOGLE_DRIVE_FOLDER_ID`, deduplicates via `gdrive-{file.id}`, streams into R2, and registers intake batches/jobs. Dispatches persistent admin alerts on auth failure.
- **Verification & Status**:
  - All 27 automated tests passing across `test:editor`, `test:vault`, `test:ingestion`, `test:analytics`, and `curationConsensus`.
  - `npm run build` compiled 1,713 modules cleanly with zero errors.

---

## 14. Admin Overhaul: Decoupled Intake, Resizable Meme Vault & Google Drive Multi-Bot Quarantine Relocation (November 4, 2026)

- **1. Decoupled Fast Ingestion Pipeline (`BulkIngestionWorkspace.tsx`, `batches.ts`, `ingestion.ts`)**:
  - **Capacity Expansion**: Raised limits to 1,000 items and 2,000 MiB (2 GB) total batch payload.
  - **D1 Parameter & Statement Chunking**: Added `chunkArray(..., 50)` lookups and `STATEMENT_CHUNK_SIZE = 40` execution chunking to prevent SQLite parameter limits.
  - **Decoupled Two-Stage Ingestion**: Separated R2 uploads from AI evaluations.
    - Stage 1 (Fast Uploads): Runs with `UPLOAD_CONCURRENCY = 6`, immediately streaming images to R2 and creating private D1 rows with `status='draft'`.
    - Stage 2 (Background Advisory AI): Runs with `AI_CONCURRENCY = 3` in the background without blocking upload completion.
  - **Smoothed Real-Time Telemetry**: Real-time upload speed and ETA computed with Exponential Moving Average (EMA) to prevent jumpy estimates.
  - **Concurrent Web Hashing**: Browser `crypto.subtle` SHA-256 operations executed concurrently across CPU threads via `Promise.all`.
  - **Durable Batch Purge**: Added `deleteIngestionBatch` endpoint (`DELETE /api/admin/ingestion/batches?id=...`) and `[🗑️ Purge Batch]` UI button to safely purge failed or abandoned batches and uncurated draft rows.

- **2. Meme Vault Redesign & Instant In-Panel Curation Dashboard (`AdminApp.tsx`, `admin.css`)**:
  - **Relocated Details Panel**: Removed misplaced inspector from bottom of the left list; relocated into a dedicated right-side resizable drawer.
  - **Draggable Splitter Handle**: Added vertical `.vault-splitter-handle` (`cursor: col-resize`) on the left edge of the details panel. Width adjusts fluidly from 320px to 750px and persists across sessions via `localStorage` (`mc_admin_vault_panel_width`). Responsive drawer on mobile/tablet (<1024px).
  - **Instant In-Panel Curation Dashboard**:
    - `[🔞 NSFW / SAFE]` quick button: Toggles persisted NSFW moderation flag via `POST /api/curate/nsfw`, updating D1 and local UI state immediately.
    - `[🗑️ FORCE REMOVE]` quick button: Permanently removes meme via `POST /api/curate/force-remove` with admin bearer auth; physically deletes media from R2 bucket, sets `is_active=0`, writes `meme_force_removals` audit record, and updates UI collections immediately.
    - `[🎨 EDIT IMAGE]` quick button: Launches `ImageEditorModal` canvas editor directly from the panel, supporting crop, blur, mosaic, and text modifications.
    - **Layer 0 — Editorial Action**: `[KEEP]`, `[EXCLUDED]`, `[DUPLICATE]`, `[REVIEW LATER]` buttons with duplicate target input.
    - **Layers 1–3 Taxonomy**: Topic pills (`CURATION_TOPICS`, max 3), Dominant Tone pills (`CURATION_TONES`, 1 tone), Humour Mechanism pills (`CURATION_MECHANISMS`, max 2).
    - **Curator Notes**: Direct textarea input.
    - **Database Commit**: `[💾 Commit Curation to Database]` button commits curation decisions directly to D1 via `POST /api/curate/save` without leaving the Vault.
  - **Rarity Check Constraint Fix**: Removed invalid `<option value="Mythic">Mythic</option>` to match D1 schema `CHECK (rarity IN ('Common', 'Rare', 'Legendary'))`.
  - **Purged Legacy Form Residuals**: Obsolete single-item intake form completely eliminated from Meme Vault.

- **3. Google Drive Multi-Bot Script Team with 2-Folder Quarantine Relocation (`drive-cron.ts`, `googleDriveAuth.ts`)**:
  - **Drive Scope Expansion**: Expanded Google OAuth2 service account scope to `https://www.googleapis.com/auth/drive` to allow folder creation and file relocation.
  - **`driveFolderResolverBot`**: Ensures the root folder exists, then finds or automatically creates an `_Uploaded_Memes` subfolder inside the root.
  - **`driveFetcherBot`**: Scans the root directory for image files, ignoring subfolders.
  - **`dedupSecurityBot`**: Extracts filename shortcodes via regex `/(?:\[|\b)([A-Z0-9_-]{4,16})(?:\]|\b)/i` and checks D1 (`memes` and `ingestion_jobs`) before downloading any bytes (zero egress cost).
  - **`ingestionUploaderBot`**: Validates MIME/bytes, computes SHA-256 hash, uploads to R2, and registers D1 draft rows.
  - **`driveRelocatorBot`**: Moves completed files from root to `_Uploaded_Memes` via Drive API `addParents`/`removeParents`.
  - **Inviolable Safety Rule**: Any file that fails processing is NEVER recorded in D1 and NEVER moved to `_Uploaded_Memes`. It remains untouched in the root directory for human review, and detailed error logs with ISO timestamps are recorded.

- **4. Verification & Status**:
  - All 27 automated tests passing:
    - `npm run test:vault` (5 tests passing)
    - `npm run test:ingestion` (4 tests passing)
    - `npm run test:editor` (4 tests passing)
    - `npm run test:analytics` (5 tests passing)
    - `node --test tests/curationConsensus.test.mjs` (9 tests passing)
  - Production build: `tsc && vite build` compiled 1,713 modules in 15s with code-split `ImageEditorModal` and zero errors.

---

## 15. Bulk Ingestion Scaling, Multi-Format HEIC Support & UI Layout Overhaul (November 4, 2026)

- **1. SQLite Parameter Limit Fix (`functions/_shared/ingestion.ts`, `functions/api/admin/ingestion/batches.ts`)**:
  - **The Bug**: When creating or reading batches with 100+ items (e.g. 190 items), `getBatchStatus` built `SELECT * FROM ingestion_ai_evaluations WHERE job_id IN (?, ?, ...)` binding 190 parameters, exceeding Cloudflare D1's limit of 100 bound parameters per query and crashing with `D1_ERROR: too many SQL variables at offset 256: SQLITE_ERROR`.
  - **The Fix**: Replaced unbounded `IN (${placeholders})` list with a single-parameter indexed JOIN:
    ```sql
    SELECT e.*
    FROM ingestion_ai_evaluations e
    JOIN ingestion_jobs j ON e.job_id = j.job_id
    WHERE j.batch_id = ?
    ORDER BY e.judge_key ASC
    ```
  - Bounded statement chunk sizes to `STATEMENT_CHUNK_SIZE = 25` in `batches.ts` to ensure multi-statement D1 transactions remain strictly within engine parameter limits.

- **2. Universal Modern Image Format Support (`src/admin/bulkIngestion.ts`, `functions/_shared/ingestion.ts`, `functions/api/admin/ingestion/upload.ts`)**:
  - Added full support for **HEIC / HEIF** (`image/heic`, `image/heif`, `image/heic-sequence`, `image/heif-sequence`), as well as BMP (`image/bmp`).
  - **Client-Side Magic Byte Sniffing**: Implemented `sniffImageMime` in `bulkIngestion.ts` reading header bytes (0-32). If a browser reports `application/octet-stream` or an empty MIME type (common on Windows/Chrome for mobile photos and Instagram/WhatsApp exports like `t51.82787-15_...`), the system inspects magic bytes (e.g. `ftypheic`, `ftypmif1`, `ftypmsf1`, `\xFF\xD8\xFF`, `\x89PNG`) and assigns the genuine MIME type before validation, eliminating false rejection errors.
  - **Server-Side Compatibility**: Updated `detectImageMime` in `functions/_shared/ingestion.ts` to sniff HEIC/HEIF brands (`heic`, `heix`, `hevc`, `hevx`, `mif1`, `msf1`) and BMP (`BM`). Normalized MIME variants (`image/heif` ↔ `image/heic`, `image/jpg` ↔ `image/jpeg`) in `upload.ts` so compatible formats match smoothly.

- **3. Review Table Layout Overhaul & Anti-Overlap Isolation (`src/admin/admin.css`, `src/admin/BulkIngestionWorkspace.tsx`)**:
  - **The Bug**: Long unbroken filenames (e.g. Instagram CDN hashes) expanded flex children without `min-width: 0`, forcing the filename text past its column track and causing the Title input box to visually overlap and obscure the filename.
  - **The Fix**:
    - Wrapped filename and hash in a dedicated flex column `.bulk-file-cell-info` with `min-width: 0; flex: 1 1 auto; overflow: hidden;`.
    - Set `display: block; min-width: 0; width: 100%;` on `.bulk-title-cell` and its child input.
    - Added strict text truncation (`text-overflow: ellipsis; white-space: nowrap; overflow: hidden;`) with full tooltip inspection on hover (`title={item.fileName}`).
    - Expanded CSS grid column tracks to `minmax(280px, 1.8fr) minmax(220px, 1.4fr) minmax(120px, 0.8fr) minmax(260px, 1.6fr) 80px` with a minimum table width of `980px` inside a horizontal scroll container (`overflow-x: auto;`), guaranteeing ample space for each column without compression or collision.

- **4. Browser Preview Fallback for Non-Native Formats (`src/admin/BulkIngestionWorkspace.tsx`)**:
  - Added `onError` fallback on preview images with a `brokenPreviews` state tracker.
  - Formats without native browser `<img>` decoding (such as HEIC in Chrome on Windows) render a stylized, high-contrast Neo-Brutalist format badge (`HEIC`) instead of a broken browser icon.

- **5. Strict Decoupling of Upload Completion vs AI Curation**:
  - Upload status shows `✓ UPLOADED (DRAFT)` in emerald green once media is confirmed in R2 and D1.
  - Background advisory evaluation for AI Judges 4 & 5 runs downstream without turning upload badges red or blocking batch completion.

- **6. Verification & Automated Tests**:
  - Extended `tests/bulkIngestion.test.ts` to 6 comprehensive tests, verifying HEIC/HEIF acceptance, magic byte sniffing across PNG, JPEG, GIF, WebP, AVIF, HEIC, HEIF, and recovery from `application/octet-stream`.
  - All automated test suites passing:
    - `npm run test:ingestion` (6 tests passing)
    - `npm run test:vault` (5 tests passing)
    - `npm run test:editor` (4 tests passing)
    - `npm run test:analytics` (5 tests passing)
  - Production build: `tsc && vite build` compiled 1,713 modules cleanly in 10.28s.

---

## 16. Total Intake Purge Fix, Zero-Collision Idempotency Keys & Stale Batch Cleanup (November 5, 2026)

- **1. Total Database & Storage Purge Overhaul (`functions/api/admin/ingestion/batches.ts`)**:
  - **The Root Cause**: In Cloudflare D1 serverless sessions, SQLite's `PRAGMA foreign_keys = ON;` is not active by default. Previously, calling `DELETE FROM ingestion_batches WHERE id = ?` only deleted the single row in `ingestion_batches`; it **never cascaded** to delete `ingestion_jobs` or `ingestion_ai_evaluations`. These abandoned jobs remained permanently trapped in D1 with their original `idempotency_key` and `meme_id` intact.
  - **The Fix**: `onRequestDelete` now explicitly executes complete, ordered cascade deletions across:
    1. Uncurated draft records in `memes` (`status = 'draft' AND is_active = 0`).
    2. Physical R2 media objects in `MEMES_BUCKET`.
    3. `ingestion_ai_evaluations` records (`WHERE job_id IN (SELECT job_id FROM ingestion_jobs WHERE batch_id = ?)`).
    4. `ingestion_jobs` records (`WHERE batch_id = ?`).
    5. `ingestion_batches` records (`WHERE id = ?`).
  - Added support for `id=all_stale` to clean up any historical orphaned jobs or abandoned test sessions across the entire D1 database in one atomic admin sweep.

- **2. Tri-Tier Idempotency Collision Elimination (Options 1 + 2 + 3 Implemented)**:
  - **Option 1 (Client Scoping)**: In `src/admin/bulkIngestion.ts`, `createBulkDraftItem` assigns batch-scoped unique identifiers (`clientItemId: item-${contentHash.slice(0, 20)}-${randomSuffix.slice(0, 8)}` and `memeId: intake-${randomSuffix}`), while strictly preserving `contentHash` for SHA-256 duplicate detection.
  - **Option 2 (Backend Auto-Scoping Defense)**: In `functions/api/admin/ingestion/batches.ts`, `onRequestPost` checks if any submitted `idempotencyKey` or `memeId` is already in D1. If found, instead of blocking the entire batch with a `409 Conflict`, it automatically namespaces the key to the current `batchId` (`${batchId.slice(0, 10)}-${item.idempotencyKey}`) and assigns a fresh intake ID. Duplicate files are still accurately recorded in D1 as `duplicate_of_job_id` and flagged in the review table.
  - **Option 3 (UI Admin Purge Control)**: Added a visible `[🧹 Wipe Stale Intake]` button in `BulkIngestionWorkspace.tsx` alongside `[Start Fresh Batch]`, allowing admins to instantly clean up all stale/abandoned intake sessions from D1 and R2 at any time.

- **3. Verification & Automated Tests**:
  - `tests/bulkIngestion.test.ts` updated with 7 automated tests, verifying unique batch scoping across identical content files.
  - All test suites passing (`test:ingestion`, `test:vault`, `test:editor`, `test:analytics`).
  - Production build: `tsc && vite build` compiled 1,713 modules in 11.51s with zero errors.

---

## 17. AI Judge Queue System & Batch-Based Curation Workflow Rework (November 9, 2026)

- **1. AI Judge Gating Bug Fix & Draft Queue Activation (`functions/api/curate/next.ts`)**:
  - **The Root Cause**: The clause `AND (ij.meme_id IS NULL OR ij.state = 'human_ready')` was previously applied unconditionally to all users in `next.ts`. Because newly uploaded memes have `state = 'queued'`, all Draft memes were 100% invisible to Judge 4 and Judge 5. The queue fell back to legacy memes that lacked AI evaluation records, triggering `NO AI PRE-JUDGEMENT AVAILABLE`.
  - **The Fix**: Added role-awareness to `next.ts`. When authenticated as an AI Judge (`user-judge4` or `user-judge5`), the endpoint queries eligible `Draft` memes (`memes.status = 'draft' AND memes.is_active = 0`) joined with `ingestion_jobs` (`upload_state = 'uploaded'`) and `ingestion_ai_evaluations` where this judge's evaluation state is not `succeeded`. For human judges, the exact existing 6 editorial queues and gating rules are preserved.
  - **Universal Media Proxy Fallback**: Added direct fallback to `/api/curate/media/proxy?id=${meme.id}` for all curation responses and image elements, guaranteeing reliable media rendering even when public bucket URLs are unconfigured or restricted.

- **2. Dedicated AI Advisory Persistence Endpoint (`functions/api/curate/advisory-save.ts`)**:
  - Created `POST /api/curate/advisory-save` specifically for Judge 4 and Judge 5.
  - Atomically updates `ingestion_ai_evaluations` with `state = 'succeeded'`, model, decision, topics, tone, humour mechanisms, and confidence.
  - Mirrors the decision to `meme_curation` for complete audit transparency and multi-judge visibility.
  - When **both** Judge 4 and Judge 5 evaluations reach `succeeded`:
    1. Promotes `ingestion_jobs.state = 'human_ready'`.
    2. Promotes `memes.status = 'archived'` (`is_active = 0`, awaiting human review).
    3. Populates `ai_curation_predictions` for human judge advisory badge display.
    4. Automatically invokes `refreshBatchStatus` in D1.

- **3. Live Batch Discovery & Telemetry (`functions/api/curate/batches.ts`)**:
  - Created `GET /api/curate/batches` accessible to judges and administrators.
  - Aggregates active batches, total items, valid drafts, Judge 4 completed/remaining, Judge 5 completed/remaining, both completed, and overall completion percentages using indexed joins with zero full-table scans.

- **4. Two-Queue Model in Frontend Console (`src/curate/CurateApp.tsx`, `AiReviewPanel.tsx`)**:
  - **Role-Aware Queue Selector**: When logged in as Judge 4 or Judge 5, the UI displays `⚡ Draft Queue (All Unreviewed)` and `📦 Batches Queue` with a live batch picker dropdown showing batch ID, date, and completion metrics. Human judges strictly retain the 6 editorial queues.
  - **Durable AI Loop Persistence**: Connected `useAiJudgeLoop.ts` and `handleAiAdvisoryAdvance` to call `POST /api/curate/advisory-save`, ensuring continuous AI evaluations in the browser runner are durably saved to D1 on every card advance.
  - **Informative AI Panel State**: Updated `AiReviewPanel.tsx` so uncurated draft memes display `⚡ DRAFT MEME — AWAITING AI EVALUATION` with runner prompts rather than the misleading `NO AI PRE-JUDGEMENT AVAILABLE`.

- **5. Verification & Automated Tests**:
  - Added `tests/aiJudgeQueues.test.ts` verifying draft eligibility, dual-AI completion promotion, and media proxy fallbacks.
  - All test suites passing:
    - Vitest: 5 test files, 25 tests passing (`aiJudgeQueues`, `bulkIngestion`, `editor`, `vault`, `analytics`).
    - Node test runner: 9 consensus tests passing (`curationConsensus`).
  - Production build: `tsc && vite build` compiled 1,718 modules cleanly in 16.63s with zero errors.

---

## 18. AI Curation Resilience, Two-Tier Circuit Breaker & Admin Automation Logs (November 9, 2026)

- **1. Image Payload Serialization (`src/curate/ai-judge/aiJudgeClient.ts`)**:
  - **The Root Cause**: Fallback relative URLs (`/api/curate/media/proxy?id=...`) bypassed canvas downscaling and were passed directly to external vision models as raw relative strings, causing downstream parsing errors.
  - **The Fix**: Updated `prepareOptimizedImagePayload` to resolve relative URLs to absolute origins and convert them to lightweight JPEG base64 data URIs via HTML5 canvas, with a fallback `FileReader` blob loader.

- **2. Two-Tier Circuit Breaker & Resilient Retries (`src/curate/ai-judge/useAiJudgeLoop.ts`)**:
  - **Fatal Configuration Errors (401, 403, 404, 410, model retired)**: Fail fast with **0 retries** per item. Circuit breaker trips immediately after **2 consecutive fatal errors**, pausing the runner with an explicit diagnostic message and zero wasted API credits.
  - **Transient Network Errors (502, 503, 504, timeouts, network glitches)**: Allows up to 2 retries per meme with exponential backoff (1.5s, 3.5s + jitter). Circuit breaker trips after **10 consecutive transient errors**.
  - **Zero Queue Pollution**: Eliminated fabricated fallback decisions. When a meme cannot be curated, it is skipped cleanly in runner state and remains in `Draft (Awaiting AI Evaluation)`, strictly preventing raw memes from flooding human judges' `Review Later` queue.

- **3. Restored AI-Specific Evaluation & Inspection Workspace (`src/curate/AiReviewPanel.tsx`, `CurateApp.tsx`)**:
  - Removed human ballot options (`[K] [X] [D] [R]`) from AI Judge sessions.
  - Delivered an AI Evaluation & Inspection workspace with:
    - `[ ⚡ TEST EVALUATE THIS MEME (AI) ]` button for instant, isolated single-item testing.
    - Live AI contract inspector showing output JSON schema, supported taxonomy, and active model.
    - Emergency Curator Override relegated to an intentional modal with hotkey `[ Shift + O ]`.
    - Existing Model Configuration drawer UI kept **100% intact and untouched**.

- **4. Central Notifications & Automation Logs (`functions/api/admin/system-logs.ts`, `src/admin/AutomationLogsTab.tsx`)**:
  - D1 migration `026_system_event_logs.sql` creating indexed telemetry table.
  - REST API `GET / POST / DELETE /api/admin/system-logs` with pagination, filtering, sanitized payload details, and automatic 14-day pruning within Cloudflare Free Tier budgets.
  - New "Notifications & Logs" tab in Admin Console with metric cards (`Errors 24h`, `Fatal Count`, `Total Logged`), workflow/severity filters, and diagnostic inspection modal.

- **5. Verification & Tests**:
  - Added `tests/aiJudgeResilience.test.ts` testing circuit breaker classification, fatal vs transient failure limits, counter resets, and payload sanitization.
  - Full test suite passing: 31 Vitest tests + 9 Node consensus tests (40/40 tests passing).
  - Production build: `npm run build` compiled 1,719 modules cleanly with zero errors.








## 19. Transition to Single-AI-Judge Architecture & Complete Removal of Judge 5 (November 10, 2026)

- **1. Sole Active AI Authority (Judge 4 -> AI Judge)**:
  - Completely purged and removed `user-judge5` and its associated rows across all tables (`cat_users`, `cat_judge_ai_presets`, `meme_curation`, `ingestion_ai_evaluations`, `meme_force_removals`, `cat_sessions`).
  - Renamed `user-judge4` to username `ai-judge` and display name `AI Judge` in D1 and seed files, leaving its password hash completely untouched.

- **2. Decoupled State Gating & Auto-Promotion (Migration 027)**:
  - Created `d1/migrations/027_retire_judge5_rename_ai_judge.sql` to purge Judge 5, update `ai-judge`, and auto-promote existing draft memes where Judge 4 had succeeded to `human_ready` / `archived`.
  - Updated `functions/api/curate/advisory-save.ts` and `functions/api/admin/ingestion/process.ts` to promote memes immediately when Judge 4 succeeds (`if (hasJ4)`). Human curators receive memes without waiting for a second AI.
  - Reduced ingestion intake placeholders in `functions/api/admin/ingestion/batches.ts` and `drive-cron.ts` from 2 rows to 1 row (`judge4`), cutting intake D1 writes by 50%.

- **3. Desktop Human Curator Ergonomics (Space / Enter Adoption)**:
  - Streamlined desktop review keyboard controls: pressing `[ Space ]` or `[ Enter ]` adopts the advisory AI evaluation and instantly advances to the next meme.
  - Retained `[ O ]` for manual override and `[ Shift + Del ]` / `[ Shift + X ]` for force removal.

- **4. Mobile Touch Gesture Modernization (Left & Right Swipe Adopt)**:
  - Replaced the legacy directional split (right for J4 / left for J5). On mobile touch interfaces, horizontal swiping in **either direction (left or right)** now adopts the AI evaluation.
  - Updated swipe visual indicators and bottom shortcut strip to display `ADOPT AI ✓` for both swipe directions.

- **5. Unified AI Advisory Panel (`src/curate/AiReviewPanel.tsx`)**:
  - Replaced dual-card comparison and conflict logic with a unified **AI Advisory Card** displaying status, topics, tone, humour mechanisms, confidence, and AI rationale.
  - Displays `➔ ADOPT AI EVALUATION [SPACE / ENTER]` on desktop and `➔ ADOPT AI EVALUATION (SWIPE ← / →)` on mobile.
  - Dedicated inspection workspace for AI Judge operators with isolated single-item test evaluation and prompt contract inspection.

- **6. SuperAdmin Audit & Complete Cleanliness**:
  - Completely removed Judge 5 columns, filters, and joins from `summary.ts`, `memes.ts`, and `CurateSuperDashboard.tsx`.
  - SuperAdmin summary now cleanly tracks all 4 configured judges: 3 Human Judges (Judges 1–3) + 1 AI Judge (`ai-judge`), with zero obsolete rows or stale counters.

- **7. Verification & Automated Tests**:
  - Updated `tests/aiJudgeQueues.test.ts` and `tests/curationConsensus.test.mjs` to remove Judge 5.
  - Full test suite passing: 31 Vitest tests + 9 Node consensus tests (40/40 tests passing).
  - Production build: `npm run build` compiled 1,719 modules cleanly with zero errors in 8.45s.

## 20. Batch-Based Curation Architecture Review & Dashboard Reconciliation (November 10, 2026)

- **1. Mathematical Reconciliation of Dashboard Metrics**:
  - Resolved counting discrepancies between Admin Console and Superadmin Command Center by establishing standardized mathematical definitions:
    - `Total Physical DB Records`: 5,503 (raw rows in `memes`).
    - `Purged Records`: 2,747 (tracked in `meme_force_removals`).
    - `Live Curation Corpus`: 2,756 (`memes` excluding `meme_force_removals`).
    - `Live Corpus Breakdown`: 735 Active + 1,040 Excluded + 719 Archived + 262 Drafts = 2,756.
    - `NSFW Tag`: Orthogonal content flag (`memes.is_nsfw = 1`, 65 memes), separated from lifecycle statuses.

- **2. Legacy Batch Partitioning (Migration 028)**:
  - Created `d1/migrations/028_assign_legacy_batches.sql` to group the 4,560 pre-migration unbatched memes into 5 synthetic batches (`Legacy Batch 1` through `Legacy Batch 5`, max 1,000 items each).
  - Maps unbatched memes in `ingestion_jobs` as `upload_state = 'uploaded'` and `state = 'human_ready'` without mutating existing statuses, reviews, or consensus outcomes.

- **3. Independent Per-Judge Workload Accounting**:
  - Decoupled individual judge progress from consensus finalization in `functions/api/curate/super/summary.ts`.
  - Added `personal_reviewed` to judge objects so that individual reviews are accurately tracked without being conflated with purge counts or consensus closures.

- **4. Standardized Reporting & Frontend Alignment**:
  - Updated `functions/api/admin/memes.ts` and `functions/api/curate/super/summary.ts` to expose `live_corpus`, `purged`, `total_records`, and detailed status breakdowns.
  - Enhanced Admin Console stats bar (`src/admin/AdminApp.tsx`) to show `2,756 live • 2,747 purged` under Total Memes.
  - Updated Superadmin Command Center (`src/curate/super/CurateSuperDashboard.tsx`) to label the primary metric as `LIVE CORPUS` with explicit database total breakdown.

- **5. Human Judge Batch Queue System**:
  - Brought full batch-queue parity to Human Judges (Judges 1, 2, 3) in `functions/api/curate/next.ts`, `functions/api/curate/batches.ts`, and `src/curate/CurateApp.tsx`.
  - Added `📦 Batches Queue` option with nested batch selection on desktop and mobile, displaying per-judge progress (e.g., `Batch 1: 420/1000 (42%)`).
  - Implemented strict no-repeat guarantees: within a batch, human judges are served only memes that are unreviewed by them personally, unpurged, and unfinalized.
  - Implemented contextual completion banners (`🎉 ALL DONE IN THIS BATCH!`) upon batch review completion.

- **6. Verification & Automated Tests**:
  - Added automated unit tests in `tests/aiJudgeQueues.test.ts` verifying human batch queue eligibility and no-repeat guarantees.
  - `npm run build` compiled cleanly with zero TypeScript errors.
  - All 41 unit and consensus tests passing (`npm test`).

## 21. Corpus Restructure (v2) — 5-State Lifecycle, Single State Writer, Path Equivalence & Unified Counts (November 21, 2026)

- **1. Five Mutually Exclusive States**:
  - Implemented exact 5-state partition: `draft`, `archive`, `active`, `conflict`, `excluded`.
  - Mathematical Invariant: `TOTAL = draft + archive + active + conflict + excluded`.
  - Removed dual-counting, intermediate states, and all references to `review_later`.
  - Active memes are strictly those finalized as KEEP by human majority (2:1 or 3:0) or Superadmin arbitration.

- **2. Single State Writer & Single Intake Invariants**:
  - Created `functions/_shared/corpus.ts`: the single authoritative writer for corpus state via `transitionMeme()`, `applyConsensus()`, and `purgeMeme()`.
  - Created `functions/_shared/intake.ts`: the single intake pipeline enforcing the Path Equivalence Invariant across R2 sync, admin uploads, and CLI ingestion.
  - Added enforcement test `scripts/check-state-writers.ts` ensuring zero unauthorized state writes across `functions/`.

- **3. Schema Migration 029 (`d1/migrations/029_corpus_restructure.sql`)**:
  - Added `corpus_status`, `content_hash`, `excluded_at`, `purge_at`, `exclusion_reason` to `memes`.
  - Created audit tables: `meme_state_log`, `meme_purge_log`, `corpus_maintenance_runs`, and `curation_legacy_later_votes`.
  - Created indices for performance and uniqueness.

- **4. Single Source of Truth Summary & Shared Category Cards**:
  - Created `GET /api/admin/corpus/summary` computing live 5-state distribution, total, integrity, per-judge stats, and AI judge metrics.
  - Rebuilt SuperAdmin summary (`/api/curate/super/summary`) to return the exact same canonical summary.
  - Created shared React component `CorpusCategoryCards` and hook `useCorpusSummary`, rendering identical cards and numbers on Admin and SuperAdmin portals.

- **5. Clean Purge Pipeline & Curation Maintenance Worker**:
  - `purgeMeme()` deletes physical R2 object first, cascades through all 12 dependent child tables, logs to `meme_purge_log`, and leaves D1 untouched if R2 deletion fails.
  - Created `workers/curationMaintenance.ts` and `workers/wrangler.curation.toml` (hourly cron) to settle unfinalized archive 3-vote memes, purge 7-day expired exclusions, and prune audit logs older than 180 days.

- **6. Verification & Automated Tests**:
  - 83 Vitest tests + 9 Node consensus tests passing (92/92 passing).
  - TypeScript type check (`tsc --noEmit`) and Vite production build (`npm run build`) passing 100% with zero errors.
  - Single state writer invariant satisfied with 0 violations.

## 22. R2 Sync Pagination, Force Remove, AI Judge Queue & Blocked Archive Job Remediation (December 3, 2026)

- **1. Root Causes Resolved**:
  - **R2 Sync failure (`/api/admin/sync-r2`)**: Previously capped `listLimit` at 25 when non-dry-run, did not return/loop cursors across the Admin UI, lacked a `verify_drafts` second pass for existing unhashed drafts, and skipped full-bucket pagination on `dry_run`. Rebuilt `functions/api/admin/sync-r2.ts` with `500`-object R2 listing, safe `start_after` resumption (never skipping mid-page items when capping `MAX_INTAKE_PER_CALL = 6` / `MAX_VERIFY_PER_CALL = 5` to respect Cloudflare's 10ms Worker CPU budget), prefix filtering (`notification-content/`, `active-decks/`), and automatic Phase 2 verification of unhashed drafts; wired continuous cursor/phase looping in `src/admin/AdminApp.tsx` and `src/lib/adminApi.ts`.
  - **Force Remove & Bulk Hard-Delete failures**: Fixed `ReferenceError: r2Key is not defined` and wrong column selection (`SELECT id`) + duplicate pre-insert in `functions/api/cat/force-remove.ts`, removed undefined `failedR2` in `functions/api/admin/memes/hard-delete.ts`, verified `functions/_shared/forceRemove.ts` delegates cleanly to `purgeMeme()` (R2 + 19 `DEPENDENT_CHILD_TABLES` + `meme_purge_log`), and fixed `functions/api/curate/super/integrity.ts` calling `purgeGhosts(env, { classes, confirm: true, actor })`. Added `tsconfig.functions.json` to `npm run build` (`tsc && tsc -p tsconfig.functions.json --noEmit && vite build`) so edge function type errors fail build-time CI immediately.
  - **AI Judge Empty Queue ("ALL DONE IN THIS QUEUE!") & Verification Bugs**:
    - Replaced broken `JOIN ingestion_jobs` + `m.status = 'draft'` in `functions/api/curate/next.ts` with `LEFT JOIN ingestion_jobs` + `m.corpus_status = 'draft' AND m.content_hash IS NOT NULL`, plus explicit `stats.unverified_drafts` reporting and warning banner in `src/curate/CurateApp.tsx` when unverified drafts exist (Option A).
    - Fixed `functions/api/admin/intake/verify.ts` and `backfill.ts` (`j.id IS NULL` -> `j.job_id IS NULL`, ensured parent `ingestion_batches` row exists, replaced invalid `state = 'verified'` with `'queued'`, lowered default chunk limit to `5`).
    - Fixed `functions/api/admin/intake/run-ai.ts` (real `ij.job_id`, removed void `if (transitioned)` check), `functions/api/curate/advisory-save.ts` (promotes `draft -> archive` even when `targetJobId` is null), and `functions/api/ai-judge/{next-meme,run/start,classify}.ts` (targets verified `corpus_status = 'draft'`, drops `review_later`, promotes evaluated memes to `archive`).
  - **252 Blocked `archive` Memes & Human Queue Gate**:
    - Extended `runLegacyDataMigration()` in `functions/_shared/corpus.ts` to reconcile stalled `uploaded` + `queued`/`processing`/`retry_wait` rows in `ingestion_jobs` for memes already past `draft` (`archive`, `active`, `conflict`, `excluded`) to `human_ready` (`actions.jobs_reconciled_human_ready`).
    - Enforced strict `m.corpus_status = 'archive'` on Human `unreviewed`, `review_later`, and `batch` queues (and `m.corpus_status != 'draft'` on remaining Human tabs) in `functions/api/curate/next.ts`, and guarded `functions/_shared/ghosts.ts` Class `(d)` so valid uploaded `draft`/`archive` jobs are never pruned as zombies.

- **2. Live Production State Verified (`https://meme-capsule-eww.pages.dev`)**:
  - `POST /api/admin/corpus/migrate-legacy`: Reconciled all **252** blocked `archive` jobs (`221` queued + `31` retry_wait) to `human_ready` (`0` remain blocked).
  - `POST /api/admin/sync-r2`: Indexed **587** new Wrangler CLI uploads from R2 into `DRAFT` (plus `2` rejected binary `duplicate`s, `4` skipped `notification-content/` assets; `3,176` total R2 objects accounted for, `ghost_count = 0`), and verified **356** existing legacy drafts (`content_hash` populated; `13` remaining unhashed drafts flagged in `ingestion_jobs` as `state = 'failed', reject_reason = 'duplicate'`).
  - **Live 5-State Corpus Breakdown**: `draft: 956` (`943` hash-verified + `13` duplicate-flagged), `archive: 873` (all `873` `human_ready`), `active: 778`, `conflict: 0`, `excluded: 563`, **`total: 3,170`** (`integrity.ok: true`).
  - **Verified Queues**: Live `/api/curate/next?filter=draft&include_stats=true` as `ai-judge` (`user-judge4`) now serves verified `draft` memes (`remaining: 938`, `reviewed: 873`, `unverified_drafts: 13`), while Human Judge 1 (`/api/curate/next?filter=unreviewed`) serves `archive` memes (`remaining: 832`).
  - **Automated Verification**: `npm run build` (`tsc` + `tsconfig.functions.json` + `vite build`), `check-state-writers.ts` (0 violations), `tests/pipelineAuditFixes.test.ts`, and complete `npm test` suite (**12 test files / 97 Vitest tests + 9 Node consensus tests = 106/106 passing**).

## 23. Targeted Backend, D1 & Workbench Performance Pass (December 28, 2026)

- **1. Eliminated N+1 Queries & Sequential D1 Round-Trips**:
  - `functions/api/cat/admin/reset.ts`: Replaced per-meme `cat_decisions` query loop on user reset with chunked `WHERE meme_id IN (...)` selects grouped in memory and batched consensus writes via `env.DB.batch`.
  - `functions/api/cat/analytics/overview.ts`: Collapsed 10 sequential D1 queries into a single `env.DB.batch([...])` round-trip.
  - `functions/api/cat/{me,next,meme/[memeId],admin/users}.ts`: Combined independent read queries into single `env.DB.batch([...])` calls.
  - `functions/api/curate/{next,super/memes,advisory-save}.ts`: Parallelized AI-judge stats counts (`Promise.all`), removed redundant `sqlite_master` table checks in favor of parallel review/AI fetches, and batched dual `ingestion_ai_evaluations` + `meme_curation` writes.
  - `functions/api/admin/intake/{verify,backfill,run-ai}.ts`, `functions/api/admin/ingestion/{batches,retry,drive-bridge}.ts`, and `functions/_shared/ghosts.ts`: Batched D1 writes with `env.DB.batch(...)`, parallelized independent batch/preflight queries and R2 `head()`/`get()` checks in bounded concurrency chunks.
- **2. Additive D1 Index Migration (`d1/migrations/047_performance_indexes.sql`)**:
  - Verified live column schemas locally across `000`–`046` and added idempotent `CREATE INDEX IF NOT EXISTS` statements covering `memes(is_active, is_nsfw, random_key, id)`, `memes(corpus_status, is_nsfw, uploaded_at DESC, id)`, `memes(is_nsfw, uploaded_at DESC, id)`, `meme_analytics` (likes, shares, downloads, avg_time, skip_rate/count, views+engagement, views+last_seen), `meme_events`, `meme_reports(device_id, meme_id, meme_url, created_at DESC)`, `cat_decisions`, and `cat_consensus`.
  - Skipped non-existent `analytics_events` table and retired/dropped `android_analytics_events` composite indexes (migration `040`).
- **3. Caching, Lazy Loading & Optimistic UI**:
  - Preserved strict `Cache-Control: no-store, no-cache, must-revalidate` on `/api/random-meme` and `/api/memes/random` plus `/api/app-config` KV read-through/write-through (`public:app_config:v1`, 300s TTL); added `Cache-Control: public, max-age=300, s-maxage=900` to `/api/daily-meme`.
  - Added `loading="lazy" decoding="async"` across below-the-fold thumbnails in `BulkIngestionWorkspace.tsx`, `DuplicateConflictModal.tsx`, `AiJudgeApp.tsx`, `MemeComparisonTable.tsx`, `CurateApp.tsx` (failures list), and `functions/reports.ts`.
  - Implemented optimistic UI updates with automatic rollback + error notice/toast in `CurateApp.tsx` (`handleApproveAndAdvance` rollback on failure, `handleToggleNsfw`), `AdminApp.tsx` (`handleToggleNsfw`, `handleSaveCuration`, `deleteMeme` archive toggle), and `functions/reports.ts` (`updateReport` non-destructive moderation actions).
