# Backend release audit after analytics retirement

**22 December 2026 · local release candidate · HOLD DEPLOYMENT**

The existing 354 checks passed twice. Separate fault and data integrity tests exposed four release blockers. Fix these before enabling destructive operations or publishing the combined release. The analytics retirement handlers passed their contract checks. Historical expiry still needs a separate owner and schedule.

This audit covers the working tree based on `33d46a7`. No production data, credentials, deployment configuration or application code was changed by the audit. The review uses the Free plan as a planning assumption. Current account usage, plan, live schema and production behaviour remain unverified.

## 1. Blocking findings

| Priority | Observed failure | Required result before release |
| --- | --- | --- |
| B1 · Critical | A delete could remove an object another record still uses. | Retain the shared object and block competing ownership through completion. |
| B2 · High | A force-removal record appeared in a fresh public catalog from the historical backup. | Exclude removed IDs consistently and reconcile existing overlaps. |
| B3 · High | With a failed KV write, a manually removed meme stayed in both cached public feeds. | Immediately exclude removed IDs even with stale or unavailable KV. |
| B4 · High | A 15-item admin removal hit a simulated invocation cap after 13 database commits. | Bound the operation before mutation and return resumable, accurate outcomes. |

### B1. Storage ownership checks disagree

[Media identity](../functions/_shared/reportMedia.ts#L30) normalizes URLs. The [last live-reference check](../functions/_shared/moderationCleanup.ts#L28) compares a limited set of text representations. [Migration 041](../d1/migrations/041_cleanup_guards.sql#L6) guards key reuse and literal or space-escaped URLs between the final check and deletion. These rules can disagree about which record owns a file.

* A second record with the exact URL protected the file. Changing only the host case and adding the default HTTPS port resolved to the same key through `targetFor`, but the simulated bucket received a delete.
* Inserting a URL-only reference to a percent-encoded Unicode filename between the ownership check and the simulated delete also succeeded. Both surviving records pointed to deleted keys. The test used real SQLite triggers and a recording bucket double.
* No duplicate resolved object keys were found among 5,503 historical rows using a base inferred from the backup. This limits the evidence for current exposure. It does not address new writes or races.

**Fix first.** Give each managed asset one canonical storage key at ingestion. Reconcile URL-only rows and fence all writers with the same ownership rule. Block automatic deletion on ambiguous mappings. Verify insert, update, retry and concurrent reuse with two owners, including external bucket writers. Preserve the existing version checks and audit receipts. Stage any schema changes separately.

### B2. Historical force removals can still be delivered

The [SuperAdmin list](../functions/api/curate/super/memes.ts#L164) excludes force-removal history. [Public eligibility](../functions/_shared/d1r2.ts#L147) checks state, final vote, moderation holds and NSFW rules, but omits this history. With 042 applied, **1 of 719** entries returned by the fresh safe catalog also had a force-removal record with a populated R2 deletion timestamp. A synthetic active row with this history reproduced it. This is a pre-existing data conflict carried through migration. The audit did not fetch any original media or establish that the object still exists.

Apply the same indexed exclusion to catalog, daily and random delivery. Reconcile inconsistent states without deleting historical evidence. Verify with cached and uncached responses and both NSFW settings. This read-only check counts conflicting candidates on a verified post-042 staging schema.

```sql
SELECT COUNT(*) AS eligible_with_force_history
FROM memes m
JOIN meme_curation_final f ON f.meme_id = m.id
JOIN meme_force_removals r ON r.meme_id = m.id
WHERE m.is_active = 1 AND m.status = 'active'
  AND m.corpus_status = 'active' AND f.corpus_status = 'keep'
  AND (m.category IS NULL OR LOWER(m.category) <> 'archived')
  AND NOT EXISTS (SELECT 1 FROM moderation_holds h WHERE h.meme_id = m.id);
```

### B3. Manual deletion relies on a best-effort KV write

The [manual purge](../functions/_shared/corpus.ts#L634) committed metadata and acknowledged storage deletion. With normal invalidation, the next catalog and daily requests dropped the item. With only the public epoch write rejected, both returned its metadata, an old catalog validator returned HTTP 304, and a fresh catalog correctly excluded it. A second run followed the actual Drive upload and voting path through deletion and reproduced the catalog failure. This demonstrates stale references. It does not establish that deleted bytes could be retrieved.

The [cache helper](../functions/_shared/corpusCache.ts#L43) tolerates write failure. The [D1 revision](../functions/_shared/moderationSchema.ts) tracks report decisions only. Configured freshness windows are [300 seconds for catalog](../functions/api/catalog.ts#L63) and [3,600 seconds for daily](../functions/_shared/d1r2.ts#L206). Cloudflare documents [eventual visibility of KV changes](https://developers.cloudflare.com/kv/concepts/how-kv-works/) and [one write per key per second](https://developers.cloudflare.com/kv/platform/limits/).

Extend the authoritative delivery revision to all visibility-changing commits. Read that revision before trusting cached data or returning 304. Preserve the existing report safeguards. Test failed puts, delayed reads, repeated removals in one second, and a concurrent cache fill.

### B4. Admin hard delete can partially commit

[The UI submits the selection](../src/admin/AdminApp.tsx#L1003). The [handler](../functions/api/admin/memes/hard-delete.ts#L21) loops over distinct IDs without a bound. Each successful versioned object in this fixture used four D1 calls. Under a simulated 50-call ceiling, 15 targets yielded HTTP 500 after 13 metadata removals, 12 storage deletes and one running cleanup lease. Two targets were untouched. The generic error omitted that progress. The [batch purge paths](../functions/api/admin/ingestion/batches.ts#L438) use similar loops and need independent limit tests.

Reject excessive requests before any writes or split them into bounded, idempotent chunks with per-item state, progress and retry. Include failure and recovery overhead. Twelve successes already consumed 48 calls in the emulator. Avoid using 12 as a universal safe maximum. Verify 1, 12, 13, 15 and larger selections, interrupted retries, duplicates and missing objects.

## 2. Other findings in priority order

| Severity | Evidence and impact | Action and acceptance test |
| --- | --- | --- |
| High · retained events | [Child cleanup](../functions/_shared/corpus.ts#L205) still deletes related Android events. One 12-item request scanned a 90,000-row table 12 times. The former aggregation Worker performed time-based expiry, which also stops on retirement. | Before cutover, assign an expiry process for historical records. Benchmark grouped cleanup against an indexed lookup on a representative copy. Budget index construction and privacy deletion. Preserve per-user deletion and audit history. |
| High · expiry stalls | [Hourly maintenance](../workers/curationMaintenance.ts#L48) selects oldest records and slices the front of the same list. With 20 invalid mappings ahead of 80 valid records, four manual invocations of the same routine made zero progress. The first attempted four. Each later run reported 20 failures and 80 deferred. | Isolate failing items with retry times and an operator queue, then admit the next eligible item within the budget. Verify that valid rows drain even if every old mapping stays invalid. Review run summaries because the scheduled entry point does not return the manual HTTP status. |
| Medium · catalog metadata | The [validator](../functions/api/catalog.ts#L43) uses IDs and upload times. A successful [admin PATCH](../functions/api/admin/memes.ts#L339) changed the title. Even with `fresh=1`, the previous ETag yielded 304 while an unconditional read showed the new title. | Generate the ETag from all returned fields or an authoritative content version. Test title, rarity, category and URL changes plus an unchanged control. |
| Medium · scheduled KV writes | The [notification cache](../workers/notificationScheduler.ts#L12) lives 300 seconds. The [cron](../workers/wrangler.notifications.toml) also runs every 300 seconds. A simulated exact-cadence day with disabled schedules, deterministic expiry and no other traffic produced 288 KV gets, 288 puts and 288 D1 queries. | Budget scheduled writes even on quiet days. Consider skipping this cache for scheduled reads or extending it with explicit invalidation and fresh checks before dispatch. Verify disabled schedules never send. |

## 3. Measured usage after retirement

Cloudflare lists [5 million reads and 100,000 writes per day for D1 Free](https://developers.cloudflare.com/d1/platform/pricing/). The [50-query Free invocation limit](https://developers.cloudflare.com/d1/platform/limits/) treats a batch as one call. Row costs still accumulate for its statements. The following local Miniflare results use D1 response metadata with reduced synthetic fixtures. Curation uses a reduced consensus schema, the relevant event indexes, cleanup guards and force history. These values exclude other account traffic, network, CPU and actual R2 charges.

| Workload | D1 calls | Rows read | Rows written |
| --- | ---: | ---: | ---: |
| One changed-timestamp Drive lookup, 15 matches among 5,500 unrelated names | 1 | 21 | 0 |
| Same lookup with 165 matches | 3 | 171 | 0 |
| Maintenance with 3 recoveries, 2 settlements and 4 expirations | 42 | 90,728 | 74 |
| Next full maintenance batch, 20 expirations | 30 | 91,397 | 202 |
| Idle maintenance after draining the queue | 7 | 41 | 2 |
| Manual removal of 12 items with 90,000 unrelated retained events | 48 | 1,081,896 | 192 |
| One further removal, same retained table | 4 | 90,158 | 16 |
| One further removal after emptying only the synthetic event table | 4 | 157 | 16 |

**Separate delivery tests.** The SQLite handler replay used 5,500 synthetic rows with 720 eligible records and a KV double. The first catalog used four D1 adapter calls, a warm hit and a conditional 304 each used one revision lookup, and a forced refresh used two. Daily used two then one. Two sets of 100 random requests used 101 and 100 calls, with variation from wraparound. These are call counts only. Approval for the separate delivery emulator benchmark timed out, leaving its exact row costs unverified.

**Calculated impact.** The 12-item operation alone consumed the equivalent of **21.64%** of the assumed daily read allowance. Each of the 12 Android event deletes read 90,002 rows, together accounting for 99.83% of its reads. In contrast, the scheduled path groups child deletes. Six productive passes drained 100 expirations and three existing jobs, totaling 546,921 reads and 1,044 writes, before the idle pass. These workloads use different modes and record counts. Five identical 12-item requests would exceed the entire Free read allowance. The 90,000-event count is a stress assumption, not an estimate of current production size.

The notification timing simulation would use 28.8% of the [1,000 daily Free KV writes](https://developers.cloudflare.com/kv/platform/limits/) if every tick refreshed the key successfully. A single synthetic upload and its reviews generated four private invalidations and one public invalidation. Independent admin, Drive, curation, delivery, report and notification traffic share the account budget.

### What disappeared and what remains

* The [two disabled upload paths](../scripts/verify-analytics-retirement.mjs) acknowledged 200 compiled-route POSTs with zero accepted or inserted rows and no binding access. The 19 retired read, admin, rebuild and reset paths returned 410. Production UI bundle checks found no app analytics consumer. The archived LIVE tests still run in the suite.
* The compiled [retirement Worker](../workers/retiredAnalytics.ts) returned 410 for all 50 local POSTs and exposed no scheduled handler. The [local config](../workers/wrangler.analytics.toml) has no bindings and an empty trigger list. Publishing Pages alone leaves an existing standalone aggregation job untouched.
* The [earlier 182-user model](CLOUDFLARE_RESOURCE_AUDIT.md#15-drive-and-analytics-retirement) attributed 3,303,296 reads and 78,525 writes to uploads plus 48 aggregation passes. Removing both would avoid those operations in that scenario. Installed apps can still issue requests, and retained data still costs storage, cleanup and privacy work. Do not turn this comparison into a new user capacity guarantee.
* A synthetic authorized privacy request removed two event rows from an in-memory copy. Repeating the reference returned 409. Compiled authorization checks passed for privacy and the separate category management APIs. Keep the shared `ANALYTICS_KV` binding, which still supports operational features.
* Before stopping the old scheduler, cover the actual retention policy. Its earlier defaults were 90 days for raw events, 48 hours for minute and presence data, and 35 days for hourly data. See the [retirement runbook](ANALYTICS_RETIREMENT.md). Preserve deletion requests and audit records.

## 4. End-to-end checks

| Area | Method and outcome |
| --- | --- |
| Release packaging | The working tree and a second isolated 342-file source copy passed. The second run used `npm ci --ignore-scripts --no-audit --no-fund` from the lockfile. All 342 source hashes matched both copies. |
| Automated regressions | Each run passed 333 Vitest cases across 21 files, 9 consensus checks and 12 report release checks. Coverage includes bot and ingestion flows, judge queues, retries, reports, cache behaviour, random delivery, notifications, UI and archived analytics regressions. These are 354 distinct checks per run. |
| Compilation | State-writer scan, four Workers and archive type checks, `npm test`, `npm run build`, Wrangler dry runs for curation, Drive, notifications and retired analytics, Pages Functions compilation and compiled retirement checks passed. The 685.26 kB main JS chunk still triggers the Vite size warning. |
| Drive matching | Full and targeted classifications agreed on 5,495 distinct historical source names. All 15 changed-timestamp slides matched. Emulator lookups matched all 15 and 165 variants. The suite also exercises broad prefixes and safe failure before writes. |
| Upload to publication | A simulated bridge precheck, byte upload, recovery precheck and duplicate retry used 12, 16, 5 and 1 adapter calls. Retry returned the same ID with one stored object. Advisory exclusion stayed private. Human keep, exclude, keep used 17, 7 and 12 calls. Only the final human decision published the item. |
| Curation | Eight unanimous archive candidates resolved four at a time in 46 then 36 adapter calls. The maintenance success fixture peaked at 42 calls, stayed inside the simulated ceiling and completed all 103 cleanup jobs. Failures B1–B4 and the stalled queue are separate adverse cases. |
| Historical migration rehearsal | Reconstructed 031–038 in memory. Replayed 039 twice. Replayed 040 and 041 twice each, rehearsed their rollbacks twice and reapplied. Applied one-time 042 once. Preserved 54 original table digests with 2,758 force records copied and original history frozen. Verified 12 guards, integrity OK and zero foreign key errors. |
| Storage | Used SQLite pages occupied 16,404,480 bytes at 038, 16,642,048 at 039, 16,498,688 at 040, 16,506,880 at 041 and 17,739,776 at 042. Net increase was 1,335,296 bytes, about 1.27 MiB. This is a backup rehearsal, not billable live storage or peak migration space. |

The handler replays use an in-memory SQLite adapter, simulated sessions, mocked KV and versioned R2, plus an isolated D1 emulator for row counts. A simulated call cap counts attempted queries and treats a batch as one. The fixtures do not measure production Worker CPU, other subrequests, CDN propagation, physical APK behaviour, Google Drive relocation or FCM delivery.

## 5. Release gates and repeatable checks

1. Resolve B1–B4, verify progress past bad mappings, and agree on retained data expiry and cost before cutover. Turn the adverse probes into regression assertions. Keep destructive paths disabled on staging until isolated storage and a rollback point are confirmed.
2. Reconcile the source baseline. The locally cached `meme-capsule-2/main` at `3922f4d` matched the committed tree. Cached `origin/main` at `fdcc0ac` diverged. Remote refresh and knowledge synchronization could not be verified. Automatic approval timed out during Git and headless Chrome retries. The prior browser smoke result in the [earlier audit](BACKEND_P0_P1_P2_PREDEPLOYMENT_AUDIT.md) is historical. Repeat browser navigation and check the network panel before release.
3. Package all intended files. Within the audited scope, 51 tracked files were modified, 32 deleted and 56 untracked, including migrations 039–042, retirement routes, a Worker, shared helpers, tests and 39 archive files. A tracked-only commit omits required files. Review the manifest and rebuild from the resulting commit. Exclude private backups, credentials and the older `functions-dist/index.js`.
4. On isolated staging, verify actual D1 tables, indexes, triggers, foreign keys, free space, migration ledger and restore point. Follow the [database instructions](DATABASE.md#cleanup-and-history-migrations-041-and-042). Pause writers around 042 and avoid reapplying it. No extra migration is needed solely for retirement.
5. Confirm Pages and Worker bindings and schedules, including `R2_PUBLIC_URL` on curation, immutable media keys and all external writers. Exercise an isolated Drive upload, duplicate retry, human settlement, hold, restore, purge, storage failure, retry and recovery. Check delivery at multiple locations. Use test devices and destinations for notifications. Confirm an older APK drains its event queue without retries, and remove collection in the companion app.
6. Verify the standalone Worker has no active aggregation schedule after cutover. Compare D1 read and write metrics, failed queries, KV write failures, CPU, request counts and pending cleanup age against a representative baseline. Stop rollout on any visibility or ownership mismatch, stuck queue or missing privacy handling. Keep ignored upload handlers in place during rollback unless collection is explicitly restored.

### Reproduction

Use Node 22.23.2 or a compatible version with `node:sqlite`, Wrangler 4.176.0 and the project lockfile in a disposable checkout. The [local verification steps](ANALYTICS_RETIREMENT.md#local-verification) cover the standard suite. Include notifications in the Worker checks. The accompanying evidence bundle contains the source hash manifest, extracted test results, synthetic fixtures and commands. It excludes the historical backup, original media and environment files.

| Probe | Current failing signal | Expected after correction |
| --- | --- | --- |
| `edge.mjs media` | Two surviving aliases resolve to deleted keys | No active owner loses media |
| `edge.mjs history` | A force-marked active row appears in the fresh catalog | Empty result |
| `edge.mjs cache` and `cache-failure` | Stale title receives 304. Failed invalidation leaves both feeds stale | Changed title receives 200 and both feeds drop the removed item |
| `edge.mjs bulk` | HTTP 500 with 13 commits for 15 IDs | Explicit preflight rejection or bounded, resumable completion |
| `edge.mjs blocked` | All 100 expired records remain after four invocations | Good rows advance, failing rows remain recoverable |
| `purgeCost.mjs` | Each ID rescans all retained events | Cost tracks the targets or one bounded batch, preserving related-row deletion |
