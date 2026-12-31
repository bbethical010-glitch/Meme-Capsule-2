# Database and Storage Plan

## KV budget rollout

[049_cache_revisions.sql](../d1/migrations/049_cache_revisions.sql) adds two small metadata tables and twelve triggers. It leaves existing business rows and KV keys intact. A null token marks a dirty scope in `cache_revisions`. The delivery, curation and Android config tokens are independent. The final ready marker enables the new path. A missing table retains legacy caching for up to 30 seconds before another probe. Incomplete or failed schema checks bypass caching. No cron is needed.

1. Verify the target, a restorable backup, prior migrations through 048 and remaining account headroom. Check the tables below before applying 049. Use an isolated staging target first. These production commands are for the approved release window only. Run the migration once and stop if either metadata table already exists.
   ```sh
   npx wrangler d1 execute meme-capsule-db --remote --command="PRAGMA table_info(memes); PRAGMA table_info(meme_curation); PRAGMA table_info(meme_curation_final); PRAGMA table_info(app_config); PRAGMA table_info(cache_revisions); PRAGMA table_info(cache_kv_budget);"
   npx wrangler d1 execute meme-capsule-db --remote --file=d1/migrations/049_cache_revisions.sql
   npx wrangler d1 execute meme-capsule-db --remote --command="PRAGMA table_info(cache_revisions); PRAGMA table_info(cache_kv_budget); SELECT name FROM sqlite_schema WHERE type='trigger' AND name LIKE 'cache_%'; SELECT scope,token FROM cache_revisions WHERE scope='ready';"
   ```
2. Expect columns `scope, token` and `component, day, reads, writes`, twelve cache triggers and marker `049`. Release Pages and all active Workers sharing the database and KV together. Avoid mixed versions. Start near the UTC reset because pre-release KV use is outside the reservations. Verify both catalogue variants, daily delivery, moderation, Android config, vote visibility and bot toggles.
3. Check the latest reservation day per component. A blank or older day means no reservations today. Compare with account-wide KV totals and D1 rows read/written in Cloudflare. Review [capacity and remaining risks](CLOUDFLARE_RESOURCE_AUDIT.md#18-kv-budgets) when reservations approach a cap. At exhaustion the application continues from memory or D1. Never reset counters to create capacity.
   ```sh
   npx wrangler d1 execute meme-capsule-db --remote --command="SELECT component,day,reads,writes FROM cache_kv_budget ORDER BY component"
   ```
4. For rollback leave 049 in place. Before returning traffic to legacy readers, rotate both legacy epochs (`corpus:epoch:v1`, `curation:epoch:v1`) to new unique values and evict `public:app_config:v1` or allow old entries to expire with writers quiesced. Verify propagation and bot flags. Keep privacy keys and notifications intact. Recheck account usage before re-enabling budgeted readers after any database restore.

## Notification exceptions · migration 048 (local)

[048_notification_exceptions.sql](../d1/migrations/048_notification_exceptions.sql) adds `notification_exceptions` with an ID, kind, optional schedule reference, inclusive ISO start/end dates, local time and JSON payload. Partial unique indexes enforce one special event per date, one pause per schedule and one edit or skip per occurrence. A through-day index supports calendar lookup. The capacity trigger protects the special send from routine manual reservations. Existing rows, activation flags, dispatch snapshots and rotation tables are unchanged. See [deployment order](NOTIFICATION_CONTROL_ROOM.md#release-sequence).

## Backup, Restore & Bad-Deploy Rollback Runbook

### D1 Backup & Verified Restore
1. **Export remote D1 snapshot before risky migrations or releases:**
   ```sh
   npx wrangler d1 export meme-capsule-db --remote --output=d1-backup-$(date +%Y%m%d).sql
   ```
2. **Test restore locally into a disposable SQLite file and verify integrity before relying on a backup:**
   ```sh
   sqlite3 /tmp/restore-verify.db < d1-backup-YYYYMMDD.sql
   sqlite3 /tmp/restore-verify.db "PRAGMA integrity_check;"
   ```
   *(Verified locally via SQLite dump+restore + `PRAGMA integrity_check` = `ok`.)*

### Bad-Deploy Rollback Plan
1. **Pages Code/Functions Rollback:** Promote the previous known-good deployment in **Cloudflare Dashboard → Workers & Pages → `meme-capsule` → Deployments → Rollback to this deployment** (instant edge rollback, zero D1 schema loss).
2. **Index-Only Migration Rollback (`046_summary_query_indexes.sql` & `047_performance_indexes.sql`):**
   ```sql
   DROP INDEX IF EXISTS idx_memes_corpus_id;
   DROP INDEX IF EXISTS idx_ingestion_ai_meme_judge_state;
   DROP INDEX IF EXISTS idx_memes_active_nsfw_random;
   DROP INDEX IF EXISTS idx_memes_corpus_nsfw_uploaded;
   DROP INDEX IF EXISTS idx_memes_nsfw_uploaded;
   DROP INDEX IF EXISTS idx_analytics_likes;
   DROP INDEX IF EXISTS idx_analytics_shares;
   DROP INDEX IF EXISTS idx_analytics_downloads;
   DROP INDEX IF EXISTS idx_analytics_avg_time;
   DROP INDEX IF EXISTS idx_analytics_skip;
   DROP INDEX IF EXISTS idx_analytics_views_engagement;
   DROP INDEX IF EXISTS idx_analytics_views_last_seen;
   DROP INDEX IF EXISTS idx_meme_events_meme_type_ts;
   DROP INDEX IF EXISTS idx_meme_events_type_ts;
   DROP INDEX IF EXISTS idx_reports_device_meme_url_created;
   DROP INDEX IF EXISTS idx_cat_decisions_user_skipped;
   DROP INDEX IF EXISTS idx_cat_decisions_decided_at;
   DROP INDEX IF EXISTS idx_cat_consensus_resolved;
   DROP INDEX IF EXISTS idx_cat_consensus_disagree;
   ```
3. **Prior Migration Rollbacks:** Use [`scripts/rollback-040.sql`](../scripts/rollback-040.sql) / [`scripts/rollback-041.sql`](../scripts/rollback-041.sql) per the cutover notes below (never drop `meme_force_removals` / `meme_force_removals_legacy` post-`042`).

## Current analytics retirement candidate

[Runtime behaviour and cutover](ANALYTICS_RETIREMENT.md) supersede the older analytics release instructions. The carousel fix needs 039's existing indexes. No migration or data wipe is required for this follow-up. Preserve the history tables and privacy deletion audit. Arrange expiry of retained records before clearing the old schedule. The combined backend safety changes still require 041 and 042.

## Cleanup and history migrations 041 and 042

**Local release candidate only.** The original P2 dashboard work needs no migration. The follow-up purge fixes require [041](../d1/migrations/041_cleanup_guards.sql) and [042](../d1/migrations/042_force_history.sql). From a verified 038 installation, check 039 and 040 first and apply only missing steps, in order. Do not replay historical setup scripts. These changes require no APK update.

### Before the migration

1. Verify the actual target, account and remaining daily budget. Use isolated staging first. Take a tested restore point and preserve the original audit export securely. Stop ingestion, moderation, cleanup, cron and direct bucket writers during the cutover. Reconcile open leases with existing receipts.
2. Compare the live schema to 011, 021, 029 and 036. Stop on drift. Verify the exact 13 columns and keys of the 011 table, unique event IDs, the NOT NULL constraint on `android_live_presence.window_events`, and all cleanup job fields. Inspect dependent views, foreign keys and triggers before renaming anything. Review any nonstandard dependencies with their owners.
3. Ensure Pages and the curation Worker share DB, bucket, canonical HTTPS `R2_PUBLIC_URL` and the intended KV namespace. Check the actual published URL against the stored key for representative media. Ambiguous mappings stop cleanup. Use immutable, unique keys, a single canonical public origin and no out-of-band overwrites. D1 cannot prevent a direct R2 replacement between the final version check and deletion.

```sql
PRAGMA table_info(meme_force_removals);
PRAGMA foreign_key_list(meme_force_removals);
PRAGMA table_info(meme_purge_log);
PRAGMA table_info(moderation_jobs);
PRAGMA table_info(memes);
PRAGMA table_info(android_live_presence);
PRAGMA index_list(android_analytics_events);
SELECT name, type, sql FROM sqlite_schema WHERE sql LIKE '%meme_force_removals%';
SELECT status, count(*) FROM moderation_jobs GROUP BY status;
SELECT count(*) AS historical_rows FROM meme_force_removals;
```

### Ordered cutover

Run each file separately on the confirmed target only at an authorized release. For a disposable local rehearsal with all prerequisites already present, use the following commands.

```sh
npx wrangler d1 execute meme-capsule-db --local --file=d1/migrations/041_cleanup_guards.sql
npx wrangler d1 execute meme-capsule-db --local --file=d1/migrations/042_force_history.sql
```

041 adds a partial index for pending paths, prevents reclaiming a path or canonical URL during cleanup, and guards legacy evidence. **042 runs once.** It renames the original FK-backed table to `meme_force_removals_legacy`, freezes it and copies all 13 fields to a new indexed table under the original name. The new history survives parent deletion and system actors. Identity and attribution are protected. A cleanup acknowledgement updates storage status. Budget for the copy and index writes. If the legacy name already exists, inspect the migration state before proceeding. Never rerun 042 blindly.

```sql
-- Before writers resume, both differences must be zero.
SELECT count(*) AS missing FROM (
  SELECT * FROM meme_force_removals_legacy EXCEPT SELECT * FROM meme_force_removals
);
SELECT count(*) AS additional FROM (
  SELECT * FROM meme_force_removals EXCEPT SELECT * FROM meme_force_removals_legacy
);
SELECT name, tbl_name FROM sqlite_schema WHERE type='trigger'
  AND (name GLOB 'cleanup_guard_*' OR name GLOB 'legacy_force_*'
       OR name GLOB 'force_history_*' OR name GLOB 'force_receipt_*');
PRAGMA foreign_key_check;
PRAGMA integrity_check;
```

Expect 12 named guards, no foreign-key errors and integrity OK. Verify a restore race, an ignored upload and a changed-timestamp carousel on staging. Release matching Pages, curation, Worker retirement and any pending Drive changes together. Monitor `moderation_jobs` by status, real D1 counters, R2 operations and CPU. The hourly Worker retries up to three due media jobs per pass. Unavailable storage backs off. Changed versions, shared keys and repeated failures need review. Inspect blocked jobs and expired excluded rows with evidence using read-only queries.

```sql
SELECT j.purge_id, j.status, j.attempts, j.last_error, p.actor, p.meme_id
FROM moderation_jobs j JOIN meme_purge_log p ON p.id=j.purge_id
WHERE j.status <> 'completed' ORDER BY j.next_attempt_at LIMIT 50;
SELECT m.id FROM memes m JOIN meme_force_removals f ON f.meme_id=m.id
WHERE m.corpus_status='excluded' AND julianday(m.purge_at)<=julianday('now') LIMIT 50;
```

**Rollback.** Before 042 only, [rollback-041](../scripts/rollback-041.sql) removes its guards after writers stop and jobs drain. After 042 keep both histories and all guards. Disable destructive paths if a rollout fails. Use the verified pre-cutover restore point only while writers remain stopped and no new history exists. Once writes resume, reconcile new receipts, history and object state before a forward repair. Never drop a history table or enable the old storage-first writer as a shortcut. Restoring D1 cannot recover deleted R2 bytes.

## P2 release checks

The original P2 dashboard adds no migration, binding, column or schedule. If upgrading from 038, follow [039](#migration-039-and-p0-release-checks) and [040](#migration-040-and-p1-release-checks) in order. Skip verified migrations.

1. Confirm the target and schema on isolated staging. Verify Android event, summary, presence and minute tables from 015–021, the unique `ingestion_jobs.meme_id` from 025, the unique final decision per meme and corpus state from 029. Check shared KV bindings and the P1 indexes.
2. Stage the Pages UI and Functions together. Include pending Drive and curation updates. Check status, privacy deletion, category review and affected caches. Follow the [Worker retirement plan](ANALYTICS_RETIREMENT.md).
3. Record D1 counters, KV usage, Worker requests and CPU. The [previous dashboard fixture](CLOUDFLARE_RESOURCE_AUDIT.md#12-backend-p2) documents historical costs.

## Migration 040 and P1 release checks

[040_backend_usage_indexes.sql](../d1/migrations/040_backend_usage_indexes.sql) changes indexes only. It adds time indexes on `meme_state_log(at)` and `meme_purge_log(purged_at)`. It retires the four timestamp composites from migration 017. It keeps the single event timestamp, unique event ID, user hash, event name, platform/version, consent version and receipt indexes. No APK change, new column, event truncation or retention change is required.

1. Verify the target and backup before release. Confirm database ID ending in `6d09`, account, quota headroom, restore point, and the shared KV namespace. Verify migrations through 038 and [039](#migration-039-and-p0-release-checks) first. If 039 is already applied, only 040 is new for P1. Use an isolated staging target before production.
2. Inspect the actual schema with these read-only checks. Compare the four index definitions with 017 before removing them. Confirm the other seven existing indexes and review any external SQL using explicit index hints. Stop for unexpected schema differences.

```sql
PRAGMA table_info(android_analytics_events);
PRAGMA table_info(android_live_presence);
PRAGMA table_info(meme_state_log);
PRAGMA table_info(meme_purge_log);
PRAGMA table_info(memes);
PRAGMA table_info(meme_curation);
PRAGMA index_list(android_analytics_events);
SELECT name, sql FROM sqlite_schema WHERE type='index'
  AND tbl_name IN ('android_analytics_events','meme_state_log','meme_purge_log');
```

3. Apply the following only at the authorized release. Budget for log index construction. The local checks used disposable databases.

```sh
npx wrangler d1 execute meme-capsule-db --remote --file=d1/migrations/040_backend_usage_indexes.sql
```

4. Repeat the index checks. Compare representative date ranges, dashboard filters, deletion by user and expiry plans with staging counters. Existing indexes from outside this repository may change the count. Check definitions by name.
5. Release Pages and the curation Worker together. Update the standalone Drive Worker if used. Curation and Drive now use the existing Pages `ANALYTICS_KV` namespace. Preserve the hourly curation schedule, retired Drive cron, tokens, R2 bindings and verified public URL. Test a pending vote, activation, report hold and restoration against warm caches. Watch `corpus_maintenance_runs.summary_json` for errors and `deferred`, which counts unattempted items in the fetched windows. Confirm subsequent runs drain them. Compare read/write rates, KV failures and dashboard latency through a representative day.
6. For rollback, restore the previous app and Worker versions with their original bindings. [scripts/rollback-040.sql](../scripts/rollback-040.sql) recreates the four composites and removes the two log indexes. Verify storage and writes before rebuilding large indexes. Older code can run with 040 during rollback. Leave 039 in place for P0. Recheck the same plans and avoid reapplying historical migrations wholesale.

## Migration 039 and P0 release checks

[039_drive_lookup_indexes.sql](../d1/migrations/039_drive_lookup_indexes.sql) is the only new migration for this release. It adds four Drive indexes on existing fields. It uses case-insensitive prefixes for source links and job filenames, a partial lowercase checksum index for uploaded and relocated ledger entries, and a partial expression index for UTC timestamps. Exact matches, slide checks and the final byte and purge checks remain in place. P0 leaves all Android indexes in place. P1 retires four in 040.

### Before deployment

1. Confirm the account, plan and D1 database ID for Pages and both Workers. The local bindings end in `6d09`. Check the schema and available space first. The following command only inspects the target.

```sh
npx wrangler d1 execute meme-capsule-db --remote --command="PRAGMA table_info(memes); PRAGMA table_info(ingestion_jobs); PRAGMA table_info(drive_file_ledger); PRAGMA index_list(android_analytics_events); PRAGMA index_list(android_analytics_daily_summary); PRAGMA index_list(meme_daily_stats);"
```

2. Verify `memes.source_link`, `ingestion_jobs.original_filename`, `drive_file_ledger.md5_checksum` and `drive_file_ledger.status`. Confirm the event timestamp index and summary keys from migrations 002, 015, 020 and 021. Check the owner-approved staging database first. At release, run the following against the confirmed target, with allowance for index construction.

```sh
npx wrangler d1 execute meme-capsule-db --remote --file=d1/migrations/039_drive_lookup_indexes.sql
npx wrangler d1 execute meme-capsule-db --remote --command="SELECT name, sql FROM sqlite_schema WHERE name IN ('idx_drive_source_prefix','idx_drive_filename_prefix','idx_drive_uploaded_md5','idx_drive_source_timestamp');"
```

3. Verify all four definitions and check the prefix plans with representative bindings. Deploy Pages and verify the retired upload paths. Update the standalone Drive Worker if used, retaining its existing schedule and pause settings. No APK or Apps Script update is needed.
4. On staging, replay a known duplicate, a new file and a timestamp-only collision. Check the final byte decision before moving a file. Test changed-timestamp carousels with more than ten slides. Monitor row metrics, queue errors, cache freshness and worker health over a full UTC day.
5. If totals diverge or the bridge fails, restore the prior Pages and Worker versions. The additive indexes are compatible with earlier code. Avoid a destructive schema rollback.

## Current Storage

The project uses Cloudflare R2 + D1 as its production edge database and storage layer. The repository includes migrations through `045` (`000_complete_setup.sql` through `045_app_config_play_sync.sql`), covering the 5-state corpus restructure (`029`), single-AI-Judge transition (`027`), Android analytics (`015`–`021`), notification schedules/rotations (`021`–`024`, `026`, `030`, `043`), durable bulk-ingestion state (`025`, `028`), autonomous Drive pipeline config/ledger/bot schedules (`031`–`033`), covering/partial query optimization indexes (`034`, `039`, `040`), moderation/cleanup guards (`035`–`038`, `041`, `042`), and remote Android version-gate + Play Console 24h stability buffer sync (`044_app_config.sql`, `045_app_config_play_sync.sql` on `app_config`). Verify live schema (`PRAGMA table_info(<table>)`) or apply pending migrations before deploying code that reads new columns.

Current storage layers:

- `src/data/fallbackMemes.ts`: static placeholder/starter memes bundled into the app.
- Browser `localStorage`: local admin dashboard drafts stored under `meme-capsule:admin-collection`.
- `d1/schema.sql`: production database schema for Cloudflare D1 (SQLite).
- `functions/api/random-meme.ts` and `functions/api/daily-meme.ts`: Cloudflare Pages Functions that query D1 when bindings exist and fall back safely when they do not.
- `functions/api/admin/memes.ts`: admin metadata API for listing, creating, updating, and archiving memes via D1.
- `functions/api/admin/upload.ts`: admin upload API for sending files to Cloudflare R2.
- `functions/api/admin/ingestion/`: authenticated batch creation, image upload,
  advisory processing, retry, and status APIs for durable bulk intake.
- Existing analytics tables remain available for privacy handling and historical retention. Application analytics collection and reporting are retired in this candidate.

Local admin changes sync to the public app only in the same browser. This is useful for review, but it is not global production sync.

## Production Architecture

Use this order:

1. **Cloudflare R2** for curated meme file storage (zero egress fees).
2. **Cloudflare D1** for meme metadata (SQLite at the edge).
3. **Cloudflare Pages Functions** for public random/daily API routes.
4. **Cloudflare Pages** for hosting the PWA.

Why R2 + D1 is the best v1 fit:

- Zero-cost friendly (generous free tiers on all services).
- Zero egress bandwidth fees on R2 — never pay for serving images.
- No external vendor dependency — everything on Cloudflare.
- Native bindings — no API keys, no auth headers, no HTTP hops.
- SQLite metadata is simple and easy to manage.
- Faster — D1 runs at the edge, right next to the Functions.

## Previous Architecture (Supabase — replaced)

The project originally planned to use Supabase Storage + Postgres. That code exists in `functions/_shared/supabase.ts` and `supabase/schema.sql` but is being replaced. The Supabase approach used external REST API calls with API keys. The R2+D1 approach uses native Cloudflare bindings instead.

## Alternatives Considered

| Option | Use Case | Tradeoff |
|---|---|---|
| Supabase | Good SQL database + storage in one | External vendor, 5 GB/month bandwidth cap on free tier, requires API keys |
| Google Drive | Staging area for your personal uploads | Not a reliable public CDN; sharing links may be awkward for direct display. |
| MEGA | Large free storage | Encrypted private storage, not a public CDN, rate-limited bandwidth |
| Cloudinary | Best image/video delivery and transformations | Great upgrade path, but free credits can be exhausted by heavy media traffic. |
| Firebase Storage | Good if the app later becomes Firebase-native | SDK incompatible with Cloudflare Workers, NoSQL mismatch. |
| GitHub/static files | Tiny prototype only | Editing content requires commits and redeploys. |

## Meme Metadata Shape

Production table: `memes` (D1 SQLite)

Core fields:

- `id`: stable text ID such as `meme-exam-001`.
- `title`: admin-facing name.
- `image_url`: direct CDN URL, only if externally hosted.
- `storage_path`: path inside R2 bucket `memes`.
- `source_link`: original source or staging link.
- `category`: loose grouping.
- `tags`: JSON text array (SQLite stores as TEXT).
- `rarity`: `Common`, `Rare`, or `Legendary`.
- `status` & `corpus_status` (Migration `029`): legacy `status` (`draft`, `active`, `archived`) alongside authoritative 5-state `corpus_status` (`draft`, `archive`, `active`, `conflict`, `excluded`) enforced through `functions/_shared/corpus.ts::transitionMeme()`.
- `content_hash`, `excluded_at`, `purge_at`, `exclusion_reason`: deduplication hash and 7-day exclusion expiry fields added in Migration `029`.
- `media_type`: `image` or `video`.
- `input_method`: `url`, `upload`, `google-drive`, or `seed`.
- `is_active`: public eligibility switch (integer 0/1 in SQLite).
- `uploaded_at`: created/upload timestamp (ISO string).
- `shown_count`: optional analytics counter.
- `share_count`: optional analytics counter.
- `rights_note`: `original`, `licensed`, `permission`, or `reviewed`.
- `share_text`: text used by share actions.
- `random_key`: indexed random selection helper (REAL type), evenly spaced by
  the authenticated `POST /api/admin/rebalance-random-keys` maintenance route.
- `curation_status`: `keep`, `excluded`, `duplicate`, `review_later`, or `NULL`. Added in Migration 012 and now records final majority outcomes.
- `duplicate_of`: majority-resolved duplicate target. Added in Migration 014.
- `topics`, `tone`, `humour_mechanisms`: resolved secondary curation fields stored on finalized memes. Added in Migration 014; `tags` and `category` retain their existing topic mapping.
- `is_nsfw`: 18+ content flag (`INTEGER NOT NULL DEFAULT 0`). Added in Migration 013 (`013_add_nsfw_flag.sql`). Gated on public delivery routes (`is_nsfw = 0` by default; requested via `?nsfw=1`).
- `nsfw_flagged_by`: Flag source (`'ai-judge'`, `'curator'`, `'report'`, or `NULL`). Added in Migration 013.
- Index: `idx_memes_is_nsfw` on `memes(is_nsfw)`.

Only records with `status = 'active'`, `is_active = 1`, and `is_nsfw = 0` (unless `?nsfw=1` requested) should be returned to users.

### Reporting System Table: `meme_reports`
- `id`: Auto-incrementing integer primary key.
- `meme_id`: ID of the reported meme (if known).
- `meme_url`: URL of the reported meme.
- `meme_title`: Title of the reported meme.
- `author`: Submitted content author or source label.
- `source`: Source of the report (e.g. "Meme Capsule").
- `reason`: Primary reason for the report.
- `details`: Optional extra details provided by the user.
- `device_id`: Installation hash on current submissions. Redaction clears this field.
- `moderator_notes`: Legacy note field. Current decisions use the append-only action log.
- `status`: State of the report (`pending`, `resolved`, `dismissed`).
- `created_at`: Creation timestamp.
- `updated_at`: Last updated timestamp.

### Force Removals Audit Table: `meme_force_removals`
Created in Migration 011 (`011_force_removals.sql`) to provide an immutable audit trail when non-meme media or corrupt files are permanently expunged:
- `id`: Auto-generated string ID (`frm-` prefix followed by hex random blob).
- `meme_id`: Unique target meme ID (foreign key to `memes(id)`).
- `title`: Cached title of the removed meme.
- `image_url`: Original delivery/staging URL.
- `storage_path`: Original R2 storage path.
- `r2_key`: Extracted object key within Cloudflare R2 bucket `memes`.
- `removed_by`: ID of the judge who executed the removal (foreign key to `cat_users(id)`).
- `removed_by_name`: Display name of the judge.
- `reason`: Optional reason specified during removal (up to 200 characters).
- `r2_deleted`: Integer boolean (1 if object was deleted from R2, 0 if R2 deletion failed or media was non-R2/Reddit).
- `r2_error`: Error message text if R2 deletion encountered an exception.
- `removed_at`: ISO timestamp when removal was executed.
- `r2_deleted_at`: ISO timestamp when R2 deletion was confirmed.

### Historical Android Analytics Table: `android_analytics_events`
Migration 015 stores consented, anonymized Android telemetry separately from
the legacy `meme_events` contract:
- unique `event_id` for retry-safe ingestion
- required `schema_version` for payload contract compatibility
- hashed `user_hash`, session, event name, UTC timestamp, app/OS version
- optional country, meme, category, source, screen, and bounded properties JSON
- `consent_status` constrained to `granted`

The retired Worker previously applied a 90-day default raw retention window, configurable from 1 through 365 days. Preserve the configured expiry policy during cutover. The application no longer adds events to this table.

Migration 017 adds composite indexes on Android event time with platform,
event name, category, and session to keep Phase 3 dashboard queries
time-bounded as the raw table grows.

Migration 018 adds `android_analytics_deletion_audit`, which records the
request reference, anonymous user hash, deleted event count, superadmin
operator, status, and completion timestamps for verified deletion requests.

Migration 019 adds `consent_version` to `android_analytics_events`, defaulting
legacy rows to `v1`, so dashboard data can be traced to the consent-policy
version active when each event was created.

Migration 020 adds `android_analytics_daily_summary`, a bounded 90-day
worker-maintained aggregate keyed by date, platform, event, category, and app
version. It contains only counts and distinct-user/session aggregates; raw
events remain the source of truth for deletion and retention operations.

### Firebase Notification Tokens

Migration 021 creates the device-token table and migration 022 renames it to
the canonical `notification_tokens` table used by Android registration and
the protected admin FCM dispatch/statistics endpoints. It stores each FCM
token, platform, app version, active flag, and created/updated timestamps.

Migration 023 adds `notification_messages` for reusable title/body/deep-link
templates, `notification_schedules` for enabled recurring times, weekdays,
audience, and IANA timezone, and `notification_delivery_runs` for idempotent
per-occurrence audit records. The separate notification Worker evaluates these
tables every minute and continues operating when `/admin` is closed. Failed
or interrupted occurrences remain retryable during a short delayed-cron window;
the admin Scheduled Drops view exposes their stored error and delivery counts.

Migration 024 adds `notification_content_files`, which stores metadata for
validated JSON/CSV message libraries whose normalized contents are retained
permanently in R2. A schedule may reference one file; the Worker performs
non-repeating shuffled rotation so all entries are exhausted before any repeat,
while retaining the schedule's message as the fallback.

Migration 026 adds `notification_content_rotation_state` (per-schedule rotation
cursor/order/cycle state) and extends `notification_delivery_runs` with content
selection telemetry (`content_file_id`, `selected_entry_index`,
`selected_entry_cycle`, `selected_entry_position`, `total_content_entries`,
`selection_order`, `is_repeat`, and `repeat_gap_occurrences`) so repetition
frequency is queryable without external logging.

Migration 030 (`030_notification_delivery_content_snapshots.sql`) adds
`selected_title` and `selected_body` snapshots to
`notification_delivery_runs`. The notification Worker stores the exact title
and body used for FCM delivery, including on partial or failed attempts after
content selection. The authenticated Scheduled Drops API returns these fields
with run status, attempted/sent counts, stale-token pruning, timestamps, errors,
and rotation telemetry. The Admin log preview can filter statuses, expand the
latest 50 runs, and inspect the saved entry content; older runs have no snapshot.
Runs with no active device targets are recorded as `no_recipients`, not
misleadingly marked `sent`.

### Durable Bulk Ingestion Tables (Migration 025)

Migration `025_durable_meme_ingestion.sql` adds three additive tables for the
Admin bulk intake flow. They remain separate from publication and human
consensus records.

#### `ingestion_batches`

- `id` and unique `idempotency_key` identify a retry-safe batch.
- `actor_id` / `actor_name` retain bounded operator attribution.
- `status` is `queued`, `processing`, `partial`, `complete`, `failed`, or
  `cancelled`.
- `total_items`, `total_bytes`, `ready_items`, and `failed_items` expose durable
  progress, with ISO `created_at`, `updated_at`, and `completed_at` timestamps.

#### `ingestion_jobs`

One row represents each selected file. Stable item idempotency keys, generated
intake IDs, content hashes, filenames, titles, byte sizes, and MIME types keep
retries consistent. `upload_state` tracks `pending`, `uploading`, `uploaded`, or
`failed`; `state` tracks `queued`, `processing`, `retry_wait`, `failed`, or
`human_ready`. Lease owner/expiry, attempt count, bounded error fields, and
`next_attempt_at` make interrupted work recoverable. `meme_id` is intentionally
not a foreign key because the job exists before its R2 upload creates the
private `memes` row.

#### `ingestion_ai_evaluations`

Following Migration `027` (which retired `user-judge5`), each job receives one active advisory row for `judge4` (`ai-judge`). It persists provider model, validated decision/taxonomy, confidence, reasoning, bounded result JSON, lease/retry state, and errors. A job reaches `human_ready` (and promotes the meme from `draft` to `archive`) once `judge4` succeeds or an AI evaluation passes cleanly via `transitionMeme()`. These rows are advisory only: they never become human `meme_curation` ballots and never write `meme_curation_final`.

#### Intake invariants

- New intake metadata is inserted via `functions/_shared/intake.ts::intakeMeme()` into `memes` as `corpus_status = 'draft'`, `status = 'draft'`, and `is_active = 0` only after the R2 object is stored (checked against `meme_purge_log` & `content_hash` duplicates first).
- Admin drag/drop bulk intake accepts PNG, JPEG, GIF, WebP, and AVIF images (20 MiB per-file limit, standard batches up to 50 items / 200 MiB per browser batch, while rolling Google Drive batches (`rolling_drive`, Migration `033`) accumulate up to `1,000` memes across runs).
- Duplicate batch/item requests reuse their idempotency records. R2-success/D1 failure remains retryable and does not publish the item.
- Human curation queues serve `corpus_status = 'archive'` (`human_ready`), while unreviewed intake rows stay in `draft` until AI Judge completes.
- AI completion moves items at most from `draft` to `archive`; AI never activates a meme (`active`) or writes `meme_curation_final`. Public delivery still requires human consensus (`keep`) and `corpus_status = 'active'` (`is_active = 1`).

## API Flow

Public random meme:

```text
User taps Spawn Another
  -> frontend calls getRandomMeme()
  -> local active admin drafts are checked first during development
  -> deployed app calls GET /api/random-meme?exclude=<recent-meme-ids>
  -> Cloudflare Function queries D1 active memes via binding
  -> one approved meme is returned
```

Daily Drop:

```text
User taps Daily Drop
  -> frontend calls getDailyMeme()
  -> Function queries D1 for active memes
  -> stable daily pick returned based on date
```

## Admin Sync Plan

Phase 1.5 admin dashboard (local mode):

- Saves drafts in browser `localStorage`.
- Lets you test URLs, uploads, metadata, status, and previews quickly.
- Active local items are immediately visible in the same browser public app.

Phase 2 R2 + D1 admin (backend mode):

- Upload files to R2 bucket `memes` via `env.MEMES_BUCKET.put()`.
- Insert/update metadata rows in D1 `memes` table via `env.DB.prepare()`.
- Mark reviewed memes with `status = 'active'` and `is_active = 1`.
- Public API automatically starts returning the updated collection.

## Admin API Details

Backend mode uses same-origin Cloudflare Pages Functions. The frontend admin dashboard sends an admin token in `Authorization: Bearer <token>` and `X-Admin-Token`. The token must match `ADMIN_API_TOKEN` configured on Cloudflare.

Required Cloudflare environment variable:

- `ADMIN_API_TOKEN`

D1 and R2 are accessed via native bindings defined in `wrangler.toml` — no URL or key environment variables needed.

Routes:

- `GET /api/admin/memes`: returns all meme records for admin review.
- `POST /api/admin/memes`: creates one metadata row in D1.
- `PATCH /api/admin/memes`: updates one metadata row; pass `originalId` when changing an ID.
- `DELETE /api/admin/memes`: archives one metadata row instead of hard deleting.
- `POST /api/admin/upload`: uploads one image/video file to R2 and returns `storage_path` plus public URL.
- `POST /api/admin/ingestion/batches`: validates and creates or resumes an
  idempotent durable image batch.
- `GET /api/admin/ingestion/batches?id=...`: reads persisted batch/item and
  Judge 4/5 evaluation state.
- `POST /api/admin/ingestion/upload`: validates one image's bytes/hash, writes a
  unique R2 object, and creates private archived metadata.
- `POST /api/admin/ingestion/process`: performs one bounded advisory processing
  attempt for an uploaded item.
- `POST /api/admin/ingestion/retry`: resets only selected failed items.
- `GET / PUT / POST /api/admin/ingestion/drive-config`: stores Google Drive primary folder ID, optional extra subfolder IDs (`extra_folder_ids`), subfolder scan toggle (`scan_subfolders`), duplicate handling, cadence, optional encrypted service account, and tests folder write access across all configured source folders.
- `POST /api/admin/ingestion/drive-bridge`: Apps Script ingestion bridge supporting targeted indexed `precheck`, binary `upload_one` (size/magic-byte/SHA-256/`meme_purge_log` check, WebP-in-`.jpg` R2 path normalization, and rolling 1,000-meme batch assignment), batched `confirm_relocated_batch` / `confirm_relocated`, and `report_error`.
- `GET / POST /api/admin/ingestion/bot-status`: returns live `bot_schedules` (`next_run_at` aligned to `:00/:30 UTC` for `github_actions`, `cadence_seconds`, `status`), `rolling_batch` slot usage (`X / 1000`, live vs curated-purged breakdown), and `drafts_awaiting_ai`; handles non-overlapping `acquire_lease`, `heartbeat`, `configure`, `pause_all`/`resume_all`, `seal_batch`, and optional `dispatch_github`. Uses D1 `bot_schedules` + `ANALYTICS_KV` (`automation:pause_state_v1`) so paused `check_only=1` pollers consume `0` D1 reads while Admin toggles remain active.
- `POST /api/admin/ingestion/drive-dedup`: read-safe duplicate verification and cleanup (`offline_reference_check`, `dry_run`, bounded `hash_check_uncertain`, and `move_confirmed` for strictly confirmed duplicates only).
- `GET / POST /api/admin/ingestion/drive-cron`: executes one Free-Tier bounded multi-bot Google Drive → R2 → Draft → AI Judge → Archive pulse.
- `GET / POST /api/admin/ingestion/drive-notifications`: lists and marks read persistent pipeline notifications stored in `admin_notifications`.

### Migration 031, 032 & 033 Additions (`drive_ingestion_config`, `drive_file_ledger`, `admin_notifications`, `bot_schedules`)
- `drive_ingestion_config`: singleton configuration (`id = 'default'`) holding `folder_id`, `extra_folder_ids`, `scan_subfolders`, `_Uploaded_Memes` / `_Duplicates_Skipped` subfolder IDs, `duplicate_action`, `enabled`, `cadence_minutes`, `ai_auto_review`, `ai_fallback_enabled`, optional AES-256 `encrypted_service_account`, and distributed lease columns.
- `drive_file_ledger`: per-file Google Drive tracking (`drive_file_id`, `shortcode`, `md5_checksum`, `sha256`, `status`: `discovered | uploaded | relocated | duplicate | rejected | error`, `meme_id`, `job_id`, `batch_id`, `relocated_folder`, `match_confidence`, `match_reason`, `matched_meme_id`).
- `bot_schedules`: per-bot heartbeat, exclusive lease lock (`lease_owner`, `lease_expires_at`), cadence (`900s` Apps Script / `1800s` GitHub Actions), threshold trigger (`100` Drafts), and `next_run_at` countdown telemetry.
- `ingestion_batches` extensions (`033`): `batch_kind` (`standard | rolling_drive`), `max_items` (`1000`), and `batch_sealed` (`0/1`), plus 6 D1 read-optimization indexes across `memes`, `ingestion_jobs`, `meme_purge_log`, and `ingestion_ai_evaluations`.
- Optimization Indexes (`034_optimization_indexes.sql`): 5 additive covering and partial indexes (`idx_memes_storage_path`, `idx_memes_is_nsfw`, `idx_memes_delivery_random`, `idx_curation_user_status_meme`, `idx_curation_meme_user_status`) eliminating full-table scans on incremental `sync-r2`, Admin NSFW counts, consolidated judge tallies, and `TEMP B-TREE` sorts on random delivery.
- `admin_notifications`: unread/read Admin alerts (`severity`: `success | info | warning | error | fatal`, `category`, `title`, `message`, `batch_id`).

## Report moderation

> **Live verification pending, 2026-12-21.** Read the [predeployment audit](REPORTS_PREDEPLOYMENT_AUDIT.md) before rollout. The [schema check](../scripts/report-schema-preflight.sql) covers the purge dependencies and report schema after migration. Zero findings alone cannot establish safe deletion.

Migration [035](../d1/migrations/035_report_moderation.sql) reproduces the report and typed blacklist tables on clean databases after migration 029. It adds indexes for linked reports and outstanding R2 cleanup. It does not rewrite incompatible legacy tables. Before rollout, compare `PRAGMA table_info` for `meme_reports`, `content_blacklist`, `memes` and `meme_purge_log` against the migrations. Verify the unique constraint on `content_blacklist.value`. An unsupported blacklist shape blocks that action.

### Destructive report review

The admin desk now requires an individual review for `archive_meme` and `blacklist_meme`. The change reuses migrations 035–038 and the existing judge ledger.

1. Load the target from the authenticated report view. A nonempty catalog `image_url` takes precedence, matching public delivery. Never use the submitted URL.
2. Call authenticated `GET /reports?format=json&review=<report_id>`. HTTP 200 streams the stored media with `X-Report-Review` and private, no-store caching. HTTP 204 returns the revision for an external catalog-only target. The desk enables confirmation after loading the preview.
3. Send `PATCH /reports` with `id`, `action`, `meme_id`, `preview_url`, `expected_updated_at`, `expected_hold` (including explicit null) and the header value as `review_revision`. Refresh older admin clients. A stale or missing review, ambiguous key mapping or protected judge record returns 409. Unverifiable R2 identity returns 503. Resolve stale data before retrying.
4. A protected judge decision prevents the report purge inside the receipt transaction. Preserve the linked meme and immutable evidence. Other reports can still be reviewed. Jobs persist the verified version without a second snapshot during scheduling.
5. Configure matching `R2_PUBLIC_URL` values for Pages and the maintenance Worker. A missing or changed mapping blocks deletion of any existing object on initial cleanup and retries. Verify pending legacy jobs against the original key, version and URL. Missing objects can still be acknowledged. Keep media keys immutable across every writer, including external uploads.

### Phase 6 report privacy and monitoring

This local implementation uses migrations 035–038. It adds no columns, tables, scheduled deletion or new bindings. The desk checks the original report fields with `PRAGMA table_info(meme_reports)` before enabling a redaction write.

**Review.** An authenticated `GET /reports?format=json&view=privacy` lists resolved and dismissed reports that meet all conditions. Both creation and last update must be at least 24 hours old. A hold on the linked meme blocks every sibling. The waiting period preserves the ingestion retry window. This view has its own pagination cursors.

**Lookup.** For a verified privacy request, pass the complete 64-hex installation hash in the `X-Report-Device-Hash` request header on the privacy view only. The API rejects partial hashes and other views. Keep hashes out of URLs and logs. General text search no longer matches device IDs. The legacy authenticated list without a view or case filter still returns its original device field.

**Redact.** Authenticated `PATCH /reports` requires a report ID, the version shown during review and explicit confirmation. Do not send a note.

```json
{"id":42,"action":"redact","expected_updated_at":1797000000000,"confirm_redaction":true}
```

The D1 batch rechecks eligibility and appends the action together with the metadata update. Stale or ineligible requests return 409. A repeat returns `already_redacted: true` with no second action. Missing required columns prevent the write. The row retains its ID, meme reference, status, timestamps and canonical category. Unknown legacy reasons become Other. Submitted URL, title, author, source and device ID become empty strings. The comment and legacy note become NULL. The desk identifies a redacted row by its empty device and submitted URL. The device no longer contributes to distinct counts. Canonical catalog media, sibling reports, immutable decision notes and purge receipts remain unchanged. Reopening cannot restore erased values.

**Monitor.** With `summary=1`, the `backlog` object includes `oldest_pending_at` in Unix milliseconds or null, `pending_over_24h` and `pending_over_7d`. Both thresholds are inclusive. Counts use the same filtered set as status totals, before paging and status selection. They depend on stored creation times, which older clients could influence.

### Phase 4 report queue

Apply [migration 038](../d1/migrations/038_report_queue.sql) after 037. Verify `PRAGMA index_info(idx_reports_status_time)` and `PRAGMA index_info(idx_reports_meme_time)`. The leading columns are `status` and `meme_id` respectively, followed by `created_at` and `id`. No new table, column or service binding is required.

The authenticated desk starts with pending reports grouped by meme ID. Each missing ID forms a separate case. Counts, reasons and time ranges use matching reports across the full queue. Device counts use distinct submitted identifiers and do not verify people. Selecting **Review case** opens all linked submissions with one catalog preview, including submissions outside the original filters. The existing decision scope and stale-write checks still apply.

| GET `/reports?format=json` option | Behavior |
| --- | --- |
| `view=cases` | Returns `cases` with a representative report ID, count, distinct devices, pending count, reason breakdown, first and latest times, hold and canonical media. |
| `view=privacy` | Lists reports eligible for [manual redaction](#phase-6-report-privacy-and-monitoring). |
| `view=reports` | Returns individual reports with a device suffix. Add `case_id=<representative report ID>` to restrict to the linked meme or one unlinked report. Omitting both options preserves the legacy full-device response. |
| `status`, `reason`, `q` | Server-side status, category and literal text filters. Known older category labels map to the current names. Search includes catalog metadata, report number, meme ID, author, source, reason and details. Maximum query length is 150 characters. |
| `summary=1` | Includes total, pending, resolved and dismissed report counts across all pages after applying search, reason and case scope, before the status filter. |
| `sort` | Cases default to `priority` by distinct devices, then report count, latest time and representative ID. Both queues support `newest` and `oldest`. The flat list defaults to newest. |
| `limit`, `before` | The desk uses 25 items per page. The API defaults to 100 and caps a page at 250. Pass `next_cursor` as `before` with unchanged filters until null. Quarantine and cleanup retain their numeric cursors. |

Case and individual report cursors include the highest report ID when paging began and a deterministic sort position. Later arrivals wait for refresh. Changes to existing reports can still move them between pages or statuses. Refresh to reconcile concurrent decisions. The original API remains token-protected.

### Phase 3 report submission

Apply [migration 037](../d1/migrations/037_report_ingestion.sql) after 035 and 036 and before deploying the updated Pages handler. Verify `PRAGMA index_info(idx_reports_device_created)` returns `device_id`, then `created_at`. This index keeps both admission checks scoped to recent rows for one device. No columns or new service bindings are required. Existing report rows are unchanged.

`POST /api/report` accepts a UTF-8 JSON object up to 8192 bytes with `Content-Type: application/json`. String fields are trimmed. Oversized fields return HTTP 400. The server binds only the following inputs.

| Field | Contract |
| --- | --- |
| `meme_url` | Required absolute HTTP(S) URL without credentials. Maximum 500 characters before and after normalization. Fragments are discarded. The handler never fetches the submitted URL. |
| `meme_id` | Optional string up to 128 characters. An empty value means an unlinked report. |
| `author` | Required string up to 100 characters. |
| `reason` | Required, case-insensitive. Supported categories are NSFW, Hate Speech, Harassment, Hate Speech / Harassment, Copyright, Offensive Author / Username, Violent or Dangerous Content and Other. Legacy Inappropriate / NSFW Content, Copyright Infringement and Other Violation map to their corresponding categories. |
| `device_id` | Required 64-digit hexadecimal SHA-256 value. Legacy UUIDv4 values are lowercased and hashed before storage. |
| `meme_title`, `source`, `details` | Optional strings of at most 150, 50 and 300 characters respectively. Defaults are UNTITLED, Meme Capsule and null. |
| `timestamp` | Optional nonnegative safe integer, discarded after validation. Server time sets both initial timestamps and the initial status is pending. |

The same device, category and meme ID within a rolling 24-hour window return the original ID. URL-only reports match on the normalized URL, including its query string. The original evidence, status and timestamps stay intact, even after resolution. An atomic conditional insert enforces this and the 10-new-reports-per-device rolling hour quota. Both checks use existing report rows. The IP and device burst limits are local to each Worker isolate, at 60 requests per minute per Cloudflare address and 30 valid attempts per minute per device. They apply to retries too. Missing edge IPs skip the IP check. The public endpoint retains cross-origin support and requires no admin token. Client-supplied device IDs are not proof of identity.

Successful submissions return HTTP 200 with `success`, `report_id` and a Boolean `duplicate`. Invalid payloads return 400, oversized bodies 413, unsupported content types 415 and throttled requests 429 with `Retry-After` in seconds. HTTP 500 returns a generic error with a correlation ID.

### Phase 2 rollout and recovery

1. Verify migration 035 as above. Apply [036](../d1/migrations/036_report_integrity.sql) to the same D1 database. Inspect `PRAGMA table_info` on `moderation_holds`, `moderation_actions` and `moderation_jobs`. Confirm both append-only triggers, foreign keys and indexes. Live schema access was unavailable during local validation.
2. Deploy the updated Pages code and the standalone [hourly maintenance worker](../workers/curationMaintenance.ts) with the same D1 and R2 bindings. Repeat the idempotent 036 backfill if the previous release accepted removals during the rollout. Until all public readers support holds, avoid quarantine actions. Rolling back to a reader without hold checks can expose held content.
3. Test quarantine and restore on a controlled record. Verify both catalog preferences, daily and random delivery. Inspect the cleanup queue, the authenticated history and the worker's `moderation_cleanup` summary. The desk falls back to read-only if the three new tables cannot be verified.

Each report decision commits with an append-only action row that records the authenticated role, status transition, optional note and time in Unix milliseconds. The admin token is shared. Individual moderator identities are unavailable. Linked resolutions record the system actor. The desk passes `expected_updated_at` and `expected_hold` on PATCH and rejects stale changes with HTTP 409. The two permanent removal actions require both fields and a fresh review revision. All paths check the database snapshot within the transaction. GET `/reports?format=json&history=<report_id>` returns the last 100 decisions for the report or its meme.

`quarantine` creates one hold per meme and `restore` removes it. Both preserve report status, approval, votes, media and NSFW flags. Resolving a report leaves any hold in effect. Holds cascade away when the meme is deleted. Quarantine suppresses public API selection even with NSFW enabled. Direct CDN links and prior downloads may remain accessible. A D1 revision check prevents older KV responses from overriding report decisions.

Permanent removal writes a job keyed by purge receipt in the same transaction when the meme has a bucket key. Immediate execution and the hourly worker share a five-minute lease. The worker takes up to three due jobs per run. Failed operations retry after 1, 2, 4 and 8 hours before blocking on the fifth failure. A missing object can be acknowledged safely. Shared keys, changed versions and existing objects with no verified version require review, including legacy receipts. The R2 version check and delete are separate calls. Drive and bulk upload writers allocate fresh keys for new writes. External writers must also avoid overwriting live keys.

GET `/reports?format=json&view=cleanup` and `view=quarantine` support `before=<next_cursor>`. The authenticated Storage cleanup retry sends `action=retry_cleanup` with the purge receipt as `id`. Verify ownership and references before retrying. The retry cannot override identity checks. After independent removal of an unverified object, retry to confirm absence. Pending receipts remain protected from pruning. Completed jobs expire with their receipts after 180 days. History remains available.

### Existing action contracts

- The authenticated desk joins reports to the catalog. Unlinked or deleted media have no preview or media actions. The original submission remains in D1 until an eligible report is explicitly redacted.
- **Permanently Remove** (legacy API action `archive_meme`) and **Blacklist + Remove** commit the purge receipt, any bans, report resolution and database removal together. Pending sibling reports close. Previous dismissals remain intact. Reports survive other purge paths as well.
- **Blacklist + Remove** binds the ID as `type = 'meme_id'` and, when available, the stored hash as `type = 'content_hash'`. Unified intake rejects identical banned bytes. Without a stored hash, an ID-only ban cannot detect a renamed upload.
- R2 cleanup follows the committed report decision. A 202 response with `cleanup_pending: true` means verification is required. Inspect `meme_purge_log` for `actor = 'moderation_report'`, a nonempty storage path and `r2_deleted = 0`. Verify ownership, current references and object identity before any manual cleanup. Reconcile the receipt only after confirming absence. R2 sync skips these paths. External source URLs do not authorize deletion of unrelated bucket keys.
- **Mark NSFW** commits the flag and selected report resolution together. Default random, daily and catalog responses require an active, approved, non-archived, safe meme. Explicit `?nsfw=1` or `?nsfw=true` permits NSFW content. Daily and catalog use separate KV keys per preference and invalidate on moderation. Existing client downloads remain outside cache invalidation.

Public routes (`/api/random-meme`, `/api/daily-meme`, `/api/memes/random`, and `/api/catalog`) never use the admin token. Random delivery requires active `memes` state, `corpus_status = 'active'`, an authoritative `meme_curation_final` row with `corpus_status = 'keep'`, and a non-archived category. By default, NSFW content (`is_nsfw = 1`) is strictly excluded using the non-NULL indexed filter `AND m.is_nsfw = 0` (`idx_memes_delivery_random`, zero `TEMP B-TREE` sort). Clients can request NSFW-inclusive results with `?nsfw=1`; both random endpoints accept up to 100 comma-separated recent IDs through `?exclude=...`. Random selection uses the indexed `random_key` range and wraps at the end of the range; it does not scan rows with `COUNT(*)` or `OFFSET`. The exclusion filter is retried without IDs if it exhausts the eligible pool. Random responses explicitly disable caching. `/api/catalog` returns the lightweight curated index backed by `ANALYTICS_KV` (`corpus:epoch:v1`), weak/strong `ETag` (`304 Not Modified`), and a five-minute KV cache with mandatory HTTP revalidation, while `/api/daily-meme` also caches daily picks in `ANALYTICS_KV` per UTC date + epoch. All unfinalized or excluded memes are excluded at the SQL query level.

## Authoritative Resolution & Active Pool Synchronization

Human Layer 0 curation is a three-judge majority workflow. Judges 1-3 (identified by `cat_users.username IN ('judge1', 'judge2', 'judge3')` or legacy `user-judge1..3` IDs via `isDesignatedHumanVote()`) each have one independent `meme_curation` row per meme (`judge4`/`ai-judge` advisory evaluations are excluded from human consensus). The queue excludes only the current judge's own vote and finalized/arbitration cases, and the regular judge response never exposes another human's vote.

- Fewer than three human votes: retain only the per-judge vote. Do not write `meme_curation_final` or finalize `memes` during individual judging (`2:0` Keep leads become eligible for explicit SuperAdmin Hold-to-Resolve `bulk-resolve` OR automated promotion by `curationMaintenance.ts` once >= 7 days old without a 3rd vote; `0:2` Exclude and `1:1` splits always continue waiting for Judge 3 / SuperAdmin arbitration).
- 3:0 or 2:1 keep: write `meme_curation_final` as `keep`, set `memes.curation_status='keep'`, `corpus_status='active'`, `status='active'`, `is_active=1`, and mirror resolved `topics`, `tone`, `humour_mechanisms`, `tags=JSON.stringify(topics)`, plus `category=topics[0]` onto `memes`.
- 3:0 or 2:1 excluded: unanimous `3:0` exclude triggers `purgeMeme()` (committing a purge receipt and child deletes before version-checked R2 cleanup. Manual force removals also write judge history); `2:1` exclude moves to `corpus_status='excluded'` (`curation_status='excluded'`) and deletes any stale `meme_curation_final` row.
- Duplicate: `2:1` or `3:0` duplicate sets `memes.curation_status='duplicate'`, `duplicate_of`, and transitions to `corpus_status='excluded'` when the targets agree (`D >= 2` with a unanimous target or majority pair). Differing `duplicate_of` targets route to `conflict` arbitration.
- Review later: legacy v1 secondary outcome when explicitly stored.
- 1:1:1 Layer 0 splits and unresolved duplicate targets transition to `corpus_status='conflict'` without a final row and surface in the SuperAdmin arbitration queue (`/api/curate/super/*`). Editing an individual judge vote (`POST /api/curate/super/resolve` `action='edit_vote'`) works across `archive`, `conflict`, and `excluded` and re-runs `applyConsensus()` (including re-evaluating `conflict` memes). SuperAdmin `POST /api/admin/corpus/migrate-legacy` (`runLegacyDataMigration()`) safely reconciles legacy `meme_curation_final` contradictions (`active` missing `'keep'` or non-`active` holding stale ledger rows).

`meme_curation_final` is limited to `keep` and `excluded`; duplicate and review_later outcomes plus resolved topics/tone/mechanisms are stored directly on `memes`. The additive Migration 014 adds `duplicate_of`, `topics`, `tone`, and `humour_mechanisms`. Historical migrations are unchanged. Apply migration 014 before deploying the updated Pages Functions.

Public routes (`/api/random-meme`, `/api/daily-meme`, `/api/memes/random`) continue to require `status='active'`, `is_active=1`, and a `meme_curation_final` row with `corpus_status='keep'`. Duplicate, review_later, excluded, unfinalized, and NSFW-filtered content remains ineligible for public delivery.

The authenticated `POST /api/admin/rebalance-random-keys` endpoint evenly spaces
`memes.random_key` over the authoritative active keep pool. It is an occasional
maintenance operation, not part of request-time delivery. `GET /api/catalog`
is implemented without selecting `memes.likes_count`; that column is absent
from the live D1 schema. The separate legacy `/api/like` and `/api/likes` handlers still refer
to that missing column and require a separate likes-storage decision; they
were not changed as part of the catalog fix.

The public R2 bucket `memes` allows `GET` and `HEAD` from
`https://localhost`, `capacitor://localhost`, `https://memecapsule.wtf`, and
the Pages domains (`https://meme-capsule-eww.pages.dev` and
`https://*.pages.dev`). The applied policy also retains the two local HTTP
development origins and allows request headers with a 24-hour max age.

## Google Drive Workflow

Recommended use:

1. Upload raw memes to Google Drive as a private staging folder.
2. Copy the Drive link into the admin dashboard as `source_link`.
3. Review title, category, tags, rarity, and rights note.
4. Before production, upload the optimized file to R2 via the admin upload API.
5. Keep the Drive link as an audit/source reference, not the primary public delivery URL.

Google Drive is convenient for collecting content, but R2 is better for serving content to users.
## Migration 021 · historical LIVE schema

Migration 021 adds the receive-time index plus `android_live_minute`,
`android_live_hourly`, `android_live_presence`, and `android_pipeline_health`. The prior Worker expired minute rollups after 48 hours, hourly rollups after 35 days and presence after 48 hours. Removing the Worker requires a separate expiry process. Health rows hold operational metadata. Among those four tables only presence contains a user hash. Verified deletion removes that presence record.
