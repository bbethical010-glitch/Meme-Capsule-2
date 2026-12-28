import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import { verifyObject } from "../../../_shared/intake";
import { invalidateCorpusCaches } from "../../../_shared/corpusCache";

const UNVERIFIED_DRAFTS_WHERE = `
  WHERE m.storage_path IS NOT NULL
    AND m.corpus_status = 'draft'
    AND (m.content_hash IS NULL OR j.job_id IS NULL)
    AND COALESCE(j.state, '') != 'failed'
`;

/**
 * POST /api/admin/intake/verify?limit=25
 * Runs physical R2 verification (extension, magic bytes, SHA-256, deduplication)
 * on unverified draft memes that entered via legacy or unverified paths.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const adminError = requireAdmin(request, env);
  const sessionUser = adminError ? await validateSession(request, env) : null;

  if (adminError && (!sessionUser || sessionUser.role !== "superadmin")) {
    return json({ error: "Authentication required (Admin Token or Superadmin session)." }, { status: 401 });
  }

  const url = new URL(request.url);
  const limit = Math.min(20, Math.max(1, Number(url.searchParams.get("limit")) || 5));

  let verified = 0;
  let rejected = 0;
  let failed = 0;
  const rejectedByReason: Record<string, number> = {};
  const details: Array<{ memeId: string; ok: boolean; sha256?: string; rejectReason?: string }> = [];

  try {
    const batchId = "intake-verification";
    const nowIso = new Date().toISOString();

    await env.DB.prepare(`
      INSERT OR IGNORE INTO ingestion_batches (
        id, idempotency_key, actor_id, actor_name, source, status, total_items, created_at, updated_at
      ) VALUES (?, ?, 'admin_intake_verify', 'Intake Verification', 'r2_sync', 'complete', 0, ?, ?)
    `)
      .bind(batchId, `batch-key-${batchId}`, nowIso, nowIso)
      .run()
      .catch(() => {});

    const { results } = await env.DB.prepare(`
      SELECT m.id, m.storage_path, m.title, m.uploaded_at, j.job_id
      FROM memes m
      LEFT JOIN ingestion_jobs j ON m.id = j.meme_id
      ${UNVERIFIED_DRAFTS_WHERE}
      ORDER BY m.uploaded_at DESC
      LIMIT ?
    `)
      .bind(limit)
      .all<{
        id: string;
        storage_path: string;
        title: string | null;
        uploaded_at: string | null;
        job_id: string | null;
      }>();

    const writeStatements: D1PreparedStatement[] = [];

    for (const row of results || []) {
      const cleanPath = row.storage_path.replace(/^\/+/, "");
      const res = await verifyObject(env, cleanPath);

      if (res.ok) {
        writeStatements.push(
          env.DB.prepare("UPDATE memes SET content_hash = ? WHERE id = ?").bind(res.sha256, row.id)
        );

        if (!row.job_id) {
          const jobId = `job-verify-${crypto.randomUUID().slice(0, 12)}`;
          writeStatements.push(
            env.DB.prepare(`
              INSERT OR IGNORE INTO ingestion_jobs (
                job_id, idempotency_key, batch_id, meme_id, original_filename, title,
                content_hash, byte_size, mime_type, media_type, upload_state, state,
                storage_path, source, sniffed_mime, checks_json, verified_at,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'image', 'uploaded', 'queued', ?, 'r2_sync', ?, ?, ?, ?, ?)
            `).bind(
              jobId,
              `verify-${row.id}`,
              batchId,
              row.id,
              cleanPath.split("/").pop() || row.id,
              row.title || "Untitled",
              res.sha256,
              res.sizeBytes,
              res.sniffedMime || "image/jpeg",
              cleanPath,
              res.sniffedMime,
              JSON.stringify(res.checks),
              nowIso,
              row.uploaded_at || nowIso,
              nowIso
            )
          );
        } else {
          writeStatements.push(
            env.DB.prepare(`
              UPDATE ingestion_jobs
              SET content_hash = ?, byte_size = ?, mime_type = ?, sniffed_mime = ?,
                  checks_json = ?, verified_at = ?, updated_at = ?
              WHERE job_id = ?
            `).bind(
              res.sha256,
              res.sizeBytes,
              res.sniffedMime || "image/jpeg",
              res.sniffedMime,
              JSON.stringify(res.checks),
              nowIso,
              nowIso,
              row.job_id
            )
          );
        }

        verified++;
        details.push({ memeId: row.id, ok: true, sha256: res.sha256 });
      } else {
        rejected++;
        const reason = res.rejectReason || "verification_failed";
        rejectedByReason[reason] = (rejectedByReason[reason] || 0) + 1;

        if (!row.job_id) {
          const failedJobId = `job-verifyfail-${crypto.randomUUID().slice(0, 12)}`;
          writeStatements.push(
            env.DB.prepare(`
              INSERT OR IGNORE INTO ingestion_jobs (
                job_id, idempotency_key, batch_id, meme_id, original_filename, title,
                content_hash, byte_size, mime_type, media_type, upload_state, state,
                storage_path, source, sniffed_mime, checks_json, reject_reason, matched_meme_id,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'image', 'failed', 'failed', ?, 'r2_sync', ?, ?, ?, ?, ?, ?)
            `).bind(
              failedJobId,
              `verifyfail-${row.id}`,
              batchId,
              row.id,
              cleanPath.split("/").pop() || row.id,
              row.title || "Untitled",
              res.sha256 || "unknown",
              res.sizeBytes,
              res.sniffedMime || "application/octet-stream",
              cleanPath,
              res.sniffedMime || null,
              JSON.stringify(res.checks),
              reason,
              res.matchedMemeId || null,
              row.uploaded_at || nowIso,
              nowIso
            )
          );
        } else {
          writeStatements.push(
            env.DB.prepare(`
              UPDATE ingestion_jobs
              SET state = 'failed', upload_state = 'failed', reject_reason = ?,
                  matched_meme_id = ?, checks_json = ?, updated_at = ?
              WHERE job_id = ?
            `).bind(
              reason,
              res.matchedMemeId || null,
              JSON.stringify(res.checks),
              nowIso,
              row.job_id
            )
          );
        }

        details.push({ memeId: row.id, ok: false, rejectReason: reason });
      }
    }

    for (let i = 0; i < writeStatements.length; i += 40) {
      await env.DB.batch(writeStatements.slice(i, i + 40));
    }
  } catch (err: unknown) {
    failed++;
    return json(
      {
        error: "Verification batch encountered an error",
        detail: err instanceof Error ? err.message : String(err)
      },
      { status: 500 }
    );
  }

  const remainingRes = await env.DB.prepare(`
    SELECT COUNT(*) as cnt
    FROM memes m
    LEFT JOIN ingestion_jobs j ON m.id = j.meme_id
    ${UNVERIFIED_DRAFTS_WHERE}
  `).first<{ cnt: number }>();

  if (verified > 0 || rejected > 0) {
    await invalidateCorpusCaches(env);
  }

  return json({
    success: true,
    verified,
    rejected,
    rejected_by_reason: rejectedByReason,
    failed,
    remaining: remainingRes?.cnt || 0,
    details
  });
};
