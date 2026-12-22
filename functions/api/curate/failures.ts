/**
 * GET /api/curate/failures
 * POST /api/curate/failures
 *
 * Inspect and recover failed items in AI Judge queues (failed AI evaluations,
 * duplicate intake rejections, failed uploads, or missing SHA-256 hashes).
 */

import type { PagesFunction } from "../../_shared/pages";
import { json, type Env } from "../../_shared/d1r2";
import { validateSession } from "../../_shared/catAuth";
import { hasIngestionSchema } from "../../_shared/ingestion";
import { invalidateCorpusCaches } from "../../_shared/corpusCache";

export type FailureCategory =
  | "ai_evaluation"
  | "intake_duplicate"
  | "intake_upload_failed"
  | "intake_unverified";

export interface CurationFailureItem {
  meme_id: string;
  job_id: string | null;
  batch_id: string | null;
  batch_name: string | null;
  title: string;
  image_url: string;
  category: FailureCategory;
  error_code: string | null;
  reason: string;
  duplicate_of_job_id: string | null;
  model: string | null;
  can_retry_ai: boolean;
  updated_at: string | null;
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const sessionUser = await validateSession(request, env);
    if (!sessionUser) {
      return json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!(await hasIngestionSchema(env.DB))) {
      return json({ total: 0, failures: [] });
    }

    const url = new URL(request.url);
    const filter = url.searchParams.get("filter") || "draft";
    const batchId = (url.searchParams.get("batch_id") || "").trim();
    const hasBatch = filter === "batch" && Boolean(batchId);
    const publicBase = (env.R2_PUBLIC_URL || "").replace(/\/+$/, "");

    const bindParams: string[] = [];
    let batchWhere = "";
    if (hasBatch) {
      batchWhere = "AND ij.batch_id = ?";
      bindParams.push(batchId);
    }

    const { results } = await env.DB.prepare(`
      SELECT
        m.id AS meme_id,
        m.title,
        m.image_url,
        m.storage_path,
        m.content_hash,
        m.uploaded_at,
        ij.job_id,
        ij.batch_id,
        b.actor_name AS batch_name,
        ij.state AS job_state,
        ij.upload_state,
        ij.reject_reason,
        ij.duplicate_of_job_id,
        ij.error_code AS job_error_code,
        ij.error_message AS job_error_message,
        ij.updated_at AS job_updated_at,
        aie.state AS ai_state,
        aie.error_code AS ai_error_code,
        aie.error_message AS ai_error_message,
        aie.model AS ai_model,
        aie.updated_at AS ai_updated_at
      FROM memes m
      LEFT JOIN ingestion_jobs ij ON m.id = ij.meme_id
      LEFT JOIN ingestion_batches b ON ij.batch_id = b.id
      LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
      LEFT JOIN ingestion_ai_evaluations aie ON ij.job_id = aie.job_id AND aie.judge_key = 'judge4'
      WHERE m.corpus_status = 'draft'
        AND fr.meme_id IS NULL
        ${batchWhere}
        AND (
          m.content_hash IS NULL
          OR ij.state = 'failed'
          OR ij.upload_state = 'failed'
          OR aie.state = 'failed'
        )
      ORDER BY COALESCE(aie.updated_at, ij.updated_at, m.uploaded_at) DESC, m.id ASC
      LIMIT 200
    `).bind(...bindParams).all<Record<string, any>>();

    const seen = new Set<string>();
    const failures: CurationFailureItem[] = [];

    for (const row of results || []) {
      const memeId = String(row.meme_id || "");
      if (!memeId || seen.has(memeId)) continue;
      seen.add(memeId);

      const mediaProxyUrl = `/api/curate/media/proxy?id=${encodeURIComponent(memeId)}`;
      const fullUrl =
        row.image_url ||
        (row.storage_path && publicBase
          ? `${publicBase}/${String(row.storage_path).replace(/^\/+/, "")}`
          : mediaProxyUrl) ||
        mediaProxyUrl;

      let category: FailureCategory = "intake_unverified";
      let errorCode: string | null = null;
      let reason = "Missing SHA-256 verification hash (run Verify Intake / Sync R2)";
      let canRetryAi = false;

      if (row.ai_state === "failed") {
        category = "ai_evaluation";
        errorCode = row.ai_error_code || "ai_eval_failed";
        reason = row.ai_error_message || "AI Vision model failed to evaluate this meme.";
        canRetryAi = true;
      } else if (
        row.reject_reason === "duplicate" ||
        (row.duplicate_of_job_id && !String(row.duplicate_of_job_id).startsWith("replace:"))
      ) {
        category = "intake_duplicate";
        errorCode = row.job_error_code || "duplicate";
        reason = row.job_error_message
          || `Duplicate image detected during intake${row.duplicate_of_job_id ? ` (matches ${row.duplicate_of_job_id})` : ""}.`;
      } else if (row.upload_state === "failed" || row.job_state === "failed") {
        category = "intake_upload_failed";
        errorCode = row.job_error_code || row.reject_reason || "upload_failed";
        reason = row.job_error_message || row.reject_reason || "Upload or intake validation failed.";
      }

      failures.push({
        meme_id: memeId,
        job_id: row.job_id || null,
        batch_id: row.batch_id || null,
        batch_name: row.batch_name || null,
        title: row.title || "Untitled Meme",
        image_url: fullUrl,
        category,
        error_code: errorCode,
        reason,
        duplicate_of_job_id: row.duplicate_of_job_id || null,
        model: row.ai_model || null,
        can_retry_ai: canRetryAi,
        updated_at: row.ai_updated_at || row.job_updated_at || row.uploaded_at || null,
      });
    }

    return json({
      total: failures.length,
      failures,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error fetching curation failures";
    return json({ error: message }, { status: 500 });
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const sessionUser = await validateSession(request, env);
    if (!sessionUser) {
      return json({ error: "Unauthorized" }, { status: 401 });
    }

    const isAllowed =
      sessionUser.role === "superadmin" ||
      sessionUser.id === "user-judge4" ||
      sessionUser.username === "ai-judge" ||
      sessionUser.username === "judge4";
    if (!isAllowed) {
      return json({ error: "Only AI Judge or SuperAdmin may retry AI failures." }, { status: 403 });
    }

    let body: { action?: string; meme_id?: string; job_id?: string; batch_id?: string };
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const now = new Date().toISOString();
    const action = (body.action || "").trim();

    if (action === "retry_ai") {
      const memeId = (body.meme_id || "").trim();
      const jobId = (body.job_id || "").trim();
      if (!memeId && !jobId) {
        return json({ error: "meme_id or job_id is required" }, { status: 400 });
      }

      const res = jobId
        ? await env.DB.prepare(`
            UPDATE ingestion_ai_evaluations
            SET state = 'pending', error_code = NULL, error_message = NULL,
                lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
            WHERE job_id = ? AND judge_key = 'judge4' AND state = 'failed'
          `).bind(now, jobId).run()
        : await env.DB.prepare(`
            UPDATE ingestion_ai_evaluations
            SET state = 'pending', error_code = NULL, error_message = NULL,
                lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
            WHERE meme_id = ? AND judge_key = 'judge4' AND state = 'failed'
          `).bind(now, memeId).run();

      const retriedCount = Number(res.meta?.changes || 0);
      if (retriedCount > 0) {
        await invalidateCorpusCaches(env, { privateOnly: true });
      }

      return json({
        success: true,
        retried: retriedCount,
      });
    }

    if (action === "retry_all_ai") {
      const batchId = (body.batch_id || "").trim();
      const res = batchId
        ? await env.DB.prepare(`
            UPDATE ingestion_ai_evaluations
            SET state = 'pending', error_code = NULL, error_message = NULL,
                lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
            WHERE judge_key = 'judge4' AND state = 'failed'
              AND job_id IN (SELECT job_id FROM ingestion_jobs WHERE batch_id = ?)
          `).bind(now, batchId).run()
        : await env.DB.prepare(`
            UPDATE ingestion_ai_evaluations
            SET state = 'pending', error_code = NULL, error_message = NULL,
                lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
            WHERE judge_key = 'judge4' AND state = 'failed'
          `).bind(now).run();

      const retriedCount = Number(res.meta?.changes || 0);
      if (retriedCount > 0) {
        await invalidateCorpusCaches(env, { privateOnly: true });
      }

      return json({
        success: true,
        retried: retriedCount,
      });
    }

    return json({ error: "Unsupported failure action" }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error processing failure recovery";
    return json({ error: message }, { status: 500 });
  }
};
