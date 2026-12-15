/**
 * GET /api/curate/batches
 * 
 * Returns ingestion batches for AI Judge curation with live progress metrics.
 * Accessible to authenticated judges and administrators.
 */

import type { PagesFunction } from "../../_shared/pages";
import { json, type Env } from "../../_shared/d1r2";
import { validateSession } from "../../_shared/catAuth";
import { hasIngestionSchema } from "../../_shared/ingestion";
import { readThroughCorpusCache } from "../../_shared/corpusCache";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const sessionUser = await validateSession(request, env);
    if (!sessionUser) {
      return json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!(await hasIngestionSchema(env.DB))) {
      return json({ batches: [] });
    }

    const url = new URL(request.url);
    const limit = Math.max(1, Math.min(100, parseInt(url.searchParams.get("limit") || "20", 10)));
    const fresh = url.searchParams.get("fresh") === "1" || url.searchParams.get("fresh") === "true";

    const batches = await readThroughCorpusCache(
      env,
      `curate:batches:${sessionUser.id}:${limit}:v1`,
      30,
      fresh,
      async () => {
        // Aggregate live queue metrics per batch aligned with /api/curate/next and Admin summary.
        const { results } = await env.DB.prepare(`
      SELECT 
        b.id,
        b.actor_name,
        b.status,
        b.created_at,
        b.total_items,
        b.total_bytes,
        COUNT(j.job_id) as total_jobs,
        COUNT(DISTINCT CASE
          WHEN m.corpus_status = 'draft'
            AND m.content_hash IS NOT NULL
            AND fr.meme_id IS NULL
            AND j.upload_state = 'uploaded'
            AND (j.duplicate_of_job_id IS NULL OR j.duplicate_of_job_id LIKE 'replace:%')
            AND (e4.state IS NULL OR e4.state NOT IN ('succeeded', 'failed'))
          THEN m.id
        END) AS ai_remaining,
        COUNT(DISTINCT CASE
          WHEN m.corpus_status = 'draft'
            AND fr.meme_id IS NULL
            AND (
              m.content_hash IS NULL
              OR j.state = 'failed'
              OR j.upload_state = 'failed'
              OR e4.state = 'failed'
            )
          THEN m.id
        END) AS ai_failed,
        COUNT(DISTINCT CASE WHEN j.upload_state = 'failed' THEN j.job_id END) AS failed_uploads,
        COUNT(DISTINCT CASE WHEN e4.state = 'succeeded' THEN COALESCE(m.id, j.job_id) END) AS j4_completed,
        COUNT(DISTINCT CASE
          WHEN m.corpus_status = 'archive'
            AND fr.meme_id IS NULL
            AND j.state = 'human_ready'
            AND mcf.meme_id IS NULL
          THEN m.id
        END) AS archive_pool,
        COUNT(DISTINCT CASE
          WHEN m.corpus_status = 'archive'
            AND fr.meme_id IS NULL
            AND j.state = 'human_ready'
            AND mcf.meme_id IS NULL
            AND c.corpus_status IS NULL
          THEN m.id
        END) AS human_remaining,
        COUNT(DISTINCT CASE WHEN mcf.meme_id IS NOT NULL THEN m.id END) AS final_resolved
      FROM ingestion_batches b
      LEFT JOIN ingestion_jobs j ON b.id = j.batch_id
      LEFT JOIN memes m ON j.meme_id = m.id
      LEFT JOIN ingestion_ai_evaluations e4 ON j.job_id = e4.job_id AND e4.judge_key = 'judge4'
      LEFT JOIN meme_curation c ON m.id = c.meme_id AND c.user_id = ?
      LEFT JOIN meme_curation_final mcf ON m.id = mcf.meme_id
      LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
      WHERE b.status != 'cancelled'
      GROUP BY b.id, b.actor_name, b.status, b.created_at, b.total_items, b.total_bytes
      ORDER BY b.created_at DESC
      LIMIT ?
    `).bind(sessionUser.id, limit).all();

    return (results || []).map((row: any) => {
      const aiRemaining = Number(row.ai_remaining || 0);
      const aiFailed = Number(row.ai_failed || 0);
      const j4Completed = Number(row.j4_completed || 0);
      const archivePool = Number(row.archive_pool || 0);
      const humanRemaining = Number(row.human_remaining || 0);
      const humanReviewed = Math.max(0, archivePool - humanRemaining);
      const finalResolved = Number(row.final_resolved || 0);
      const aiQueueTotal = aiRemaining + j4Completed;

      return {
        id: row.id,
        name: row.actor_name || row.id,
        status: row.status,
        created_at: row.created_at,
        total_items: Number(row.total_items || 0),
        total_bytes: Number(row.total_bytes || 0),
        valid_drafts: aiRemaining,
        eligible_memes: archivePool,
        ai_remaining: aiRemaining,
        ai_failed: aiFailed,
        archive_pool: archivePool,
        failed_uploads: Number(row.failed_uploads || 0),
        judge4: {
          completed: j4Completed,
          remaining: aiRemaining,
          failed: aiFailed,
        },
        user_progress: {
          reviewed: humanReviewed,
          remaining: humanRemaining,
          pool_total: archivePool,
          percent_complete: archivePool > 0 ? Math.min(100, Math.round((humanReviewed / archivePool) * 100)) : 0,
          final_resolved: finalResolved
        },
        both_completed: j4Completed,
        percent_complete: aiQueueTotal > 0 ? Math.min(100, Math.round((j4Completed / aiQueueTotal) * 100)) : 100,
      };
    });
      }
    );

    return json({ batches });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error fetching curation batches";
    return json({ error: message }, { status: 500 });
  }
};

