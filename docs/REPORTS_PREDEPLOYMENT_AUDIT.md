# Report feature predeployment audit

**21 December 2026 · Four defects fixed locally · Live verification pending**

The original audit found eight failures across removal and blacklisting. All twelve [release tests](../scripts/report-release.test.mjs) now pass. They run automatically under `npm test`. No deployment or production data change occurred.

## Final local verification · 21 December 2026

**The report feature passed local verification. Deployment remains on hold for environment checks.** The test used isolated source copies from working trees based on backend `2c0d142` and Android `3ce6625`. The tested report changes include untracked files. A checkout of either base commit alone will omit them. Input hashes remained unchanged during verification.

| Check | Result |
| --- | --- |
| Fresh backend dependencies | Ran `npm ci` from the lockfile in a temporary directory. Production build, 266 Vitest cases, 9 consensus cases, 12 release cases and the state-writer scan passed. The build retained a chunk-size warning. |
| Separate TypeScript checks | Report, upload fixture and maintenance Worker checks passed with Node declarations supplied from the companion project's installed dependencies. The backend lockfile alone does not install `@types/node` for the optional `--types node` command. |
| Companion app | TypeScript, production web build, 88 Vitest cases and 8 report browser cases passed. A separate debug build passed APK integrity and asset comparison. All 47 JVM tests passed. |
| Other browser tests | The same four monetization failures as the original baseline reproduced. The home offer was missing and the date-of-birth dialog intercepted board, store and theme navigation. This remains a separate app release concern. |
| Local edge runtime | Recompiled Pages and dry-ran the Worker. The six-phase flow, twelve release cases, 323-report browser desk and missing-base Worker checks passed with synthetic data. A missing purge dependency still produces HTTP 500 with the decision rolled back. |
| Recovery | The SQLite schema preflight returned no findings after replaying 035–038 twice. Restored a synthetic pending report, hold and audit action from a local backup. Integrity, foreign keys and both ledger protections passed after restore. |

### Native offline recovery

A disposable Android API 37 emulator ran a QA debug APK with a synthetic Vault favorite, a loopback report endpoint and no production services configuration. No personal device was used. The native Capacitor HTTP implementation and report queue came from the working tree.

1. With Wi-Fi and mobile data off, submit a Vault report for violent or dangerous content. The item disappears. No POST reaches the fixture.
2. Force-stop and cold-launch the app while offline. Reconnect. The local compiled handler receives the report with a 64-character hashed identifier and persists one D1 row.
3. Return HTTP 503 with a retry delay in place of the first successful receipt. Force-stop and cold-launch again. The retry gets a duplicate acknowledgement. Two POSTs leave exactly one row.
4. Privacy settings show one blocked item, zero saved items and no pending retries. This exercise used a QA endpoint. It did not test a signed production release or real push delivery.

### Scheduled cleanup and storage

The compiled maintenance Worker received four local scheduled events. The first run claimed three of five jobs. A subsequent run handled the remaining due job. The verified object was deleted and acknowledged. Legacy, changed and shared objects stayed blocked. The future job stayed pending. Restoring the deleted bytes to local R2 preserved their digest, and a further dispatch left the restored version intact.

Reviewed backend upload, bulk retry, Drive ingestion, Apps Script bridge and media edit paths. New media writes use unique keys. The adjacent Python tools inspected list or read bucket objects. Writers outside the available source and live bucket policies remain unverified.

### Outstanding remote checks

Read-only checks returned D1 error 7403 and Pages and Worker metadata error 10000. The public desk HTML lacked the new review revision field. That observation cannot verify bindings or schema. The remaining checks are deferred to an authorized environment. No live migration, remote staging action, production report, or deployment was performed.

## Verification after fixes

| Original defect | Implemented behavior | Local result |
| --- | --- | --- |
| Object overwritten after review | [Individual review](../functions/_shared/reportMedia.ts#L81) streams the stored object and returns a revision. [Confirmation](../functions/reports.ts#L890) checks it against the current object, report and metadata. The job retains the reviewed version. | Replacement before confirmation returned 409. A replacement during commit blocked cleanup. Both versions of the test preserved the new bytes. |
| Lost judge evidence | The [transaction guard](../functions/_shared/corpus.ts#L574) rejects a protected target. The report path skips deletion of judge evidence. | A prior record and a record inserted just before the batch each prevented the purge. No migration or judge logic change. |
| Shared URL without a public base | Refuse ambiguous review. [Cleanup](../functions/_shared/moderationCleanup.ts#L126) checks the persisted URL against the configured base and key before deleting an existing object. | Missing or changed mapping blocked deletion. A valid shared reference returned 202. Retry completed after the reference cleared. |
| Conflicting catalog and storage | The [desk](../functions/_shared/reportMedia.ts#L30) prefers the public catalog URL. Destructive review requires a matching storage mapping. | Both actions returned 409 for conflicting URLs. External URL-only records remain catalog-only. |

- **287 automated checks passed** across 266 Vitest cases (145 in the report suites), nine consensus tests and twelve release checks. The production build, standalone TypeScript checks, state-writer scan, Pages compilation and Worker dry run passed.
- Chromium and local Workers repeated the Android web bundle lost-receipt flow, moderation, four public routes, cancellation, replacement after confirmation preview, successful blacklisting, manual retry and maintenance recovery. The desk passed at 320, 390 and 1280 px. The Android contract accepted all five reasons, deduplicated replay and enforced the hourly limit.
- The new review contract requires updated admin clients. See [destructive report review](DATABASE.md#destructive-report-review). Require a verified `R2_PUBLIC_URL` in **both** runtimes. The checked-in Worker configuration declares DB and bucket bindings only. Verify the actual deployment environment.
- A storage version check and delete remain separate calls. Drive ingestion and incomplete bulk upload retries now generate fresh keys. Require all external writers to follow the same rule. Review pending legacy jobs before resuming retries.

## Original audit evidence before fixes

Tested the local working trees based on backend `2c0d142` and Android companion `3ce6625`. Neither commit alone includes all the tested changes. The earlier [backend assessment](REPORTS_BACKEND_AUDIT.md) predates these six phases. This review covers the current implementation and [rollout contract](DATABASE.md#report-moderation).

The integration run used the built Android web bundle in Chromium, compiled Pages Functions, a separately bundled maintenance Worker and local Miniflare D1, KV and R2. It used 135 schema definitions from a local backup and synthetic records only. It exercised the maintenance handler through its authenticated endpoint. The live hourly trigger, CDN, device WebView and Cloudflare permissions remain unverified.

| Phase | What ran | Assessment |
| --- | --- | --- |
| 1 · Moderation and purge | Normal removal, typed ID and hash bans, sibling resolution, receipt and R2 acknowledgement, rollback and stale decisions | **Blocked.** A normal purge worked. Review identity, conflicting URLs and evidence retention failed. |
| 2 · Holds and cleanup | Quarantine, stale decision returning 409, restore and NSFW changes with warm public caches. A shared key returned 202, manual retry recovered after the reference cleared, and a separate Worker completed one due job without errors. | **Blocked.** URL-only references can be missed when the public base is unset. |
| 3 · Ingestion | Validation, five Android reasons, unlinked report, duplicate replay and 429 with retry guidance after ten distinct submissions in an hour. Eight concurrent identical submissions produced one acceptance and seven duplicate responses sharing one ID. | Passed locally. |
| 4 · Desk | Chrome with 323 reports at 320, 390 and 1280 px. Search, priority, reason/status filters, pagination and back, single preview, history, holds, cleanup and logout. | Navigation passed. A conflicting catalog row produced a different review target. |
| 5 · Android delivery | Lost first receipt after D1 acceptance, reload and timed replay produced one row with a hashed installation identifier. Offline queue, cancellation, storage failures, duplicate, rejection, vault and wipe flows exercised. | Passed in the web bundle. Native device smoke test remains open. |
| 6 · Privacy and monitoring | Invalid token, reload, idle lock, logout, CSP, age indicators, exact lookup, redaction cancellation and confirmation. Concurrent eligible redactions produced one ledger entry and one already-redacted response. Observed outcome and status logs. | Passed locally with the legacy API caveat below. |

Public checks covered `/api/catalog`, `/api/daily-meme`, `/api/random-meme` and `/api/memes/random` with default and NSFW-enabled requests.

## Original release blockers

### P0 · An overwrite between review and submission is deleted

1. Load a report and save its displayed URL, report update time, target ID and hold state.
2. Replace the R2 object at the same key without changing the row. Submit the reviewed decision.
3. The compiled handler returned 200, resolved the report and reported no pending cleanup. The replacement version was gone.

[Decision checks](../functions/reports.ts#L788) compare report metadata and URL. The [purge guard](../functions/_shared/corpus.ts#L577) checks D1 fields read during submission. [Cleanup scheduling](../functions/_shared/moderationCleanup.ts#L16) originally captured the object version **after** review. At that time the [later version check](../functions/_shared/moderationCleanup.ts#L128) protected changes after scheduling only.

**Original recommendation.** Bind destructive review to an immutable media revision. Capture the identity when opening the individual review to avoid an R2 lookup per queue row. Require that identity server-side, reject changed or unverifiable targets before committing a decision, and use immutable keys or coordinated writes to cover the gap between storage checks and deletion. Retest overwrites before submission, during cleanup and on retry.

### P0 · A previous judge decision disappears

Seed one `meme_force_removals` row with a judge and reason, then remove the linked meme. The row count went from one to zero. The new receipt identifies `moderation_report` and the report ID. It cannot reconstruct the original judge, time or reason.

The [dependent table list](../functions/_shared/corpus.ts#L206) includes the audit table. The original [deletion loop](../functions/_shared/corpus.ts#L599) cleared it before deleting the parent. [Migration 011](../d1/migrations/011_force_removals.sql) ties the evidence to the parent by foreign key.

**Original recommendation.** Atomically reject purges that would destroy protected evidence until a forward migration can preserve attribution independently of the parent. Simply skipping the child delete can violate the foreign key. Verify immutable history, Exclude and Force Remove counts for all four configured judge columns, and unchanged human-only arbitration.

### P0 · Missing public base allows deletion of shared media

Give one active row a storage key and matching image URL. Give a second active row only that URL. With `R2_PUBLIC_URL` configured, cleanup blocked. Without it, the compiled handler returned 200 and deleted the object while the second row retained the URL. This is a configuration-dependent failure. The production setting is unknown.

[Job creation and reference lookup](../functions/_shared/moderationCleanup.ts#L23) use a nullable public URL. A null URL prevents matching URL-only references.

**Original recommendation.** Require a verified base and reference mapping before deletion. Block ambiguous cleanup jobs, including existing jobs with missing URL metadata. Verify Pages configuration, stored job identities and real bucket bindings before resuming retries.

### P1 · The desk and public catalog can select different images

Set `image_url` to an external image and `storage_path` to a different key. The [catalog](../functions/api/catalog.ts#L80) and [public mapper](../functions/_shared/d1r2.ts#L129) prefer the URL. The [desk](../functions/_shared/reportMedia.ts#L30) and [purge](../functions/_shared/corpus.ts#L546) previously preferred the storage path when the base was configured. Both destructive actions accepted the ambiguous fixture.

**Original recommendation.** Resolve the trusted catalog identity consistently. Two URLs can be aliases. Require proof they identify the same asset or return a conflict and preserve the report and media. Never derive a deletion target from the reporter's URL.

## Database and operational checks

- Migrations 035–038 replayed twice on the backup schema. SQLite integrity and foreign key checks passed. Miniflare also passed the foreign key check. The [read-only preflight](../scripts/report-schema-preflight.sql) returned zero rows after migration and identified deliberately removed table, trigger, index and blacklist uniqueness requirements.
- The purge touches 18 child tables. [Moderation readiness](../functions/_shared/moderationSchema.ts) checks a subset and [unit fixtures](../tests/reportModeration.test.ts#L117) fill missing dependencies. Removing `media_operations` produced HTTP 500 in the compiled handler. The report stayed pending and the object survived. This table can be [created lazily](../functions/api/curate/media/edit.ts#L188). Check it and `analytics_events` on every target database. The local test does not establish that either is missing in production.
- A hashless blacklist created only a meme ID entry. [Intake](../functions/_shared/intake.ts#L247) checks content hashes, so a new ID can evade that content ban. Show the limited scope or require a verified hash for a content-wide ban.
- Authenticated legacy `/reports?format=json` still exposed the full device hash. The scoped desk masked it. Inventory legacy consumers before restricting access. Redaction remains manual, requires a closed report with no hold and a 24-hour minimum age since creation and last update, and retains decision history.

## Repeatable checks and original baseline

Run from the backend root using Node 22.23.2 or a compatible runtime with `node:sqlite`.

```sh
npm test
npm run build
node --import tsx scripts/check-state-writers.ts
node --import tsx --test scripts/report-release.test.mjs
```

- The existing suite passed 252 Vitest and 9 consensus tests. The 132 focused report checks are included in that total. Standalone report and Worker type checks, state-writer scan, Pages bundling, Worker dry run and whitespace checks passed. Vite warned about the existing large main chunk.
- The separate [release tests](../scripts/report-release.test.mjs) returned a nonzero exit code. Four controls passed and eight cases failed, covering four defects across two actions. They use real handlers, in-memory SQLite and a synthetic bucket. At the time of the audit the npm suite excluded these checks. It now invokes them explicitly.
- Android lint, type checks, web build, Capacitor sync, debug APK assembly, 88 Vitest tests and 47 JVM tests passed. The JVM suite covers analytics and an example test. The bundled JavaScript matched the APK. All eight report browser tests passed, including 20 touch and cancellation cycles.
- Four monetization browser tests failed on both the current app and a clean `3ce6625` baseline. The expected home pack label was absent and the date-of-birth dialog intercepted board, store and theme interactions. Track these separately. No native install or device test ran.

## Conditions for release and recovery

1. Keep all twelve release checks passing and repeat the integrated flow in isolated staging with disposable media. Exercise changed objects, protected judge history and both public-base configurations.
2. Assemble a reviewed release from both working trees. Include the new helpers, migrations 035–038 and tests. Exclude unrelated local work, database backups and credentials. Rebuild and rerun from a clean checkout.
3. Live D1 metadata access previously failed with Cloudflare 7403. With authorized access, inspect the current schema via `PRAGMA table_info`, indexes, triggers, foreign keys and migration history. Follow the [database rollout guide](DATABASE.md#report-moderation) with a verified recovery point. After migration run `npx wrangler d1 execute meme-capsule-db --remote --file=scripts/report-schema-preflight.sql` against the confirmed target. Require zero findings. Treat errors as inconclusive. This checks names and the unique ban key, not every constraint or the data.
4. Verify Pages and the hourly curation Worker share the intended DB and bucket. Check the public base, pending jobs, cache visibility and scheduled processing. The native offline restart and replay check passed locally. Repeat against the chosen staging endpoint with the candidate build. Roll out the compatible backend before the client.
5. Monitor ingestion failures, pending age, conflicts, blocked jobs and receipt acknowledgements. On unexpected removals, stop destructive decisions and retries, preserve evidence and reconcile D1 receipts against object versions. Restore compatible builds that honor active holds. A code rollback cannot recover deleted bytes or judge records. Verify independent recovery of D1 and media before enabling deletion.
