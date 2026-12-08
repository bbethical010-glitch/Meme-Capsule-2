# Future Enhancements & Scaling Backlog (Autonomous Pipeline)

> **Purpose:** Dedicated backlog capturing deferred performance upgrades, capacity expansions, and optional quality-of-life improvements for the Meme Capsule autonomous ingestion & AI curation pipeline. Keeping these cleanly separated preserves a lean, reliable, Free-Tier-safe production baseline today while providing full context when we decide to implement any upgrade later.

---

## Baseline Implemented Today (Migration `033` · Apps Script + GitHub Actions)

- **Drive Collector Bot:** Google Apps Script (`scripts/apps-script/meme-capsule-drive-sync.gs`) on a **15-minute** trigger processing **12–15 new images per run** (~`1,150–1,440` memes/day sustainable capacity), zero Google Cloud Console dependency.
- **Rolling Batching:** Automatically packs incoming memes into open `rolling_drive` batches up to **1,000 items** across any span of hours or days; only opens Batch #Next when slot `#1,000` fills (or Admin manually triggers **Seal Early**).
- **AI Curator Bot:** GitHub Actions (`.github/workflows/autonomous-curator.yml`) on a **30-minute** catch-up sweep + immediate `workflow_dispatch` threshold wake-up at **≥ 100 Drafts** (strict non-overlapping `concurrency` + D1 lease lock).
- **Live Admin Observability:** Real-time per-bot `HH:MM:SS` countdown timers in `DriveAutomationPanel.tsx` using server clock sync + zero-poll local 1-second ticker.

---

## Deferred Upgrades (To Implement Later When Needed)

### 1. Higher-Throughput Apps Script Ingestion (`> 1,500` memes/day bursts)
- **Why deferred:** Processing `12–15` images every 15 minutes (~`45s–90s` runtime) safely respects Google Apps Script's `6-minute` execution limit and avoids Cloudflare CPU saturation on burst days.
- **Future Design:**
  - Option A: Add **Apps Script self-chaining one-shot continuation triggers** (`ScriptApp.newTrigger(...).timeBased().after(15_000)` when `decisions` still has > 25 `upload_bytes` items remaining), letting large backlogs drain in continuous ~4-minute waves without hitting timeouts.
  - Option B: Increase cadence selectively from 15m to 5m while keeping `MAX_UPLOADS_PER_RUN = 15`.
- **Expected Resource Watch:** Watch Apps Script daily `UrlFetchApp` quota (`20,000` calls/day free Gmail -> supports up to ~10,000 file uploads/day cleanly).

### 2. Apps Script Client-Side SHA-256 Pre-Hashing (Zero Wasted Duplicate Upload Bandwidth)
- **Why deferred:** Today, filename + MD5 prechecks eliminate ~80–95% of known duplicates with zero bytes sent, while byte SHA-256 catches renamed/legacy byte duplicates inside `/api/admin/ingestion/drive-bridge` (`upload_one`) cleanly before R2 writes.
- **Future Design:** Use `Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, blob.getBytes())` inside `meme-capsule-drive-sync.gs` during `upload_one` prep / second-pass precheck so even renamed exact byte duplicates never upload their binary payload over HTTPS to Cloudflare Pages.
- **Resource Gain:** Saves Workers incoming request body parsing & network egress on renamed byte duplicates.

### 3. Perceptual Hash (`dHash` / `pHash`) Pre-Screening for Re-Compressed Duplicates
- **Why deferred:** Exact SHA-256 + filename + `meme_purge_log` matching catches all untouched byte copies cleanly without risking false-positive merges on distinct text edits of the same meme template.
- **Future Design:** Generate lightweight visual fingerprints cleanly before AI evaluation to flag visual near-duplicates as `uncertain_manual_review` rather than silently skipping or spending Vision AI tokens twice.

### 4. Private-Repository GitHub Actions Minute Auto-Throttling
- **Why deferred:** Currently `Meme-Capsule` is `public`, so standard GitHub Actions runners consume **0 billable quota** against the 2,000 min/month private limit.
- **Future Design (Trigger Condition — If repo ever switches to Private):**
  - Change `.github/workflows/autonomous-curator.yml` cron from `*/30 * * * *` (`~1,440` min/mo minimum) to `0 */2 * * *` (`~360` min/mo) and rely heavily on Apps Script's free threshold webhook (`workflow_dispatch` when Drafts ≥ `50` or `100`) so private repo quota stays comfortably below 50% alongside any other workflows.

### 5. Optional Rolling Batch Max-Age Auto-Seal Setting
- **Why deferred:** Per explicit product decision, open batches stay open indefinitely until reaching `1,000` items (so sparse drops over several days combine into full 1,000-meme batches), with manual **Seal Early** available in Admin.
- **Future Design:** Add an opt-in `auto_seal_after_hours` selector (e.g., `Off | 7 days | 30 days`) on `bot_schedules` / Advanced Settings if editorial workflows later prefer periodic closing of low-volume batches.

### 6. Event-Driven Push Updates / Conditional `304` ETags for Admin Countdown Strip
- **Why deferred:** Current implementation loads `/api/admin/ingestion/bot-status` once on tab open and ticks locally in the browser (`0` D1 reads/sec), plus an optional 120s visibility-gated refresh — negligible D1 impact for 1–3 admins.
- **Future Design:** Add weak ETag hashing on `bot_schedules.updated_at` so background polls return cached HTTP `304` when nothing ran since last check.

### 7. Automated Video Meme Ingestion Extension (`.mp4` / `.webm`) Across Drive Bridge
- **Why deferred:** Current autonomous pipeline safely restricts intake to validated still/animated images (`image/*`) aligned with Vision LLM capabilities (`aiVisionEvaluator.ts` image inputs).
- **Future Design:** Support keyframe frame-extraction + R2 multipart/presigned video upload flow + dedicated video duration checks in `drive-bridge` and AI frame summarization before routing video memes to human judges.
