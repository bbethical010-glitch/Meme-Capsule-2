/**
 * GET /api/curate/next
 *
 * Fetches the next/previous meme in the chosen curation queue for the
 * current curator and exposes the AI pre-judge prediction as read-only
 * context for the human judges.
 *
 * For AI Judges (Judge 4 and Judge 5):
 * - Serves unreviewed Draft memes (overall pool or batch-specific).
 * - Excludes memes where this judge's evaluation has already succeeded.
 *
 * For Human Judges (Judges 1, 2, and 3):
 * - Serves human_ready or legacy memes across the 6 editorial queues.
 */

import type { PagesFunction } from "../../_shared/pages";
import { json, handleD1Error, type Env } from "../../_shared/d1r2";
import { validateSession } from "../../_shared/catAuth";
import { ensureAIPredictionTable, ensureCurationTables, ensureForceRemovalsTable } from "../../_shared/curateDb";
import { hasIngestionSchema } from "../../_shared/ingestion";

// In-memory isolate cache for static total memes count
// Avoids scanning 10,000+ rows on every single swipe
interface StatsCache {
  total: number;
  expiresAt: number;
}
let statsCache: StatsCache | null = null;
const STATS_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes TTL
let tablesEnsured = false;

interface MemeRow {
  id: string;
  title: string | null;
  image_url: string | null;
  storage_path: string | null;
  is_nsfw: number;
  nsfw_flagged_by?: string | null;

  corpus_status: string | null;
  duplicate_of: string | null;
  topics: string | null;
  tone: string | null;
  humour_mechanisms: string | null;
  curator_note: string | null;
  user_id: string | null;
  user_name: string | null;
  reviewed_at: string | null;
  updated_at: string | null;

  ai_topics: string | null;
  ai_corpus_status: string | null;
  ai_tone: string | null;
  ai_humour_mechanisms: string | null;
  ai_confidence: number | null;
  ai_reasoning: string | null;
  ai_model: string | null;
  ai_tokens_used: number | null;
  ai_processing_ms: number | null;
  ai_error: string | null;
  ai_updated_at: string | null;
}

function parseJsonArray(value: string | null): string[] {
  if (!value) return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function buildCuration(row: MemeRow) {
  if (!row.corpus_status) return null;

  return {
    corpus_status: row.corpus_status,
    duplicate_of: row.duplicate_of,
    topics: parseJsonArray(row.topics),
    tone: row.tone,
    humour_mechanisms: parseJsonArray(row.humour_mechanisms),
    curator_note: row.curator_note,
    user_id: row.user_id,
    user_name: row.user_name,
    reviewed_at: row.reviewed_at,
    updated_at: row.updated_at,
  };
}

function buildAIPrediction(row: MemeRow) {
  // No AI result for this meme yet.
  if (
    !row.ai_corpus_status &&
    !row.ai_topics &&
    !row.ai_tone &&
    !row.ai_humour_mechanisms &&
    row.ai_confidence === null &&
    !row.ai_reasoning &&
    !row.ai_model
  ) {
    return null;
  }

  return {
    topics: parseJsonArray(row.ai_topics),
    corpus_status: row.ai_corpus_status,
    tone: row.ai_tone,
    humour_mechanisms: parseJsonArray(row.ai_humour_mechanisms),
    confidence: Number(row.ai_confidence ?? 0),
    reasoning: row.ai_reasoning,
    model: row.ai_model,
    tokens_used: Number(row.ai_tokens_used ?? 0),
    processing_ms: Number(row.ai_processing_ms ?? 0),
    error: row.ai_error,
    updated_at: row.ai_updated_at,
  };
}

const SELECT_COLUMNS = `
  m.id,
  m.title,
  m.image_url,
  m.storage_path,
  m.is_nsfw,
  m.nsfw_flagged_by,

  COALESCE(c.corpus_status, mcf.corpus_status) AS corpus_status,
  COALESCE(c.duplicate_of, mcf.duplicate_of) AS duplicate_of,
  COALESCE(c.topics, mcf.topics) AS topics,
  COALESCE(c.tone, mcf.tone) AS tone,
  COALESCE(c.humour_mechanisms, mcf.humour_mechanisms) AS humour_mechanisms,
  COALESCE(c.curator_note, mcf.curator_note) AS curator_note,
  COALESCE(c.user_id, mcf.resolved_by) AS user_id,
  COALESCE(c.user_name, mcf.resolved_by) AS user_name,
  COALESCE(c.reviewed_at, mcf.resolved_at) AS reviewed_at,
  COALESCE(c.updated_at, mcf.updated_at) AS updated_at,

  ai.topics            AS ai_topics,
  ai.corpus_status     AS ai_corpus_status,
  ai.tone              AS ai_tone,
  ai.humour_mechanisms AS ai_humour_mechanisms,
  ai.confidence        AS ai_confidence,
  ai.reasoning         AS ai_reasoning,
  ai.model             AS ai_model,
  ai.tokens_used       AS ai_tokens_used,
  ai.processing_ms     AS ai_processing_ms,
  ai.error             AS ai_error,
  ai.updated_at        AS ai_updated_at
`;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!tablesEnsured) {
      await ensureCurationTables(env.DB);
      await ensureAIPredictionTable(env.DB);
      await ensureForceRemovalsTable(env.DB);
      tablesEnsured = true;
    }

    const sessionUser = await validateSession(request, env);
    const userId = sessionUser?.id || "user-judge1";
    const isAiJudge = userId === "user-judge4" || sessionUser?.username === "ai-judge" || sessionUser?.username === "judge4";
    const judgeKey = "judge4";

    const ingestionReady = await hasIngestionSchema(env.DB);
    const intakeJoin = ingestionReady ? "LEFT JOIN ingestion_jobs ij ON m.id = ij.meme_id" : "";
    const intakeWhere = ingestionReady ? "AND (ij.meme_id IS NULL OR ij.state = 'human_ready')" : "";

    const url = new URL(request.url);
    const filter = url.searchParams.get("filter") || (isAiJudge ? "draft" : "unreviewed");
    const batchId = (url.searchParams.get("batch_id") || "").trim();
    const currentId = url.searchParams.get("current_id") || "";
    const direction = url.searchParams.get("direction") || "next";
    const includeStats = url.searchParams.get("include_stats") === "true";
    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "1", 10), 1), 10);
    const excludeIds = (url.searchParams.get("exclude_ids") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 50);
    const excludeWhere =
      excludeIds.length > 0
        ? `AND m.id NOT IN (${excludeIds.map(() => "?").join(", ")})`
        : "";
    const publicBase = (env.R2_PUBLIC_URL || "").replace(/\/+$/, "");

    const hasBatch = filter === "batch" && Boolean(batchId);
    const batchWhere = hasBatch ? "AND ij.batch_id = ?" : "";
    const aiBatchJoin = ingestionReady
      ? "LEFT JOIN ingestion_jobs ij ON m.id = ij.meme_id"
      : "";
    const aiJobFilter = ingestionReady
      ? `AND (ij.job_id IS NULL OR ij.upload_state = 'uploaded')
         AND (ij.duplicate_of_job_id IS NULL OR ij.duplicate_of_job_id LIKE 'replace:%')`
      : "";
    const aiNotEvaluatedWhere = ingestionReady
      ? `AND NOT EXISTS (
           SELECT 1 FROM ingestion_ai_evaluations aie
           WHERE aie.meme_id = m.id AND aie.judge_key = ? AND aie.state IN ('succeeded', 'failed')
         )`
      : "";

    const AI_QUERY_FROM = `
      FROM memes m
      ${aiBatchJoin}
      LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
      LEFT JOIN meme_curation c ON m.id = c.meme_id AND c.user_id = ?
      LEFT JOIN meme_curation_final mcf ON m.id = mcf.meme_id
      LEFT JOIN ai_curation_predictions ai ON m.id = ai.meme_id
      WHERE m.corpus_status = 'draft'
        AND m.content_hash IS NOT NULL
        AND fr.meme_id IS NULL
        ${aiJobFilter}
        ${aiNotEvaluatedWhere}
        ${hasBatch ? batchWhere : ""}
    `;

    // 1. Overall counts for this judge across the relevant queue.
    let statsResponse: {
      total: number;
      reviewed: number;
      remaining: number;
      current_index: number;
      unverified_drafts?: number;
      failed?: number;
      pool_total?: number;
      lifetime_reviewed?: number;
      mode?: "ai" | "human";
    } | null = null;

    if (includeStats) {
      let total = 0;
      let reviewed = 0;
      let remaining = 0;
      let unverifiedDrafts = 0;
      let failedCount = 0;
      let poolTotal = 0;
      let lifetimeReviewed = 0;

      if (isAiJudge) {
        if (hasBatch) {
          try {
            const [batchPendingRes, batchFailedRes, batchUnverifiedRes, batchRevRes] = await Promise.all([
              env.DB.prepare(`
                SELECT COUNT(DISTINCT m.id) as cnt
                ${AI_QUERY_FROM}
              `).bind(...(ingestionReady ? [userId, judgeKey, batchId] : [userId])).first<{ cnt: number }>(),
              ingestionReady
                ? env.DB.prepare(`
                    SELECT COUNT(DISTINCT m.id) as cnt
                    FROM memes m
                    JOIN ingestion_jobs ij ON m.id = ij.meme_id
                    LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
                    WHERE ij.batch_id = ?
                      AND m.corpus_status = 'draft'
                      AND fr.meme_id IS NULL
                      AND (
                        m.content_hash IS NULL
                        OR ij.state = 'failed'
                        OR ij.upload_state = 'failed'
                        OR EXISTS (
                          SELECT 1 FROM ingestion_ai_evaluations aie
                          WHERE aie.meme_id = m.id AND aie.judge_key = ? AND aie.state = 'failed'
                        )
                      )
                  `).bind(batchId, judgeKey).first<{ cnt: number }>()
                : Promise.resolve(null),
              env.DB.prepare(`
                SELECT COUNT(DISTINCT m.id) as cnt
                FROM memes m
                JOIN ingestion_jobs ij ON m.id = ij.meme_id
                LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
                WHERE ij.batch_id = ?
                  AND m.corpus_status = 'draft'
                  AND m.content_hash IS NULL
                  AND fr.meme_id IS NULL
              `).bind(batchId).first<{ cnt: number }>(),
              ingestionReady
                ? env.DB.prepare(`
                    SELECT COUNT(DISTINCT aie.meme_id) as cnt
                    FROM ingestion_ai_evaluations aie
                    JOIN ingestion_jobs ij ON aie.job_id = ij.job_id
                    WHERE ij.batch_id = ? AND aie.judge_key = ? AND aie.state = 'succeeded'
                  `).bind(batchId, judgeKey).first<{ cnt: number }>()
                : Promise.resolve(null)
            ]);

            remaining = batchPendingRes?.cnt ?? 0;
            failedCount = batchFailedRes?.cnt ?? 0;
            unverifiedDrafts = batchUnverifiedRes?.cnt ?? 0;
            lifetimeReviewed = batchRevRes?.cnt ?? 0;
            reviewed = lifetimeReviewed;
            poolTotal = remaining;
            total = remaining + reviewed;
          } catch {
            total = 0;
            reviewed = 0;
            remaining = 0;
            failedCount = 0;
          }
        } else {
          try {
            const pendingBindParams: any[] = ingestionReady ? [userId, judgeKey] : [userId];
            const [draftPendingRes, unverifiedRes, draftFailedRes, draftRevRes] = await Promise.all([
              env.DB.prepare(`
                SELECT COUNT(DISTINCT m.id) as cnt
                ${AI_QUERY_FROM}
              `).bind(...pendingBindParams).first<{ cnt: number }>(),
              env.DB.prepare(`
                SELECT COUNT(1) as cnt FROM memes m
                LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
                WHERE m.corpus_status = 'draft'
                  AND m.content_hash IS NULL
                  AND fr.meme_id IS NULL
              `).first<{ cnt: number }>(),
              ingestionReady
                ? env.DB.prepare(`
                    SELECT COUNT(DISTINCT m.id) as cnt
                    FROM memes m
                    LEFT JOIN ingestion_jobs ij ON m.id = ij.meme_id
                    LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
                    WHERE m.corpus_status = 'draft'
                      AND fr.meme_id IS NULL
                      AND (
                        m.content_hash IS NULL
                        OR ij.state = 'failed'
                        OR ij.upload_state = 'failed'
                        OR EXISTS (
                          SELECT 1 FROM ingestion_ai_evaluations aie
                          WHERE aie.meme_id = m.id AND aie.judge_key = ? AND aie.state = 'failed'
                        )
                      )
                  `).bind(judgeKey).first<{ cnt: number }>()
                : Promise.resolve(null),
              ingestionReady
                ? env.DB.prepare(`
                    SELECT COUNT(DISTINCT meme_id) as cnt FROM ingestion_ai_evaluations aie
                    WHERE aie.judge_key = ? AND aie.state = 'succeeded'
                  `).bind(judgeKey).first<{ cnt: number }>()
                : env.DB.prepare(`
                    SELECT COUNT(1) as cnt FROM meme_curation
                    WHERE user_id = ? AND corpus_status IS NOT NULL
                  `).bind(userId).first<{ cnt: number }>()
            ]);

            remaining = draftPendingRes?.cnt ?? 0;
            unverifiedDrafts = unverifiedRes?.cnt ?? 0;
            failedCount = draftFailedRes?.cnt ?? unverifiedDrafts;
            lifetimeReviewed = draftRevRes?.cnt ?? 0;
            reviewed = 0;
            poolTotal = remaining;
            total = remaining;
          } catch {
            total = 0;
            reviewed = 0;
            remaining = 0;
            failedCount = 0;
            unverifiedDrafts = 0;
          }
        }
      } else {
        if (hasBatch) {
          try {
            const [batchPoolRes, batchRemainingRes, batchRevRes] = await Promise.all([
              env.DB.prepare(`
                SELECT COUNT(DISTINCT m.id) as cnt
                FROM memes m
                JOIN ingestion_jobs ij ON m.id = ij.meme_id
                LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
                LEFT JOIN meme_curation_final mcf ON m.id = mcf.meme_id
                WHERE ij.batch_id = ?
                  AND m.corpus_status = 'archive'
                  AND fr.meme_id IS NULL
                  AND ij.state = 'human_ready'
                  AND mcf.corpus_status IS NULL
              `).bind(batchId).first<{ cnt: number }>(),
              env.DB.prepare(`
                SELECT COUNT(DISTINCT m.id) as cnt
                FROM memes m
                JOIN ingestion_jobs ij ON m.id = ij.meme_id
                LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
                LEFT JOIN meme_curation c ON m.id = c.meme_id AND c.user_id = ?
                LEFT JOIN meme_curation_final mcf ON m.id = mcf.meme_id
                WHERE ij.batch_id = ?
                  AND m.corpus_status = 'archive'
                  AND fr.meme_id IS NULL
                  AND ij.state = 'human_ready'
                  AND mcf.corpus_status IS NULL
                  AND c.corpus_status IS NULL
              `).bind(userId, batchId).first<{ cnt: number }>(),
              env.DB.prepare(`
                SELECT COUNT(DISTINCT c.meme_id) as cnt
                FROM meme_curation c
                JOIN ingestion_jobs ij ON c.meme_id = ij.meme_id
                WHERE ij.batch_id = ? AND c.user_id = ?
              `).bind(batchId, userId).first<{ cnt: number }>()
            ]);
            poolTotal = batchPoolRes?.cnt ?? 0;
            remaining = batchRemainingRes?.cnt ?? 0;
            reviewed = Math.max(0, poolTotal - remaining);
            lifetimeReviewed = batchRevRes?.cnt ?? 0;
            total = poolTotal;
          } catch {
            total = 0;
            reviewed = 0;
            remaining = 0;
          }
        } else {
          try {
            const [reviewedRes, forceUserRes, poolTotalRes, remainingRes] = await Promise.all([
              env.DB.prepare(
                "SELECT COUNT(1) as cnt FROM meme_curation WHERE user_id = ?"
              ).bind(userId).first<{ cnt: number }>(),
              env.DB.prepare(
                "SELECT COUNT(1) as cnt FROM meme_force_removals WHERE removed_by = ?"
              ).bind(userId).first<{ cnt: number }>().catch(() => null),
              env.DB.prepare(`
                SELECT COUNT(DISTINCT m.id) as cnt
                FROM memes m
                LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
                LEFT JOIN meme_curation_final mcf ON m.id = mcf.meme_id
                ${intakeJoin}
                WHERE fr.meme_id IS NULL
                  AND m.corpus_status = 'archive'
                  ${intakeWhere}
                  AND mcf.corpus_status IS NULL
              `).first<{ cnt: number }>(),
              env.DB.prepare(`
                SELECT COUNT(DISTINCT m.id) as cnt
                FROM memes m
                LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
                LEFT JOIN meme_curation c ON m.id = c.meme_id AND c.user_id = ?
                LEFT JOIN meme_curation_final mcf ON m.id = mcf.meme_id
                ${intakeJoin}
                WHERE fr.meme_id IS NULL
                  AND m.corpus_status = 'archive'
                  ${intakeWhere}
                  AND c.corpus_status IS NULL
                  AND mcf.corpus_status IS NULL
              `).bind(userId).first<{ cnt: number }>()
            ]);

            lifetimeReviewed = (reviewedRes?.cnt ?? 0) + (forceUserRes?.cnt ?? 0);
            poolTotal = poolTotalRes?.cnt ?? 0;
            remaining = remainingRes?.cnt ?? 0;
            reviewed = Math.max(0, poolTotal - remaining);
            total = poolTotal;
          } catch {
            reviewed = 0;
            total = 0;
            remaining = 0;
          }
        }
      }

      statsResponse = {
        total,
        reviewed,
        remaining,
        current_index: reviewed + 1,
        mode: isAiJudge ? "ai" : "human",
        pool_total: poolTotal,
        lifetime_reviewed: lifetimeReviewed,
        ...(isAiJudge ? { unverified_drafts: unverifiedDrafts, failed: failedCount } : {})
      };
    }

    let targetRows: MemeRow[] = [];

    // Next/previous relative to current meme
    let currentUploadedAt: string | null = null;
    if (currentId) {
      const currentMeme = await env.DB.prepare(
        "SELECT id, uploaded_at FROM memes WHERE id = ?"
      ).bind(currentId).first<{ id: string; uploaded_at: string }>();
      if (currentMeme) {
        currentUploadedAt = currentMeme.uploaded_at;
      }
    }

    if (isAiJudge) {
      // -------------------------------------------------------------
      // AI JUDGE QUEUE: Queries verified unreviewed Draft memes
      // -------------------------------------------------------------
      const aiBaseParams: any[] = [];
      aiBaseParams.push(userId);
      if (ingestionReady) aiBaseParams.push(judgeKey);
      if (hasBatch) aiBaseParams.push(batchId);

      if (currentUploadedAt) {
        if (direction === "prev") {
          const prevRes = await env.DB.prepare(`
            SELECT ${SELECT_COLUMNS}
            ${AI_QUERY_FROM}
              AND (m.uploaded_at < ? OR (m.uploaded_at = ? AND m.id < ?))
            ORDER BY m.uploaded_at DESC, m.id DESC
            LIMIT 1
          `).bind(...aiBaseParams, currentUploadedAt, currentUploadedAt, currentId).all<MemeRow>();
          targetRows = prevRes.results || [];
        } else {
          const nextRes = await env.DB.prepare(`
            SELECT ${SELECT_COLUMNS}
            ${AI_QUERY_FROM}
              ${excludeWhere}
              AND (m.uploaded_at > ? OR (m.uploaded_at = ? AND m.id > ?))
            ORDER BY m.uploaded_at ASC, m.id ASC
            LIMIT ${limit}
          `).bind(...aiBaseParams, ...excludeIds, currentUploadedAt, currentUploadedAt, currentId).all<MemeRow>();
          targetRows = nextRes.results || [];
        }
      }

      // Deduplicate rows if an ingestion_jobs left join matched multiple rows per meme
    const seenIds = new Set<string>();
    targetRows = targetRows.filter((row) => {
      if (seenIds.has(row.id)) return false;
      seenIds.add(row.id);
      return true;
    });

    if (targetRows.length === 0) {
        const defaultRes = await env.DB.prepare(`
          SELECT ${SELECT_COLUMNS}
          ${AI_QUERY_FROM}
          ${excludeWhere}
          ORDER BY m.uploaded_at ASC, m.id ASC
          LIMIT ${limit}
        `).bind(...aiBaseParams, ...excludeIds).all<MemeRow>();
        targetRows = defaultRes.results || [];
      }
    } else {
      // -------------------------------------------------------------
      // HUMAN JUDGE QUEUE: Preserves editorial queues & Batches Queue
      // Strictly excludes 'draft' memes; active curation queues only serve 'archive'.
      // -------------------------------------------------------------
      const hasHumanBatch = filter === "batch" && Boolean(batchId);

      if (hasHumanBatch) {
        // Human Batch Queue: Serves only unreviewed, unpurged, unfinalized archive memes for this batch
        const HUMAN_BATCH_FROM = `
          FROM memes m
          JOIN ingestion_jobs ij ON m.id = ij.meme_id
          LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
          LEFT JOIN meme_curation c ON m.id = c.meme_id AND c.user_id = ?
          LEFT JOIN meme_curation_final mcf ON m.id = mcf.meme_id
          LEFT JOIN ai_curation_predictions ai ON m.id = ai.meme_id
          WHERE fr.meme_id IS NULL
            AND ij.batch_id = ?
            AND m.corpus_status = 'archive'
            AND ij.state = 'human_ready'
            AND mcf.corpus_status IS NULL
            AND c.corpus_status IS NULL
        `;

        if (currentUploadedAt) {
          if (direction === "prev") {
            const prevRes = await env.DB.prepare(`
              SELECT ${SELECT_COLUMNS}
              FROM memes m
              JOIN ingestion_jobs ij ON m.id = ij.meme_id
              LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
              LEFT JOIN meme_curation c ON m.id = c.meme_id AND c.user_id = ?
              LEFT JOIN meme_curation_final mcf ON m.id = mcf.meme_id
              LEFT JOIN ai_curation_predictions ai ON m.id = ai.meme_id
              WHERE fr.meme_id IS NULL
                AND ij.batch_id = ?
                AND m.corpus_status != 'draft'
                AND c.user_id = ?
                AND c.corpus_status IS NOT NULL
                AND (m.uploaded_at < ? OR (m.uploaded_at = ? AND m.id < ?))
              ORDER BY m.uploaded_at DESC, m.id DESC
              LIMIT 1
            `).bind(userId, batchId, userId, currentUploadedAt, currentUploadedAt, currentId).all<MemeRow>();
            targetRows = prevRes.results || [];
          } else {
            const nextRes = await env.DB.prepare(`
              SELECT ${SELECT_COLUMNS}
              ${HUMAN_BATCH_FROM}
                ${excludeWhere}
                AND (m.uploaded_at > ? OR (m.uploaded_at = ? AND m.id > ?))
              ORDER BY m.uploaded_at ASC, m.id ASC
              LIMIT ${limit}
            `).bind(userId, batchId, ...excludeIds, currentUploadedAt, currentUploadedAt, currentId).all<MemeRow>();
            targetRows = nextRes.results || [];
          }
        }

        // Deduplicate rows if an ingestion_jobs left join matched multiple rows per meme
    const seenIds = new Set<string>();
    targetRows = targetRows.filter((row) => {
      if (seenIds.has(row.id)) return false;
      seenIds.add(row.id);
      return true;
    });

    if (targetRows.length === 0) {
          const defaultRes = await env.DB.prepare(`
            SELECT ${SELECT_COLUMNS}
            ${HUMAN_BATCH_FROM}
            ${excludeWhere}
            ORDER BY m.uploaded_at ASC, m.id ASC
            LIMIT ${limit}
          `).bind(userId, batchId, ...excludeIds).all<MemeRow>();
          targetRows = defaultRes.results || [];
        }
      } else {
        let filterCondition = "";
        if (filter === "unreviewed") {
          filterCondition = "c.corpus_status IS NULL AND mcf.corpus_status IS NULL";
        } else if (filter === "review_later") {
          filterCondition = "(m.curation_status = 'review_later' OR c.corpus_status = 'review_later' OR mcf.corpus_status = 'review_later')";
        } else if (filter === "keep") {
          filterCondition = "(m.curation_status = 'keep' OR c.corpus_status = 'keep' OR mcf.corpus_status = 'keep')";
        } else if (filter === "excluded") {
          filterCondition = "(m.curation_status = 'excluded' OR c.corpus_status = 'excluded' OR mcf.corpus_status = 'excluded')";
        } else if (filter === "duplicate") {
          filterCondition = "(m.curation_status = 'duplicate' OR c.corpus_status = 'duplicate' OR mcf.corpus_status = 'duplicate')";
        } else {
          filterCondition = "1=1";
        }

        const humanCorpusGate =
          filter === "unreviewed" || filter === "review_later"
            ? "AND m.corpus_status = 'archive'"
            : "AND m.corpus_status != 'draft'";
        const applyExclude = filter === "unreviewed" ? excludeWhere : "";
        const applyExcludeParams = filter === "unreviewed" ? excludeIds : [];

        if (currentUploadedAt) {
          if (direction === "prev") {
            if (filter === "unreviewed") {
              const prevRes = await env.DB.prepare(`
                SELECT
                  ${SELECT_COLUMNS}
                FROM memes m
                LEFT JOIN meme_force_removals fr
                  ON m.id = fr.meme_id
                LEFT JOIN meme_curation c
                  ON m.id = c.meme_id
                 AND c.user_id = ?
                LEFT JOIN meme_curation_final mcf
                  ON m.id = mcf.meme_id
                LEFT JOIN ai_curation_predictions ai
                  ON m.id = ai.meme_id
                ${intakeJoin}
                WHERE fr.meme_id IS NULL
                  AND m.corpus_status != 'draft'
                  ${intakeWhere}
                  AND c.user_id = ?
                  AND c.corpus_status IS NOT NULL
                  AND (m.uploaded_at < ? OR (m.uploaded_at = ? AND m.id < ?))
                ORDER BY m.uploaded_at DESC, m.id DESC
                LIMIT 1
              `).bind(userId, userId, currentUploadedAt, currentUploadedAt, currentId).all<MemeRow>();
              targetRows = prevRes.results || [];
            } else {
              const prevRes = await env.DB.prepare(`
                SELECT
                  ${SELECT_COLUMNS}
                FROM memes m
                LEFT JOIN meme_force_removals fr
                  ON m.id = fr.meme_id
                LEFT JOIN meme_curation c
                  ON m.id = c.meme_id
                 AND c.user_id = ?
                LEFT JOIN meme_curation_final mcf
                  ON m.id = mcf.meme_id
                LEFT JOIN ai_curation_predictions ai
                  ON m.id = ai.meme_id
                ${intakeJoin}
                WHERE fr.meme_id IS NULL
                  ${humanCorpusGate}
                  ${intakeWhere}
                  AND (${filterCondition})
                  AND (m.uploaded_at < ? OR (m.uploaded_at = ? AND m.id < ?))
                ORDER BY m.uploaded_at DESC, m.id DESC
                LIMIT 1
              `).bind(userId, currentUploadedAt, currentUploadedAt, currentId).all<MemeRow>();
              targetRows = prevRes.results || [];
            }
          } else {
            const nextRes = await env.DB.prepare(`
              SELECT
                ${SELECT_COLUMNS}
              FROM memes m
              LEFT JOIN meme_force_removals fr
                ON m.id = fr.meme_id
              LEFT JOIN meme_curation c
                ON m.id = c.meme_id
               AND c.user_id = ?
              LEFT JOIN meme_curation_final mcf
                ON m.id = mcf.meme_id
              LEFT JOIN ai_curation_predictions ai
                ON m.id = ai.meme_id
              ${intakeJoin}
              WHERE fr.meme_id IS NULL
                ${humanCorpusGate}
                ${intakeWhere}
                AND (${filterCondition})
                ${applyExclude}
                AND (m.uploaded_at > ? OR (m.uploaded_at = ? AND m.id > ?))
              ORDER BY m.uploaded_at ASC, m.id ASC
              LIMIT ${limit}
            `).bind(userId, ...applyExcludeParams, currentUploadedAt, currentUploadedAt, currentId).all<MemeRow>();
            targetRows = nextRes.results || [];
          }
        }

        // Deduplicate rows if an ingestion_jobs left join matched multiple rows per meme
    const seenIds = new Set<string>();
    targetRows = targetRows.filter((row) => {
      if (seenIds.has(row.id)) return false;
      seenIds.add(row.id);
      return true;
    });

    if (targetRows.length === 0) {
          const defaultRes = await env.DB.prepare(`
            SELECT
              ${SELECT_COLUMNS}
            FROM memes m
            LEFT JOIN meme_force_removals fr
              ON m.id = fr.meme_id
            LEFT JOIN meme_curation c
              ON m.id = c.meme_id
             AND c.user_id = ?
            LEFT JOIN meme_curation_final mcf
              ON m.id = mcf.meme_id
            LEFT JOIN ai_curation_predictions ai
              ON m.id = ai.meme_id
            ${intakeJoin}
            WHERE fr.meme_id IS NULL
              ${humanCorpusGate}
              ${intakeWhere}
              AND (${filterCondition})
              ${applyExclude}
            ORDER BY m.uploaded_at ASC, m.id ASC
            LIMIT ${limit}
          `).bind(userId, ...applyExcludeParams).all<MemeRow>();
          targetRows = defaultRes.results || [];
        }
      }
    }

    // Deduplicate rows if an ingestion_jobs left join matched multiple rows per meme
    const seenIds = new Set<string>();
    targetRows = targetRows.filter((row) => {
      if (seenIds.has(row.id)) return false;
      seenIds.add(row.id);
      return true;
    });

    if (targetRows.length === 0) {
      return json({
        meme: null,
        memes: [],
        stats: statsResponse,
      });
    }

    // 5. Fetch AI Judge (judge4) judgements for all fetched memes in a single query
    const targetIds = targetRows.map((r) => r.id);
    const placeholders = targetIds.map(() => "?").join(", ");
    const aiRows = await env.DB.prepare(`
      SELECT * FROM meme_curation 
      WHERE meme_id IN (${placeholders}) AND user_id = 'user-judge4'
    `).bind(...targetIds).all();

    const aiRowsMap = new Map<string, { judge4?: any }>();
    for (const r of (aiRows.results || []) as any[]) {
      const existing = aiRowsMap.get(r.meme_id) || {};
      if (r.user_id === "user-judge4") existing.judge4 = r;
      aiRowsMap.set(r.meme_id, existing);
    }

    const formatAiCuration = (r: any) => {
      if (!r || !r.corpus_status) return null;
      return {
        corpus_status: r.corpus_status,
        duplicate_of: r.duplicate_of,
        topics: parseJsonArray(r.topics),
        tone: r.tone,
        humour_mechanisms: parseJsonArray(r.humour_mechanisms),
        curator_note: r.curator_note,
        user_id: r.user_id,
        user_name: r.user_name,
        reviewed_at: r.reviewed_at,
        updated_at: r.updated_at,
      };
    };

    const formattedMemes = targetRows.map((targetMeme) => {
      const mediaProxyUrl = `/api/curate/media/proxy?id=${encodeURIComponent(targetMeme.id)}`;
      const fullUrl =
        targetMeme.image_url ||
        (
          targetMeme.storage_path &&
          publicBase
            ? `${publicBase}/${targetMeme.storage_path.replace(/^\/+/, "")}`
            : mediaProxyUrl
        ) ||
        mediaProxyUrl;

      const aiData = aiRowsMap.get(targetMeme.id) || {};

      return {
        id: targetMeme.id,
        title: targetMeme.title || "Untitled Meme",
        image_url: fullUrl,
        storage_path: targetMeme.storage_path || "",
        is_nsfw: Boolean(targetMeme.is_nsfw),
        nsfw_flagged_by: targetMeme.nsfw_flagged_by || null,
        curation: isAiJudge ? null : buildCuration(targetMeme),
        ai_prediction: buildAIPrediction(targetMeme),
        ai_judgements: {
          judge4: formatAiCuration(aiData.judge4),
        },
      };
    });

    return json({
      meme: formattedMemes[0] || null,
      memes: formattedMemes,
      stats: statsResponse,
    });
  } catch (err: unknown) {
    return handleD1Error(err, "Error fetching next curation meme");
  }
};
