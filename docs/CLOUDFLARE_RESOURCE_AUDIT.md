# Cloudflare Free-Tier Resource Audit & Telemetry Reference

> **Version:** `1.3.1`<br>
> **Prepared / Updated:** `2026-12-31` (UTC)<br>
> **Baseline Reference:** `Cloudflare_Free_Tier_Report.docx`, `wrangler.toml`, `workers/wrangler.*.toml`, Live Production D1 Telemetry (`2026-12-13` & `2026-12-15`)  
> **Status:** Authoritative Living Resource Reference (Separate from [`OPTIMIZATION_PROPOSALS.md`](./OPTIMIZATION_PROPOSALS.md))

---

## 1. Plain-Language Executive Summary

Meme Capsule runs its entire backend, admin console, curation workbench, database, image storage, and scheduled push/maintenance jobs on **Cloudflare Free Tier**, coordinated with **Google Apps Script** and **GitHub Actions** for heavy Drive scanning and multi-minute AI judging loops.

Right now, the **single biggest resource risk is Cloudflare D1 daily row reads (5,000,000 rows/day)** and **Cloudflare KV daily writes/deletes (1,000/day)** — NOT R2 storage bandwidth or Pages static hosting.

### Evidence Classification Standard
Every figure in this audit is tagged strictly into one of three categories:
1. **[MEASURED — Live D1]**: Executed directly against production D1 (`meme-capsule-db`) on `2026-12-13` via read-only `SELECT` / `EXPLAIN QUERY PLAN`, reading Cloudflare's returned `meta.rows_read` and `meta.duration`.
2. **[CALCULATED — Code Trace]**: Exact query counts, KV operations, R2 calls, and HTTP requests traced line-by-line from repository source files and multiplied by configured schedules or D1 row counts.
3. **[UNVERIFIED RUNTIME]**: Account-wide totals that require Cloudflare Dashboard / Analytics API access or live mobile production traffic telemetry not stored in D1.

---

## 2. Cloudflare Services & Free-Tier Limits Validated Against Project Config

The attached research brief (`Cloudflare_Free_Tier_Report.docx`) lists the full Cloudflare Free-Tier catalog. Validating against [`wrangler.toml`](../wrangler.toml) and [`workers/`](../workers) confirms which services Meme Capsule **actually binds**:

| Service | Bound in This Repo? | Binding / Target | Free-Tier Ceiling | Verified Constraint Impact |
| :--- | :--- | :--- | :--- | :--- |
| **Cloudflare Pages (Static Assets)** | **Yes** | Vite bundle (`dist/`) | Unlimited requests & bandwidth; `500` builds/month; `25 MiB` max file | Safe headroom (deployments only on git push) |
| **Pages Functions & Standalone Workers** | **Yes** | `functions/api/*` + `workers/*.ts` (`wrangler.*.toml`) | **`100,000` req/day shared account-wide**, `10 ms` CPU time/req, `128 MiB` RAM, `50` external `fetch()` subrequests/req | **Critical shared pool**: cron workers (`notificationScheduler` alone uses `1,440/day`) share the `100k/day` quota with APK users! |
| **Cloudflare D1 (`meme-capsule-db`)** | **Yes** | `DB` (`fc993a84-6a8f-45d8-941a-9577185086ff`) | **`5,000,000` rows read/day**, **`100,000` rows written/day**, `5 GB` account storage (`500 MB`/DB), max `50` D1 queries/invocation | **Highest overload risk**: unindexed joins & repeated dashboard summary queries scan `7k–26k` rows per single click! |
| **Cloudflare R2 (`MEMES_BUCKET`)** | **Yes** | `MEMES_BUCKET` (`memes`) | `10 GB`-mo storage, **`1,000,000` Class A ops/month** (PUT/LIST/DELETE), **`10,000,000` Class B ops/month** (GET/HEAD), **$0 egress** | **Moderate watch**: `verifyObject()` does PUT+GET (+DELETE on reject); `sync-r2` & `reconcile-r2` scan bucket lists |
| **Cloudflare Workers KV (`ANALYTICS_KV`)** | **Yes** | `ANALYTICS_KV` (`078fce53803845b3803845b3803845b3803845b3803845b38` -> `078fce53803845b1a...`) | `1 GB` storage, `100,000` reads/day, **`1,000` writes/day**, **`1,000` deletes/day**, **`1,000` lists/day** | **Fragile write/delete cap**: `/api/events` calls `kv.put()` on *every* request; `analyticsAggregator` runs `kv.list`/`kv.delete` every `30m`! |
| **DO / Queues / Vectorize / Images** | **No** | Not bound | N/A | Not present in `wrangler.toml` or `workers/*.toml` |

---

## 3. Architecture & Resource Flow Map

```mermaid
flowchart TB
    subgraph External["External Runners & Clients"]
        APK["Android APK & Web Public"]
        CUR["Human & AI Curators (/curate)"]
        ADM["Admin Console (/admin)"]
        GAS["Google Apps Script (Every 15m)"]
        GHA["GitHub Actions (Every 30m or >=100 Drafts)"]
    end

    subgraph Edge["Cloudflare Edge (Shared 100k req/day Pool)"]
        PG["Pages Functions (/api/*)"]
        W_NOTIF["notificationScheduler (* * * * * = 1,440/day)"]
        W_ANLYT["analyticsAggregator (*/30 * * * * = 48/day)"]
        W_MAINT["curationMaintenance (0 * * * * = 24/day)"]
        W_DRIVE["driveAutomationWorker (*/10 * * * * = 144/day)"]
    end

    subgraph Storage["Stateful Storage"]
        D1[("D1 SQLite: 17.86 MB\n5M Reads/day | 100k Writes/day")]
        R2[("R2 Bucket: memes\n1M Class A/mo | 10M Class B/mo")]
        KV[("KV: ANALYTICS_KV\n100k R/day | 1k W/D/L per day")]
    end

    APK -->|"random-meme, daily, catalog, events"| PG
    CUR -->|"next, batches, stats, approve/save"| PG
    ADM -->|"summary, memes, bot-status, sync-r2"| PG
    GAS -->|"acquire_lease, precheck, upload_one, heartbeat"| PG
    GHA -->|"bot-status, loop N x drive-cron (ai_only)"| PG

    PG <-->|"Queries & Batch TX"| D1
    PG <-->|"Object Put/Get/List/Del"| R2
    PG <-->|"Rate Limits & Caches"| KV

    W_NOTIF -->|"1,440 ticks/day"| D1
    W_NOTIF -->|"Content JSON fetch"| R2
    W_ANLYT <-->|"Rollups + Cache bust"| D1
    W_ANLYT -->|"list + delete every 30m"| KV
    W_MAINT -->|"Purge & Consensus"| D1
    W_MAINT -->|"Expired purge del"| R2
    W_DRIVE -->|"Optional Cloudflare Cron"| D1
```

---

## 4. Measured Live Production D1 State (`2026-12-13`)

All counts below are **[MEASURED — Live D1]** from production database `meme-capsule-db` (`size_after: 17,862,656 bytes` ≈ **17.04 MiB** / **17.86 MB**, `~3.57%` of D1's `500 MB` DB ceiling):

| Table Name | Live Row Count | Primary Role & Notes |
| :--- | ---: | :--- |
| `memes` | **2,676** | Core corpus: `active: 780`, `archive: 1,495`, `draft: 401` (`0` conflict, `0` excluded). `1,351` legacy rows lack `content_hash` (`778` active + `573` archive). |
| `meme_curation` | **5,530** | Per-judge editorial votes (`judge1: 1,101`, `judge2: 1,720`, `judge3: 436`, `judge4: 2,272`, retired `judge5: 1`). |
| `meme_purge_log` | **4,223** | Permanent purge audit trail (`ghost_row_missing_r2: 2,871`, `force_remove`: `1,252`, `admin_delete`: `100`). Never pruned unless >180d. |
| `ingestion_ai_evaluations` | **2,466** | `judge4`: `1,497` succeeded, `393` pending, `3` failed; retired `judge5`: `573` pending historical rows. |
| `meme_state_log` | **2,176** | State machine transition audit ledger. |
| `ingestion_jobs` | **2,002** | Durable intake jobs (`1,898` uploaded, `104` failed: `102` Drive `mime_mismatch` + `2` `duplicate`). |
| `ai_curation_predictions` | **1,394** | Legacy AI prediction cache (`resolveActiveMetadata` & `advisory-save` still reference it). |
| `drive_file_ledger` | **912** | Google Drive deduplication & relocation tracking (`746` relocated, `102` rejected, `64` duplicate). |
| `meme_events` | **796** | Raw legacy swipe/interaction telemetry (most recent timestamp precedes latest Android telemetry). |
| `meme_curation_final` | **787** | Final settled consensus outcomes backing active APK delivery. |
| `android_analytics_events` | **685** | Android Analytics v1 telemetry (`oldest: 2026-10-24T09:36Z`, `newest: 2026-10-24T10:34Z`). |
| `meme_analytics` | **197** | Aggregated engagement/trending scores read by `/api/admin/analytics/*`. |
| `system_event_logs` | **114** | Pipeline logs (`99` `gdrive_ingestion`, `15` `ai_curation` incl. `2026-12-06` D1 read quota errors). |
| `notification_delivery_runs` | **86** | Push schedule execution receipts (`3` enabled schedules firing daily up through `2026-12-12`). |
| `notification_tokens` | **78** | Registered FCM device tokens. |
| `admin_notifications` | **24** | Persistent Admin alert inbox items. |
| `meme_force_removals` | **22** | Legacy force-removal tombstones still joined to `memes` (`5` draft, `16` archive, `1` active). |
| `ingestion_batches` | **8** | Intake batch metadata (`7` standard + `1` rolling Drive batch `batch-drive-001-752c60`). |
| `cat_decisions` | **16** | Legacy pre-`meme_curation` judge votes (`judge1: 6`, `judge2: 6`, `superadmin: 4`). |
| `corpus_maintenance_runs` | **13** | Last run `2026-12-07 09:38:00` (`actor: admin_token`, `ghost_purge` — no automated worker runs recorded). |
| `ai_cat_decisions`, `analytics_events`, `android_analytics_daily_summary`, `meme_daily_stats`, `device_tokens` | **0** each | Currently empty tables in production. |

---

## 5. Deep Per-Workflow Resource Breakdown

### 5.1 Summary Table: Resource Cost per Execution (`2,676`-Meme Corpus)

| Workflow / Endpoint | Source Basis | Worker Req | D1 Rows Read | D1 Rows Written | R2 Ops | KV Ops |
| :--- | :--- | ---: | ---: | ---: | :--- | :--- |
| **`GET /api/random-meme`** (APK Swipe) | [MEASURED EQP + Code] | 1 | **5–10** *(1–2 D1 queries)* | 0 | 0 *(public URL)* | 0 |
| **`GET /api/catalog`** (Deck Seed) | [MEASURED Live D1] | 1 | **1,560** *(returns 764 active rows)* | 0 | 0 | 0 *(5m Edge Cache)* |
| **`GET /api/daily-meme`** | [MEASURED Live D1] | 1 | **113** *(top 50 JOIN)* | 0 | 0 | 0 |
| **`POST /api/events`** (Swipe telemetry) | [CALCULATED Code] | 1 | 0 | **up to 200** *(1 batch)* | 0 | **1R + 1W** *(per request!)* |
| **`POST /api/analytics/events`** | [CALCULATED Code] | 1 | **2–4** | **2–203** | 0 | **3R + 3–4W** |
| **`GET /api/admin/corpus/summary`** | [MEASURED Live D1] | 1 | **~24,500–27,000** *(12–14 queries)* | 0 | 0 | 0 |
| **`GET /api/admin/memes?stats=1`** | [MEASURED Live D1] | 1 | **~27,500–31,000** | 0 | 0 | 0 |
| **`GET /api/curate/stats`** | [MEASURED Live D1] | 1 | **13,707+** *(scans `meme_curation`)* | 0 | 0 | 0 |
| **`GET /api/curate/batches`** | [MEASURED Live D1] | 1 | **7,349** *(7-table LEFT JOIN)* | 0 | 0 | 0 |
| **`GET /api/curate/next`** (`include_stats=true`, AI/Human) | [CALCULATED + D1] | 1 | **~6,000–12,000** *(with stats)* / **~50–400** *(next only)* | 0–1 | 0 | 0 |
| **`POST /api/admin/sync-r2`** (1 chunk, max 6 intakes) | [MEASURED + Code] | 1 | **4,678** *(full load)* + **~150**/intake | **~18–24**/call | **1 list + 6 GET** | 0 |
| **Drive Apps Script Pulse** (`12` uploads, pre-fix) | [CALCULATED Code] | **28** | **~12,000–18,000** *(precheck + 12× upload/intake/refresh + relocate)* | **~200** | **12 PUT + 12 GET** | 0 |
| **AI Judge GitHub Pulse** (`100` memes = `20` pulses × `5`) | [CALCULATED Code] | **22** | **~18,000–25,000** | **~800–1,000** | **100 GET** *(+ Vision API)* | 0 |
| **`notificationScheduler`** (`* * * * *`) | [MEASURED + Code] | **1,440/day** | **~17,280+/day** idle; +payloads on 3 fire windows | **~15–30/day** | **3 GET/day** | 0 |
| **`analyticsAggregator`** (`*/30 * * * *`) | [CALCULATED Code] | **48/day** | **~200–2,000/day** *(4× full scan on 6h refresh)* | **~20–50/day** | 0 | **96L + 240+ Del/day** |

---

### 5.2 Execution Path Traces & Root-Cause Findings

#### A. Why D1 Daily Read Quotas Previously Triggered on Dec 6 (`D1_ERROR`)
Look at live [`system_event_logs`](./DATABASE.md) row `log-e618aee0` from `2026-12-06 15:50:33`:
> `D1_ERROR: Your account has exceeded D1's free tier daily row read limit.`

Tracing the actual query code explains why this happens quickly when multiple dashboards or bots run together:
1. **`getCorpusSummary()` ([`functions/_shared/corpus.ts`](../functions/_shared/corpus.ts#L546-L805)) runs on EVERY Admin load (`GET /api/admin/corpus/summary` + `GET /api/admin/memes?stats=1` + `GET /api/curate/super/summary`):**
   - Runs **12 to 14 sequential SQL statements**, reading **[MEASURED]** `2,676` (`GROUP BY corpus_status`) + `2,676` (`COUNT(*) FROM memes`) + **`3 × ~2,500–3,300` (`meme_curation` JOINs)** + **`3 × 3,330` (`queue_left` per human judge)** + `1,498` (`ai_judged`) + `1,592` (`ai_ready`) + `2,400` (`ai_failed`) + `3,007` (`archive_ready`) = **~26,500 D1 rows read per call**.
   - Just **200** Admin/SuperAdmin page refreshes or post-action reloads consume **5,300,000 D1 rows — exceeding 100% of the daily quota**.
2. **`GET /api/curate/stats` ([`functions/api/curate/stats.ts`](../functions/api/curate/stats.ts#L53-L100)):**
   - Fetches **every single row** of `meme_curation` (`5,530` rows, reading **[MEASURED] `11,031` rows** via `NOT IN (SELECT meme_id FROM meme_force_removals)`) plus `COUNT(*) FROM memes` (`2,676` rows) = **13,707+ rows read per open** just to aggregate topics/tones in JavaScript!
3. **`GET /api/curate/batches` ([`functions/api/curate/batches.ts`](../functions/api/curate/batches.ts#L28-L86)):**
   - Runs a 7-table `LEFT JOIN` across `ingestion_batches -> ingestion_jobs -> memes -> ingestion_ai_evaluations -> meme_curation -> meme_curation_final -> meme_force_removals`, reading **[MEASURED] `7,349` rows** on every batch dropdown load.
4. **Drive Collector + AI Judge Loop Multiply Writes & Duplicate Reads:**
   - In `drive-bridge.ts`, every `upload_one` request did: ledger lookup + `ingestion_jobs` lookup + `loadTargetedCorpusLookupIndex` + `claimRollingBatchSlot` (read + update + read = 3 queries) + `MEMES_BUCKET.put()` + `intakeMeme()` -> `verifyObject()` (re-reads the exact bytes back via `MEMES_BUCKET.get()` and re-hashes SHA-256!) + `refreshBatchStatus()` (scans ALL jobs in `batch-drive-001-752c60`, reading **`~796+` rows PER UPLOADED FILE**, i.e., **`12 × 796 ≈ 9,552` wasted D1 rows per 12-meme pulse**!).
   - Worse, Apps Script then called `POST /drive-bridge { action: "confirm_relocated" }` **12 separate times** (12 extra Worker requests + 12 D1 updates), and checked `GET /bot-status?check_only=1`.

#### B. Why KV Quotas Are Exposed Even at Moderate Mobile Traffic
Cloudflare Free Tier caps KV at **1,000 writes/day**, **1,000 deletes/day**, and **1,000 lists/day**:
- **`POST /api/events` ([`functions/api/events.ts`](../functions/api/events.ts#L102-L118)):** Performs `kv.get` + `kv.put` for per-device rate limiting on **every single event batch**. **1,001 mobile event batches in a day exhausts 100% of KV writes.**
- **`POST /api/analytics/events` ([`functions/api/analytics/events.ts`](../functions/api/analytics/events.ts#L124-L160)):** Performs **3 separate `kv.put` operations per valid batch** (`rate:ip`, `rate:token`, and `metric:accepted`)! Only **~334 Android telemetry batches/day** exhausts the entire KV write quota!
- **`workers/analyticsAggregator.ts` + `bustAnalyticsCache()` ([`functions/_shared/analyticsCache.ts`](../functions/_shared/analyticsCache.ts#L99-L129)):** Executes on every 30-minute cron tick (**48×/day**), calling `2 × kv.list()` (`96/day`) + `kv.delete()` across **5+ keys (`240+/day`)** even when `legacySkipped: true` and `androidSummaryRows: 0` (zero new events!).
- **`functions/api/analytics/live/_shared.ts`:** Sets a **3-second KV TTL** on live dashboard views, while `AnalyticsPreviewPage.tsx` passes `?fresh=1` every 10s, bypassing reads but writing unused KV entries or hitting D1 17 times per 10s tick.

#### C. Notification Worker Overhead (`workers/notificationScheduler.ts`)
- Deployed live (**[MEASURED] `86` rows in `notification_delivery_runs`, latest `2026-12-12`**).
- Runs **every minute (`* * * * *`) = `1,440` Worker invocations/day (`1.44%` of account-wide 100k request limit)**.
- Each tick runs `SELECT ... FROM notification_schedules JOIN notification_messages ...` (**[MEASURED] `6` rows read/tick = `~8,640–17,280` rows/day** depending on joins), checking a 3-minute delivery window (`-2, -1, 0`) against 3 enabled schedules (`11:00`, `16:30`, `22:30` `Asia/Calcutta`).

---

## 6. Growth Scaling Model (How Usage Scales as Corpus & Traffic Grow)

```mermaid
xychart-beta
    title "Projected Daily D1 Row Reads (Log-Scale Drivers) vs 5M Free Cap (Pre-Optimization)"
    x-axis ["3k Memes / 500 DAU", "10k Memes / 1k DAU", "25k Memes / 5k DAU", "50k Memes / 10k DAU"]
    y-axis "Estimated D1 Rows Read (Thousands/Day)" 0 --> 6000
    bar [450, 1250, 3100, 5800]
    line [5000, 5000, 5000, 5000]
```

| Scale Tier | Active APK Traffic | Admin & Curate Activity | Daily Worker Req (**vs 100k**) | Daily D1 Reads (**vs 5M**) | Bottleneck First Hit |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Today (Baseline)** | Low test traffic | Light curation (`~2,676` memes) | `~2,000–5,000` (2–5%) | `~80k–250k` (2–5%) | **KV writes** (`1k/day`) under Android telemetry burst |
| **Growth (`10k` memes, `1k` DAU)** | `20` swipes/user = `20k` req/day | `2` human judges + `30` Admin views | `~25,000` (25%) | `~1.25M` (25%) | **KV writes** (`analytics/events`) & Admin/Curate stats scans |
| **Scale (`25k` memes, `5k` DAU)** | `20` swipes/user = `100k` req/day | Active curation + Drive batches | **`~105,000` (>100%!)** | **`~3.1M–4.8M`** | **100k Workers Req/day** (APK swipe per-request) & D1 curation/summary scans |
| **Burst Day (`50k` memes)** | Client-cached deck needed | Full curation + R2 sync | Exceeds `100k` unless deck-batched | **Exceeds `5M`** in `getCorpusSummary`/`curate/stats`/`sync-r2` | **Workers Req + D1 Reads + R2 Class A (`verifyObject`)** |

*Basis / Assumptions ([CALCULATED — Code Trace]): Public assumes 1 `random-meme` + 0.1 `events` batch per swipe; Curate assumes 50 `stats`/`batches` loads + 300 votes/day; Admin assumes 30 panel refreshes + 10 vault filters + automated 15m/30m bot schedules.*

---

## 7. Unverified Runtime Unknowns & How to Measure Going Forward

| Unknown Metric | Why Unverified Here | How to Measure & Record |
| :--- | :--- | :--- |
| **Live Cloudflare Workers Account Req/Day** | No Cloudflare Dashboard/GraphQL token in workspace; local Wrangler CLI unavailable to owner. | Cloudflare Dashboard → **Workers & Pages → Overview** (`24h` requests across Pages + 4 cron workers). |
| **Exact R2 Bucket Object Count & Monthly Class A/B Ops** | Scanning full R2 list mutates runtime budget; owner noted ~3.18k objects earlier; D1 holds `2,676` `memes` rows. | Cloudflare Dashboard → **R2 → `memes` Bucket Metrics** OR single read-only `GET /api/admin/corpus/reconcile-r2` during low-traffic hour. |
| **Live APK Production DAU & Swipes/Session** | `android_analytics_events` latest timestamp in D1 is `2026-10-24`; APK repo is separate. | Once new APK analytics release is live, query `android_live_minute` + `android_analytics_daily_summary`. |
| **Exact KV Daily Writes / Deletes / Lists** | Cloudflare KV API does not expose daily op counters in Edge runtime bindings. | Cloudflare Dashboard → **Workers KV → Metrics** (`24h` writes/deletes vs `1,000/day`). |
| **GitHub Actions Private-Repo Minute Burn** | Repo `Meme-Capsule` status/billing minute ledger not queried via GitHub API; public repos get unlimited standard minutes. | GitHub → **Settings → Billing → Actions** (verify `0` minutes used while repo remains public). |

### Ongoing Audit Recording Protocol
1. After any D1 migration, Worker cron change, or Admin/Curate/API query edit, run `node` read-only timing checks against `/api/admin/sql` (`EXPLAIN QUERY PLAN` + `meta.rows_read`).
2. Update the **Changelog** below with version increment, UTC timestamp, before/after SQL plans & `rows_read`, measured/estimated impact, and any new risks before marking the task done.

---

## 8. Versioned Audit Changelog

| Version | Timestamp (UTC) | Change Summary & Root Findings |
| :--- | :--- | :--- |
| **`v1.0.0`** | `2026-12-13T18:00Z` | **Initial Baseline Audit Post-Migrations 021–033.** Measured live production D1 (`2,676` memes, `17.86 MB`), verified `4` cron Worker configs, measured `getCorpusSummary` (`~26.5k` rows), `curate/stats` (`11k+` rows), `curate/batches` (`7.35k` rows), identified `events` / `analytics/events` / `analyticsCache` KV write/delete storms, and uncovered multi-bot pause/schedule/rolling-batch bugs. |
| **`v1.1.0`** | `2026-12-13T18:45Z` | **Multi-Bot Bugfix Pass (Code + Tests Verified).** Replaced compile-time lockout with persisted D1 `bot_schedules` + `ANALYTICS_KV` (`automation:pause_state_v1`) fast-path (`0` D1 reads when paused while preserving live Admin UI counters); aligned `github_actions` countdowns to `:00/:30 UTC`; strictly decoupled Bot 1 Drive cron from Bot 2 AI; eliminated per-file `refreshBatchStatus` (~`796+` wasted D1 rows/upload -> 1 call/pulse) and per-file `confirm_relocated` calls (`confirm_relocated_batch`); fixed WebP-in-`.jpg` `mime_mismatch` R2 key normalization; raised Apps Script throughput bound (`MAX_UPLOADS_PER_RUN = 35`). Trade-off optimizations **OPT-01..OPT-09** remain in [`OPTIMIZATION_PROPOSALS.md`](./OPTIMIZATION_PROPOSALS.md) awaiting owner approval. |
| **`v1.2.0`** | `2026-12-15T12:15Z` | **Full Zero-Data-Loss Optimization Rollout (`OPT-01..OPT-09` + Migration `034_optimization_indexes.sql`).** Applied 5 additive covering/partial indexes to live D1 (`0` rows modified, `100%` data parity vs pre-opt snapshot across `3,201` memes & all judge votes); eliminated per-request KV writes & `kv.list`/`kv.delete` storms; added O(1) `corpus:epoch:v1` read-through KV caching (`getCorpusSummary` `52ms` warm / `0` D1 reads vs `1,547ms` cold); replaced full-table `sync-r2` path scans with indexed slice `IN (...)` lookups (`2` rows read for missing keys); eliminated redundant R2 `GET` after `MEMES_BUCKET.put` in Drive intake; added `ETag` / `304` on `/api/catalog` (`62ms`) + KV cache on `/api/daily-meme` (`82ms` warm vs `869ms` cold); removed `TEMP B-TREE` sort from `getRandomMeme()` (`idx_memes_delivery_random`: `2` rows read, `0.80ms`); staged `*/5` + KV schedule cache on `notificationScheduler.ts` and retired redundant `wrangler.drive.toml` cron. |
| **`v1.2.1`** | `2026-12-17T18:05Z` | **SuperAdmin Consensus Breakdown, 4-Judge Matrix & >7d `2:0 Keep` Settlement (`corpus.ts`, `super/memes.ts`, `super/bulk-resolve.ts`, `workers/curationMaintenance.ts`).** Added Consolidated Query E (`consensus_breakdown`) inside cached `getCorpusSummary()` (`[MEASURED]` ~`12.6k` D1 rows on cold cache miss / **`0` D1 reads** on `60s` warm KV via `corpus:epoch:v1`); added `/admin` Archive Voting Status strip consuming existing `useCorpusSummary()` with **`0` extra requests**; scoped `super/memes` vote-count `LEFT JOIN` strictly to `archive` / consensus subfilters using `idx_curation_user_status_meme` (`c.user_id IN (...)`) plus 1 batch `<=20`-meme `ingestion_ai_evaluations` lookup; bounded `bulk-resolve` to `<=50`/req chunks; added hourly `LIMIT 50` stale `>=7d 2:0 Keep` settlement to `workers/curationMaintenance.ts` (`LIMIT 50`, leaving `0:2 Exclude` and `1:1 Splits` untouched). Verified via `120/120` Vitest + `9/9` consensus script + build. |
| **`v1.2.12`** | `2026-12-23T09:15Z` | **Remote App Version Gate & Play Console 24h Stability Sync (`GET /api/app-config` + `/api/admin/app-config/sync-play` + Migrations `044`–`045`).** Added KV-read-through (`public:app_config:v1`, 300s TTL) backed by `app_config` (`0` D1 reads when warm, fail-open fallback to `31`) with `Cache-Control: no-store, no-cache, must-revalidate`, plus 30m GitHub Actions Play Console sync (`48` req/day) enforcing a 24h crash-testing buffer before once-per-version FCM push over existing `notification_tokens`. Verified locally via 8 tests in `tests/appConfig.test.ts`. |
| **`v1.2.13`** | `2026-12-23T10:45Z` | **`getCorpusSummary()` SQL/Index + Dashboard Caller Optimization (`Migration 046`, `corpus.ts`, `corpusCache.ts`, `AdminApp.tsx`, `CurateSuperDashboard.tsx`).** Replaced full `memes` scans (`OR corpus_status IS NULL`) and correlated `ingestion_ai_evaluations` subqueries (which used `idx_ingestion_ai_eval_judge_state` without `meme_id`, reading `~253.46k` rows/call in Query C) with `m.corpus_status = 'draft'`/`'archive'`, single `LEFT JOIN ingestion_ai_evaluations`, unary `+c.user_id`/`+c.corpus_status` and non-`DISTINCT` aggregates in Query E (`~14.59k` rows/call -> single-seek covering scans), backed by `idx_memes_corpus_id` & `idx_ingestion_ai_meme_judge_state`. Added per-isolate single-flight coalescing in `readThroughCorpusCache`, eliminated `AdminApp` double-fetch (`stats=0` on `fetchVaultMemes` + `autoFetch: false`), and decoupled `CurateSuperDashboard` filter/page/search reloads from `/api/curate/super/summary`. Verified locally via `npm run build` + `198/198` Vitest checks across 8 suites. |
| **`v1.2.14`** | `2026-12-24T19:30Z` | **Notification Control Room Legacy Reconciliation, `send-push` Retirement & Paging Tune (`notificationMigration.ts`, `control.ts`, `notificationDispatch.ts`, `send-push.ts`, `NotificationRoom.tsx`).** Added dry-run + atomic legacy reconciliation (`action: "reconcile"`) migrating R2 `notification_content_files` and `notification_content_rotation_state` into `043` D1 tables with zero R2 parsing at dispatch (`0` R2 ops per cron run), retired `POST /api/admin/send-push` (`410`), and raised `deliver()` `pageSize` from `20` to `35` (`<= 36` external subrequests/invocation within the `50`-subrequest Free ceiling). Verified locally via `npm run build` and `notificationControl.test.ts` (`10/10` tests). |

---

## 9. Release `v1.2.0` (`2026-12-15`) — Before vs After Resource Audit (`OPT-01`..`OPT-09`)

### 9.1 Reason & Problem Addressed
Following owner approval of `implementation_plan_optimizations_safe_rollout.md` (`OPT-01..OPT-09`), Meme Capsule risked exhausting D1 daily row reads (`5M/day`), KV daily writes/deletes/lists (`1k/day`), and Workers request/R2 Class B budgets during telemetry spikes, Admin/Curator sessions, R2 syncs, and idle notification ticks — while requiring **100% preservation** of `3,201` memes, all Human (`1, 2, 3`) and AI (`judge4`) curation rows, historical `573` `judge5` rows, `22` `meme_force_removals`, `4,223` purge logs, notification schedules, and active public APK contracts.

### 9.2 Before vs After Comparison (Measured Live vs Calculated)

| Optimization | Before (`v1.1.0`) | After (`v1.2.0`) | Measured / Calculated Basis & Impact |
| :--- | :--- | :--- | :--- |
| **`OPT-01` & `OPT-05` Analytics KV & Polling** | `/api/events` (`1R+1W` KV/req); `/api/analytics/events` (`3R+3-4W` KV/batch); `bustAnalyticsCache` ran `2× kv.list + 5+ kv.delete` every `30m`; `AnalyticsPreviewPage` polled every `10s` w/ `?fresh=1` | Isolate-memory rate limiting (`rateLimitMemory.ts`); health counters read D1 `android_live_minute`; O(1) `analytics:epoch` key; `ANALYTICS_KV` live TTL `3s -> 15s`; `analyticsAggregator` skips bust when idle; UI defaults `30s` passive cached | **[CALCULATED — Code Trace + 7/7 Unit Tests]** **`0` KV writes/deletes/lists per telemetry batch** (`~99%` KV quota reduction); `0` idle cron KV lists/deletes. |
| **`OPT-02` & `OPT-03` Corpus Summary, Stats & Batches** | `getCorpusSummary()` ran 12–14 SQL queries (`~26.5k` rows); `/api/curate/stats` read `11,031` `meme_curation` + `2,676` `memes` rows; `admin/memes.ts` scanned `3,201` rows for `is_nsfw=1` & ignored `?stats=0` on Vault pagination | Migration `034` covering/partial indexes; `getCorpusSummary` consolidated (grouped votes + combined aggregates); O(1) `corpus:epoch:v1` KV cache (`corpusCache.ts`) + invalidation across all writers; `/api/curate/batches` default `limit=20` & 30s KV cache; `AdminApp` passes `?stats=0` on passive paging | **[MEASURED — Live Production `meme-capsule-eww.pages.dev`]** Summary cold `1,547 ms` -> **warm KV `52 ms` (`0` D1 reads, `-96.6%` latency)**; `/api/curate/stats` cold `621 ms` -> **warm KV `53 ms` (`-91.5%`)**, cold vote scan drops from `11,031` -> **`5,559` rows**; `idx_memes_is_nsfw` reads **`83` rows (`0.34ms`)** instead of `3,201` (**`-97.4%`**); `consolidated_votes` reads `5,530` rows (`0.51ms`) in `1` query via `idx_curation_user_status_meme`. |
| **`OPT-04` & `OPT-09` Notification & Drive Crons** | `notificationScheduler` ran `* * * * *` (`1,440/day`) hitting D1 every minute; `wrangler.drive.toml` scheduled redundant `*/10 * * * *` cron (`144/day`) | `wrangler.notifications.toml` bound to `ANALYTICS_KV` + **`*/5 * * * *`** (`288/day`) with `-4..0` catch-up window + KV `notif:schedules:v1` cache (D1 fallback intact); `wrangler.drive.toml` cron commented out | **[CALCULATED + 3/3 Unit Tests — Staged Pending Worker Deploy]** Cuts cron invocations **`80%` (`1,440 -> 288/day`)** + idle D1 schedule reads to **`0` on warm KV ticks**; preserves `573` `judge5` & `22` `meme_force_removals` rows `100%`. |
| **`OPT-06` Drive Intake & Apps Script** | `drive-bridge` (`upload_one`) + `gdrivePipeline` ran `MEMES_BUCKET.put` then `verifyObject` -> redundant `MEMES_BUCKET.get`; Apps Script used slow `DriveApp` without `md5Checksum` | `verifyMediaBytes()` checks held `Uint8Array` bytes directly when `preverifiedBytes` passed by internal server PUT paths; `meme-capsule-drive-sync.gs` uses Drive REST v3 (`md5Checksum`) w/ `DriveApp` fallback + pre-POST `sha256` check >512KiB | **[CALCULATED + 17/17 Intake/Bridge Tests]** **`0` R2 Class B GETs during Drive/Pipeline PUTs** (`1,000 -> 0` per 1k uploads); halves SHA-256 hashing CPU; blocks renamed byte duplicates before multipart transfer. |
| **`OPT-07` Incremental `sync-r2`** | `loadKnownPaths()` loaded every `memes` & `ingestion_jobs` path on every chunk (`4,678+` rows/call) | Non-dry-run `phase === 'r2'` queries `WHERE storage_path IN (...)` over chunks of `45` keys (supporting leading `/`) via `idx_memes_storage_path`; invalidates corpus KV cache on changes | **[MEASURED EQP + 6/6 Pipeline Tests]** `sync_r2_slice_lookup` uses `idx_memes_storage_path`, reading **`2` rows (`0.54ms`)** for empty slices instead of `4,678+` full-table scan (**`>95%` saved across multi-chunk syncs**). |
| **`OPT-08` Delivery Index & Catalog/Daily Caching** | `getRandomMeme()` used `IS NULL OR m.is_nsfw = 0` forcing `TEMP B-TREE FOR LAST TERM OF ORDER BY`; `/api/catalog` lacked `ETag` `304` & KV cache; `/api/daily-meme` hit D1 every request | Zero-NULL `m.is_nsfw = 0` hits `idx_memes_delivery_random`; `/api/catalog` KV-cached + `ETag` (`If-None-Match -> 304 Not Modified`, handling edge `W/` prefix); `getDailyMeme` KV-cached (`public:daily:<date>`) | **[MEASURED Live Edge + EQP]** `random_delivery` reads **`2` rows (`0.80ms`) with 0 `TEMP B-TREE` sort**; `/api/catalog` (`764` items) `531ms` cold -> **`304 Not Modified` in `62ms`**; `/api/daily-meme` `869ms` cold -> **`82ms` warm (`0` D1 reads, `-90.6%`)**. |

### 9.3 Issues Discovered & Resolved During Implementation
1. **`referenceError: purgedCount is not defined` in `runLegacyDataMigration`**: Caught immediately by `tests/pipelineAuditFixes.test.ts`; fixed so `runLegacyDataMigration()` invalidates `ANALYTICS_KV` unconditionally prior to recomputing `afterSummary`.
2. **Void `MemoryR2.put()` in unit test mocks vs real R2**: Tightened R2 write integrity check to reject `putObj === null` or mismatched `putObj.size` without failing void mocks.
3. **JSDoc `*/5` syntax trap in `workers/notificationScheduler.ts`**: Commenting `(*/5 * * * *)` inside `/** ... */` closed the block comment early; replaced with prose description (`vitest` caught immediately).
4. **Cloudflare Edge Weak `ETag` Conversion (`W/"..."`)**: Cloudflare gzip compression automatically prefixes `W/` onto strong `ETag`s; updated `/api/catalog` `If-None-Match` matcher to normalize `W/` so conditional requests still return `HTTP 304`.
5. **Test schema parity (`curationCountersSync.test.ts`)**: Added `excluded_at`, `purge_at`, `exclusion_reason`, and `meme_state_log` to the KV-invalidation test fixture so full `transitionMeme('draft' -> 'archive')` ran cleanly inside Vitest.

### 9.4 Known Limitations & Pending Owner Actions
- **Isolate-Memory Rate Limiting (`OPT-01`)**: `rateLimitMemory.ts` enforces burst caps per Cloudflare PoP isolate (`MAX_ENTRIES = 10,000` LRU) rather than globally across PoPs; global per-install hourly limits remain strictly enforced in D1 `android_live_presence` (`events.ts`).
- **Up to 30–60s Soft Lag on KV Write Error**: If `ANALYTICS_KV.put(CORPUS_EPOCH_KV_KEY)` ever throws transiently during a vote, `corpusCache.ts` short TTLs (`30s` batches / `60s` summary / `300s` catalog) bound worst-case staleness automatically, while `?fresh=1` always bypasses cache.
- **Pending Owner Deployment Outside Auto-Built Pages**:
  1. Standalone Cloudflare Workers (`workers/notificationScheduler.ts`, `workers/analyticsAggregator.ts`, `workers/wrangler.notifications.toml`, `workers/wrangler.drive.toml`) do **not** auto-deploy on Pages `git push` and must be deployed via Cloudflare Dashboard / Wrangler (`ANALYTICS_KV` binding + `*/5 * * * *` cron on Notifications; disable cron on Drive worker). Until deployed, `notificationScheduler.ts` remains safely on its previous `* * * * *` deployment with 0 downtime.
  2. Copy-paste updated [`scripts/apps-script/meme-capsule-drive-sync.gs`](../scripts/apps-script/meme-capsule-drive-sync.gs) to `script.google.com` when ready to enable Drive REST v3 `md5Checksum` + client `SHA-256` pre-checks.

### v1.2.2 — Report moderation Phase 1, 2026-12-19 12:06 UTC (local)

**[Calculated from source]** The desk replaces submitted previews with a single indexed left join for up to 250 reports. A report purge replaces linked report deletions with a status update and adds one successful R2 acknowledgement write. Blacklisting adds up to two indexed inserts. Verification checks the schema once per compatible database binding instance and adds one indexed hash lookup per verified upload. R2 sync checks each new candidate against the partial cleanup index before reading bytes. No extra cron, R2 listing or polling was added.

Moderation advances the cache epoch once. Failed epoch writes can trigger up to four public KV deletes. Catalog HTTP revalidation can increase Worker invocations, while warm KV and ETag responses still avoid catalog D1 reads. No production usage measurements or savings claims. Local D1, R2 and KV emulation passed. Live schema and regional propagation remain unverified.

### v1.2.3 — Report integrity, 2026-12-19 12:21 UTC (local)

**[CALCULATED — Code Trace]** Phase 1 relied on KV epochs for public cache hits and manual recovery for incomplete deletions. Phase 2 adds one indexed latest-decision lookup to each daily or catalog request, including 304 responses, plus indexed hold probes during public selection. Cold bindings verify up to three schemas with PRAGMA. Cache hits continue to skip the full selection query. KV keys, TTLs and epoch writes remain unchanged. The cached revision protects against stale KV while preserving emergency key eviction for other flag writers.

A decision inserts one history row plus one per automatically resolved sibling. Quarantine and restore add one hold mutation each. A bucket purge adds one job, one claim, one completion update and two R2 HEAD operations on the normal path. A retry adds at most one HEAD and one delete, plus indexed receipt and reference checks. These are logical operations before index maintenance. Migration builds two partial reference indexes on memes and backfills unfinished report receipts. Account for index build and ongoing write costs.

The existing hourly schedule adds 24 due-job queries per day and handles up to 72 scheduled attempts per day. Immediate and explicit retries are additional. There is no extra scheduled invocation or browser polling. Local SQLite query plans used the partial delivery, due-job and media reference indexes. Local emulation confirmed recovery after a simulated R2 failure.

**[UNVERIFIED RUNTIME]** Production latency, row counts, quota headroom and backlog size are unknown. Monitor the worker summary, blocked jobs, D1 reads on warm hits and KV errors. Version checks reduce risk from key reuse but concurrent object replacement between HEAD and delete remains possible. No live migration or deployment occurred.

### v1.2.4 — Public report submission, 2026-12-19 12:30 UTC (local)

**[CALCULATED — Code Trace]** Phase 2 inserted every truthy submission. Phase 3 bounds JSON buffering to 8 KiB and rejects invalid or burst-limited requests before D1. An accepted report uses one conditional insert with two recent-device index probes and one extra index entry. A duplicate or exhausted device quota writes no report row and adds a second statement to retrieve the original ID or compute the retry delay. Migration 037 builds one index over existing reports. No new KV operations, R2 requests, scheduled runs or outbound services are involved.

**[MEASURED — Local]** SQLite query plans used `idx_reports_device_created` for both probes. Miniflare stored one row for 12 concurrent identical requests. When 13 distinct requests competed for nine remaining slots, nine were admitted and four were throttled. The D1 quota still applied after resetting the in-memory limiter in tests.

**[UNVERIFIED RUNTIME]** Production row costs, burst rates, false positives on shared networks and client versions remain unmeasured. Isolate burst counters reset on eviction or restart. Rotating device identifiers or using distributed clients can circumvent individual limits. Observe 400, 413, 415 and 429 rates and D1 budgets after rollout. Confirm the index before deployment to avoid scanning historical submissions.

### v1.2.5 — Report desk, 2026-12-20 16:56 UTC (local)

**[CALCULATED — Code Trace]** Previously the desk fetched 250 reports and filtered only that page. It now displays up to 25 cases or reports per page and requests one extra row to determine whether another page exists. The first page uses an ID ceiling lookup, status totals and a page query. Continuation requests reuse counts and the cursor ceiling. A case review also looks up its representative report. These figures exclude schema checks. Search waits 350 ms after typing stops. There is no background polling, new cron, KV write or bucket operation. Migration 038 builds two composite indexes and adds two index entries per new report. A status change also updates the status index.

**[MEASURED — Local]** On 10,000 synthetic pending reports across 1,000 memes, SQLite initially scanned the matching status range twice in the case page query. The final plan grouped it once and used indexed lookups for reason counts on the selected page. A separate summary query counts matching reports when requested. Chrome and Miniflare verified paging, filtering and single-preview review with 323 synthetic reports.

**[UNVERIFIED RUNTIME]** Grouping, distinct counts and literal search can read many matching rows even on a short page. Total Worker requests may rise as moderators page and filter. Measure D1 rows read, duration, index maintenance and search volume in production before estimating savings. Device counts reflect submitted identifiers and may be influenced by abuse.

### v1.2.6 — Android report delivery, 2026-12-20 17:16 UTC (local)

**[CALCULATED — Code trace]** The earlier app attempted one POST even when offline and displayed success regardless of the result. A foreground queue now retries transient failures with backoff, up to eight attempts per submission over 24 hours. Retry-After pauses the device queue. The violence category previously returned 400 before D1. It now uses the existing admission query, duplicate check and insert path. No migration, polling endpoint, cron, KV or R2 operation was added.

**[MEASURED — Local]** Five distinct client labels each produced one SQLite row after an initial request and replay. Replaying an unlinked submission after losing its receipt retained one row. The eleventh distinct report from one device within an hour returned 429 and left ten rows.

**[UNVERIFIED RUNTIME]** Retries can increase Worker requests and D1 reads during outages. The receipt check limits duplicate writes within the existing window. Production volume, latency and native network behavior remain unmeasured.

### v1.2.7 — Report privacy and operations, 2026-12-20 17:27 UTC (local)

**[CALCULATED — Code trace]** Previous queue summaries counted statuses. The same query now computes the oldest pending timestamp and two age counts. The privacy queue uses the existing cursor, status/time and device/time indexes and checks the hold table. One manual redaction reads the target then batches one history insert and one report update, including index maintenance. The first redaction for a database binding also checks report columns. Fixed-label outcome logs replace the need for new per-attempt D1 counter writes. No cron, polling, KV, R2 or additional service binding was added.

**[MEASURED — Local]** With 10,000 synthetic reports, an initial individual queue request with totals issued three statements after schema checks. The status summary scanned the covering status/time index and counted 3,333 pending reports. The exact hash privacy query used the device/time index and returned 67 eligible matches across all pages. Chrome and Miniflare tested a confirmed redaction, cancellation and session locking with 323 reports.

**[UNVERIFIED RUNTIME]** Broad privacy queries can scan many closed reports and probe holds for each candidate. Additional aggregations increase CPU work. Monitor actual D1 reads, CPU, log sampling and volume before estimating costs. No live traffic, deletion or deployment was used.

### v1.2.8 — Destructive report review, 2026-12-21 09:09 UTC (local)

- [CALCULATED] The original action used a PATCH, one scheduling HEAD and a cleanup HEAD. Each individual R2 review adds one authenticated request, one D1 join by report ID and one Class B GET streaming the object. Confirmation moves the scheduling HEAD to version verification. Cleanup retains its HEAD. A cancellation consumes only the review work. Queue reads add no bucket calls.
- [CALCULATED] Each report purge replaces the judge evidence DELETE with an indexed existence check inside the receipt insert. No new tables, cron runs, polling, KV writes or extra PUTs. Fresh upload keys prevent replacement during cleanup. An interrupted upload can leave an orphan that requires reconciliation.
- [MEASURED locally] All twelve release tests passed. Synthetic Workers blocked ambiguous targets and shared media and completed a verified retry. The default suite checks that browsing the queue makes zero review GETs.
- [UNVERIFIED] Live operation counts, bandwidth, configuration, backlog and external writers. The extra transfer scales with selected media size. A missing public base blocks deletion. Older destructive clients require a refresh.

## 10. P0 backend changes · v1.2.6 · 2026-12-21 17:54 UTC

**Local verification only.** The [capacity comparison](D1-Capacity-Comparison.md) preserves the earlier projection including candidate P1 work. This release keeps the raw Android indexes, retention settings, cron schedules, judge consensus, notification delivery and app telemetry unchanged. [Release checks and migration 039](DATABASE.md#migration-039-and-p0-release-checks) are pending on Cloudflare.

| Operation | Previous local cost | New local cost | Measurement |
| --- | ---: | ---: | --- |
| Expiry check, 90,000 retained events, none expired | 90,001 reads | 2 reads | [MEASURED] Local SQLite cursor replay and D1 emulator. Fifty late expired events took 201 reads and 50 deletes in the new query. |
| Repeat full aggregation over the historical fixture | 11,147 reads and 5,378 writes | 7,486 reads and 1,160 writes | [MEASURED] Local workerd replay with 1,147 legacy events and 685 older Android events. Time-based score changes can vary. |
| Warm 25-file Drive bridge precheck, missing shortcodes | 164,294 reads and 60 calls | 3,515 reads and 6 calls | [MEASURED] Historical fixture replay. The old call count exceeds the Free ceiling. The new 100-file request used 4,340 reads and 10 calls. |
| Drive lookup helper alone, 25 files, 4,000 synthetic ledger records | 165,052 reads before indexing | 275 reads with 039 | [MEASURED] Same batched code on both sides in Miniflare. Excludes bridge overhead. |
| Second-day history plus 87 regular users on day three | 17,382 Android summary writes | 600 Android summary writes | [CALCULATED] 48 local passes with 45 events per user. Rollup reads rose from 707,032 to 1,267,163 because of complete event-day reconciliation. Expiry reads fell from 500,703 to 96. |

**Trade-offs.** The worker uses event timestamps to find the oldest expired rows. It groups full days affected by late receipts and removes stale groups for today and yesterday in the same D1 batch. It avoids partial oldest-hour updates. The aggregate change counters now count material changes. The run marker still tracks refresh time. Cache invalidation for changed summaries remains in place. A timed-out ranking pass cannot advance its completion marker.

Drive batches preserve per-statement row costs. Lookup failures return an error before ingestion, allowing a retry. The indexes add storage and maintenance writes. Building them on a reduced fixture without historic ledger entries took 18,406 reads and 6,441 writes. A 50-file intake and review replay used 6,213 writes versus 6,013 previously. Budget for the real ledger before release. No new external Worker requests, KV operations, R2 operations or cron triggers were introduced.

**[UNVERIFIED]** Production row distributions, cache hit rates, account usage, remote migration status and full provider integration remain unknown. The Free invocation budget also applies to workflow steps outside duplicate lookup. An index build and actual expiry consume writes. Never treat a projected DAU ceiling as a guaranteed production capacity.

## 11. Backend P1

**v1.2.7 · 2026-12-21 18:15 UTC · local verification only**

P1 targets index maintenance on every Android event, repeated presence reads, historical vote scans and redundant cache invalidation. The baseline in this section includes P0. [The original forecast](D1-Capacity-Comparison.md) used an earlier baseline. [Migration and rollback](DATABASE.md#migration-040-and-p1-release-checks) are pending on remote systems.

| Workload | Before | P1 | Basis |
|---|---:|---:|---|
| One new Android event, raw insert only | 13 writes | 9 writes | [MEASURED] Miniflare D1 statement metadata before and after 040. Presence and minute counters cost extra. |
| 200 accepted events from 200 installations | 400 presence lookups alone | 3 lookups, 9 calls overall | [CALCULATED] Prior two reads per installation. [MEASURED] New handler with D1 batches counted once. A replay accepted zero and still incurred 200 raw writes. |
| 3,915 events from 87 regular users | 6,003 reads and 53,853 writes | 5,481 reads and 38,193 writes | [CALCULATED] Local SQL replay, 45 events each, same batching. Excludes scheduled jobs and other app endpoints. |
| SQLite used pages with 89,100 synthetic events | 82,681,856 bytes | 65,794,048 bytes | [MEASURED] Same local snapshot, rebuilt indexes and reapplied 040. Total file pages remained unchanged. Free pages may be reused. |
| One hourly maintenance pass without eligible items | 17,806 reads | 3,359 reads | [MEASURED] Local workerd replay, two days of 50 imports/day added to the snapshot. Excludes schema probes. With 90 days of completed reviews the P1 pass still used 3,359 reads. |
| 50 imports, one AI advisory and three human decisions each | 171,725 reads and 6,213 writes | 25,075 reads and 6,363 writes | [MEASURED] Local SQL replay of bridge uploads and decisions, excluding queue screens and scheduled jobs. The added log indexes cost writes. |
| Same 50 imports and reviews | 350 KV put attempts | 250 KV put attempts | [MEASURED] Instrumented handler calls. At 100 imports P1 attempted 400 private and 100 delivery epoch writes. Cache fills, other applications and unrelated jobs are additional. |
| 100 eligible scheduled expirations | 211 D1 calls in the earlier unbounded simulation | 6 productive invocations, peak 45 calls | [MEASURED] Separate scenarios. The P1 Miniflare run included 90,000 events, three recovery jobs, both settlement classes and log pruning. Storage and KV were simulated. |

**Dashboard checks.** [MEASURED] Across 90,000 synthetic events, the emulator returned matching payloads after excluding volatile times and identical reads before and after 040. Overview used 1,006 reads for one day, 90,002 for 30 days with Android filtering and 90,002 for 90 days. Trends used 7, retention 92,002, content 180,011, audience 270,004, funnel 90,009, live feed 53, live summary 18 and live health 5. Cold dashboard queries remain costly. No P2 polling changes are included.

**Maintenance.** Archive-first aggregation and a meme-specific metadata lookup avoid the historical Keep scan. The hourly job reserves calls for recovery, logging and pruning. Each pass attempts up to two settlements and up to 20 expired items, with fewer expirations when settlements are due. SuperAdmin bulk resolution serves up to four candidates per request using the existing continuation response. Polling and cron schedules are unchanged. Failed items stay eligible and errors are recorded. Persistent failures near the front of a queue can delay later items.

During testing, 12 independent expirations read 1,080,379 rows on the 90,000-event fixture. Grouping child deletes brought a **20-item** pass to 91,018 reads. The original per-item storage delete remains outside the D1 transaction. D1 rechecks target identity and expiry before removing rows. A changed target or database failure after storage deletion can still require reconciliation. Report decisions keep their separate recovery path. A batch still scans the raw event table once. Ordinary individual purges can still scan it per item.

**Limits and trade-offs.** [CALCULATED] 24 idle passes at the measured rate would read 80,616 rows/day. The 100-import example alone attempts half of the assumed 1,000 daily KV writes. Internal cached reads now use one extra KV lookup per epoch check. Short curation cache lifetimes use a logical freshness deadline within a minimum 60-second KV lifetime. Successful Drive and curation Worker mutations can now issue an epoch write using the approved shared binding. No new cron, third-party requests or storage operations per target were added. More bulk requests may be needed. Rate-limited KV writes and eventual consistency can delay refresh. Public delivery keeps the D1 moderation revision check.

**[UNVERIFIED]** Live account limits, index inventory, external writers, actual row distributions, migration cost, Worker CPU, cache propagation and available quota remain unknown. No production migration or deployment occurred. Concurrent uploads can both pass the quota precheck before the SQL increments, and rollups remain best-effort. These results do not establish a production DAU guarantee.

## 12. Backend P2

**v1.2.8 · 2026-12-22 04:50 UTC · verified locally, pending deployment**

The internal analytics UI used to fetch seven endpoints for every historical tab. Several endpoints scanned all retained events. The LIVE feed cursor could trigger a new request immediately. P2 requests the selected tab, combines related metrics and starts the next timer after completion. The public app and event upload contract are unchanged.

### Local measurements

[MEASURED] Replayed authenticated handlers from `33d46a7` and the working tree against the same disposable Miniflare D1 database with migration 040. The fixture contained 90 UTC days of 1,000 events each, 500 installation hashes, 10 events per session, 10 categories and three event types. It included daily summaries, current minutes and presence records 105 seconds apart. Counts include session authorization and sum D1 result metadata. KV was simulated with a TTL check. Both versions wrote **zero D1 rows** during the measured reads.

| Visit | HTTP requests | D1 calls | D1 rows read | Successful KV puts |
| --- | ---: | ---: | ---: | ---: |
| Previous cold historical tab, 30 days selected | 7 | 15 | 752,705 | 7 |
| P2 cold Overview before scrolling | 2 | 4 | 30,171 | 2 |
| P2 cold Overview including retention | 3 | 6 | 120,673 | 3 |
| P2 same three requests with warm cache | 3 | 3 | 6 | 0 |
| Previous cold LIVE | 3 | 19 | 946 | 0 |
| P2 cold LIVE | 2 | 11 | 300 | 0 |
| P2 immediate repeat in same runtime, cursor caught up | 2 | 4 | 6 | 0 |

[CALCULATED] The new initial Overview reads 96.0% fewer rows. Including retention saves 84.0%. The three cold loads above consume 15.05%, 0.60% and 2.41% of an assumed five-million-read day respectively. These compare the actual requests for each visit. The new interface defers work and uses 30 UTC calendar days, while several old queries ignored the selector. Savings vary with tab navigation, cache hits, range and data size.

### What still costs reads

- The enhanced Overview counted distinct users, sessions and funnel stages and derived insights in 30,002 reads. The views chart used 169 reads from daily and minute rollups. Late uploads depend on rollup reconciliation. Audience reuses the Android-only Overview. Content adds 60,012 cold reads in this fixture.
- Retention added 90,502 reads when visible. Computing first and last retained days preserves the original return-on-or-after definition. Filtering raw rows first would move older users into newer cohorts. One cached result covers all ranges for five minutes, limited to the latest 30 cohort dates. Switching ranges reused it with two authorization reads.
- Explicit full calendar trends cost 60,002 reads for exact daily distinct users. The UI requests only views. Legacy trends still use the cheaper rollups (673 reads), whose grouped user counts can overlap. Direct calls to the separate Audience, Funnel or Insights endpoints still cost 120,004, 60,002 or 30,002 reads respectively for this 30-day window.
- P2 compares UTC timestamps precisely for active users and expiry. The previous five-minute query counted 165 installations in this run. Exactly three were recent. LIVE combines insights and summary, authenticates the uncached feed separately and reuses an aggregate for up to 15 seconds within a runtime. The earlier 15-second KV put failed in the TTL-checking fixture. A normal 30-second timer outlasts the new local cache. Budget for cold polls. At 120 cold polls per hour, the example would spend 36,000 reads and 240 HTTP requests. Actual feed volume and time of day affect this figure.

### Other internal screens and release checks

[MEASURED] SQLite tests cover Vault counts with and without job and decision filters, SuperAdmin count reuse, searches, forced refresh and invalidation. Both lists cache up to 64 numeric totals per database and runtime for 30 seconds. Results still fetch each page. SuperAdmin search waits 300 ms. The corpus summary adds grouped counts and independently checks the total on explicit refresh. AI statistics use two statements instead of four. Curation distributions weight repeated metadata groups, reducing transfer when groups repeat. Grouping can add SQL work. The expanded Drive panel shares a single pending-draft count and uses one combined request instead of two. Hidden panels stop polling. No bot cadence changed.

[UNVERIFIED] Production usage, available quota, cache propagation between locations, cold runtime frequency, CPU and real query distributions remain unknown. KV lookups and aggregate writes still consume quota. Repeated manual refresh bypasses caching. Check the [release steps](DATABASE.md#p2-release-checks) before production. [Local verification](walkthrough.md#backend-p2-verification) includes browser, SQL, build and packaging results.

## 13. Combined P0–P2 pre-deployment audit

**2026-12-22 UTC · release on hold**. [Local evidence and release criteria](BACKEND_P0_P1_P2_PREDEPLOYMENT_AUDIT.md) cover the three phases together. A separate stress run measured 78,626 D1 writes for 182 synthetic users' uploads and 3,233,506 reads for 48 passes over a fixed two-day dataset. These measurements do not certify the original daily traffic projection. The audit reproduced unsafe scheduled cleanup, quota and rebuild failures and a ranking limit above 3,500 distinct meme IDs under the simulated 50-call cap.

## 14. Backend safety fixes

**v1.2.9 · 2026-12-22 UTC · local only.** [Fixes and checks](BACKEND_P0_P1_P2_PREDEPLOYMENT_AUDIT.md) supersede the earlier quota, ranking and cleanup findings. Workload definitions match the combined audit unless noted.

| Measured locally | D1 calls | Rows read | Rows written |
| --- | ---: | ---: | ---: |
| 87 Android users, 45 events each | 261 | 20,097 | 37,410 |
| 182 Android users including those 87, 45 events each | 546 | 42,042 | 78,260 |
| 48 scheduled passes over 16,380 fixed events, four legacy passes, one ranked ID | 456 | 3,261,254 | 265 |
| Separate initial 4,001-ID ranking run with Android workload present | 15 | 99,965 | 44,007 |
| 20 expired targets with 90,000 events, 041 emulator run before 042 | 30 | 91,298 | 202 |

**[MEASURED]** Miniflare returned these counters. The 182-user upload case previously used 1,638 calls, 10,008 reads and 78,626 writes. The single atomic batch per request saves calls. Two indexed event-ID checks plus JSON expansion increase reads. No added per-event KV calls or cron schedules. A storage target normally adds a snapshot HEAD, a second HEAD and at most one DELETE. Job records, version checks, trigger guards and acknowledgements increase cleanup costs. Final SQLite replay with both migrations confirmed 42 peak calls and 103 jobs completed. The table's cleanup row costs predate 042 and the schema guard query.

**[CALCULATED]** Uploads for 182 users plus 48 passes used 3,303,296 reads and 78,525 writes. Against the assumed Free envelope in the [combined audit](BACKEND_P0_P1_P2_PREDEPLOYMENT_AUDIT.md#4-d1-and-quota-evidence), this leaves 1,696,704 reads and 21,475 writes before imports, expiry, browsing, moderation and other work. Adding the separate 4,001-ID workload would total 122,532 writes. Avoid stacking a cold ranking rebuild with a high-traffic day or the migration. Actual ranking costs depend on changed rows. Use a measured traffic mix for a DAU forecast.

**[MEASURED]** SQLite used 16,498,688 bytes at 040, 16,506,880 at 041 and 17,739,776 at 042. The original 2,758-row history remains frozen alongside the new copy. **[UNVERIFIED]** Production size, billed migration writes, plan, CPU, KV propagation, direct bucket writers and sustained headroom require staging and account metrics.

## 15. Drive and analytics retirement

**v1.2.10 · 2026-12-22 11:49 UTC · local release candidate**. [Runtime and rollout](ANALYTICS_RETIREMENT.md) replace the analytics traffic assumptions in sections 10–14. The owner requested removal of app analytics pending a redesign. Shared notifications, moderation and curation continue using their existing bindings.

| Workload | Earlier measurement | Current candidate |
| --- | --- | --- |
| Android app uploads | 546 requests for 182 synthetic users consumed 42,042 reads and 78,260 writes | [MEASURED] The compiled handlers served 200 repeated Android and legacy requests without accessing any bindings. [CALCULATED] Replaying all 546 would use zero D1 reads or writes on those routes. Client traffic may still incur 546 Worker requests. |
| Half-hourly scheduled runs | 48 passes over fixed events consumed 3,261,254 reads and 265 writes | [MEASURED] Local config has no cron or bindings. [CALCULATED] After standalone retirement the aggregation schedule costs zero scheduled invocations, D1 and KV operations. Account separately for expiry of retained data. |
| Manual analytics and LIVE | Dashboard polling, rebuilds, reset, ranking recalculation | [MEASURED] 19 routes returned 410 without service access. No app analytics polling was observed in the local Chrome build. Archived tests drain a 200-event burst in two requests. The release makes none of those feed requests. |
| Drive changed timestamps | Ten-row prefix limit missed five of 15 synthetic slides | [MEASURED] Both source fixtures matched all slides. A 5,500-row unrelated fixture with 15 and 165 matching filenames required one and three lookup batches respectively in SQLite. The caller only reads data during lookup. The 600-row stress case stopped safely before writing. |

**[MEASURED] Drive query tuning.** A preliminary emulator run with integer fixture IDs, 5,500 unrelated rows and one requested filename matched all 15 and 165 variants, reading 23 and 365 rows respectively with zero writes. The larger case revisited earlier pages. The final code replaces the LIKE filter with explicit lower and upper bounds. SQLite showed indexed `SeekGT` and `IdxGE` operations for both sources. The [post-retirement audit](BACKEND_POST_ANALYTICS_AUDIT.md) supersedes the preliminary measurements with final emulator counts.

**[CALCULATED]** For the previous 182-user scenario, removing uploads and aggregation avoids 3,303,296 reads and 78,525 writes in those two workloads combined, before any replacement historical expiry. Actual headroom still depends on other traffic, retention and the account plan. These figures do not establish a user capacity limit. Normal Drive prechecks keep the original number of batch calls when no prefix fills a page. High-volume prefixes can add up to eight D1 batch calls. Each statement still consumes row budget.

**[UNVERIFIED]** Production request rates, old mobile queue behaviour, retained data expiry, plan and CPU, shared namespace traffic, actual D1 storage and the live trigger list. No schema change or automatic storage reclamation accompanies this release.

## 16. Post-retirement verification

**v1.2.11 · 2026-12-22 12:17 UTC · audit only.** [Release decision and evidence](BACKEND_POST_ANALYTICS_AUDIT.md). The audit made no runtime changes. It retested the final prefix lookup and measured residual cleanup costs after app analytics retirement.

* **[MEASURED]** The final indexed Drive lookup used 21 reads for 15 matches and 171 reads for 165 matches, down from 23 and 365 in the earlier emulator fixture. Neither lookup wrote rows.
* **[MEASURED]** On 90,000 retained synthetic events a manual removal read 90,158 rows, compared with 157 on the empty fixture. Twelve sequential removals cost 1,081,896 reads and 192 writes. Grouped maintenance completed 100 expirations plus three recovery jobs in six productive invocations using 546,921 reads and 1,044 writes combined.
* **[CALCULATED]** The 12-item request used the equivalent of 21.64% of a Free D1 read day. At 300-second expiry the notification cache could use 288 KV writes on 288 perfectly spaced ticks. Account for other shared KV writers.
* **[UNVERIFIED]** Production volumes, account limits, deployment state, historical retention, external bucket writers and staging behaviour remain open. Resolve the four blockers in the linked audit before rollout.

## 17. Targeted Backend, D1 & Workbench Performance Pass (`2026-12-28`)

* **Active D1 round-trip reduction:** Collapsed 10 sequential queries in `/api/cat/analytics/overview` to 1 `env.DB.batch([...])` call; replaced the N+1 `for (const m of affectedMemes)` loop in `/api/cat/admin/reset` with chunked `WHERE meme_id IN (...)` lookups + `env.DB.batch`; batched reads in `/api/cat/{me,next,meme/[memeId],admin/users}`; parallelized stats queries in `/api/curate/next` and review/evaluation lookups in `/api/curate/super/memes`; batched D1 writes across `/api/admin/intake/{verify,backfill,run-ai}` and `/api/curate/advisory-save`; bounded R2 `head`/`get` concurrency in `ghosts.ts` and `backfill.ts`.
* **Retired analytics guard:** Confirmed `/api/analytics/*`, `/api/admin/analytics/*`, and `analyticsCache.ts` remain retired under `archive/analytics/` per `ANALYTICS_RETIREMENT.md`.
* **Indexes (`d1/migrations/047_performance_indexes.sql`):** Added covering indexes verified via local SQLite `EXPLAIN QUERY PLAN` (eliminating `TEMP B-TREE FOR ORDER BY` on `cat/next` and full-table `SCAN cat_consensus` on `cat/analytics/overview`).
* **Edge CDN caching:** Added `Cache-Control: public, max-age=300, s-maxage=900` on `/api/daily-meme` while keeping `/api/random-meme` and `/api/memes/random` strictly `no-store` and `/api/app-config` backed by write-through `ANALYTICS_KV` cache (`public:app_config:v1`, 300s TTL).

### Notification calendar v1.3.0 · 2026-12-30 12:35 UTC · local only

- Forecasts, pauses and exclusive dates previously had no shared calendar. Migration 048 adds indexed exceptions and one reservation guard. Existing token fan-out, KV, R2 uploads and the five-minute cron cadence are retained.
- [CALCULATED] A fully active day has 288 ticks before and after. Each active tick adds one schema check and one current-day lookup after migration, up to 576 additional D1 statements per day. No extra Worker triggers or continuous admin polling. Previously the overview projected only the first schedule. Schedules now makes one extra queue request per enabled automation (maximum 32) on opening or refreshing the view. Seven dates reuse one candidate load per collection within each projection. At most 500 active messages per collection and 512 current/future exception records. The admin overview also checks calendar metadata and reads upcoming exceptions.
- [CALCULATED] Each exception mutation adds a revision update, audit insert and insert/delete pair at most, plus index writes. A suppressed due occurrence writes a skipped dispatch. No automatic backlog replay. The special-day capacity guard addresses competition with manual routine sends.
- [MEASURED] Local SQLite-backed tests exercise old and new schemas, including conflict prevention, stale edits, pauses, event failure and rotation. [UNVERIFIED] Live dashboard traffic, actual billed reads/writes, CPU and production schema. Cloudflare returned 7403. Measure in staging before rollout.

## 18. KV budgets

**v1.3.1 · 2026-12-31 16:47 UTC · local candidate**

Repeated daily exhaustion prompted a review of the shared `ANALYTICS_KV` namespace. The following estimates apply after [migration 049 and coordinated release](DATABASE.md#kv-budget-rollout). No production counters were available.

| Component | Previous behavior | After 049 | Daily reserved reads / writes, maximum |
| --- | --- | --- | --- |
| Public catalogue | 300 s per safe or NSFW variant and KV epoch checks | One hour, validated against D1 and moderation | 40,000 / 512 |
| Daily pick | One hour with KV epoch checks | One hour, day and safety variant isolated | 16,000 / 128 |
| Android app config | 300 s plus write-through on saves and sync | One hour, refreshed on demand after changes to public fields | 24,000 / 96 |
| Judge stats, batches, corpus summaries and page counts | Shared epochs and frequent private puts | Bounded isolate memory with a D1 revision | 0 / 0 |
| Drive and AI pause state | A put on every full status read and active check | Publish changed flags or repair a miss, one-hour expiry | Operational reads outside budget / 64 |

- **[CALCULATED]** With uninterrupted traffic, no invalidations, one fill per expiry and both variants in use, catalogue + daily + app config go from `2 × 288 + 2 × 24 + 288 = 912` to `2 × 24 + 2 × 24 + 24 = 120` puts per day. Cold starts, changes and KV propagation can raise this. Previously 1,000 separate private invalidations could add 1,000 attempted puts. They now add zero. Explicit fresh reads skip KV.
- **[CALCULATED]** The database admits at most 80,000 public reads and 800 cache writes per UTC day. The [KV free tier](https://developers.cloudflare.com/kv/platform/pricing/) leaves 20,000 reads and 200 writes for operations outside these counters, including bot checks and privacy epoch updates. Legacy notification invalidations and failed bot publications can use the separate delete allowance. No new runtime lists, scheduled requests, R2 operations or client polling. Other projects and older builds share account limits.
- **[CALCULATED]** D1 reserves 16 reads per block and one write per claim, up to 5,800 successful budget row updates per day. Unused reads expire with the isolate or UTC day. A warm lookup adds a primary-key revision query. Cold bindings check schema and readiness. A mutation clears each populated revision once until read again. A reader claims a dirty revision with a conditional update. Repeated invalidations can still cost reads. Misses, local eviction and exhausted budgets can increase full D1 queries. Track [D1 row usage](https://developers.cloudflare.com/d1/platform/pricing/) separately from statement counts.
- **[MEASURED — local]** A simulated stable UTC day with one warm isolate and requests every five minutes to all five public cache variants produced 120 KV reads and 120 puts. SQLite recorded 1,000 vote inserts plus one dirty row in a batch with no intervening reader and zero KV operations. Ten concurrent bindings sharing the last catalogue block and write admitted one initial read and one put. Of 100 bot publication claims, 64 succeeded. Local Wrangler D1/KV testing recorded two catalogue writes across an initial load, warm hit and NSFW change, and two app writes across a version change. Tests cover rollback, stale KV, partial migration, racing invalidation, UTC rollover and KV failures.
- **[UNVERIFIED]** Live D1 inspection returned 7403 and account metrics were unavailable. Confirm actual daily usage, fallback query costs, cache size, propagation delay, isolate reuse and Worker CPU after staging. The counter measures reservations. Cloudflare Analytics measures actual operations. No assertion of account-wide compliance follows from local tests.
