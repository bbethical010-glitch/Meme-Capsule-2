# Database and Storage Plan

## Current Storage

The project uses Cloudflare R2 + D1 as its production edge database and storage layer. The repository includes additive migrations through `034` (`000_complete_setup.sql` through `034_optimization_indexes.sql`), covering the 5-state corpus restructure (`029`), single-AI-Judge transition (`027`), Android analytics (`015`–`021`), notification schedules/rotations (`021`–`024`, `026`, `030`), durable bulk-ingestion state (`025`, `028`), autonomous Drive pipeline config/ledger/bot schedules (`031`–`033`), and covering/partial query optimization indexes (`034`); verify live schema (`PRAGMA table_info(<table>)`) or apply pending migrations before deploying code that reads new columns.

Current storage layers:

- `src/data/fallbackMemes.ts`: static placeholder/starter memes bundled into the app.
- Browser `localStorage`: local admin dashboard drafts stored under `meme-capsule:admin-collection`.
- `d1/schema.sql`: production database schema for Cloudflare D1 (SQLite).
- `functions/api/random-meme.ts` and `functions/api/daily-meme.ts`: Cloudflare Pages Functions that query D1 when bindings exist and fall back safely when they do not.
- `functions/api/admin/memes.ts`: admin metadata API for listing, creating, updating, and archiving memes via D1.
- `functions/api/admin/upload.ts`: admin upload API for sending files to Cloudflare R2.
- `functions/api/admin/ingestion/`: authenticated batch creation, image upload,
  advisory processing, retry, and status APIs for durable bulk intake.
- Legacy Admin analytics tables and endpoints remain backend-compatible after the Phase 3 Admin Analytics UI retirement; Android telemetry tables, notification tables, and their workers are not removed by that UI change.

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
- `author`: Name or identifier of the reporting user.
- `source`: Source of the report (e.g. "Meme Capsule").
- `reason`: Primary reason for the report.
- `details`: Optional extra details provided by the user.
- `device_id`: Device identifier of the reporting user.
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

### Android Analytics Table: `android_analytics_events`
Migration 015 stores consented, anonymized Android telemetry separately from
the legacy `meme_events` contract:
- unique `event_id` for retry-safe ingestion
- required `schema_version` for payload contract compatibility
- hashed `user_hash`, session, event name, UTC timestamp, app/OS version
- optional country, meme, category, source, screen, and bounded properties JSON
- `consent_status` constrained to `granted`

Dashboard reads aggregate this table and never expose raw event payloads or
user hashes.

Ingestion rate-limit and operational counters are stored separately in the
`ANALYTICS_KV` namespace with expiring keys. These counters do not contain raw
events, user hashes, client IP addresses, or app tokens.

The scheduled analytics worker deletes expired raw Android events in bounded
batches. The default retention is 90 days; `ANALYTICS_RAW_RETENTION_DAYS` may
configure a value from 1 through 365 days.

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

The token-protected `/reports` dashboard supports report status changes
(`pending`, `resolved`, and `dismissed`) plus destructive moderation actions for
reports linked to a `meme_id`:

- **Remove Meme** archives the row in `memes` and sets `is_active = 0`.
- **Blacklist + Remove** inserts the meme into the existing `content_blacklist`
  table, then archives it and resolves the report.
- **Mark NSFW** sets `is_nsfw = 1` and `nsfw_flagged_by = 'report'` on the meme without removing it from circulation (non-destructive moderation action for `NSFW` reports), resolving the report.

Destructive actions use the meme ID stored on the report rather than trusting a
browser-supplied target. The dashboard requires `ADMIN_API_TOKEN` and asks for
confirmation before removing or blacklisting content.

Public routes (`/api/random-meme`, `/api/daily-meme`, `/api/memes/random`, and `/api/catalog`) never use the admin token. Random delivery requires active `memes` state, `corpus_status = 'active'`, an authoritative `meme_curation_final` row with `corpus_status = 'keep'`, and a non-archived category. By default, NSFW content (`is_nsfw = 1`) is strictly excluded using the non-NULL indexed filter `AND m.is_nsfw = 0` (`idx_memes_delivery_random`, zero `TEMP B-TREE` sort). Clients can request NSFW-inclusive results with `?nsfw=1`; both random endpoints accept up to 100 comma-separated recent IDs through `?exclude=...`. Random selection uses the indexed `random_key` range and wraps at the end of the range; it does not scan rows with `COUNT(*)` or `OFFSET`. The exclusion filter is retried without IDs if it exhausts the eligible pool. Random responses explicitly disable caching. `/api/catalog` returns the lightweight curated index backed by `ANALYTICS_KV` (`corpus:epoch:v1`), weak/strong `ETag` (`304 Not Modified`), and a five-minute public edge cache, while `/api/daily-meme` also caches daily picks in `ANALYTICS_KV` per UTC date + epoch. All unfinalized or excluded memes are excluded at the SQL query level.

## Authoritative Resolution & Active Pool Synchronization

Human Layer 0 curation is a three-judge majority workflow. Judges 1-3 (identified by `cat_users.username IN ('judge1', 'judge2', 'judge3')` or legacy `user-judge1..3` IDs via `isDesignatedHumanVote()`) each have one independent `meme_curation` row per meme (`judge4`/`ai-judge` advisory evaluations are excluded from human consensus). The queue excludes only the current judge's own vote and finalized/arbitration cases, and the regular judge response never exposes another human's vote.

- Fewer than three human votes: retain only the per-judge vote. Do not write `meme_curation_final` or finalize `memes` during individual judging (`2:0` Keep leads become eligible for explicit SuperAdmin Hold-to-Resolve `bulk-resolve` OR automated promotion by `curationMaintenance.ts` once >= 7 days old without a 3rd vote; `0:2` Exclude and `1:1` splits always continue waiting for Judge 3 / SuperAdmin arbitration).
- 3:0 or 2:1 keep: write `meme_curation_final` as `keep`, set `memes.curation_status='keep'`, `corpus_status='active'`, `status='active'`, `is_active=1`, and mirror resolved `topics`, `tone`, `humour_mechanisms`, `tags=JSON.stringify(topics)`, plus `category=topics[0]` onto `memes`.
- 3:0 or 2:1 excluded: unanimous `3:0` exclude triggers `purgeMeme()` (removing R2 object + cascading D1 rows + immutable `meme_purge_log` / `meme_force_removals`); `2:1` exclude moves to `corpus_status='excluded'` (`curation_status='excluded'`) and deletes any stale `meme_curation_final` row.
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
## Migration 021: live Android analytics

Migration 021 adds the receive-time index plus `android_live_minute`,
`android_live_hourly`, `android_live_presence`, and `android_pipeline_health`. Minute
rollups retain 48 hours, hourly rollups retain 35 days, presence retains 48 hours after
last seen, and health rows are operational metadata. Only presence contains a user hash;
deletion removes it through the existing verified-deletion endpoint.
