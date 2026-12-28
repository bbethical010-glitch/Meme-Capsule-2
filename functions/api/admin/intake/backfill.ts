import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import { computeSha256 } from "../../../_shared/intake";

const BACKFILL_WHERE = `
  WHERE m.storage_path IS NOT NULL
    AND (m.content_hash IS NULL OR j.job_id IS NULL)
    AND COALESCE(j.state, '') != 'failed'
`;

/**
 * GET /api/admin/intake/backfill
 * Reports the remaining count of memes missing content_hash or ingestion_jobs records.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const adminError = requireAdmin(request, env);
  const sessionUser = adminError ? await validateSession(request, env) : null;

  if (adminError && (!sessionUser || sessionUser.role !== "superadmin")) {
    return json({ error: "Authentication required." }, { status: 401 });
  }

  const remaining = await env.DB.prepare(`
    SELECT COUNT(*) as cnt FROM memes m
    LEFT JOIN ingestion_jobs j ON m.id = j.meme_id
    ${BACKFILL_WHERE}
  `).first<{ cnt: number }>();

  return json({
    remaining: remaining?.cnt || 0
  });
};

/**
 * POST /api/admin/intake/backfill?limit=25
 * Resumable backfill worker: calculates SHA-256 hashes from R2 for legacy memes
 * and populates memes.content_hash + ingestion_jobs rows.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const adminError = requireAdmin(request, env);
  const sessionUser = adminError ? await validateSession(request, env) : null;

  if (adminError && (!sessionUser || sessionUser.role !== "superadmin")) {
    return json({ error: "Authentication required." }, { status: 401 });
  }

  const url = new URL(request.url);
  const limit = Math.min(20, Math.max(1, Number(url.searchParams.get("limit")) || 5));

  const batchId = "legacy-backfill";
  const nowIso = new Date().toISOString();

  await env.DB.prepare(`
    INSERT OR IGNORE INTO ingestion_batches (
      id, idempotency_key, actor_id, actor_name, source, status, total_items, created_at, updated_at
    ) VALUES (?, ?, 'admin_backfill', 'Legacy Hash Backfill', 'legacy_backfill', 'complete', 0, ?, ?)
  `)
    .bind(batchId, `batch-key-${batchId}`, nowIso, nowIso)
    .run()
    .catch(() => {});

  const { results } = await env.DB.prepare(`
    SELECT m.id, m.storage_path, m.title, m.uploaded_at, m.content_hash, m.corpus_status, j.job_id
    FROM memes m
    LEFT JOIN ingestion_jobs j ON m.id = j.meme_id
    ${BACKFILL_WHERE}
    ORDER BY m.uploaded_at DESC
    LIMIT ?
  `)
    .bind(limit)
    .all<{
      id: string;
      storage_path: string;
      title: string | null;
      uploaded_at: string | null;
      content_hash: string | null;
      corpus_status: string | null;
      job_id: string | null;
    }>();

  let updated = 0;
  let skipped = 0;
  const errors: Array<{ memeId: string; error: string }> = [];
  const writeStatements: D1PreparedStatement[] = [];
  const rows = results || [];

  for (let i = 0; i < rows.length; i += 5) {
    const chunk = rows.slice(i, i + 5);
    await Promise.all(chunk.map(async (row) => {
      try {
        const cleanPath = row.storage_path.replace(/^\/+/, "");
        let hash = row.content_hash;
        let size = 0;
        let mime = "image/jpeg";

        const obj = await env.MEMES_BUCKET.get(cleanPath);
        if (!obj) {
          skipped++;
          errors.push({ memeId: row.id, error: `R2 object not found: ${cleanPath}` });
          return;
        }

        size = obj.size;
        mime = obj.httpMetadata?.contentType || "image/jpeg";

        if (!hash) {
          const buffer = await obj.arrayBuffer();
          hash = await computeSha256(new Uint8Array(buffer));
          writeStatements.push(
            env.DB.prepare("UPDATE memes SET content_hash = ? WHERE id = ?").bind(hash, row.id)
          );
        }

        if (!row.job_id) {
          const jobId = `job-backfill-${crypto.randomUUID().slice(0, 12)}`;
          const jobState = row.corpus_status === "draft" ? "queued" : "human_ready";
          writeStatements.push(
            env.DB.prepare(`
              INSERT OR IGNORE INTO ingestion_jobs (
                job_id, idempotency_key, batch_id, meme_id, original_filename, title,
                content_hash, byte_size, mime_type, media_type, upload_state, state,
                storage_path, source, sniffed_mime, checks_json, verified_at,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'image', 'uploaded', ?, ?, 'legacy_backfill', ?, ?, ?, ?, ?)
            `).bind(
              jobId,
              `backfill-${row.id}`,
              batchId,
              row.id,
              cleanPath.split("/").pop() || row.id,
              row.title || "Legacy Meme",
              hash,
              size,
              mime,
              jobState,
              cleanPath,
              mime,
              JSON.stringify(["legacy_backfill:pass"]),
              row.uploaded_at || nowIso,
              row.uploaded_at || nowIso,
              nowIso
            )
          );
        }

        updated++;
      } catch (err: unknown) {
        skipped++;
        errors.push({
          memeId: row.id,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }));
  }

  for (let i = 0; i < writeStatements.length; i += 40) {
    await env.DB.batch(writeStatements.slice(i, i + 40));
  }

  const remaining = await env.DB.prepare(`
    SELECT COUNT(*) as cnt FROM memes m
    LEFT JOIN ingestion_jobs j ON m.id = j.meme_id
    ${BACKFILL_WHERE}
  `).first<{ cnt: number }>();

  return json({
    success: true,
    updated,
    skipped,
    remaining: remaining?.cnt || 0,
    errors: errors.slice(0, 20)
  });
};
