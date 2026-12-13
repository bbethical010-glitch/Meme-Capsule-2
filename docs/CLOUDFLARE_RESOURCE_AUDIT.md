# Cloudflare Free-Tier Resource Audit & Telemetry Reference

> **Version:** `1.0.0`  
> **Prepared:** `2026-12-13` (UTC)  
> **Baseline Reference:** `Cloudflare_Free_Tier_Report.docx`, `wrangler.toml`, `workers/wrangler.*.toml`, Live Production D1 Telemetry (`2026-12-13`)  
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
