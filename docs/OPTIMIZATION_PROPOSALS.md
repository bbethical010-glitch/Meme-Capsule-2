# Cloudflare Free-Tier & Pipeline Optimization Proposals

**22 December 2026 release hold.** See the [post-retirement findings](BACKEND_POST_ANALYTICS_AUDIT.md). Prioritize canonical media ownership, consistent public exclusions, reliable invalidation and bounded removal. Benchmark grouped historical child cleanup and isolate failed expiry mappings before increasing throughput.

> **Version:** `1.1.0`  
> **Prepared / Updated:** `2026-12-15` (UTC)  
> **Status:** **`IMPLEMENTED ON PAGES & D1 (v1.2.0) — STANDALONE WORKERS & APPS SCRIPT READY FOR DEPLOY`**  
> **Scope Rule:** All approved optimizations (`OPT-01`..`OPT-08`, plus `OPT-09` cron retirement) have been implemented with **100% zero-data-loss parity** verified against the pre-optimization live D1 snapshot (`3,201` memes, all judge curation histories, `573` historical `judge5` rows, and `22` `meme_force_removals` rows preserved intact). See [`CLOUDFLARE_RESOURCE_AUDIT.md`](./CLOUDFLARE_RESOURCE_AUDIT.md) Section 9 for measured post-deploy numbers.

---

## Shared KV limits · 2026-12-31 · implemented locally

[Migration 049](DATABASE.md#kv-budget-rollout) moves curation invalidation to D1, keeps private results local and limits catalogue, daily, Android config and bot publications. Status polling reuses schedule flags. The [resource audit](CLOUDFLARE_RESOURCE_AUDIT.md#18-kv-budgets) supersedes prior KV cost estimates after rollout. Production approval and verification remain pending. Review D1 fallback load and account-wide usage before changing the allowances.

## Analytics retirement and carousel matching · 2026-12-22 · local only

Following the owner's request, the application collection, reporting and aggregation code is archived. Old upload routes cost a Worker request and ignore payloads. The standalone retirement configuration clears the schedule. Preserve SuperAdmin deletion, shared KV, operational judge review and existing data. Arrange continued expiry before release. Drive matching uses indexed continuation pages. See [cost evidence](CLOUDFLARE_RESOURCE_AUDIT.md#15-drive-and-analytics-retirement) and [cutover steps](ANALYTICS_RETIREMENT.md).

## Backend safety follow-up · 2026-12-22 · local only

The [six audit fixes](BACKEND_P0_P1_P2_PREDEPLOYMENT_AUDIT.md) protect storage and judge history, atomically admit new telemetry, replace event-minute buckets and publish rankings in one batch. [New measurements](CLOUDFLARE_RESOURCE_AUDIT.md#14-backend-safety-fixes) replace the earlier upload and ranking assumptions. Reserve migration and cold rebuild capacity separately. Validate CPU on the largest observed ranking set, canonical bucket ownership and retry behaviour on staging. See the later carousel and archived feed checks above.

## P2 release · 2026-12-22 · local only

- Fetch the visible analytics tab and defer retention until visible. Keep distinct counts exact for calendar reports and reuse additive views rollups.
- Combine LIVE summary and insights. Stop polling when paused or hidden and prevent a cursor change from restarting the timer. Share the Drive panel's pending count.
- Reuse short-lived, filter-specific Vault and SuperAdmin totals and simplify grouped dashboard queries. Preserve fresh reads, searches, authorization and moderation checks.

[Local measurements and trade-offs](CLOUDFLARE_RESOURCE_AUDIT.md#12-backend-p2) cover D1 reads, KV operations, UTC boundary corrections and compatibility. [P2 release checks](DATABASE.md#p2-release-checks) require no additional migration.

## P1 release · 2026-12-21 · local only

- [040](DATABASE.md#migration-040-and-p1-release-checks) retires the four composites from 017 after local dashboard comparisons. Keep all event data and the seven remaining indexes. Rebuild the composites if staging shows a regression.
- Read presence by installation groups, count accepted events with SQL increments, restrict consensus work to the archive and group scheduled purges to avoid repeated event scans. Keep three human judges authoritative. Bound the hourly job and continue bulk work via `has_more`.
- Separate private curation changes from delivery changes. Coalesce invalidations inside a single request. Preserve moderation bypass and revision checks. Add the existing KV binding to the standalone Drive and curation Worker configs without changing their schedules.

[Measurements](CLOUDFLARE_RESOURCE_AUDIT.md#11-backend-p1) include extra log writes and internal KV reads.

## P0 release · 2026-12-21 · local only

- Android expiry uses the existing timestamp index and deletes at most 10,000 eligible rows per pass.
- Repeated summary writes are conditional. Daily corrections, removals of empty recent groups, decaying scores and completed hours remain covered.
- Drive duplicate checks use bounded D1 batches. [Migration 039](DATABASE.md#migration-039-and-p0-release-checks) adds four indexes. The optional cron flag now has a matching TypeScript declaration.

[Local measurements](CLOUDFLARE_RESOURCE_AUDIT.md#10-p0-backend-changes--v126--2026-12-21-1754-utc) cover this release. The [full projection](D1-Capacity-Comparison.md) also assumes further changes. See the P1 entry above for the subsequent release.

## Core Optimization Principles (Preserving Functionality First)
1. **Optimize before removing:** Keep every curation safeguard, security validation, consensus rule, notification schedule, and public delivery guarantee unchanged.
2. **Quantify honestly:** Separate **[MEASURED — Live D1]** baselines from **[CALCULATED]** estimates.
3. **Require explicit approval** before changing caching semantics, throttling telemetry, altering Worker schedules, or dropping any database column/table.

---

## Part A: High-Impact Resource Optimization Proposals

### OPT-01: Eliminate Per-Request KV Writes (`kv.put`) on `/api/events` & `/api/analytics/events`
- **Current Implementation & Inefficiency:**
  - `functions/api/events.ts` (`checkRateLimit`) reads AND writes `ANALYTICS_KV` on **every** telemetry request (`1R + 1W` per batch).
  - `functions/api/analytics/events.ts` (`consumeRateLimit` + `recordMetric`) executes **3 KV writes per valid batch** (`ip` rate key, `token` rate key, `accepted` hourly counter — and up to 4 if duplicates occur).
  - Because Cloudflare KV Free Tier strictly caps writes at **1,000 writes/day**, as few as **334 Android analytics uploads/day** or **1,001 web/app batches** exhaust 100% of KV writes quota account-wide.
- **Alternative Approaches:**
  1. **Option 1A [Recommended]: Isolate-Memory Token Bucket + Probabilistic / Batched Sampling (`rateLimit`) + Replace Hourly `recordMetric` KV Writes with In-Memory/D1 Rollup Counter**
     - Keep strict request schema/token/D1 `android_live_presence` per-install quota checks (`MAX_INSTALL_EVENTS_PER_HOUR`), while performing fast burst rate limiting in isolate memory (plus D1 cleanup already present in `android_live_minute` / `android_live_presence`).
     - *Pros:* Drops KV writes from **3–4 per batch to 0** (`100%` KV write reduction); unlimited telemetry throughput without KV `429`/quota failures.
     - *Cons:* Rate-limit burst counters reset per Cloudflare PoP isolate rather than globally across PoPs (acceptable because D1 `android_live_presence` still enforces strict global hourly install caps!).
  2. **Option 1B:** Keep KV rate limiting ONLY when `contentLength` or error spike occurs (`on violation write`, write KV once per 10-minute window only when nearing limit).
     - *Pros:* Global rate limit if triggered; cuts normal KV writes ~95%. *Cons:* Still consumes KV writes on threshold checks or busy PoPs.
- **Estimated Impact (at 500–2,000 telemetry batches/day):**
  - **KV Writes:** `1,500–8,000/day` → **`0/day`** (**100% saved** — eliminates guaranteed Free-Tier KV quota outage).
  - **Risks / Compatibility:** None for normal APK telemetry; D1 install quota in `android_live_presence` remains active.

---

### OPT-02: Cache & Consolidate `getCorpusSummary()` (`~26.5k` D1 Reads/Call) & `/api/curate/stats` (`13.7k` Reads/Call)
- **Current Implementation & Inefficiency:**
  - `functions/_shared/corpus.ts::getCorpusSummary()` executes **12–14 separate SQL queries** (`~26,500` D1 rows read **[MEASURED]**) on every call to `/api/admin/corpus/summary`, `/api/curate/super/summary`, and `/api/admin/memes?stats=1`.
  - `functions/api/curate/stats.ts` reads every row of `meme_curation` (`5,530` rows with `NOT IN`, **[MEASURED] `11,031` rows read**) + `COUNT(*) FROM memes` (`2,676`) = `13,707` rows per open.
- **Alternative Approaches:**
  1. **Option 2A [Recommended]: SQL Consolidation + KV Cache (`30–60s` TTL) with Explicit Write-Through Invalidations**
     - Collapse the 3 per-judge loops in `getCorpusSummary()` into **2 aggregate SQL queries** (one single `GROUP BY user_id, corpus_status` over `meme_curation`, plus one Conditional-SUM `COUNT` query across `archive` memes), cutting raw D1 reads from **`~26,500` down to `~8,000`**, AND cache the summary in `ANALYTICS_KV` for `60s` (invalidating/bypassing via `?fresh=1` or after votes/consensus/purge).
     - Similarly cache `/api/curate/stats` in `ANALYTICS_KV` for `5 minutes` (or `LEFT JOIN` instead of `NOT IN` + cache), reading `0` D1 rows on repeat judge opens!
  2. **Option 2B:** Maintain an incremental `corpus_counters_cache` table in D1 updated inside `transitionMeme()`, `intakeMeme()`, and `purgeMeme()` (`1` row read per summary call).
     - *Pros:* Always exact (`0ms` staleness) with **<10 rows read**. *Cons:* Higher complexity & risk of drift if any edge script touches `memes` directly without updating the counter table (requires careful reconciliation).
- **Estimated Impact (per 100 Admin/Curator dashboard loads/day):**
  - **D1 Rows Read:** `~2,650,000 + ~1,370,000 = ~4,020,000` → **`~150,000–350,000`** (**91–96% reduction**).
  - **KV Ops:** Adds ~100 KV reads + ~15 KV writes/day (trivial within `100k` reads / `1k` writes).
  - **Risks:** Up to `60s` counter lag on passive Admin reloads unless `fresh=1` is passed after mutations (mutations already refresh explicitly).

---

### OPT-03: Optimize `/api/curate/batches` (`7,349` D1 Rows/Call) & Admin Vault Count/Filter Queries
- **Current Implementation & Inefficiency:**
  - `functions/api/curate/batches.ts` joins 7 tables across ALL batches on every Curate queue load (**[MEASURED] `7,349` rows read**). As batches & memes reach `25,000`, this single dropdown fetch climbs past `75,000` rows/call.
  - `functions/api/admin/memes.ts` calls `getCorpusSummary(env)` + `SELECT COUNT(*) FROM memes WHERE is_nsfw = 1` (**[MEASURED] `2,676` full table scan — no index on `is_nsfw`**) + a `3-table LEFT JOIN COUNT(*)` on every filter change.
- **Alternative Approaches:**
  1. **Option 3A [Recommended]:**
     - Pass `include_stats=0` when paginating/searching Meme Vault pages `>1` (summary already fetched on initial tab mount).
     - Pre-compute/maintain `batch` counters in `ingestion_batches` cleanly & only compute AI/Human `COUNT`s for non-completed or recently updated batches (`limit=20` instead of `50`, plus index `idx_memes_is_nsfw` if kept).
  2. **Option 3B:** Replace live 7-table `curate/batches` aggregation with per-batch cached counters + single indexed query against active `batch_id` when selected in `/curate`.
- **Estimated Impact:** Cuts `/api/curate/batches` + Admin Vault pagination reads by **70–85%** (`~10,000` → `~1,500–2,500` rows per session, and avoids quadratic growth at `25k` memes).

---

### OPT-04: Reduce `notificationScheduler.ts` `* * * * *` Cron Cost (`1,440` Worker Requests/Day)
- **Current Implementation & Inefficiency:**
  - `workers/wrangler.notifications.toml` runs **`* * * * *` (`1,440` invocations/day)** even though there are only **3 enabled daily schedules** (`11:00`, `16:30`, `22:30` `Asia/Calcutta` — i.e., **1,431 completely idle wakeups/day**!).
  - Consumes **`1,440` Worker Requests/day** (`1.44%` of shared `100k` quota account-wide) and **`~8,640–17,280` D1 rows read/day** (`notification_schedules JOIN notification_messages JOIN notification_content_files`) simply to check the clock.
- **Alternative Approaches:**
  1. **Option 4A [Recommended — Zero Precision Loss]: Move to `*/15 * * * *` or `*/5 * * * *` + Time-Window Catch-Up (for `:00` and `:30` slots)**
     - Notice all 4 configured schedules end in `:00` or `:30`! Changing `crons` to **`*/15 * * * *`** (`96` runs/day) with a `minuteOffsets` window checking `0..14` minutes (using existing `ON CONFLICT(schedule_id, occurrence_key)` idempotency!) reduces Worker requests by **93.3%** (`1,440` → `96/day`) while supporting `:00, :15, :30, :45` schedules within ≤14m (actually 0s late on `:00` / `:30`!). If custom arbitrary minutes like `:17` are needed, use `*/5 * * * *` (`288/day`, 80% savings).
  2. **Option 4B:** Store active schedule times (`time_local`, `days_of_week`) in KV cache (`notification:schedules`), reading 1 KV key per tick instead of D1 (`0` D1 reads on non-matching minutes!).
     - *Pros:* Keeps 1-minute precision (`* * * * *`) while cutting idle D1 reads from `~17k/day` to **`0/day`**. *Cons:* Still uses `1,440` Worker requests/day unless combined with Option 4A.
- **Recommendation:** Combine **Option 4A (`*/5 * * * *` or `*/15 * * * *` if Admin limits schedules to 5m/15m steps) + Option 4B (KV schedule metadata check)**: cuts D1 idle reads to **`0/day`** and cuts Worker cron requests by **`80–93%`**!

---

### OPT-05: Fix `analyticsAggregator.ts` & `analyticsCache.ts` KV List/Delete Storm & `AnalyticsPreviewPage` `10s` Polling
- **Current Implementation & Inefficiency:**
  - Every `30m` (`48×/day`), `workers/analyticsAggregator.ts` calls `bustAnalyticsCache(env.ANALYTICS_KV)` **even when `legacySkipped: true` AND `androidSummaryRows: 0`** (i.e., zero new data!). Each bust triggers **2 `kv.list()` ops (`96/day`) + `5+` `kv.delete()` ops (`240+/day`)** — burning ~`34%` of KV daily delete/list quotas even with zero traffic!
  - `functions/api/analytics/live/_shared.ts` sets a **3-second KV TTL** (`setCache(..., 3)`), while `AnalyticsPreviewPage.tsx` calls `summary?fresh=1` + `feed` + `insights` every **10 seconds** (`18` req/min = `1,080` req/hr + `~15,000` D1 rows/hr per open browser tab!).
- **Alternative Approaches:**
  1. **Option 5A [Recommended]: Conditional Cache Bust + Clean `Live` Polling Defaults**
     - Inside `analyticsAggregator.ts`, ONLY call `bustAnalyticsCache()` if `processed > 0 || androidSummaryRows > 0`. Even better: instead of `kv.list()`, overwrite/version a single `analytics:epoch` key (`1` KV write only when data changed!).
     - Raise `ANALYTICS_KV` `live:*` TTL from `3s` to `15s`, remove default `?fresh=1` on passive 10s ticks (keep `?fresh=1` ONLY for manual Refresh click), and slow default `AnalyticsPreviewPage` `LIVE` auto-refresh from `10s` to `30s`.
  2. **Option 5B:** Disable automatic KV cache busting entirely when TTL is short (`15m`), relying on TTL expiration (`0` KV deletes, `0` KV lists).
- **Estimated Impact:**
  - **KV Lists:** `96/day` → **`0/day`** (**100% saved**).
  - **KV Deletes:** `240+/day` → **`0/day`** when idle (**95–100% saved**).
  - **Live Analytics Tab D1 Reads / Hour (when open):** Drops by **~70%** (`10s ?fresh=1` → `30s` KV-cached).

---

### OPT-06: Google Drive Collector Transport & Double R2 Read Elimination
- **Current Implementation & Inefficiency:**
  - `drive-bridge.ts` (`action=upload_one`) writes bytes to R2 (`MEMES_BUCKET.put`), then immediately calls `intakeMeme()`, which calls `verifyObject()` -> **`MEMES_BUCKET.get(cleanPath)`** -> reads the entire file back from R2 and recomputes `SHA-256` in Worker memory a second time! At `1,000` Drive uploads, that's `1,000` redundant R2 Class B reads + double Worker CPU hashing.
  - Apps Script `meme-capsule-drive-sync.gs` uses `DriveApp.getFolderById().getFiles()`, which **cannot read `md5Checksum`** without extra overhead and cannot filter/order cleanly by `createdTime` without iterating every existing file linearly.
- **Alternative Approaches:**
  1. **Option 6A [Recommended]: Drive REST v3 + Client SHA-256 Pre-Check + Verified Buffer Pass-Through**
     - In `meme-capsule-drive-sync.gs`, optionally use Drive REST v3 via `UrlFetchApp` + `ScriptApp.getOAuthToken()` (zero Cloud Console needed!) to fetch `(id, name, md5Checksum, mimeType, size)` in a single paged list call AND compute `SHA-256` on candidate files (`Utilities.computeDigest`) before sending multipart bytes over HTTPS — stopping renamed duplicates **100% client-side** before bandwidth or Worker upload!
     - Inside trusted server code (`drive-bridge.ts` -> `intakeMeme()`), add an internal typed parameter allowing `intakeMeme` to verify/use the already-sniffed & already-hashed bytes (`R2 PUT` with `sha256` checksum check or head verification) rather than re-downloading up to `20 MiB` via `R2 GET` 5 milliseconds after `R2 PUT`.
  2. **Option 6B:** Keep `verifyObject()` reading from R2 (`MEMES_BUCKET.get`) for every upload, optimize only Apps Script multi-file batching & `confirm_relocated` batching.
- **Estimated Impact (per `1,000` Drive uploads):**
  - **R2 Class B GETs:** `1,000` → **`0`** (**100% saved** during intake).
  - **Worker CPU:** Halved (single SHA-256 hash instead of 2 per image); eliminates `~20%` wasted HTTP uploads on renamed byte duplicates.
- **Note on Separation:** Simple `confirm_relocated` HTTP batching and `refreshBatchStatus` once-per-run fixes are treated as **bug/throughput fixes** (Step 4), while altering `verifyObject()` R2 read-back behavior (`Option 6A` server pass-through) and `ScriptApp.getOAuthToken()` REST switch await **your explicit approval** here!

---

### OPT-07: Incremental `sync-r2` & Paginated `loadKnownPaths` (Admin R2 Sync)
- **Current Implementation & Inefficiency:**
  - Look at `functions/api/admin/sync-r2.ts#L53-L77`: on **every single paginated chunk** (6 intakes/call = **hundreds of HTTP calls** for 1,000+ objects!), `loadKnownPaths()` executes **`SELECT storage_path FROM memes`** + **`SELECT storage_path FROM ingestion_jobs ...`** (**[MEASURED] `4,678` rows read per call**!). Syncing 600 memes (`100` calls) consumes **`~467,800` D1 row reads**!
- **Alternative Approaches:**
  1. **Option 7A [Recommended]: Targeted Key Lookup (`WHERE storage_path IN (...)`) Instead of Full Table Load!**
     - First call `env.MEMES_BUCKET.list({ limit: 500 })` (up to `500` keys), and query ONLY `memes` / `ingestion_jobs` for keys in that slice (`WHERE storage_path IN (...)` in chunks of `50`, skipping keys that start with prefixes or querying indexed ranges)! Reads **~`50–500` rows instead of `4,678+`** per call (and stays flat even when `memes` has `50,000` rows!). Also add an index on `memes(storage_path)`.
  2. **Option 7B:** Cache the known path set in KV for `10m` during an active sync session (`analytics:sync:paths`).
- **Estimated Impact (syncing 600 new R2 files):**
  - **D1 Rows Read:** `~470,000` → **`~15,000–35,000`** (**93%+ saved**).

---

### OPT-08: Public APK Delivery Protection (`100k` Workers Requests & `getRandomMeme` Temp Sort)
- **Current Implementation & Inefficiency:**
  - `GET /api/random-meme` + `GET /api/memes/random` require **1 Worker request per meme** (unless the APK uses `/api/catalog` deck caching) and our live **`EXPLAIN QUERY PLAN`** (`d1_snapshot_6.json`) showed:
    `SEARCH m USING INDEX memes_active_random_key_idx (is_active=? AND random_key>?)` → `SEARCH f USING INDEX sqlite_autoindex_meme_curation_final_1` → **`USE TEMP B-TREE FOR LAST TERM OF ORDER BY`**!
  - Note: A coordinated APK-side deck-batching & uniqueness plan was already requested separately and paused while prioritizing these core pipeline audits & fixes.
- **Optimization Opportunity:**
  - Serve multi-meme shuffled batches (`GET /api/memes/deck?count=20` or `/api/catalog` edge-cached with ETag/KV) + composite index `memes(corpus_status, is_active, status, is_nsfw, random_key, id)` so `ORDER BY random_key ASC, id ASC` eliminates the Temp B-Tree sort!
  - **Projected Impact:** **10×–20× reduction in Worker Requests** per DAU session once paired with the paused APK deck rollout.

---

### OPT-09: Safe Redundancy, Obsolete Columns, Tables & Cron Workers Audit

> **Policy:** No column, table, or worker will be deleted until you review this dependency map and explicitly approve removal!

| Candidate | Live Size / Rows | What It Currently Does & Code Dependencies | Consequences If Removed | Recommendation |
| :--- | :--- | :--- | :--- | :--- |
| **`workers/driveAutomationWorker.ts`** (`*/10 * * * *`) | `144` runs/day if deployed | Legacy Cloudflare Cron Worker running `mode: "full"` (Google Drive SA + AI Judge). Clashes with Apps Script + GitHub Actions design and ignores `bot_schedules.enabled` (unless patched). | None if Apps Script + GitHub Actions are your permanent runners (saves `144` cron reqs/day + removes risk of Firebase SA `403` errors). | **Recommend Approve Retirement** (keep only as disabled fallback) |
| **Retired `judge5` rows in `ingestion_ai_evaluations`** | **573 rows** | Leftover `'pending'` rows for retired Judge 5 (`0` active code reads — queries filter `judge_key = 'judge4'`). | Zero impact; reduces `ingestion_ai_evaluations` table scan by **~23%**. | **Recommend Approve One-Time Data Purge** (`DELETE ... WHERE judge_key = 'judge5'`) |
| **`22` Legacy `meme_force_removals` rows still in `memes`** | **22 rows** (`5` draft, `16` archive, `1` active) | Leftover rows where `r2_deleted = 1` from pre-v2 Force Remove. Currently skipped by queries (`LEFT JOIN meme_force_removals`), adding join overhead & inflating `total` corpus by 22. | Removes 22 ghost rows from `memes`, fixes the `5`-meme gap in `draft` counts, aligns `total` cleanly. *(Cleanup endpoint `/api/admin/corpus/ghosts` already exists!)* | **Recommend Approve Cleanup** (run existing ghost cleaner cleanly) |
| **`memes.status` & `memes.is_active` & `memes.curation_status`** | `2,676` rows | Legacy pre-Migration-029 columns kept synchronized alongside `corpus_status` and queried by `d1r2.ts::getRandomMeme()`, `batches.ts`, `sync-r2`, and Admin filters. | Dropping now would break `d1r2.ts`, `admin/memes.ts`, and `check-state-writers.ts`! | **DO NOT REMOVE YET** (defer until unified single-column migration) |
| **`ai_cat_decisions`** (table) | **0 rows** | Empty legacy table referenced inside `corpus.ts` `CLEANUP_TABLES` & `admin/ai-stats.ts`. | Low priority (`0` rows consume `~0` read cost); dropping requires updating cleanup/stats lists. | **Keep for now** (zero runtime cost) |
| **`device_tokens`** (table) | **0 rows** | Legacy push token table superseded by `notification_tokens` (`78` rows). Referenced in `api/notifications/register.ts`? | Verify `register.ts` before ever removing; `0` rows = negligible cost today. | **Keep / Verify before deprecating** |
| **`ai_curation_predictions`** (table) | **1,394 rows** | Actively queried in **`corpus.ts::resolveActiveMetadata()`** and **`curate/advisory-save.ts`** and **`curate/next.ts`**! | Removing NOW **breaks advisory topic/tone fallback** when meme promotes to Active! | **KEEP — Do NOT remove** |
| **`cat_decisions`** (table) | **16 rows** | Legacy early judge decision table; historical audit record (`curate/next.ts` does not rely on it for consensus; `corpus.ts` cleans it on purge). | Minimal size (`16` rows); harmless historical artifact. | **Keep** (zero meaningful cost) |

---

## Part B: Combined Savings Estimate (If Approved)

| Resource Quota | Current Daily Estimate *(Moderately Active)* | After Approved Optimizations | Savings % |
| :--- | :--- | :--- | ---: |
| **KV Writes / Day** (`1k` Free Cap) | `500–2,000+` *(hits cap easily)* | **`< 25`** | **~98%** |
| **KV Lists / Deletes / Day** (`1k` Free Cap) | `96 Lists + 240+ Deletes` (idle!) | **`0 Lists, 0–5 Deletes`** | **~98%** |
| **D1 Rows Read (Admin/Curate/Sync)** | `~1.5M–4.5M/day` during active bursts | **`~150k–400k/day`** | **~88–92%** |
| **Worker Cron Requests (`notificationScheduler`)** | `1,440/day` | **`96–288/day`** (`*/15` or `*/5`) | **80–93%** |
| **Drive Sync R2 GETs + HTTP Req/Upload** | `1 R2 GET + 2.3 HTTP/file` | **`0 R2 GET + 1 HTTP/file`** | **55–100%** |

---

## Next Step (Implementation Status as of `2026-12-15`)
- **Implemented & Verified Live on Pages + D1 (`v1.2.0`):** Migration [`034_optimization_indexes.sql`](../d1/migrations/034_optimization_indexes.sql), `OPT-01`, `OPT-02`, `OPT-03`, `OPT-05`, `OPT-06` (`preverifiedBytes`), `OPT-07`, and `OPT-08` (backend delivery index + `ETag` `304` + daily cache).
- **Staged in Repo for Manual Deploy (`OPT-04`, `OPT-06` Apps Script, `OPT-09` Worker Cron):**
  - Deploy `workers/notificationScheduler.ts` (`workers/wrangler.notifications.toml` with `ANALYTICS_KV` + `*/5 * * * *`) and `workers/analyticsAggregator.ts`.
  - Remove/disable cron trigger on `meme-capsule-drive-automation` (`workers/wrangler.drive.toml`).
  - Paste updated [`scripts/apps-script/meme-capsule-drive-sync.gs`](../scripts/apps-script/meme-capsule-drive-sync.gs) in `script.google.com`.
- **Preservation Decisions (`OPT-09`):** Historical `judge5` (`573` rows) and `meme_force_removals` (`22` rows) were intentionally **retained** per owner data-preservation instructions.

### Moderation correctness — 2026-12-19 (local)

Phase 1 prioritizes canonical previews, retained reports and safe delivery. Migration 035 indexes sibling resolution and pending object cleanup. Keep the existing KV cache and ETag behavior with mandatory HTTP revalidation. Measure catalog request volume, KV invalidation failures and R2 cleanup backlog after rollout before considering further changes. See the [resource audit](CLOUDFLARE_RESOURCE_AUDIT.md).

### Report integrity Phase 2 — 2026-12-19

Keep the D1 revision check on warm delivery requests to prevent stale KV from exposing a held meme. Recovery shares the hourly schedule and limits work to three due jobs. Measure backlog age, D1 warm-hit reads and worker headroom before changing the retry budget. Preserve the version and reference checks on every retry. See [resource audit v1.2.3](CLOUDFLARE_RESOURCE_AUDIT.md).

### Public report submission Phase 3 — 2026-12-19

Migration 037 supports both admission checks with one composite index. Use existing response status telemetry to evaluate limits before changing them. Investigate coordinated abuse separately if clients rotate device IDs. Preserve retry idempotency and avoid per-attempt KV writes or persistent IP collection. See [resource audit v1.2.4](CLOUDFLARE_RESOURCE_AUDIT.md).

### Report desk Phase 4 — 2026-12-20

Keep grouping and filtering on the server so counts include older submissions. Check D1 reads and latency on large active queues before considering a maintained case summary table. Such a table would need reconciliation with intake and each moderation transaction. The current implementation relies on existing report rows and indexed reason lookups. See [resource audit v1.2.5](CLOUDFLARE_RESOURCE_AUDIT.md).

### Android report delivery Phase 5 — 2026-12-20

Keep one active request per app and delay the whole queue on Retry-After. Before changing the 20-item limit or eight-attempt budget, review aggregate rejection and retry traffic without logging report text or installation identifiers. See [resource audit v1.2.6](CLOUDFLARE_RESOURCE_AUDIT.md).

### Report privacy and monitoring Phase 6 — 2026-12-20

Use the existing summary query for backlog ages. Aggregate the fixed outcome events in existing logging tools. Compare privacy review latency and D1 reads with and without the exact device header before proposing new indexes. Keep irreversible redaction manual. Any future automated retention schedule needs an explicit policy for evidence preservation and holds. See [resource audit v1.2.7](CLOUDFLARE_RESOURCE_AUDIT.md).

### Destructive report review — 2026-12-21

Keep the versioned R2 read on explicit destructive review only. Measure review counts, cancellation rate, bytes streamed and blocked jobs before considering additional caching. Keep fresh storage keys and verify the stored URL and version on every retry. Review orphaned uploads separately before any cleanup.

### Notification calendar · 2026-12-30

[Resource audit](CLOUDFLARE_RESOURCE_AUDIT.md) covers request-scoped rotation projections and indexed exception lookups. Measure queue requests at actual schedule counts before considering batching. Keep eligibility, revision and stop checks intact. No cron change, data retirement or cross-request caching is proposed.
