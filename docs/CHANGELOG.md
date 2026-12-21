# Changelog

## 2026-12-21 — Local release verification

- Verified native Android offline restart and duplicate receipts, bounded hourly cleanup, synthetic recovery and a clean backend dependency install. [Verification results and remote checks](REPORTS_PREDEPLOYMENT_AUDIT.md) remain separate from deployment approval.

## 2026-12-21 — Report release fixes (local)

- Bound removal and blacklisting to reviewed media, rejected conflicting URL mappings, protected judge evidence, and blocked unverified storage cleanup. Drive and incomplete bulk uploads now write fresh keys.
- Added the twelve [release checks](REPORTS_PREDEPLOYMENT_AUDIT.md) to the default test command. Live verification remains pending.

## 2026-12-21 — Report predeployment audit (local)

- [Hold the release](REPORTS_PREDEPLOYMENT_AUDIT.md) pending fixes for review identity, judge evidence, shared media and conflicting catalog targets. Added standalone release tests and a read-only database check. Runtime behavior is unchanged.

## 2026-12-20 — Report privacy and monitoring Phase 6 (local)

- Added manual, audited redaction for eligible closed reports. General search no longer matches device IDs. Verified privacy lookups use an exact hash header.
- Added an idle lock, memory-only admin token, CSP, pending age indicators and status-only outcome metrics. See the [report desk contract](DATABASE.md#phase-6-report-privacy-and-monitoring).

## 2026-12-20 — Report delivery Phase 5 (local)

- Accepted the Android violence category in ingestion and desk filtering. Checked all five categories, lost responses and rate limits with the companion client against local SQLite. The client now hashes the installation ID, queues temporary failures and only confirms a successful receipt.

## 2026-12-20 — Report desk Phase 4 (local)

- Grouped pending complaints by meme and added case review, masked device identifiers, server-side filters, queue-wide report counts and cursor navigation beyond 250 reports. [Migration 038](DATABASE.md#phase-4-report-queue) indexes status and meme timelines.

## 2026-12-19 — Report submission Phase 3 (local)

- Added request validation, server timestamps, duplicate suppression, device and IP limits and safe error responses for `POST /api/report`. [Migration 037](DATABASE.md#phase-3-report-submission) adds one index without changing existing rows.

## 2026-12-19 — Report moderation Phase 2 (local)

- Added reversible quarantine, authenticated action history, stale-decision rejection and version-checked R2 cleanup retries. See the [migration 036 rollout notes](DATABASE.md#report-moderation).

## 2026-12-19 — Report moderation Phase 1 (local)

- Switched the desk to catalog previews. Permanent removal preserves reports and records incomplete R2 cleanup. Typed bans block reuploads by stored content hash. Default public delivery consistently filters NSFW media. See [the rollout notes](DATABASE.md#report-moderation) for migration 035.

## 2026-12-17

- **Archive 4-Judge Visibility, Consensus Overview, Hold-to-Resolve & >7d 2:0 Keep Settlement**:
  - **Human vs AI Separation (`super/memes.ts`, `CuratorComparisonTable.tsx`, `CuratorResolveModal.tsx`)**: Separated Human Judges 1–3 cleanly from AI Judge (`ai_judge` from `meme_curation` + `ingestion_ai_evaluations`) so `judges_count` / `human_votes_count` count real human votes only (`0..3`), displayed fixed 4-slot judge matrices (`Judge One`, `Judge Two`, `Judge Three` with `PENDING` when unvoted + dashed `AI JUDGE` advisory card), and sorted `Archive` queues human-votes-first (`2` votes -> `1` vote -> `0` votes).
  - **Consensus Overview & Hold-to-Confirm CTA (`corpus.ts`, `bulk-resolve.ts`, `HoldToConfirmButton.tsx`, `CurateSuperDashboard.tsx`, `AdminApp.tsx`)**: Added cached `consensus_breakdown` in `getCorpusSummary()`, clickable SuperAdmin bucket filter pills (`2:0 Keep Ready`, `2:0 Excl Lead`, `2:0 Dup Lead`, `1:1 Split`, `1/3 Votes`, `0/3 AI-Only`, `Has Human Votes`, `3/3 Backlog`), `HoldToConfirmButton` (`1.4s` mouse/touch/keyboard hold or `Shift+B` hold with early-release cancel & `STOP`) running chunked `bulk-resolve` (`<=50`/req) for qualifying `2:0`/`2:1` Keep majorities (`-> active`) and `3/3` backlogs while keeping `0:2` Exclude & `1:1` Splits waiting for Judge 3, plus a read-only Archive Voting Status strip in `/admin`.
  - **Maintenance Cron (`workers/curationMaintenance.ts`)**: Added Step 2b auto-settling `>=7 day` stale `2:0 Keep` leads (`LIMIT 50`) via `applyConsensus(..., { allowTwoZeroKeep: true })` while leaving recent `2:0 Keep`, `0:2 Exclude`, and `1:1` Splits untouched.
- **Majority-Consensus Algorithm End-to-End Audit & Fixes (`5d03f1b`)**:
  - **Live Judge Identity Resolution (`functions/_shared/corpus.ts`, `super/memes.ts`, `super/bulk-resolve.ts`, `workers/curationMaintenance.ts`)**: Replaced broken hardcoded `user-judge1/2/3` checks with `isDesignatedHumanVote()` / `cat_users.username IN ('judge1', 'judge2', 'judge3')` matching (covering live IDs `user-45767420`, `user-4F3313FB`, `user-763C7ACC`), restoring SuperAdmin consensus calculations, bulk conflict auto-resolve, and cron 3-vote settlement.
  - **Duplicate Target Splits & Metadata Integrity (`functions/_shared/corpus.ts`, `super/resolve.ts`, `CuratorResolveModal.tsx`)**: Updated `evaluateConsensus()` to send dissenting `duplicate_of` targets (`D >= 2`) to `conflict` arbitration and return `duplicateOf` when agreed; fixed `resolveActiveMetadata()` to count designated human `keep` votes with canonical tie-breaking and `ai_curation_predictions` + `ingestion_ai_evaluations` fallback; fixed `super/resolve.ts` discarding taxonomy/duplicate metadata on `arbitrate`, unlocked `applyConsensus()` on `conflict` memes + added inline `edit_vote` UI pills, and added `invalidateCorpusCaches(env)` to SuperAdmin mutation endpoints.
  - **Curation Endpoint Auth & Admin Feedback (`save.ts`, `approve.ts`, `AdminApp.tsx`)**: Enforced `401` auth and `403` AI Judge blocks on `/api/curate/save` and `/api/curate/approve`, mapped `ADMIN_API_TOKEN` Admin modal saves to real `judge1` `cat_users.id`, and surfaced real consensus progress in `AdminApp.tsx::handleSaveCuration`.
  - **Legacy Ledger Reconciliation (`runLegacyDataMigration()` in `functions/_shared/corpus.ts`)**: Updated **"Classify Legacy Corpus"** (`POST /api/admin/corpus/migrate-legacy`) to heal `meme_curation_final` contradictions where live `active` memes held stale `'excluded'` rows or `draft` memes held stale ledger rows (`23` legacy rows identified in live D1 audit).

## 2026-12-15

- **Cloudflare Free-Tier Optimization Rollout (`OPT-01..OPT-09`, Migration `034_optimization_indexes.sql`, Audit `v1.2.0`)**:
  - **Migration `034`**: Added 5 additive partial/covering indexes live (`idx_memes_storage_path`, `idx_memes_is_nsfw`, `idx_memes_delivery_random`, `idx_curation_user_status_meme`, `idx_curation_meme_user_status`) with **100% live data preservation parity** (`3,201` memes, all judge curation histories, `573` historical `judge5` rows, and `22` `meme_force_removals` retained).
  - **Analytics KV & Polling (`OPT-01`, `OPT-05`)**: Replaced per-request KV writes with isolate-memory token buckets (`functions/_shared/rateLimitMemory.ts`), derived `/api/analytics/live/health` counts from D1 `android_live_minute`, switched cache busting to O(1) `analytics:epoch`, skipped idle `analyticsAggregator` busts, raised live KV TTL (`3s -> 15s`), and updated `AnalyticsPreviewPage.tsx` to `30s` cached polling.
  - **Corpus & Curation Caching (`OPT-02`, `OPT-03`)**: Consolidated `getCorpusSummary()`, added O(1) `corpus:epoch:v1` read-through KV caching (`functions/_shared/corpusCache.ts`) across Admin/SuperAdmin summaries, `/api/curate/stats`, and `/api/curate/batches` (invalidated atomically on every vote/intake/purge/sync; verified `52ms` warm vs `1,547ms` cold), fixed `/api/admin/memes` `?stats=0`, and skipped summary recounts during passive Admin Vault paging.
  - **Incremental `sync-r2` & Zero-R2-GET Drive Intake (`OPT-06`, `OPT-07`)**: Replaced non-dry-run `sync-r2.ts` full-table path scans with chunked indexed `IN (...)` lookups (`2` rows read for empty slices); extracted `verifyMediaBytes()` (`preverifiedBytes` internal fast-path eliminating R2 `GET` after R2 `PUT` in `drive-bridge.ts` & `gdrivePipeline.ts`); upgraded `scripts/apps-script/meme-capsule-drive-sync.gs` with Drive REST v3 `md5Checksum` + >512KiB `SHA-256` prechecks and `DriveApp` fallback.
  - **Public Delivery & Worker Cron Efficiency (`OPT-04`, `OPT-08`, `OPT-09`)**: Eliminated `TEMP B-TREE` sort on `getRandomMeme()` via `m.is_nsfw = 0` (`2` rows read, `0.80ms`); added KV cache + edge `W/`-compatible `ETag`/`304` on `/api/catalog` (`62ms`) + KV cache on `getDailyMeme()` (`82ms` warm); staged `notificationScheduler.ts` on `*/5 * * * *` with `-4..0` catch-up window + KV `notif:schedules:v1` cache (`wrangler.notifications.toml`) and retired redundant `wrangler.drive.toml` cron trigger.

## 2026-12-13

- **Cloudflare Free-Tier Audit & Explicit-Approval Optimization Registry**: Added [`docs/CLOUDFLARE_RESOURCE_AUDIT.md`](./CLOUDFLARE_RESOURCE_AUDIT.md) (`v1.1.0`) measuring live D1 row reads/writes and worker/KV hotspots, and [`docs/OPTIMIZATION_PROPOSALS.md`](./OPTIMIZATION_PROPOSALS.md) (`v1.0.0`, `OPT-01`..`OPT-09` awaiting owner review/approval), plus added permanent resource-efficiency and audit rules to `AGENT_RULES.md` and `docs/AGENT_RULES.md`.
- **Persisted Admin Pause/Resume & KV Zero-Read Fast Path**: Replaced compile-time `AUTOMATIONS_GLOBALLY_PAUSED = true` lockout with D1 `bot_schedules` + `ANALYTICS_KV` (`automation:pause_state_v1`) persistence and `⏸ Pause All Bots` / `▶ Resume All Bots` controls in `DriveAutomationPanel.tsx`. External pollers (`bot-status?check_only=1`, Apps Script, GitHub Actions `autonomous-curator.yml`) still exit with `0` D1 reads while paused, while live D1 remains paused (`enabled = 0`) at rest until resumed in Admin.
- **Bot Schedule Alignment, WebP-in-`.jpg` Fix & Rolling Batch Ledger**: Aligned `github_actions` countdowns to `:00/:30 UTC`, strictly decoupled Bot 1 Drive crons from Bot 2 AI execution, fixed `.webp`-in-`.jpg` `mime_mismatch` rejections by normalizing R2 storage extensions (`MIME_BY_EXT[sniffedMime]`), batched Apps Script `confirm_relocated_batch`, skipped per-upload `refreshBatchStatus` D1 scans (~`9.5k` rows/pulse saved), bumped safe Apps Script throughput (`35`/15m), and updated `buildBatchPresentation()` + `BatchHistoryDrawer.tsx` / `BatchInfoModal.tsx` to display `OPEN` rolling status, source badges, and `curated_purged_items` breakdowns cleanly.

## 2026-12-11

- **D1 read budget (analytics)**: The daily 5M rows-read limit was being hit most days. Two analytics paths re-read whole tables:
  - **Analytics dashboard polling**: the LIVE tab polled three full scans of `android_analytics_events` every 10 s (`MAX(COALESCE(received_at, timestamp_utc))` and a `COALESCE(...)` "today" filter cannot use `idx_android_events_received_at`). Live endpoints now filter and take `MAX` on `received_at` directly (always set on insert, NOT NULL since migration 015), and today's totals in `/api/analytics/live/summary` come from the `android_live_minute` / `android_live_presence` rollups, as `/api/analytics/trends` already does for the current day.
  - **Other dashboard tabs**: after one manual refresh, every 10 s auto-refresh sent `fresh=1` and bypassed the KV cache, re-running the all-time Android readers. Only a manual refresh bypasses the cache now, and `ANDROID_ANALYTICS_TTL` is 300 s instead of 60 s.
  - **Analytics aggregator cron (every 30 min)**: the Android daily summary filtered with `substr(COALESCE(...))` (full scan) and carried a stray `.bind()` with no placeholder; it now uses `received_at >= date('now', '-1 day')` on the index. The legacy `meme_events` pass (four full scans) is skipped when `MAX(id)` has not moved and the last full pass is under 6 h old; the manual trigger and an admin reset still force it.

## 2026-12-10

- **Global Automation Hard-Pause Lock**: Added `AUTOMATIONS_GLOBALLY_PAUSED = true` / `isAutomationsPaused(env)` in `functions/_shared/driveConfig.ts` checked before any D1 query in `bot-status.ts`, `drive-bridge.ts`, `drive-cron.ts`, `gdrivePipeline.ts`, and `workers/driveAutomationWorker.ts` (`HTTP 423`, 0 D1 row reads/writes), plus disabled `.github/workflows/autonomous-curator.yml` (`schedule` commented out + `if: false`), added `enabled = 1` enforcement to `tryAcquireBotLease()`, and added the paused status banner in `DriveAutomationPanel.tsx`.
- **Apps Script Bridge, GitHub Actions Curator & Rolling 1,000-Meme Batches (Migration 033)**: Added `scripts/apps-script/meme-capsule-drive-sync.gs`, `.github/workflows/autonomous-curator.yml`, `functions/_shared/rollingBatch.ts`, `/api/admin/ingestion/drive-bridge`, `/api/admin/ingestion/bot-status`, `bot_schedules` leases & `1s` local countdown timers, 6 D1 read-optimization indexes, and `aiVisionEvaluator.ts` preset caching + batched writes.
- **Multi-Folder Drive Control & Safe Duplicate Audit (Migration 032)**: Added `extra_folder_ids`, `scan_subfolders`, `parseMemeFilename()` carousel-safe parsing, `formatDriveApiError()` (`SERVICE_DISABLED` 403 link extraction), `POST /api/admin/ingestion/drive-dedup`, and simplified `DriveAutomationPanel.tsx`.
- **Curation Counters, Failures Modal & Non-Repeat Queue Cursors**: Replaced historical AI `evaluated / total` counters with live queue-derived `AWAITING AI` + clickable `FAILURES` inspection/retry modal (`/api/curate/failures`), aligned Human Judge queue counts with live `archive`, added keyset cursoring `(uploaded_at, id)`, and removed the API key encryption password prompt while preserving existing encrypted presets (`dd5a611`).

## 2026-12-03

- **R2 Sync, Force Remove & Blocked Jobs Remediation**: Rebuilt `/api/admin/sync-r2` with full paginated cursoring and Phase 2 unhashed draft verification; fixed `ReferenceError` and D1/R2 cleanup in `/api/cat/force-remove`, `hard-delete.ts`, and `integrity.ts`; added `tsconfig.functions.json` check to `npm run build`; aligned `curate/next.ts` with verified `corpus_status = 'draft'` / `archive` queues; reconciled 252 stalled `archive` jobs via `/api/admin/corpus/migrate-legacy`.

## 2026-11-21

- **Corpus Restructure v2 (Migration 029)**: Enforced 5 mutually exclusive states (`draft`, `archive`, `active`, `conflict`, `excluded`) through single authoritative writer `functions/_shared/corpus.ts` and intake entrypoint `functions/_shared/intake.ts`, enforced by `scripts/check-state-writers.ts`; added Machine 7 ghost row purge (`/api/admin/corpus/reconcile-r2`) and hourly maintenance worker (`workers/curationMaintenance.ts`).

## 2026-11-10

- **Single AI Judge & Legacy Batch Partitioning (Migrations 027 & 028)**: Permanently retired Judge 5 across schema, APIs, and SuperAdmin dashboard, leaving `ai-judge` (`user-judge4`) as sole advisory AI evaluator; grouped legacy unbatched memes into `Legacy Batch 1`–`5` (`1,000` items max) with Human Judge batch queue parity.

## 2026-11-04

- **Admin Console & Ingestion Pipeline Overhaul**:
  - **Decoupled Two-Stage Ingestion**: Separated high-speed media upload (`UPLOAD_CONCURRENCY = 6`) into R2 and D1 draft creation from asynchronous background advisory AI evaluation (`AI_CONCURRENCY = 3`), eliminating upload freezing and drastically speeding up batch intake.
  - **Intake Scale & Chunking**: Increased batch limits to 1,000 files and 2,000 MiB (2 GB). Added D1 parameter and statement chunking (`chunkArray(..., 50)`, `STATEMENT_CHUNK_SIZE = 40`) preventing SQLite parameter overflow errors.
  - **Durable Batch Purge**: Added `deleteIngestionBatch` API endpoint (`DELETE /api/admin/ingestion/batches?id=...`) and `[🗑️ Purge Batch]` button in UI to safely delete abandoned batches and purge private uncurated draft rows.
  - **Concurrent Web Hashing & Telemetry**: Offloaded image hashing to concurrent `crypto.subtle` SHA-256 operations (`Promise.all`); implemented smoothed Exponential Moving Average (EMA) upload speed and ETA telemetry.
  - **Meme Vault Redesign & Resizable Details Drawer**: Relocated misplaced inspector into a dedicated right-side details panel with a draggable splitter handle (`col-resize`, width 320px–750px, localStorage persisted, responsive drawer overlay on mobile).
  - **Embedded Instant In-Panel Curation Dashboard**: Added one-click `🔞 NSFW` toggle with live D1 update, irreversible `🗑️ FORCE REMOVE` (R2 + D1 purge with admin bearer auth), `🎨 EDIT IMAGE` (Konva CAS canvas editor with crop, blur, mosaic, and text tools), `✏️ METADATA` inline editing, Layer 0 editorial actions (`[KEEP]`, `[EXCLUDED]`, `[DUPLICATE]`, `[REVIEW LATER]`), Layers 1–3 taxonomy pills (topics, tone, humour mechanisms), and `[💾 Commit Curation to Database]` button committing directly to D1 without navigating away to `/curate`.
  - **Purged Obsolete Forms & SQLite Constraint Fix**: Completely eliminated the obsolete Add Meme creation portal from Meme Vault and removed invalid `Mythic` rarity option to match SQLite schema `CHECK (rarity IN ('Common', 'Rare', 'Legendary'))`.
  - **Google Drive Multi-Bot Script Team with 2-Folder Quarantine Relocation**: Architected multi-bot team (`driveFolderResolverBot`, `driveFetcherBot`, `dedupSecurityBot`, `ingestionUploaderBot`, `driveRelocatorBot`, `auditLoggerBot`) with zero-egress shortcode/ID regex deduplication and automatic relocation of successfully uploaded files to an `_Uploaded_Memes` subfolder. Failed files strictly remain in root quarantine and are never logged as uploaded in DB.

## 2026-10-13

- **Single-Judge Adoption & Authoritative Finality**: Added `POST /api/curate/approve` allowing human curators to finalize decisions directly into `meme_curation_final` and update `memes` atomically, bypassing SuperAdmin arbitration for approved workflows.
- **Dual Hotkey Force Remove**: Added direct purge via `Shift+Delete` (`POST /api/curate/force-remove`) in `/curate` alongside the modal reason workflow (`Shift+X`).
- **Cross-Codebase Knowledge Sync Architecture**: Established standardized `.knowledge/` sync tooling (`fetch-knowledge` and `update-knowledge` in both PowerShell and Bash) targeting `editorav010-dev/meme-capsule-sync` with metadata tracking in `.knowledge/.knowledge_meta.json`.
- **Database & State Documentation Sync**: Updated migration catalog to 14 total migrations (including `011_force_removals.sql` and `meme_force_removals` table schema).

## 2026-10-09

- Added **Force Remove** feature across `/curate` and `/categorise` portals:
  - Enabled judge/superadmin irreversible deletion (`POST /api/cat/force-remove`) with immediate D1 deactivation (`is_active = 0, status = 'archived'`), audit logging in `meme_force_removals`, and physical R2 media object deletion.
  - Added Neo-Brutalist stage button `⚡ FORCE REMOVE [SHIFT+X]`, Layer 0 action button, global `Shift+X` keyboard shortcut, thumbnail preview confirmation modal, toast feedback, and auto-advance.
  - Added `⚡ FORCE REMOVAL AUDIT` dashboard tab in `/curate` SuperAdmin view with 1-click R2 deletion retry.
  - Added `410 Gone` guard in `/api/curate/save` for force-removed items.
  - **Fixed 171-meme queue collapse regression**: Removed incorrect `is_active = 1` filter in `/api/curate/next`, `/api/curate/list`, `/api/curate/stats`, and superadmin endpoints, restoring the entire 5,000+ unreviewed meme backlog while cleanly excluding `meme_force_removals`.
  - Created architectural context document `docs/FORCE_REMOVE_FEATURE.md`.

## 2026-09-28

- Completed full documentation audit & repository reorganization: all markdown files centralized into `/docs`.
- Synchronized `docs/STATE.md` with true production edge state (Cloudflare Pages, D1 with 13 migrations, R2 CDN, 5 internal workbenches).
- Reconfigured `fetch-knowledge.ps1` and `update-knowledge.ps1` to directly target `docs/MEME_CAPSULE_KNOWLEDGE.md`, eliminating duplicate root/nested markdown files.
- Added public `/api/contact` endpoint in Cloudflare Pages Functions for website contact form submissions.
- Consolidated multi-judge consensus curation, SuperAdmin resolution, AI judge vision loop, and AES-GCM-256 API key encryption across documentation.

## 2026-09-24

- Implemented 3-tier meme partitioning architecture in D1 via Migration 012 (`curation_status` column: `active`, `excluded`, `backlog`).
- Synchronized SuperAdmin Authoritative Resolved with Admin Active counts and live D1 database state.
- Purged removed judge accounts and enforced strict SuperAdmin session validation.

## 2026-05-24

- Verified and documented real-time meme likes feature backend architecture.
- Simplified Admin UI by making collection rows clickable (no need to click 'Edit').
- Added `likes_count` input editor inside the Admin UI edit form.

## 2026-05-04

- Backend migration: Phase 2 redirected from Supabase to Cloudflare R2 + D1.
- Rationale: zero egress bandwidth fees, native Cloudflare bindings, no external vendor dependency.
- Created `PROJECT_STRUCTURE.md` with full directory map and component interaction docs.
- Created `.planning/phases/02-cloudflare-r2-d1-backend/02-PLAN.md` with 8 migration tasks.
- Updated `ROADMAP.md`, `STATE.md`, `DATABASE.md`, and `README.md` to reflect R2+D1 backend.

## 2026-05-02

- Removed the duplicate public `Again` button.
- Renamed the single repeat CTA to `Spawn Another` after a meme is visible.
- Clarified `Daily Drop` as a separate daily curated pick, not a second random action.
- Added `/admin` dashboard for local content management.
- Added admin support for direct URLs, Google Drive links, local file upload previews, editing, deleting, and JSON export.
- Added local admin collection sync for same-browser public app testing.
- Expanded meme metadata types with title, source link, status, media type, and input method.
- Updated Supabase schema to support admin metadata and active/draft/archived status.
- Added `DATABASE.md` to document current and future storage architecture.
- Fixed save/download behavior so memes preserve their original file extension when possible instead of always downloading as `.svg`.
- Fixed public meme display and admin preview rendering so real meme aspect ratios are preserved instead of forced into square crops.
- Started Phase 2 backend work by adding admin Supabase API routes for list/create/update/archive.
- Added Supabase Storage upload API for admin image/video uploads.
- Added backend mode to `/admin` using a session-entered `ADMIN_API_TOKEN`.
- Added `.dev.vars.example` for local Cloudflare/Supabase environment setup.
- Disabled production sourcemaps to keep Cloudflare Pages uploads smaller and reduce deploy upload failures.
