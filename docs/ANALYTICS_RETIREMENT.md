# Analytics retirement and Drive release checks

**Release hold.** Resolve the [combined backend blockers](BACKEND_POST_ANALYTICS_AUDIT.md) and verify historical data expiry before cutover.

**22 December 2026 · local candidate, no deployment or data deletion**

## What changes

| Area | Behaviour after cutover |
| --- | --- |
| Android and legacy uploads | POST to `/api/analytics/events` and `/api/events` returns HTTP 200 with `disabled: true` and zero accepted or inserted rows. Both handlers ignore bodies, credentials and storage. These responses are intended to avoid retries in clients that use HTTP success to acknowledge uploads. |
| Dashboard | The route and navigation entry are gone. Old bookmarks fall back to the regular curator application. No app analytics SDK, preview, polling, rankings or reset code is imported by the production UI. |
| Read and admin APIs | The retired app analytics and admin paths return HTTP 410 with no storage access. This includes manual recalculation, rebuilding, insights and destructive reset. |
| Privacy | SuperAdmin GET and POST at `/api/analytics/deletion` remain for existing records. They still authorize requests, remove matching raw events and presence on valid requests, and audit the result. The historical tables and migrations remain. Corpus deletion still cleans up related child rows. |
| Curation and notifications | Existing `/api/cat/analytics/*` routes serve judge progress, comparison and category confirmation in the categorisation console. They are independent of app events. Keep shared `ANALYTICS_KV` bindings for notifications, Drive, moderation and corpus caches. |
| Standalone Worker | The local retirement entry point returns 410, has no bindings or scheduled handler and specifies an empty cron list. Publishing Pages alone leaves an existing standalone Worker running. |
| Mobile client | The companion Android repository is separate. Installed APKs can still enqueue and transmit events. Each ignored upload can still count as a Worker request. Disable collection and upload in the next app build and verify queue behaviour on a physical older APK. |

## Safe cutover

1. Confirm the intended account, database and Worker names. Record existing retention settings, schedules and storage usage. Preserve a restore point. These changes introduce **no new migration**. For the combined candidate follow [039 through 042](DATABASE.md#cleanup-and-history-migrations-041-and-042) as applicable. Verify migration 039's case-insensitive filename indexes on both tables.
2. **Arrange historical data expiry before disabling the old Worker.** Its half-hourly job handled raw expiry (previous default 90 days), minute and presence expiry (48 hours) and hourly expiry (35 days). Retiring it also stops these deletes. Check the actual configured retention and move expiry to an approved data maintenance process. Preserve deletion requests and their audits. Avoid dropping tables, running the former reset endpoint or silently retaining data indefinitely.
3. On isolated staging, build from the full working tree. Publish the current Pages UI and Functions together and update the standalone Drive Worker if used. For an existing analytics Worker replace its old entry point with the retirement configuration in [workers/wrangler.analytics.toml](../workers/wrangler.analytics.toml) at the authorized release. Verify the scheduled trigger list is empty, the old manual endpoint is unavailable, and no aggregation heartbeat appears over two prior intervals. If no Worker exists there is nothing to retire. Keep any pending curation safety updates coordinated with migrations 041 and 042.
4. Verify upload responses and counters, role enforcement, notification config, curator progress, judge comparisons, report actions and Drive precheck on staging. Confirm existing data remains unchanged by ignored traffic. Check whether older clients retry and monitor request volume. Review obsolete app tokens after the rollback window. Do not remove the shared KV namespace.
5. Roll back unrelated UI or Drive changes independently. Retain the ignored-upload handlers and empty schedule unless collection has been explicitly approved again. The [archive](../archive/analytics/README.md) contains historical source and tests for future design work. Reassess retention, consent, token rotation, cache invalidation and the D1 budget before restoring any telemetry.

## Drive carousel fix

The targeted lookup previously took ten rows from each prefix. A changed timestamp could hide slides 5–9 behind 10–15. [Drive matching](../functions/_shared/driveDedup.ts) now uses 64-row pages sorted by filename under the migration 039 NOCASE indexes. Continuations seek strictly past the previous filename. Case-equivalent duplicates produce the same slide key. Independent hash lookups still handle matching bytes and purged content.

A request has up to eight additional 40-statement batch calls for overflow. A partial or over-budget lookup stops before upload or relocation. Retry a smaller candidate group or review an unusually broad single prefix. Never mark an incomplete search as genuinely new.

## Local verification

```sh
node --import tsx scripts/check-state-writers.ts
node_modules/.bin/tsc -p archive/analytics/tsconfig.json
npm test
npm run build
out=$(mktemp -d)
for worker in analytics curation drive; do
  wrangler deploy --dry-run --config "workers/wrangler.$worker.toml" --outdir "$out/$worker"
done
wrangler pages functions build functions --outfile "$out/pages.js"
node scripts/verify-analytics-retirement.mjs "$out/pages.js"
git diff --check
```

The compiled check uses a locally generated, trusted Wrangler module. It rejects analytics writers in the bundle and fails if a retired handler accesses a service binding. The older tracked `functions-dist/index.js` predates this release and must not be published. Use a fresh Pages build.

See [the audit](BACKEND_P0_P1_P2_PREDEPLOYMENT_AUDIT.md) for results and [resource notes](CLOUDFLARE_RESOURCE_AUDIT.md#15-drive-and-analytics-retirement) for assumptions.
