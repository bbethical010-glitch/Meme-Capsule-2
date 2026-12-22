# P0, P1 and P2 backend pre-deployment audit

**Current release decision — hold.** The [post-retirement audit](BACKEND_POST_ANALYTICS_AUDIT.md) supersedes the readiness assessment below and includes final Drive and maintenance emulator measurements.

## Current candidate · 22 December 2026

**Both medium findings addressed.** The [release guide](ANALYTICS_RETIREMENT.md) supersedes earlier instructions for analytics deployment. Existing user data was preserved. Keep the staging, media ownership, migration and retention checks in place.

| Verification | Observed result |
| --- | --- |
| Drive carousel | Before the fix, both meme and ingestion-job fixtures misclassified slide 5. After the fix, all 15 changed-timestamp slides matched in both sources. Separate 165-slide cases matched the full lookup, a missing slide stayed new and an unnumbered variant stayed ambiguous. Letter, digit, underscore and hyphen prefix boundaries passed. A 600-row broad prefix returned 503 with no uploaded bytes, ledger entry or job. |
| Historical Drive comparison | Full and targeted categories agreed on all 5,495 source names in an in-memory backup. The original 15-slide diagnostic missed zero. Simulated Drive intake, retry, advisory AI and three human votes reached the public catalog only after settlement. |
| Archived LIVE consumer | A 200-event burst took two requests. A 453-event burst resumed across two bounded cycles. Empty startup, stale cursors, interruption, failure, deduplication, pause and the newest 200 rows are covered. No LIVE consumer is mounted. |
| Compiled candidate | A local Wrangler Pages module ignored 200 POSTs without accessing service bindings, returned 410 for 19 retired routes and enforced privacy and category authorization. Headless Chrome rendered the landing page, both former analytics bookmarks, admin and categorisation with intercepted requests and zero page errors or app telemetry calls. |
| Full suite | 333 Vitest cases across 21 files, 9 consensus checks and 12 moderation release checks passed. This includes archived regressions. Worker and archive type checks, state-writer scan, production build, three Worker dry runs, Pages packaging and whitespace checks passed. Main JS was 685.26 kB minified and still triggered Vite's size warning. |

No production telemetry, real APK retry behaviour, Google Drive, external AI provider or Cloudflare changes were exercised. Remote Git and shared notes refresh could not be confirmed after automatic approval timeouts. Recheck the final release tree before publishing.

## Follow-up verification · 22 December 2026 UTC

**All six requested fixes passed local checks. Keep production on hold until staging verification.** No deployment or remote migration took place. The original findings below describe the previous implementation.

| Finding | Implemented change | Local result |
| --- | --- | --- |
| Restored, shared or replaced media | [Standard purge](../functions/_shared/corpus.ts) rechecks eligibility and identity inside D1. [Cleanup](../functions/_shared/moderationCleanup.ts) verifies the saved R2 version and remaining references. 041 guards key reuse during pending work. | Restoring one of five targets left it active. Only four deletes and four receipts. Shared paths, URL-only owners and changed versions survived. |
| Storage loss after database failure | Commit the receipt, lease, child deletes and parent delete before touching R2. Retry expired leases in the hourly Worker. | A forced D1 abort left all five rows, zero receipts and zero deletes. Storage outage and loss of the D1 commit response both recovered. An immediate client retry reported pending cleanup until the expired lease was reclaimed. A failed acknowledgement after deletion recovered without a second delete. |
| Judge evidence | Remove history from generic child and orphan cleanup. Block parents with historical evidence. 042 preserves the original 011 table, copies its rows and permits new force-removal history to survive parent deletion. | 2,758 original records matched. Force removal recorded both rows, including actor and reason. A failed history insert rolled back the purge. Legacy ghost cleanup returns 409 for protected rows. |
| Android quota | [Ingestion](../functions/api/analytics/events.ts) counts fresh IDs and commits quota, minute totals and raw events in one D1 batch. The 021 NOT NULL constraint aborts overflow. | At cap one, simultaneous distinct events yielded 200 and 429. Replaying the winner returned 200 and accepted zero. Mixed-install overflow and failed inserts left no partial charges. A 200-installation replay added zero. |
| LIVE double counting | [Rebuild](../functions/api/analytics/live/rebuild.ts) replaces the affected UTC event minutes from two hours ago through the current minute in one transaction. It uses the ingestion clock-skew tolerance. | Two delayed views stayed at two. Overlap with a new view and replay yielded three. Deleting source events cleared stale buckets. A forced insert failure restored the prior buckets. |
| Ranking call ceiling | [Worker](../workers/analyticsAggregator.ts) and [admin recalculation](../functions/api/admin/analytics/recalculate.ts) publish JSON pages, global totals and the completion marker together. A failed cron records an error and retries from the previous committed state. | 395, 3,500, 3,501 and 4,001 IDs each finished in 15 adapter calls. Miniflare also measured 15 at 4,001. A late insert failure left no partial ranks or advanced marker. The next full run published all 4,001. |

**Regression checks.** 319 Vitest cases, nine Node consensus checks and 12 report release checks passed. State-writer scan, dedicated Worker TypeScript checks, production build, three Wrangler dry runs, Pages Functions compilation and whitespace checks passed. Vite retained the 711.79 kB main chunk warning. The historical DB rehearsal verified 54 table digests, zero FK errors and integrity OK. 041 applied twice, rolled back twice and reapplied. 042 ran once. The second attempt on a disposable fixture correctly stopped at the existing legacy table.

**Integration boundaries.** Local handlers used a historical backup upgraded in memory with synthetic uploads, sessions, quota races and versioned storage doubles. The restore test used canonical fixture media paths. Drive retry, AI advice, three human votes and final catalog visibility passed. The 90,000-event SQLite run with 041 and 042 drained 100 expired targets and three recovery jobs in six productive passes, peaking at 42 D1 adapter calls. The earlier Miniflare cleanup run included 041. The final combined emulator and browser reruns encountered automatic approval timeouts. See [resource costs](CLOUDFLARE_RESOURCE_AUDIT.md#14-backend-safety-fixes) for measured workloads and their limitations.

**Earlier verification, before retirement.** Follow the [041 and 042 runbook](DATABASE.md#cleanup-and-history-migrations-041-and-042). Include every new runtime file and migration. Validate a clean candidate, real bindings, media URL mapping, immutable object keys, external writers, recovery, CPU and account headroom on staging. A direct bucket overwrite between HEAD and DELETE remains outside D1 protection. Ranking retries republish the complete set, so validate larger datasets before increasing volume. Two separate medium findings remain reproducible. The targeted Drive lookup missed five slides in a synthetic 15-slide carousel. A 200-event LIVE burst returned one page of 100 with another 100 pending.

## Original audit · before the fixes

The release reduces D1 reads substantially. The local tests also reproduced three failures that put media or audit records at risk. Fix these before deploying the combined release. Analytics admission, rebuild and Worker capacity need separate corrections before relying on the earlier traffic projection.

This audit covers the local working tree based on `33d46a7`. The tree at `meme-capsule-2/main` matched the baseline committed files. The separate `origin/main` points to a divergent October history. No merge, release, production query or data change was performed. The audit covers 50 tracked code, configuration and test changes plus 10 new files. The new runtime helpers, tests, migrations and rollback are still untracked. A build of the committed branch alone will omit the optimisations.

## 1. Release blockers

These are local reproductions using the real handlers, a historical schema upgraded in memory with foreign keys enabled, and simulated R2 deletes. They demonstrate possible outcomes. No evidence here establishes that production objects were affected.

| Priority | Reproduction and observed result | Required release test |
| --- | --- | --- |
| Blocker 1 · Restored or shared media | Restore one of five expired rows just before the D1 batch. All five storage deletes were issued. D1 kept the restored row active and wrote four receipts. In a second case another active owner referenced the same object. The purge deleted the shared key. | A restored, replaced or shared object must survive. Verify ownership across storage paths and URLs before cleanup and recheck the claimed version before acting. |
| Blocker 2 · Failed purge transaction | Abort the D1 delete with a test trigger after five successful object deletions. All five rows remained and no new receipts existed. | Commit a durable cleanup intent with each eligible D1 transition before deleting bytes. Simulate database abort, crash after commit, R2 failure and replay. Verify safe retries and a receipt for every deletion. |
| Blocker 3 · Force-removal evidence | On the migrated schema, add a judge force-removal record for an expired target. The purge succeeded and removed this record. The snapshot had 2,758 force-removal rows, with zero matching expired targets at the time of the test. | Retain original judge, reason, time and identifying details. The historical schema has a foreign key to the meme. Block and flag these purges until a durable audit-preserving path is implemented and verified. |

**Root cause.** [Scheduled expiry](../functions/_shared/corpus.ts#L559) calls [R2 deletion](../functions/_shared/corpus.ts#L534) before its transactional checks and uses a [shared child-table list](../functions/_shared/corpus.ts#L207) containing `meme_force_removals`. Rechecking rows inside D1 protects database state but cannot recover an object. The earlier single-item path also deleted media first. P1 increases the scope of one failure to as many as 20 items. Review [standard purge](../functions/_shared/corpus.ts#L606) and unanimous exclusions too. The separate report purge has its own guarded path. Its passing release tests do not cover scheduled expiry.

## 2. Analytics and ingestion findings

| Risk | Evidence | Recommended fix and acceptance test |
| --- | --- | --- |
| High · Android quota and retry | With an hourly test cap of one, two overlapping submissions for the same installation both returned 200 and persisted two events. A lost-response replay at the cap returned 429 after the first 200. | [Admission](../functions/api/analytics/events.ts#L218) reads counters before the raw insert. [Presence](../functions/api/analytics/events.ts#L297) increments later. Make admission and reservation atomic for new event IDs. Test overlapping batches, duplicate IDs, interrupted rollups and the hourly boundary. |
| High · LIVE rebuild doubles delayed events | Three views with timestamps 30 minutes before receipt counted as three before rebuild and six after. | [Ingestion](../functions/api/analytics/events.ts#L285) buckets by event time. [Rebuild](../functions/api/analytics/live/rebuild.ts#L10) uses receipt time and only upserts. Rebuild the full affected event-minute range atomically, clearing stale buckets. Test delayed delivery, deletion, replay and concurrent ingestion. |
| High at scale · Legacy aggregation ceiling | Under a simulated 50-call cap, 395 ranked meme IDs used 19 calls and 3,500 used 50. At 3,501 and 4,001 the manual handler returned 500. With no cap, 4,001 used 56. The scheduled handler caught the failure and wrote no new success heartbeat. | [Ranking writes](../workers/analyticsAggregator.ts#L302) use batches of 100. This full path measured 15 other calls. Reserve cleanup and health capacity, checkpoint work and publish rankings only after a complete run. Test resume, timeouts and failure reporting above 4,000 distinct ranked IDs. |
| Medium · Drive carousel matching | Full and targeted category decisions agreed on 5,495 stored source names. A synthetic 15-slide carousel with changed timestamps missed 5 of 15 matching slides in the targeted lookup. | [Prefix matching](../functions/_shared/driveDedup.ts#L307) limits each source to ten hits. Use an exact indexed slide lookup or explicitly handle overflow. The byte check can still detect identical bytes. The probe demonstrates a filename miss, not an observed duplicate upload. |
| Medium · LIVE feed lag | A 200-event burst yielded 100 items, `has_more=true` and 100 pending. The browser schedules one page per cycle and ignores the flag. | [Feed](../functions/api/analytics/live/feed.ts#L25) and [poller](../src/curate/analytics-preview/AnalyticsPreviewPage.tsx#L207) can fall behind above 200 events/minute at 30 seconds per poll, before latency. Bound catch-up requests, indicate lag and retain pause/backoff. |

The quota precheck, different clocks for rebuilding, ten-hit prefix cap and fixed-size ranking batches existed in earlier code. P1 corrected lost counter increments, and P2 corrected presence comparisons and cursor-driven polling. The tests above isolate remaining behaviour. The 3,500 threshold concerns distinct IDs in `meme_events`, independent of total catalog size or Android users.

## 3. What passed

| Area | Verification and result |
| --- | --- |
| Automated checks | 305 Vitest cases in 20 suites, 9 Node consensus cases and 12 report release tests passed. No failed tests. The separate diagnostic probes above fall outside these 326 tests. |
| Build and packaging | State-writer check, standalone Worker TypeScript checks, `npm run build`, Pages Functions compilation and Wrangler 4.176.0 dry runs for analytics, curation and Drive passed. Vite flagged a 711.79 kB minified main chunk. `git diff --check` passed. |
| Migrations | Reconstructed the missing 031–038 prerequisites on an in-memory copy of the older backup. Applied 039 twice, 040 twice, rolled back 040 twice, then reapplied 040. All 54 table data digests matched their 038 values. Integrity was OK with zero foreign-key errors. The Android event table retained seven indexes. |
| Drive to public catalog | Precheck, binary intake, relocation recovery and upload retry used 12, 16, 5 and 1 D1 calls in the local adapter. The duplicate retry reused one object. A synthetic authenticated AI Exclude moved the draft to private Archive. Human Keep, Exclude, Keep produced pending, pending, active. Only the final step exposed the item in the catalog. |
| Cache separation | That sequence attempted four private epoch writes and one delivery epoch write. KV was simulated. Dashboard tests also checked authorization, forced refresh, invalidation, expiry and no-cache behaviour. |
| Curation and maintenance | Two four-item bulk requests used 47 cold and 36 warm D1 calls and drained eight items. The separate D1 emulator cleared 100 expired rows in six productive cycles with a peak of 45 calls, two settlements and three moderation recovery jobs in the first cycle. The cleanup simulation used a reduced schema and storage doubles. |
| Android upload and retention | A 200-installation batch took nine adapter calls, accepted 200, then accepted zero on replay in four calls with headroom. D1 expiry of 10,050 rows drained 10,000 then 50. An empty expiry check read two rows against 90,000 events. |
| Browser | Built UI in headless Chrome with locally intercepted requests and SQLite handlers. Verified cursor timing, pause for 91 simulated seconds, resume, refresh off, manual refresh, session expiry, tab and date changes, lazy retention and no page errors. |

The migration fixture had 5,503 memes, 934 ingestion jobs, 6,075 votes, 1,147 legacy events, 685 Android events and 52 reports. Local used pages occupied 16,404,480 bytes at 038, 16,642,048 after 039 and 16,498,688 after 040. The net increase of 94,208 bytes reflects this small event history and empty reconstructed Drive ledger. It does not predict billed production storage.

## 4. D1 and quota evidence

The assumed Workers Free reference is [5 million reads and 100,000 writes per day](https://developers.cloudflare.com/d1/platform/pricing/). [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) count one batch as one invocation query and allow 50 per Free invocation. Statements still consume row budget. [Worker limits](https://developers.cloudflare.com/workers/platform/limits/) and [KV limits](https://developers.cloudflare.com/kv/platform/limits/) apply independently. The actual account plan and other workloads remain unverified.

### Measured locally with Miniflare D1

| Workload | Result |
| --- | ---: |
| Drive helper, 25 absent candidates, before → after 039 | 165,052 → 275 reads |
| Drive helper, 100 candidates after 039 | 1,100 reads, 7 calls |
| Old seven-request historical view → cold 30-day Overview | 752,705 → 30,171 reads |
| Cold Overview including visible retention → same three warm requests | 120,673 → 6 reads |
| Cold LIVE, previous → current | 961 → 303 reads |
| 87 simulated users, upload only | 4,783 reads, 37,586 writes |
| 182 simulated users, upload only, including those 87 | 10,008 reads, 78,626 writes |
| 48 scheduled passes over a fixed two-day dataset | 3,233,506 reads, 265 writes, 48 health updates |
| Separate backlog of 10,050 expired events, delete statements only | 40,201 reads, 10,050 writes |

**Method.** The historical UI comparison used 90,000 synthetic events, 500 installations and populated rollups. The old LIVE cache write was rejected by the fixture's TTL check. The new LIVE response counted three recent installations correctly. LIVE costs vary with UTC time. Cold Overview defers unused panels and applies a calendar range. Warm results depend on cache availability.

For the separate volume test, each user sent 45 events in requests of 20, 20 and 5. The 48-pass test copied 8,190 events to the previous day, held 16,380 events fixed, and forced four full legacy passes with one ranked meme. Setup inserts are excluded. This is a repeated full-window stress test. Traffic was not spread across a real day, and the full legacy corpus, imports and user browsing were excluded.

### Calculated implications

- Uploads plus the 48 passes consumed 3,243,514 reads and 78,891 writes in this scenario. That leaves **1,756,486 reads and 21,109 writes** before expiration, Drive, curation, reports, browsing and other activity.
- A steady-state day also expiring 8,190 events at the measured one write per raw deletion would leave **12,919 writes**. Combining that remainder with the earlier [50-import and review measurement](CLOUDFLARE_RESOURCE_AUDIT.md#11-backend-p1) of 6,363 writes leaves 6,556 for every other write. These are conditional calculations using different fixtures.
- At the measured 120,673 cold reads, 15 additional full Overview visits with retention would exceed the stress scenario's remaining reads. Cached visits are much cheaper. The original [182-user comparison](D1-Capacity-Comparison.md) remains a projection, not a verified safe daily capacity.
- KV permits 1,000 Free writes to different keys per day and one write per second to the same key. The five epoch attempts for one import and review cycle could mean 500 attempts at 100 imports, before cache fills. Burst failures can leave stale entries until expiry. Actual successful puts, cross-location propagation and Worker CPU need measurement.

## 5. Release gates and reproduction

1. Fix the three destructive failure modes first. Verify races with restores, shared keys, database abort, storage outage and worker restart. Keep the version and ownership guards used by report moderation.
2. Correct quota admission and live rebuilding. Make the ranking job resumable or prove bounded volume with a monitored safety margin. Retest carousel overflow and feed backlog.
3. Package the full working tree deliberately, including `039_drive_lookup_indexes.sql`, `040_backend_usage_indexes.sql`, `scripts/rollback-040.sql`, all four new runtime helpers and three new tests. Exclude local backups and unrelated personal files. Rebuild from a clean checkout of the exact release candidate.
4. Before staging, verify actual account, database ID ending in `6d09`, existing columns and indexes, shared KV, R2 ownership, external writers and active schedules. Follow the [migration and rollback checks](DATABASE.md#p2-release-checks). P2 has no additional migration. The older backup needed 031–033 for Drive. Never replay its setup blindly on production.
5. On isolated staging, run Drive and AI provider integration, representative Android retries, moderation and background jobs. Check Worker CPU, KV rate failures, queue depth and seven complete UTC days of actual plan usage. Restore previous Pages and Worker builds if correctness or cost regresses. Reversing 040 rebuilds indexes and consumes quota. Database rollback cannot restore deleted storage objects.

The standard checks ran from the project root with Node 22.23.2. The local evidence bundle includes the file manifest, diagnostic scripts, synthetic fixture generation and observed logs. The historical backup and credentials are excluded.

```sh
node --import tsx scripts/check-state-writers.ts
node_modules/.bin/tsc --noEmit --target ES2022 --module ESNext --moduleResolution bundler --skipLibCheck --types @cloudflare/workers-types workers/analyticsAggregator.ts workers/driveAutomationWorker.ts workers/curationMaintenance.ts
npm test
npm run build
git diff --check
for worker in analytics curation drive; do
  wrangler deploy --dry-run --config "workers/wrangler.$worker.toml" --outdir "$(mktemp -d)"
done
wrangler pages functions build functions --outfile "$(mktemp -d)/pages.js"
```

**Scope boundary.** This audit changed documentation only in the repository. It did not fix the reported behaviours or deploy anything. The checks used local SQLite, Miniflare, a headless browser and test doubles. Live D1, KV, Cloudflare account settings, real R2, Google Drive, the external AI service and physical APK traffic were outside the local verification scope.
