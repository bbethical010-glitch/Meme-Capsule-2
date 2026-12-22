# Meme Capsule · Where Cloudflare D1 capacity goes

**Technical audit and optimization order** · 21 December 2026 · [Source snapshot 33d46a7](https://github.com/bbethical010-glitch/Meme-Capsule-2/commit/33d46a74de24bb0a984033ef89e847e835a6e400)

## Decision

**Start in `workers/analyticsAggregator.ts`.** In a local test with 90,000 retained Android events, one expiry query read 90,001 rows to establish that nothing had expired. At 48 checks, that projects to **4,320,048 reads/day**, or 86.4% of the Free allowance. Using the existing timestamp index reduced the check to two reads, or 96 projected reads/day. Two additional changes in the same worker avoided **21,880 projected writes/day** when the summary inputs were unchanged.

**If Drive imports are currently failing, address their call count in parallel.** A warmed 25-file precheck issued 60 separate D1 calls. The Free allowance is 50 per Worker invocation. Reducing rows alone cannot make that operation fit.

The ranking depends on usage. With the much smaller historical snapshot, the two hourly curation checks together cost more daily reads than the analytics worker. A frequently opened analytics dashboard can overtake both. The measurements below identify which conditions change the order.

| Question | Where to look |
| --- | --- |
| Which feature dominates at each scale? | [Compare workloads](#compare-workloads) |
| Which SQL should change first? | [Expiry](#1-android-event-expiry) · [Repeated writes](#2-repeated-analytics-writes) · [Drive](#3-drive-prechecks-and-worker-call-limits) |
| What else competes for capacity? | [Dashboards](#4-analytics-dashboards-and-live-polling) · [Curation](#5-curation-admin-and-batch-processing) · [Event ingestion](#6-event-ingestion-and-storage) · [Reports](#7-reports-and-public-delivery) |
| How do we prove a fix? | [Validation plan](#validation-plan) · [Final priority table](#summary) |

## Evidence and limits

### What is measured

- **Historical production evidence.** The [previous resource audit](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/docs/CLOUDFLARE_RESOURCE_AUDIT.md#L143) records a daily read-limit incident on December 6. Its [December 13 snapshot](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/docs/CLOUDFLARE_RESOURCE_AUDIT.md#L86) reported 17,862,656 bytes. The [documented database ID](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/docs/CLOUDFLARE_RESOURCE_AUDIT.md#L32) ends in `86ff`. The [current Pages configuration](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/wrangler.toml#L5) and the analytics, curation, notification and Drive Worker configurations point to an ID ending in `6d09`. The common database name is insufficient to reconcile them.
- **Local measurements.** Selected TypeScript handlers and workers ran against isolated SQLite. Their SQL and parameters were replayed in Cloudflare's local workerd runtime. The reported row counts use [SQLite cursor counters](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/). Query plans and page measurements provide additional evidence. These counters approximate D1 usage. Production statistics, runtime version, data distribution, cold schema checks, retries and deployment differences can change them.
- **Projections.** Daily figures multiply measured operation costs by stated frequencies. An avoided read or write means the difference between two local executions unless a figure is explicitly described as a model. The audit did not obtain current account totals, actual route frequencies, plan confirmation or cache hit rates. No changes were made to the repository or deployed services.

### Test datasets

| Dataset | What it represents |
| --- | --- |
| Historical fixture | Local December 3 backup, before the ghost cleanup. Applied notification rotation migration 026 and migrations 030–038 to a disposable copy. 5,503 memes, 6,075 votes, 934 ingestion jobs, 1,868 AI evaluations, 1,147 legacy events, 685 Android events and 52 reports. Runtime replay used selected fields and stand-ins for incidental values. |
| 90k event fixture | Same underlying legacy data, with 90,000 synthetic Android events distributed approximately one every 1.439 minutes over just under 90 days. Five event names, 500 device IDs, 1,000 session IDs, one version and category. No events expired. Minute and presence tables seeded using a consistent 48-hour UTC cutoff. |
| Targeted tests | Separate experiments with up to 100,000 events, 10,000 pending reports across 1,000 IDs, 25 missing Drive shortcodes and one 705-item ingestion batch. These are independent tests. |

The paired tests in this report repeat a fixed time window after initial population. They use a strict UTC cutoff for the live fixture and a fresh time window. Small differences in time-dependent counts are expected. All paired comparisons below use the same input within each experiment.

### What Cloudflare charges

| Dimension | Workers Free | Workers Paid |
| --- | ---: | ---: |
| Rows read | 5,000,000/day | 25 billion/month included |
| Rows written | 100,000/day | 50 million/month included |
| Database size | 500 MB each | 10 GB each |
| Storage across account | 5 GB | 5 GB included, 1 TB maximum |
| D1 calls per Worker invocation | 50 | 1,000 |

The report uses Free for capacity planning. Daily limits reset at 00:00 UTC. Scanned rows count even when the result is empty. Index maintenance contributes writes. A batch of statements counts as one D1 call for the invocation limit, while the work of each statement still counts toward row usage. A query or batch has a 30-second execution limit. Each statement supports at most 100 bound parameters. See [Cloudflare pricing](https://developers.cloudflare.com/d1/platform/pricing/) and [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

## Compare workloads

### Which workload dominates?

A **cold** request calculates its result from the database. A **warm** request can reuse cached data. Each row below describes a separate scenario. Avoid adding the scenarios together unless those workloads actually coincide.

| Condition | Cost under the stated assumptions | What to prioritize |
| --- | ---: | --- |
| Historical 685 Android rows, four full and 44 routine analytics passes | 75,432 reads/day and 21,556 writes/day for analytics | The two hourly curation checks alone cost 377,376 reads/day. Investigate them and Drive first for read savings at this scale. |
| 90,000 retained Android rows, no expiry, same run split | 4,722,648 reads/day and 35,956 writes/day for analytics | The expiry query accounts for about 91.5% of worker reads. |
| Six cold non-live analytics screen refreshes on the 90k fixture | 4,519,080 reads | The dashboard overtakes the entire daily expiry scan after six cold loads. Check cache misses and manual refreshes. |
| 25 distinct missing Drive shortcodes | 164,294 reads and 60 calls per complete warmed precheck in unrestricted replay | Call-limit risk is immediate. In production a Free invocation could fail before finishing the measured work. |
| 6,000 accepted Android events in 300 repeated 20-event batches | 78,900 writes/day for ingestion alone | In combination with the 90k scheduled model this reaches 114,856 writes/day before other features. |

**Read crossover.** In the no-expiry case, approximate expiry reads as `48 × (retained events + 1)`. Above roughly 7,861 retained events, this exceeds the 377,376 daily reads from two hourly archive checks in the historical fixture. The crossover changes with the size of the vote table.

**Write crossover.** In the 90k fixture, each extra full analytics run in place of a routine run adds 5,377 writes. At 16 full passes and 32 routine passes, the worker alone reaches 100,480 writes. How often the old event stream advances matters as much as how many new Android events arrive.

### Paired test of three changes

The first change orders expiry candidates by event time. The second avoids updating a completed hour when its count is unchanged. The third avoids replacing unchanged legacy meme-day records. The last two leave recent Android daily-summary rebuilding in place. These are isolated SQL experiments, with no deployment or production schema changes.

| Run type | Current reads | Candidate reads | Current writes | Candidate writes |
| --- | ---: | ---: | ---: | ---: |
| Routine pass, legacy refresh skipped | 97,518 | 7,519 | 301 | 61 |
| Full pass, legacy refresh included | 107,964 | 17,965 | 5,678 | 2,848 |
| **44 routine + 4 full per day** | **4,722,648** | **402,696** | **35,956** | **14,076** |
| **Share of the Free daily allowance** | **94.45%** | **8.05%** | **35.96%** | **14.08%** |

The projected savings are **4,319,952 reads/day and 21,880 writes/day**. That removes 91.5% of the worker’s reads and 60.9% of its writes in this scenario. The expiry change accounts for the read reduction. Avoiding 240 unchanged hourly updates across 48 runs saves 11,520 writes. Avoiding 2,590 unnecessary meme-day writes across four full runs saves another 10,360.

Adding the two hourly curation checks and 288 uncached schedule lookups gives a partial scheduled workload of **5,103,480 reads/day before** and **783,528 after**. This excludes incoming events, public requests, actual removals, dashboard traffic, imports, other maintenance and other databases. New or corrected records can reduce write savings. The projected 783,528 reads still leave room for only five fully cold dashboard loads before a sixth would cross the Free daily limit. The fixed dataset isolates recurring overhead. Production traffic will change these totals.

## 1. Android event expiry

**Priority 1 · Largest confirmed avoidable scan at scale**

[Analytics cron](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/wrangler.analytics.toml#L18) → [scheduled handler](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/analyticsAggregator.ts#L480) → [purgeExpiredAndroidEvents](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/analyticsAggregator.ts#L49).

Every 30 minutes the worker tries to delete up to 10,000 rows beyond the retention window. The default window is 90 days. Simplified current SQL follows.

```sql
DELETE FROM android_analytics_events
WHERE id IN (
  SELECT id
  FROM android_analytics_events
  WHERE timestamp_utc < datetime('now', ?)
  ORDER BY id ASC
  LIMIT ?
);
```

The filter uses event time but the requested ordering uses insertion ID. SQLite chose to walk rows by ID. When zero rows qualify, it must inspect the entire retained history to prove that. A smaller LIMIT alone cannot fix this.

**Candidate selection.** Keep the existing bounded delete around this selector. The following is a read-only diagnostic example for an isolated dataset. The [timestamp index already exists](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/d1/migrations/015_android_analytics_events.sql#L24).

```sql
EXPLAIN QUERY PLAN
SELECT id
FROM android_analytics_events
WHERE timestamp_utc < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-90 days')
ORDER BY timestamp_utc, id
LIMIT 10000;
```

In application code, bind the configured retention and batch size. Normalize the cutoff to the same UTC string representation used for stored events. Avoid wrapping the indexed column in a date conversion. Local planner evidence changed from `SCAN android_analytics_events` to `SEARCH ... USING COVERING INDEX idx_android_events_timestamp (timestamp_utc<?)`.

| Rows retained | Current reads/check | Candidate reads/check | Current daily read share, 48 runs |
| ---: | ---: | ---: | ---: |
| 685 | 686 | — | 0.66% |
| 10,000 | 10,001 | 2 | 9.60% |
| 90,000 | 90,001 | 2 | 86.40% |
| 100,000 | 100,001 | 2 | 96.00% |

A separate test introduced 50 old events at the end of a 90,000-row table. The two executions each removed 50 rows. The ID-ordered path read 90,150 rows, while the time-ordered path read 201. The eligible records were replenished between tests. The near-zero cost applies only to empty expiry windows.

**Acceptance tests.** Compare deleted IDs for datasets below the cap. For larger backlogs, compare the final retained set after draining every page. Oldest-event-first changes the first page. Cover equal timestamps, late uploads, mixed historical date strings, exact UTC boundaries, client clock skew and interruption between batches. Confirm that cleanup stays inside both the write and invocation budgets.

## 2. Repeated analytics writes

### Completed hourly buckets

[refreshLiveHourly](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/analyticsAggregator.ts#L108) scans nearly 48 hours of minute buckets, groups by hour and event type, then updates each hour again. Updating a row to its previous value still consumed a write.

The isolated test changed the conflict clause only.

```sql
ON CONFLICT(hour_utc, event_name) DO UPDATE
SET event_count = excluded.event_count
WHERE android_live_hourly.event_count IS NOT excluded.event_count
```

| Input to 240 existing buckets | Measured writes |
| --- | ---: |
| Original update, same values | 240 |
| Conditional update, same values | 0 |
| Conditional update, one changed value | 1 |
| Replay that correction | 0 |

This is the smallest write-side change worth testing first. It still reads and groups minute rows. A later step can limit recomputation to new or corrected hours. Preserve a late-arrival window and periodically reconcile with raw data.

### Legacy rankings and daily history

[checkLegacyAggregationDue](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/analyticsAggregator.ts#L174) checks the highest legacy event ID and the previous run time. A new maximum or roughly six elapsed hours can trigger a full pass. [Ranking writes](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/analyticsAggregator.ts#L310) and [meme-day writes](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/analyticsAggregator.ts#L394) use `INSERT OR REPLACE`. The time-based rankings may legitimately change even when the event stream is quiet. Historical daily counters normally stay stable.

| Full legacy pass component | Records | Local writes |
| --- | ---: | ---: |
| Meme scores and rankings | 395 | 2,765 |
| Daily meme totals | 518 | 2,590 |
| Global values | 11 | 22 |
| **Additional work on a full pass** | | **5,377** |

The daily table has an auto-increment ID and a unique meme/date pair. A conditional upsert by itself still produced 518 writes with identical inputs. Guarding the insert before the conflict path removed those writes. The tested pattern was equivalent to the following. Bind the same eight incoming values to each set of placeholders.

```sql
INSERT INTO meme_daily_stats
  (meme_id, date, views, likes, shares, downloads, skips, long_views)
SELECT ?, ?, ?, ?, ?, ?, ?, ?
WHERE NOT EXISTS (
  SELECT 1 FROM meme_daily_stats
  WHERE (meme_id, date, views, likes, shares, downloads, skips, long_views)
        IS (?, ?, ?, ?, ?, ?, ?, ?)
)
ON CONFLICT(meme_id, date) DO UPDATE SET
  views = excluded.views, likes = excluded.likes,
  shares = excluded.shares, downloads = excluded.downloads,
  skips = excluded.skips, long_views = excluded.long_views
WHERE (views, likes, shares, downloads, skips, long_views)
   IS NOT (excluded.views, excluded.likes, excluded.shares,
           excluded.downloads, excluded.skips, excluded.long_views);
```

| Same 518 input rows | Reads | Writes |
| --- | ---: | ---: |
| Original replacement | 3,108 | 2,590 |
| Conditional conflict update only | 2,590 | 518 |
| Guarded insert, unchanged | 3,108 | 0 |
| Guarded insert, one changed total | 3,109 | 2 |
| Replay the corrected input | 3,108 | 0 |

**Next engineering decision.** The guard saves writes but still evaluates 518 statements. A better long-term design tracks affected meme/date pairs and recalculates only those totals. Use a committed checkpoint, handle late arrivals and deletions, and reconcile periodically. Ensure stable row IDs are compatible with downstream consumers. The [current timeout guard](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/analyticsAggregator.ts#L301) can break the ranking loop and continue into later steps. Test that partial processing cannot incorrectly advance the completion marker.

### Recent Android daily summaries

[refreshAndroidDailySummary](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/analyticsAggregator.ts#L65) runs on both routine and full passes. It deletes today and yesterday, groups incoming events by date, platform, event, category and app version, then inserts replacement summaries. Ten unchanged groups cost 60 writes in one sample. More combinations increase cost even at the same event volume.

Prioritize this after the two measured write fixes. Use a changed-period marker and publish only complete summary sets. The source window uses receipt time while grouping uses event time. Include late uploads and midnight transitions in the design. Never sum distinct daily users and label the result as monthly unique users.

## 3. Drive prechecks and Worker call limits

### Why a small file batch can scan the catalog repeatedly

[Apps Script](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/scripts/apps-script/meme-capsule-drive-sync.gs#L419) → [drive-bridge precheck](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/admin/ingestion/drive-bridge.ts#L450) → [loadTargetedCorpusLookupIndex](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/driveDedup.ts#L199).

File IDs and exact filenames use grouped lookups. The [shortcode loop](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/driveDedup.ts#L320) then performs two searches for each of up to 25 unique prefixes.

```sql
SELECT id, source_link, storage_path
FROM memes WHERE source_link LIKE ? LIMIT 10;

SELECT meme_id, original_filename, storage_path
FROM ingestion_jobs
WHERE original_filename LIKE ? AND meme_id IS NOT NULL LIMIT 10;
```

The test bound a prefix ending in `%`. SQLite scanned both tables on a miss. A result limit cannot stop a search for a match that never occurs. One missing prefix visited 5,503 memes and 934 jobs before other lookups. The [existing indexes](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/d1/migrations/033_bot_schedules_and_rolling_batches.sql#L38) help equality lookups. Their sort rules did not match these LIKE predicates in the test.

| Synthetic operation | Local reads | Separate calls |
| --- | ---: | ---: |
| One missing shortcode, helper | 6,443 | 6 |
| 25 missing shortcodes, helper | 161,052 | 56 |
| Same helper with two NOCASE indexes | 227 | 56 |
| 25 missing shortcodes, warmed full endpoint | 164,294 | 60 |
| 80 candidates, helper only | 161,329 | 62 |

**Target the call count first.** The 25-prefix loop alone uses 50 calls. `Promise.all` runs operations concurrently but does not combine them. Chunk candidate work by remaining calls, combine independent reads using a counted batch where appropriate, and page unfinished work with a cursor. Never treat an incomplete lookup as evidence that an upload is unique. Test retries after a partial failure and keep the final byte check.

**Then target reads.** Locally, candidate indexes on `memes(source_link COLLATE NOCASE)` and `ingestion_jobs(original_filename COLLATE NOCASE)` reduced helper reads by 160,825. Building the two indexes took 12,900 reads and 6,439 writes in the fixture. Account for the one-time cost and future insert overhead. Verify mixed-case and wildcard behavior before deciding whether to add indexes or store a normalized key. Preserve exact case-sensitive checks where required.

Two related paths require different treatment. The [checksum lookup](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/driveDedup.ts#L258) applies LOWER to the stored value, so a plain checksum index may not provide an exact lookup. The [timestamp-only fallback](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/driveDedup.ts#L338) starts with a wildcard. A prefix index cannot solve that search. Consider an extracted timestamp key if metrics justify it.

### Other call-limit risks

- [Hourly curation maintenance](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/curationMaintenance.ts#L35) permits 100 expired memes and up to 50 candidates from each settlement path. With 100 expired memes, the local adapter counted 211 D1 calls after counting each batch once. The compiled worker might terminate much earlier on Free. Add a shared call budget, reserve capacity for logging and recovery, then persist progress. Test per-item failures and repeat execution.
- [Android event ingestion](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/events.ts#L219) checks presence before writing and reads it again for devices with accepted events. With 25 different devices in one accepted request, the two loops alone can reach 50 calls before insert batches. Most phone requests should contain one device. Measure actual device counts, consolidate presence queries, and keep quota and duplicate semantics intact.
- [Scheduled notifications](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/notificationScheduler.ts#L342) select active tokens and update stale tokens individually. A large invalid-token burst could breach the same limit. Group those updates while preserving delivery receipts. The base schedule check itself cost only 12 reads on a cache miss, or 3,456/day at 288 misses.

## 4. Analytics dashboards and live polling

### Seven requests per non-live refresh

The [non-live analytics screen](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/src/curate/analytics-preview/AnalyticsPreviewPage.tsx#L149) requests seven resources together. The default date range is 30 days, but some handlers query all retained history. A large date-range selector on the screen does not bound every SQL statement.

| Endpoint, 90k fixture | Local cold reads | Why it costs that much |
| --- | ---: | --- |
| [Audience](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/audience.ts#L15) | 270,004 | Two grouped queries count distinct user hashes across the raw table. |
| [Content](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/content.ts#L14) | 180,003 | Groups events with categories, then ranks the groups. LIMIT 20 applies after aggregation. |
| [Retention](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/retention.ts#L13) | 92,002 | Computes first-seen cohorts and repeats user checks for three return windows. |
| [Funnel](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/funnel.ts#L20) | 90,011 | Scans relevant event types and aggregates unique users. |
| [AI insights](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/ai-insights.ts#L13) | 90,002 | Recalculates totals from raw events. The cost measured here is SQL. |
| [Overview](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/overview.ts#L20) | 30,022 | Uses a timestamp range. The default 30 days still include around 30,000 events in this test. |
| [Trends](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/trends.ts#L16) | 1,136 | Uses summaries for completed days and recent live data. |
| **Combined** | **753,180** | **15.06% of a Free day per cold seven-request load.** |

Seven completely uncached loads would exceed 5 million reads. Normal requests can reuse a [five-minute cache](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/analyticsCache.ts#L23). Avoid multiplying every UI refresh by the cold cost. Measure cache misses, manual bypasses and invalidations. Loading only the overview for an overview-only visit would defer about 723,158 reads in this test, provided the other widgets are not needed.

**Engineering order.** Load visible panels first. Give endpoints explicit, consistent time ranges. Use precomputed totals for additive metrics. For distinct users and cohorts, maintain deduplicated membership or compute exactly over bounded source data. Do not trade accuracy for lower scan counts.

### Live view and the active-user bug

The [live screen](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/src/curate/analytics-preview/AnalyticsPreviewPage.tsx#L230) requests summary, feed and insights. The default interval is 30 seconds while visible. A cursor state change can restart the effect. Pausing the displayed feed does not itself stop all network calls.

[Presence queries](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/live/summary.ts#L13) compare stored timestamps like `2026-12-21T08:00:00.000Z` with cutoffs like `2026-12-21 15:00:00`. With text ordering, T sorts after a space on the same date. Earlier events can appear recent. The paired test counted 500 devices in the five-minute window. Matching the cutoff format returned 3. Use the same representation across ingestion, lookup and expiry, with an explicit plan for historical formats.

```sql
SELECT COUNT(*)
FROM android_live_presence
WHERE last_seen_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 minutes');
```

Correcting the five-minute, thirty-minute and version queries reduced the local summary from 3,272 to 1,301 reads. At 120 uncached summary calls per visible hour, that saves **236,520 reads/hour** at the measured distribution. This is a correctness fix as well as a capacity fix. Validate around midnight and for devices exactly on each cutoff.

**Cache failures.** The [live cache helper](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/live/_shared.ts#L18) passes 15 seconds and [curation batches](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/curate/batches.ts#L29) pass 30. The [analytics writer](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/analyticsCache.ts#L94) and [corpus writer](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/corpusCache.ts#L82) catch cache errors. Cloudflare [requires at least 60 seconds for KV expiration](https://developers.cloudflare.com/kv/api/write-key-value-pairs/). A successful HTTP response therefore does not prove the value was cached. Use supported expiry and a separate freshness timestamp or a cache suited to short lifetimes. Keep visibility and privacy checks outside stale cached responses.

## 5. Curation, admin and batch processing

### Hourly vote aggregation

The [three-vote query](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/curationMaintenance.ts#L74) and [stale two-keep query](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/workers/curationMaintenance.ts#L104) both aggregate human votes and restrict the output to archived memes. They read 7,863 and 7,861 rows and returned zero eligible records in the test. That is 15,724 reads per hour or 377,376 per day.

A local comparison shared one materialized aggregation restricted to archive candidates and kept two separate result limits. It read 12,047 rows, saving **3,677/hour or 88,248/day**. Both variants returned zero in this fixture. The difference is cost evidence only. Validate nonempty results first. Retain the three human judges, exclude AI advice, preserve the seven-day rule for exactly two keep votes and avoid deciding mixed votes or two excludes. Test the 50-item cap independently for each branch. Recheck a candidate before final settlement if other votes arrive during a run.

### Interactive costs

| Path | Local reads per operation | First target |
| --- | ---: | --- |
| [Corpus summary](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/corpus.ts#L794) | 46,815 cold, 0 warm for the summary itself | Combine the status distribution and total in one pass. Retain an independent consistency check at a lower frequency. |
| [Admin Vault](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/admin/memes.ts#L170) | 55,210 cold including summary, 8,395 with a warm summary | Reuse the summary. Keep pagination separate from expensive counts. |
| Vault, stats disabled | 8,330 on page one, 11,848 on page 51 | The joined count consumed 8,230 reads. Use a simpler count only when filters and join cardinality allow it. Use keyset pagination for deep pages. |
| [AI statistics](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/admin/ai-stats.ts#L10) | 17,313 | Fold related counts into conditional aggregates. |
| [Curation statistics](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/curate/stats.ts#L59) | 14,353 cold | Avoid repeatedly transferring all votes to JavaScript for distributions. |
| [SuperAdmin meme list](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/curate/super/memes.ts#L250) | 10,503 | The count used 10,058. Load or refresh it only when the filter changes. |
| [Judge queue](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/curate/next.ts#L233), four items | 8,316 with stats, 312 without | Keep optional stats out of routine next-item requests. |
| [One ordinary vote](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/curate/approve.ts#L134) | 17 reads, 10 writes | Preserve the vote. Limit unnecessary cache invalidation and costly post-vote refreshes. Settlement can cost more. |

The [shared corpus epoch](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/corpusCache.ts#L24) couples unrelated cached results. A vote can invalidate the expensive summary and public catalog before their normal expiry. Separate cache dependencies carefully. Reporting, quarantine, restore and NSFW actions must continue to affect delivery promptly.

[Request-time initialization](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/curateDb.ts#L35) can attempt schema work and [legacy judge cleanup](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/curateDb.ts#L162) when a new runtime starts. Move reviewed one-time migrations out of user requests. Verify schema and data retention against the target before removing any compatibility step.

### Per-item batch overhead

[Upload](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/admin/ingestion/upload.ts#L229) refreshes the batch. [Processing](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/admin/ingestion/process.ts#L451) refreshes counts and loads the batch again. In one 705-job fixture, [refreshBatchStatus](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/ingestion.ts#L503) used 708 reads and two writes, [getBatchStatus](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/ingestion.ts#L372) used 1,411 reads and the evaluation-inclusive version used 5,640 reads.

Repeating the 708 + 1,411 pair once per item at a fixed size of 705 projects to **1,493,895 reads**, about 30% of a Free day. This is a fixed-size stress model. Use per-job responses, transition-aware counters and periodic reconciliation. The [expanded Drive panel](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/src/admin/DriveAutomationPanel.tsx#L158) also requests two endpoints every two minutes. The pair cost 6,486 reads, roughly 194,580 per visible hour. Share the pending-draft count and stop polling when the panel is inactive.

## 6. Event ingestion and storage

### Accepted events versus repeated database work

The [Android event endpoint](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/analytics/events.ts#L219) checks each installation, inserts raw events, updates minute totals and reads and updates presence. An event can generate many database writes. A single HTTP request does not correspond to a single written row.

| Local operation | Reads | Writes | Interpretation |
| --- | ---: | ---: | --- |
| One event, new installation and minute | 3 | 18 | 13 for the event, 2 for the minute and 3 for presence. |
| 20 events, same installation and existing minute | 64 | 263 | 13.15 writes/event. |
| 20 events, 20 new minutes | 63 | 302 | 15.1 writes/event. |
| Exact replay of 20 event IDs | 61 | 20 | Deduplication prevented duplicate event records. The local counter still recorded writes. |
| [Legacy event](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/events.ts#L136), one insert | 1 | 7 | Separate path. Confirm traffic before adding this to Android estimates. |
| [Notification token](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/notifications/register.ts#L29) | 0 new, 1 repeated | 3 new, 2 repeated | Small per operation. Avoid repeated unchanged registrations where safe. |

**Write-budget example.** With 35,956 scheduled writes, only 64,044 of 100,000 remain for everything else. In the same-minute batch example that fits 243 complete batches, or 4,860 events, if nothing else writes. The three candidate changes leave 85,924 writes, enough for 326 such batches or 6,520 events. These are ceilings under a chosen distribution. Allow capacity for real user actions and peak periods.

**Index review.** The reconstructed raw table had 11 indexes, including the unique event ID. Inspect [base indexes](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/d1/migrations/015_android_analytics_events.sql#L24), [timestamp composites](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/d1/migrations/017_android_analytics_query_indexes.sql#L4) and the [receipt-time index](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/d1/migrations/021_android_live_analytics.sql#L4). For each, map the queries, selectivity, storage and changes in reads if it is removed in a test copy. A shared leading column alone does not prove redundancy. Protect deduplication, expiry and privacy deletion. Batching reduces call overhead but cannot erase index writes.

### Storage growth

SQLite page measurements on the rebuilt historical fixture gave **16.42 MB**, including **8.34 MB of indexes, about 50.8%**. Memes and their indexes accounted for 4.86 MB, votes 3.73 MB and AI evaluations 1.59 MB. Export file size is not allocated database size.

The 90k test event table and indexes occupied about 85.2 MB, roughly 947 bytes per event. At 5,000 accepted events/day for 90 days the same density would imply around 426 MB for raw analytics alone. Payloads, index fragmentation, retention enforcement and device diversity change the result. Check actual storage by database, retention of old delivery logs and sessions, and growth in moderation history. Preserve the decision ledger and required evidence. Deleting or redacting data may leave allocated pages available for reuse.

## 7. Reports and public delivery

### Report review

The [report submission path](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/reportIngestion.ts#L154) consumed 5 reads and 10 writes for a new report. Replaying the submission cost 7 reads and zero writes. A dismissal with decision history used 6 reads and 8 writes. Preserve duplicate detection, rate limits and the audit trail. The [review queue](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/reportQueue.ts#L134) is the part that grows with history.

| Pending queue including totals | Historical 52 reports | Synthetic 10,000 reports |
| --- | ---: | ---: |
| Grouped by meme | 278 reads | 31,546 reads |
| Individual reports | 128 reads | 30,001 reads |

The individual request spent one read finding the snapshot ID, 10,000 calculating status and age totals, and 20,000 sorting and fetching a page. The page needed 25 items and one extra to detect a next page. The relevant query shape was as follows.

```sql
SELECT r.id, r.created_at
FROM meme_reports AS r
WHERE r.id <= ? AND r.status = ?
ORDER BY r.created_at DESC, r.id DESC
LIMIT 26;
```

The local planner picked `idx_reports_status` and a temporary sort. Testing `INDEXED BY idx_reports_status_time` on the page query reduced the page component to 26 reads. [Migration 038](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/d1/migrations/038_report_queue.sql#L3) already defines that index. The full request would still consume about 10,027 reads with totals. Check the plan for the deployed distribution before considering any index hint. Reuse totals for the same filters and snapshot where appropriate. Invalidate on a decision and refresh age thresholds independently.

A [search](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/reportQueue.ts#L118) for `#53` combined exact ID and text matching. It cost 20,002 reads in the synthetic test. A direct lookup cost one. Only use the shortcut if the product defines this syntax as an exact lookup. Preserve broad text matching otherwise.

### Permanent removal

[Corpus cleanup](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/corpus.ts#L598) checks dependencies in up to 18 tables. A delete by `meme_id` with no matching Android events read all 685 rows. A partial index on `android_analytics_events(meme_id) WHERE meme_id IS NOT NULL` reduced that probe to zero reads locally. Ten equivalent scans at 90,000 rows could cost **900,000 reads**. Ordinary dismissals do not perform this physical purge.

Try grouping independent deletes by meme ID first. Compare that with the ongoing write and storage cost of another index on every tagged event. Keep evidence holds, judge history, media ownership checks and recovery behavior intact.

### Normal app traffic

Across 150 [standard random draws](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/d1r2.ts#L158), the average was two reads per draw. With 50 IDs excluded the average was 5.3. At 20,000 standard draws, the projection is 40,000 reads/day. The [catalog](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/api/catalog.ts#L53) cost 1,515 reads cold and one warm. The [daily meme](https://github.com/bbethical010-glitch/Meme-Capsule-2/blob/33d46a74de24bb0a984033ef89e847e835a6e400/functions/_shared/d1r2.ts#L205) cost 114 cold and one warm. Protect the moderation check that prevents stale content from reappearing. Count actual backend requests because one swipe can use cached content or trigger prefetches.

## Validation plan

1. **Establish the production baseline.** Confirm account, plan, deployed database ID and Worker schedules. Compare at least seven complete UTC days in [D1 metrics](https://developers.cloudflare.com/d1/observability/metrics-analytics/). Collect account totals, per-database rows read and written, size, peak hours and the queries with the most total row work. Check actual retained event counts and the share of full analytics passes.
2. **Attribute the work.** Sample by route, scheduled task and query name. Sum `meta.rows_read` and `meta.rows_written` across results, including each batch member. Count calls separately. Record cache hits, bypasses, retries, returned or changed rows and timeouts. Keep samples outside D1 and exclude event payloads, raw SQL parameters and device identifiers. Reconcile sampled estimates with Cloudflare totals and report any unexplained gap.
3. **Rank by avoidable work.** Multiply the observed executions per day by the difference between current and verified candidate costs. For cached routes, weight cold and warm executions separately. For example, 20 dashboard loads at a 10% whole-screen miss rate imply two cold equivalents or 1,506,360 cold reads, plus warm work. Use endpoint-specific rates when available. Avoid counting both a helper and its parent request.
4. **Test and release one change at a time.** Compare plans and row counters on the same schema, inputs and UTC window. Start with expiry, then unchanged summary writes. In parallel, test Drive under the invocation ceiling. Check rolling windows with new data, positive curation cases, retries, pagination and cache freshness. Verify the target schema before any migration. Compare the next full UTC days at similar volumes. Roll back a change if results diverge, retention falls behind, duplicate processing increases or a second limit becomes the bottleneck.

## Summary

| Order | Target | Evidence for prioritizing it | First change to test |
| --- | --- | --- | --- |
| 1 | Android expiry | 4,319,952 avoidable reads/day at 90k retained events | Select oldest timestamps using the existing index. |
| 2 | Analytics summaries | 21,880 avoidable writes/day with unchanged inputs and four full runs | Skip unchanged hourly and meme-day writes. |
| Parallel | Drive and maintenance | 60 calls per tested precheck and 211 for 100 purges, above 50 on Free | Bound calls, resume batches, then index prefix searches. |
| 3 | Dashboard and live view | 753,180 reads per cold load and incorrect active counts | Load visible panels, normalize UTC and verify caching. |
| 4 | Curation and ingestion jobs | 377,376 reads/day for two hourly checks and repeated batch recounts | Move up for small event histories. Share vote aggregation and defer recounts. |
| 5 | Raw events and storage | 263–302 writes per 20 accepted events | Review event volume and index cost if writes lead. |
| 6 | Reports and delivery | 30,001 reads for a 10k-report list with totals versus two per ordinary draw | Focus on queue totals and bulk purges. Preserve delivery checks. |
