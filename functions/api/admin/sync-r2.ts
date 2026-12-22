import type { PagesFunction } from "../../_shared/pages";
import { json, requireAdmin, type Env } from "../../_shared/d1r2";
import { validateSession } from "../../_shared/catAuth";
import { ensureCurationTables } from "../../_shared/curateDb";
import { intakeMeme, verifyObject } from "../../_shared/intake";
import { invalidateCorpusCaches, withCorpusInvalidationBatch } from "../../_shared/corpusCache";

const R2_LIST_LIMIT = 500;
const MAX_INTAKE_PER_CALL = 6;
const MAX_VERIFY_PER_CALL = 5;
const PATH_LOOKUP_BATCH_SIZE = 45;
const SKIP_PREFIXES = ["notification-content/", "active-decks/"];
let tablesEnsured = false;

const isSkippedKey = (key: string): boolean => {
  if (!key || key.endsWith("/")) return true;
  return SKIP_PREFIXES.some((prefix) => key.startsWith(prefix));
};

type SyncRequestBody = {
  cursor?: string | null;
  start_after?: string | null;
  dry_run?: boolean;
  phase?: "r2" | "verify_drafts";
};

const COUNT_UNVERIFIED_DRAFTS_SQL = `
  SELECT COUNT(*) AS cnt
  FROM memes m
  LEFT JOIN ingestion_jobs j ON m.id = j.meme_id
  WHERE m.corpus_status = 'draft'
    AND m.storage_path IS NOT NULL
    AND (
      m.content_hash IS NULL
      OR (j.job_id IS NULL)
    )
    AND COALESCE(j.state, '') != 'failed'
`;

const SELECT_UNVERIFIED_DRAFTS_SQL = `
  SELECT m.id, m.storage_path, m.title, m.uploaded_at, m.content_hash, j.job_id
  FROM memes m
  LEFT JOIN ingestion_jobs j ON m.id = j.meme_id
  WHERE m.corpus_status = 'draft'
    AND m.storage_path IS NOT NULL
    AND (
      m.content_hash IS NULL
      OR (j.job_id IS NULL)
    )
    AND COALESCE(j.state, '') != 'failed'
  ORDER BY m.uploaded_at DESC
  LIMIT ?
`;

async function loadKnownPaths(db: D1Database): Promise<{
  memePaths: Set<string>;
  rejectedJobPaths: Set<string>;
}> {
  const [memeRes, rejectedRes] = await Promise.all([
    db.prepare("SELECT storage_path FROM memes WHERE storage_path IS NOT NULL").all<{ storage_path: string }>(),
    db
      .prepare(
        "SELECT storage_path FROM ingestion_jobs WHERE storage_path IS NOT NULL AND reject_reason IS NOT NULL"
      )
      .all<{ storage_path: string }>()
  ]);

  const memePaths = new Set<string>();
  for (const row of memeRes.results || []) {
    if (row.storage_path) memePaths.add(row.storage_path.replace(/^\/+/, ""));
  }

  const rejectedJobPaths = new Set<string>();
  for (const row of rejectedRes.results || []) {
    if (row.storage_path) rejectedJobPaths.add(row.storage_path.replace(/^\/+/, ""));
  }

  return { memePaths, rejectedJobPaths };
}

/**
 * Targeted slice lookup for incremental R2 sync (OPT-07).
 * Looks up only the next batch of listed R2 keys via indexed IN (...) queries
 * instead of scanning every row in `memes` and `ingestion_jobs` on every pass.
 */
async function loadKnownPathsForKeys(
  db: D1Database,
  cleanKeys: string[],
  memePaths: Set<string>,
  rejectedJobPaths: Set<string>
): Promise<void> {
  if (cleanKeys.length === 0) return;

  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const key of cleanKeys) {
    for (const candidate of [key, `/${key}`]) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        candidates.push(candidate);
      }
    }
  }

  const placeholders = candidates.map(() => "?").join(", ");
  const [memeRes, rejectedRes] = await Promise.all([
    db
      .prepare(`SELECT storage_path FROM memes WHERE storage_path IN (${placeholders})`)
      .bind(...candidates)
      .all<{ storage_path: string }>(),
    db
      .prepare(
        `SELECT storage_path FROM ingestion_jobs WHERE storage_path IN (${placeholders}) AND reject_reason IS NOT NULL`
      )
      .bind(...candidates)
      .all<{ storage_path: string }>()
  ]);

  for (const row of memeRes.results || []) {
    if (row.storage_path) memePaths.add(row.storage_path.replace(/^\/+/, ""));
  }
  for (const row of rejectedRes.results || []) {
    if (row.storage_path) rejectedJobPaths.add(row.storage_path.replace(/^\/+/, ""));
  }
}

export const onRequestPost: PagesFunction<Env> = ({ request, env: bindings }) => withCorpusInvalidationBatch(bindings, async env => {
  const adminError = requireAdmin(request, env);
  if (adminError) {
    const sessionUser = await validateSession(request, env);
    if (!sessionUser || sessionUser.role !== "superadmin") {
      return adminError;
    }
  }

  if (!env.MEMES_BUCKET) {
    return json({ error: "MEMES_BUCKET R2 binding missing" }, { status: 500 });
  }

  const startedAt = Date.now();
  if (!tablesEnsured) {
    await ensureCurationTables(env.DB);
    tablesEnsured = true;
  }

  let body: SyncRequestBody = {};
  try {
    body = (await request.json()) as SyncRequestBody;
  } catch {
    body = {};
  }

  const url = new URL(request.url);
  const dryRunParam = url.searchParams.get("dry_run");
  const isDryRun = Boolean(body.dry_run) || dryRunParam === "true" || dryRunParam === "1";
  const cursor = typeof body.cursor === "string" && body.cursor.trim() ? body.cursor.trim() : null;
  const startAfter = typeof body.start_after === "string" && body.start_after.trim() ? body.start_after.trim() : null;
  const phase: "r2" | "verify_drafts" = body.phase === "verify_drafts" ? "verify_drafts" : "r2";

  const { memePaths, rejectedJobPaths } = isDryRun
    ? await loadKnownPaths(env.DB)
    : { memePaths: new Set<string>(), rejectedJobPaths: new Set<string>() };

  // Full non-mutating preview for dry_run
  if (isDryRun) {
    let listCursor: string | undefined;
    let totalR2Objects = 0;
    let wouldAdd = 0;
    let skipped = 0;
    let skippedRejected = 0;
    const allR2MemeKeys = new Set<string>();

    do {
      const listed = await env.MEMES_BUCKET.list({
        limit: 1000,
        cursor: listCursor
      });

      for (const obj of listed.objects) {
        const cleanKey = obj.key.replace(/^\/+/, "");
        if (isSkippedKey(cleanKey)) {
          skipped++;
          continue;
        }
        totalR2Objects++;
        allR2MemeKeys.add(cleanKey);
        if (memePaths.has(cleanKey)) {
          skipped++;
        } else if (rejectedJobPaths.has(cleanKey)) {
          skippedRejected++;
        } else {
          wouldAdd++;
        }
      }

      listCursor = listed.truncated ? listed.cursor : undefined;
    } while (listCursor);

    let missingFromR2 = 0;
    for (const dbPath of memePaths) {
      if (!allR2MemeKeys.has(dbPath)) missingFromR2++;
    }

    const unverifiedRes = await env.DB.prepare(COUNT_UNVERIFIED_DRAFTS_SQL)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 }));

    return json({
      success: true,
      dry_run: true,
      phase: "r2",
      next_phase: "done",
      added: wouldAdd,
      rejected: 0,
      rejected_by_reason: {} as Record<string, number>,
      skipped,
      skipped_previously_rejected: skippedRejected,
      deleted: missingFromR2,
      drafts_verified: 0,
      drafts_failed: 0,
      unverified_drafts_remaining: Number(unverifiedRes?.cnt || 0),
      total_r2_objects: totalR2Objects,
      remaining_in_chunk: 0,
      has_more: false,
      next_cursor: null,
      next_start_after: null,
      duration_ms: Date.now() - startedAt
    });
  }

  let added = 0;
  let rejected = 0;
  let skipped = 0;
  let draftsVerified = 0;
  let draftsFailed = 0;
  const rejectedByReason: Record<string, number> = {};

  if (phase === "r2") {
    const listOptions: R2ListOptions = { limit: R2_LIST_LIMIT };
    if (startAfter) {
      listOptions.startAfter = startAfter;
    } else if (cursor) {
      listOptions.cursor = cursor;
    }

    const listed = await env.MEMES_BUCKET.list(listOptions);
    const batchId = `batch-r2sync-${new Date().toISOString().slice(0, 10)}`;

    let intakesAttempted = 0;
    let stoppedEarly = false;
    let lastProcessedKey: string | null = null;
    let remainingUnscannedInPage = 0;
    const checkedKeys = new Set<string>();

    for (let i = 0; i < listed.objects.length; i++) {
      const obj = listed.objects[i];
      const cleanKey = obj.key.replace(/^\/+/, "");

      if (isSkippedKey(cleanKey)) {
        skipped++;
        lastProcessedKey = obj.key;
        continue;
      }

      if (!checkedKeys.has(cleanKey)) {
        const keysToFetch: string[] = [];
        for (let j = i; j < listed.objects.length && keysToFetch.length < PATH_LOOKUP_BATCH_SIZE; j++) {
          const candidateKey = listed.objects[j].key.replace(/^\/+/, "");
          if (!isSkippedKey(candidateKey) && !checkedKeys.has(candidateKey)) {
            checkedKeys.add(candidateKey);
            keysToFetch.push(candidateKey);
          }
        }
        await loadKnownPathsForKeys(env.DB, keysToFetch, memePaths, rejectedJobPaths);
      }

      if (memePaths.has(cleanKey) || rejectedJobPaths.has(cleanKey)) {
        skipped++;
        lastProcessedKey = obj.key;
        continue;
      }

      if (intakesAttempted >= MAX_INTAKE_PER_CALL) {
        stoppedEarly = true;
        remainingUnscannedInPage = listed.objects.length - i;
        break;
      }

      intakesAttempted++;
      const res = await intakeMeme(env, {
        storagePath: cleanKey,
        originalFilename: cleanKey.split("/").pop() || cleanKey,
        source: "r2_sync",
        actor: "admin_r2_sync",
        batchId
      });

      if (res.ok) {
        added++;
        memePaths.add(cleanKey);
      } else {
        rejected++;
        const reason = res.rejectReason || "unknown";
        rejectedByReason[reason] = (rejectedByReason[reason] || 0) + 1;
        rejectedJobPaths.add(cleanKey);
      }

      lastProcessedKey = obj.key;
    }

    const r2HasMore = stoppedEarly || listed.truncated;
    const unverifiedRes = await env.DB.prepare(COUNT_UNVERIFIED_DRAFTS_SQL)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 }));
    const unverifiedRemaining = Number(unverifiedRes?.cnt || 0);

    if (r2HasMore) {
      return json({
        success: true,
        dry_run: false,
        phase: "r2",
        next_phase: "r2",
        added,
        rejected,
        rejected_by_reason: rejectedByReason,
        skipped,
        deleted: 0,
        drafts_verified: 0,
        drafts_failed: 0,
        unverified_drafts_remaining: unverifiedRemaining,
        remaining_in_chunk: remainingUnscannedInPage,
        has_more: true,
        next_cursor: stoppedEarly ? null : (listed.truncated ? listed.cursor : null),
        next_start_after:
          lastProcessedKey ||
          (listed.objects.length > 0 ? listed.objects[listed.objects.length - 1].key : null),
        duration_ms: Date.now() - startedAt
      });
    }

    if (unverifiedRemaining > 0) {
      return json({
        success: true,
        dry_run: false,
        phase: "r2",
        next_phase: "verify_drafts",
        added,
        rejected,
        rejected_by_reason: rejectedByReason,
        skipped,
        deleted: 0,
        drafts_verified: 0,
        drafts_failed: 0,
        unverified_drafts_remaining: unverifiedRemaining,
        remaining_in_chunk: 0,
        has_more: true,
        next_cursor: null,
        next_start_after: null,
        duration_ms: Date.now() - startedAt
      });
    }

    return json({
      success: true,
      dry_run: false,
      phase: "r2",
      next_phase: "done",
      added,
      rejected,
      rejected_by_reason: rejectedByReason,
      skipped,
      deleted: 0,
      drafts_verified: 0,
      drafts_failed: 0,
      unverified_drafts_remaining: 0,
      remaining_in_chunk: 0,
      has_more: false,
      next_cursor: null,
      next_start_after: null,
      duration_ms: Date.now() - startedAt
    });
  }

  // Phase 2: Verify existing unverified legacy drafts (content_hash / ingestion_jobs)
  const batchId = `r2-sync-verification-${new Date().toISOString().slice(0, 10)}`;
  const nowIso = new Date().toISOString();

  await env.DB.prepare(`
    INSERT OR IGNORE INTO ingestion_batches (
      id, idempotency_key, actor_id, actor_name, source, status, total_items, created_at, updated_at
    ) VALUES (?, ?, 'admin_r2_sync', 'R2 Sync Draft Verification', 'r2_sync', 'complete', 0, ?, ?)
  `)
    .bind(batchId, `batch-key-${batchId}`, nowIso, nowIso)
    .run()
    .catch(() => {});

  const { results } = await env.DB.prepare(SELECT_UNVERIFIED_DRAFTS_SQL)
    .bind(MAX_VERIFY_PER_CALL)
    .all<{
      id: string;
      storage_path: string;
      title: string | null;
      uploaded_at: string | null;
      content_hash: string | null;
      job_id: string | null;
    }>();

  for (const row of results || []) {
    const cleanPath = row.storage_path.replace(/^\/+/, "");
    const verification = await verifyObject(env, cleanPath);

    if (verification.ok) {
      await env.DB.prepare("UPDATE memes SET content_hash = ? WHERE id = ?")
        .bind(verification.sha256, row.id)
        .run();

      const jobId = row.job_id || `job-syncverify-${crypto.randomUUID().slice(0, 12)}`;
      if (!row.job_id) {
        await env.DB.prepare(`
          INSERT OR IGNORE INTO ingestion_jobs (
            job_id, idempotency_key, batch_id, meme_id, original_filename, title,
            content_hash, byte_size, mime_type, media_type, upload_state, state,
            storage_path, source, sniffed_mime, checks_json, verified_at,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'image', 'uploaded', 'queued', ?, 'r2_sync', ?, ?, ?, ?, ?)
        `)
          .bind(
            jobId,
            `syncverify-${row.id}`,
            batchId,
            row.id,
            cleanPath.split("/").pop() || row.id,
            row.title || "Untitled",
            verification.sha256,
            verification.sizeBytes,
            verification.sniffedMime || "image/jpeg",
            cleanPath,
            verification.sniffedMime,
            JSON.stringify(verification.checks),
            nowIso,
            row.uploaded_at || nowIso,
            nowIso
          )
          .run();
      } else {
        await env.DB.prepare(`
          UPDATE ingestion_jobs
          SET content_hash = ?, byte_size = ?, mime_type = ?, sniffed_mime = ?,
              checks_json = ?, verified_at = ?, updated_at = ?
          WHERE job_id = ?
        `)
          .bind(
            verification.sha256,
            verification.sizeBytes,
            verification.sniffedMime || "image/jpeg",
            verification.sniffedMime,
            JSON.stringify(verification.checks),
            nowIso,
            nowIso,
            row.job_id
          )
          .run();
      }

      draftsVerified++;
    } else {
      draftsFailed++;
      const reason = verification.rejectReason || "verification_failed";
      rejectedByReason[reason] = (rejectedByReason[reason] || 0) + 1;

      if (!row.job_id) {
        const failedJobId = `job-syncfail-${crypto.randomUUID().slice(0, 12)}`;
        await env.DB.prepare(`
          INSERT OR IGNORE INTO ingestion_jobs (
            job_id, idempotency_key, batch_id, meme_id, original_filename, title,
            content_hash, byte_size, mime_type, media_type, upload_state, state,
            storage_path, source, sniffed_mime, checks_json, reject_reason, matched_meme_id,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'image', 'failed', 'failed', ?, 'r2_sync', ?, ?, ?, ?, ?, ?)
        `)
          .bind(
            failedJobId,
            `syncfail-${row.id}`,
            batchId,
            row.id,
            cleanPath.split("/").pop() || row.id,
            row.title || "Untitled",
            verification.sha256 || "unknown",
            verification.sizeBytes,
            verification.sniffedMime || "application/octet-stream",
            cleanPath,
            verification.sniffedMime || null,
            JSON.stringify(verification.checks),
            reason,
            verification.matchedMemeId || null,
            row.uploaded_at || nowIso,
            nowIso
          )
          .run();
      } else {
        await env.DB.prepare(`
          UPDATE ingestion_jobs
          SET state = 'failed', upload_state = 'failed', reject_reason = ?,
              matched_meme_id = ?, checks_json = ?, updated_at = ?
          WHERE job_id = ?
        `)
          .bind(
            reason,
            verification.matchedMemeId || null,
            JSON.stringify(verification.checks),
            nowIso,
            row.job_id
          )
          .run();
      }
    }
  }

  const remainingRes = await env.DB.prepare(COUNT_UNVERIFIED_DRAFTS_SQL)
    .first<{ cnt: number }>()
    .catch(() => ({ cnt: 0 }));
  const unverifiedRemaining = Number(remainingRes?.cnt || 0);

  if (draftsVerified > 0 || draftsFailed > 0) {
    await invalidateCorpusCaches(env, { privateOnly: true });
  }

  return json({
    success: true,
    dry_run: false,
    phase: "verify_drafts",
    next_phase: unverifiedRemaining > 0 ? "verify_drafts" : "done",
    added: 0,
    rejected: draftsFailed,
    rejected_by_reason: rejectedByReason,
    skipped: 0,
    deleted: 0,
    drafts_verified: draftsVerified,
    drafts_failed: draftsFailed,
    unverified_drafts_remaining: unverifiedRemaining,
    remaining_in_chunk: unverifiedRemaining,
    has_more: unverifiedRemaining > 0,
    next_cursor: null,
    next_start_after: null,
    duration_ms: Date.now() - startedAt
  });
});
