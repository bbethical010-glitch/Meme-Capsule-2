/**
 * GET /api/curate/super/memes
 *
 * Returns paginated memes with separated Human Judges 1–3 comparison matrices,
 * AI Judge advisory decision, consensus tallies, and consensus-bucket filters.
 */

import { cachedPageCount } from "../../../_shared/corpusCache";
import type { PagesFunction } from "../../../_shared/pages";
import { json, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import { ensureCurationTables } from "../../../_shared/curateDb";
import { evaluateConsensus, hasCorpusStatusColumn, isDesignatedHumanVote } from "../../../_shared/corpus";

interface MemeRow {
  id: string;
  title: string | null;
  image_url: string | null;
  storage_path: string | null;
  corpus_status: string;
  excluded_at: string | null;
  purge_at: string | null;
  exclusion_reason: string | null;
  curation_status: string | null;
  duplicate_of: string | null;
  topics: string | null;
  tone: string | null;
  humour_mechanisms: string | null;
  final_status: string | null;
  final_duplicate_of: string | null;
  final_topics: string | null;
  final_tone: string | null;
  final_mechanisms: string | null;
  final_note: string | null;
  resolved_at: string | null;
}

interface JudgeReviewRow {
  meme_id: string;
  user_id: string;
  user_name: string | null;
  username: string | null;
  display_name: string | null;
  corpus_status: string;
  duplicate_of: string | null;
  topics: string;
  tone: string | null;
  humour_mechanisms: string;
  curator_note: string | null;
  reviewed_at: string;
}

interface AiEvalRow {
  meme_id: string;
  state: string;
  decision: string | null;
  topics: string | null;
  tone: string | null;
  humour_mechanisms: string | null;
  confidence: number | null;
  reasoning: string | null;
  model: string | null;
  error_message: string | null;
  updated_at: string | null;
}

const CONSENSUS_SUBFILTERS = new Set([
  "has_human_votes",
  "majority_keep",
  "majority_keep_2_0",
  "majority_exclude",
  "majority_duplicate",
  "tie_split",
  "incomplete_1",
  "incomplete_0",
  "majority_backlog"
]);

function normalizeJudgeSlot(row: Pick<JudgeReviewRow, "user_id" | "username">): "judge1" | "judge2" | "judge3" | null {
  const uname = (row.username || "").trim().toLowerCase();
  if (uname === "judge1" || uname === "judge2" || uname === "judge3") return uname;
  if (row.user_id === "user-judge1") return "judge1";
  if (row.user_id === "user-judge2") return "judge2";
  if (row.user_id === "user-judge3") return "judge3";
  return null;
}

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await ensureCurationTables(env.DB);
    const sessionUser = await validateSession(request, env);
    if (!sessionUser || sessionUser.role !== "superadmin") {
      return json({ error: "Superadmin credentials required." }, { status: 401 });
    }

    const url = new URL(request.url);
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
    const perPage = Math.min(50, Math.max(1, parseInt(url.searchParams.get("per_page") || "20", 10)));
    const filter = (url.searchParams.get("filter") || "all").toLowerCase();
    const sortParam = (url.searchParams.get("sort") || "").toLowerCase();
    const search = (url.searchParams.get("search") || "").trim();
    const offset = (page - 1) * perPage;
    const publicBase = (env.R2_PUBLIC_URL || "").replace(/\/+$/, "");

    const hasCol = await hasCorpusStatusColumn(env.DB);

    // Resolve designated human judge accounts once (3 rows max)
    const { results: rosterRows } = await env.DB.prepare(
      "SELECT id, username, display_name FROM cat_users WHERE username IN ('judge1', 'judge2', 'judge3') ORDER BY username ASC"
    ).all<{ id: string; username: string; display_name: string }>();

    const defaultLabels: Record<string, string> = {
      judge1: "Judge One",
      judge2: "Judge Two",
      judge3: "Judge Three"
    };
    const rosterByUsername = new Map(
      (rosterRows || []).map((r) => [r.username.toLowerCase(), r])
    );
    const humanJudgesRoster = (["judge1", "judge2", "judge3"] as const).map((uname) => {
      const found = rosterByUsername.get(uname);
      return {
        username: uname,
        user_id: found?.id || `user-${uname}`,
        display_name: found?.display_name || defaultLabels[uname]
      };
    });

    const allDesignatedIds = Array.from(
      new Set([...(rosterRows || []).map((r) => r.id), "user-judge1", "user-judge2", "user-judge3"])
    );
    const designatedPh = allDesignatedIds.map(() => "?").join(", ");

    const isConsensusSubFilter = CONSENSUS_SUBFILTERS.has(filter);
    const useVoteJoin = isConsensusSubFilter || filter === "archive";
    const voteJoinSql = useVoteJoin
      ? `
        LEFT JOIN (
          SELECT
            c.meme_id,
            COUNT(DISTINCT c.user_id) AS human_cnt,
            COUNT(DISTINCT CASE WHEN c.corpus_status = 'keep' THEN c.user_id END) AS keep_cnt,
            COUNT(DISTINCT CASE WHEN c.corpus_status = 'excluded' THEN c.user_id END) AS excl_cnt,
            COUNT(DISTINCT CASE WHEN c.corpus_status = 'duplicate' THEN c.user_id END) AS dup_cnt
          FROM meme_curation c
          WHERE c.user_id IN (${designatedPh})
            AND c.corpus_status IN ('keep', 'excluded', 'duplicate')
          GROUP BY c.meme_id
        ) hv ON hv.meme_id = m.id
      `
      : "";

    let conditions = `
      WHERE NOT EXISTS (SELECT 1 FROM meme_force_removals r WHERE r.meme_id = m.id)
    `;
    const params: (string | number)[] = useVoteJoin ? [...allDesignatedIds] : [];

    if (search) {
      conditions += " AND (m.id LIKE ? OR m.title LIKE ?)";
      params.push(`%${search}%`, `%${search}%`);
    }

    const archiveCond = hasCol
      ? "(m.corpus_status = 'archive' OR (m.corpus_status IS NULL AND m.status = 'archived' AND (m.curation_status IS NULL OR m.curation_status != 'excluded')))"
      : "m.status = 'archived' AND (m.curation_status IS NULL OR m.curation_status != 'excluded')";

    if (["draft", "archive", "active", "conflict", "conflicts", "excluded"].includes(filter)) {
      const targetState = filter === "conflicts" ? "conflict" : filter;
      if (hasCol) {
        conditions += ` AND (m.corpus_status = ? OR (m.corpus_status IS NULL AND CASE
          WHEN m.is_active = 1 AND m.status = 'active' THEN 'active'
          WHEN m.curation_status = 'excluded' THEN 'excluded'
          WHEN m.status = 'archived' THEN 'archive'
          WHEN m.status = 'draft' THEN 'draft'
          ELSE 'draft'
        END = ?))`;
        params.push(targetState, targetState);
      } else {
        if (targetState === "active") {
          conditions += " AND m.is_active = 1 AND m.status = 'active'";
        } else if (targetState === "excluded") {
          conditions += " AND m.curation_status = 'excluded'";
        } else if (targetState === "archive") {
          conditions += " AND m.status = 'archived' AND (m.curation_status IS NULL OR m.curation_status != 'excluded')";
        } else if (targetState === "draft") {
          conditions += " AND m.status = 'draft'";
        } else {
          conditions += " AND 1=0";
        }
      }
    } else if (isConsensusSubFilter) {
      conditions += ` AND ${archiveCond}`;
      switch (filter) {
        case "has_human_votes":
          conditions += " AND COALESCE(hv.human_cnt, 0) >= 1";
          break;
        case "majority_keep":
          conditions += " AND COALESCE(hv.keep_cnt, 0) >= 2";
          break;
        case "majority_keep_2_0":
          conditions += " AND COALESCE(hv.human_cnt, 0) = 2 AND COALESCE(hv.keep_cnt, 0) = 2";
          break;
        case "majority_exclude":
          conditions += " AND COALESCE(hv.excl_cnt, 0) >= 2";
          break;
        case "majority_duplicate":
          conditions += " AND COALESCE(hv.dup_cnt, 0) >= 2";
          break;
        case "tie_split":
          conditions += " AND COALESCE(hv.human_cnt, 0) = 2 AND COALESCE(hv.keep_cnt, 0) < 2 AND COALESCE(hv.excl_cnt, 0) < 2 AND COALESCE(hv.dup_cnt, 0) < 2";
          break;
        case "incomplete_1":
          conditions += " AND COALESCE(hv.human_cnt, 0) = 1";
          break;
        case "incomplete_0":
          conditions += " AND COALESCE(hv.human_cnt, 0) = 0";
          break;
        case "majority_backlog":
          conditions += " AND COALESCE(hv.human_cnt, 0) >= 3";
          break;
      }
    } else if (filter === "resolved") {
      if (hasCol) {
        conditions += " AND (m.corpus_status IN ('active', 'excluded') OR (m.corpus_status IS NULL AND (m.is_active = 1 OR m.curation_status = 'excluded')))";
      } else {
        conditions += " AND (m.is_active = 1 OR m.curation_status = 'excluded')";
      }
    } else if (filter === "unresolved") {
      if (hasCol) {
        conditions += " AND m.corpus_status = 'conflict'";
      } else {
        conditions += " AND 1=0";
      }
    }

    // Only consensus subfilters need the vote aggregation for counting.
    // The one-to-one final metadata join is needed on the data page only.
    const countKey = search ? "" : JSON.stringify(["super", filter, hasCol, allDesignatedIds]);
    const total = await cachedPageCount(env, countKey, url.searchParams.get("fresh") === "1", async () => {
      const countParams = useVoteJoin && !isConsensusSubFilter ? params.slice(allDesignatedIds.length) : params;
      const count = await env.DB.prepare(`
        SELECT COUNT(*) as cnt FROM memes m ${isConsensusSubFilter ? voteJoinSql : ""} ${conditions}
      `).bind(...countParams).first<{ cnt: number }>();
      return count?.cnt ?? 0;
    });
    const totalPages = Math.max(1, Math.ceil(total / perPage));

    const orderByClause = useVoteJoin && sortParam !== "newest" && sortParam !== "oldest"
      ? "COALESCE(hv.human_cnt, 0) DESC, COALESCE(hv.keep_cnt, 0) DESC, m.uploaded_at DESC"
      : sortParam === "oldest"
        ? "m.uploaded_at ASC"
        : "m.uploaded_at DESC";

    // Fetch memes for current page
    const selectCols = hasCol
      ? `
        m.id, m.title, m.image_url, m.storage_path,
        COALESCE(m.corpus_status, CASE 
          WHEN m.is_active = 1 AND m.status = 'active' THEN 'active'
          WHEN m.curation_status = 'excluded' THEN 'excluded'
          WHEN m.status = 'archived' THEN 'archive'
          WHEN m.status = 'draft' THEN 'draft'
          ELSE 'draft'
        END) as corpus_status,
        m.excluded_at, m.purge_at, m.exclusion_reason,
        m.curation_status,
        m.duplicate_of,
        m.topics,
        m.tone,
        m.humour_mechanisms,
        COALESCE(f.corpus_status, m.curation_status) as final_status,
        COALESCE(f.duplicate_of, m.duplicate_of) as final_duplicate_of,
        COALESCE(f.topics, m.topics) as final_topics,
        COALESCE(f.tone, m.tone) as final_tone,
        COALESCE(f.humour_mechanisms, m.humour_mechanisms) as final_mechanisms,
        f.curator_note as final_note,
        f.resolved_at
      `
      : `
        m.id, m.title, m.image_url, m.storage_path,
        CASE 
          WHEN m.is_active = 1 AND m.status = 'active' THEN 'active'
          WHEN m.curation_status = 'excluded' THEN 'excluded'
          WHEN m.status = 'archived' THEN 'archive'
          WHEN m.status = 'draft' THEN 'draft'
          ELSE 'draft'
        END as corpus_status,
        NULL as excluded_at, NULL as purge_at, NULL as exclusion_reason,
        m.curation_status,
        m.duplicate_of,
        m.topics,
        m.tone,
        m.humour_mechanisms,
        COALESCE(f.corpus_status, m.curation_status) as final_status,
        COALESCE(f.duplicate_of, m.duplicate_of) as final_duplicate_of,
        COALESCE(f.topics, m.topics) as final_topics,
        COALESCE(f.tone, m.tone) as final_tone,
        COALESCE(f.humour_mechanisms, m.humour_mechanisms) as final_mechanisms,
        f.curator_note as final_note,
        f.resolved_at
      `;

    const query = `
      SELECT ${selectCols}
      FROM memes m LEFT JOIN meme_curation_final f ON m.id = f.meme_id
      ${voteJoinSql} ${conditions}
      ORDER BY ${orderByClause}
      LIMIT ? OFFSET ?
    `;

    const { results: memeRows } = await env.DB.prepare(query)
      .bind(...params, perPage, offset)
      .all<MemeRow>();

    const memes = memeRows || [];
    const memeIds = memes.map((m) => m.id);

    // Fetch all judge reviews (both Human Judges 1-3 via LEFT JOIN and AI Judge 4)
    let reviews: JudgeReviewRow[] = [];
    const aiEvalsByMeme = new Map<string, AiEvalRow>();

    if (memeIds.length > 0) {
      const placeholders = memeIds.map(() => "?").join(",");
      const { results: reviewResults } = await env.DB.prepare(`
        SELECT 
          c.meme_id, c.user_id, c.user_name, c.corpus_status, c.duplicate_of,
          c.topics, c.tone, c.humour_mechanisms, c.curator_note, c.reviewed_at,
          u.username, u.display_name
        FROM meme_curation c
        LEFT JOIN cat_users u ON u.id = c.user_id
        WHERE c.meme_id IN (${placeholders})
          AND (
            u.username IN ('judge1', 'judge2', 'judge3', 'judge4', 'ai-judge')
            OR c.user_id IN ('user-judge1', 'user-judge2', 'user-judge3', 'user-judge4')
          )
        ORDER BY 
          CASE COALESCE(u.username, CASE c.user_id
            WHEN 'user-judge1' THEN 'judge1'
            WHEN 'user-judge2' THEN 'judge2'
            WHEN 'user-judge3' THEN 'judge3'
            WHEN 'user-judge4' THEN 'judge4'
            ELSE ''
          END)
            WHEN 'judge1' THEN 1
            WHEN 'judge2' THEN 2
            WHEN 'judge3' THEN 3
            WHEN 'judge4' THEN 4
            WHEN 'ai-judge' THEN 4
            ELSE 5
          END ASC
      `).bind(...memeIds).all<JudgeReviewRow>();
      reviews = reviewResults || [];

      // Also fetch structured AI pre-evaluations from ingestion_ai_evaluations if available
      try {
        const hasAiTbl = await env.DB.prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ingestion_ai_evaluations'"
        ).first<{ name: string }>();
        if (hasAiTbl) {
          const { results: aiRows } = await env.DB.prepare(`
            SELECT meme_id, state, decision, topics, tone, humour_mechanisms, confidence, reasoning, model, error_message, updated_at
            FROM ingestion_ai_evaluations
            WHERE meme_id IN (${placeholders})
              AND judge_key = 'judge4'
            ORDER BY updated_at DESC
          `).bind(...memeIds).all<AiEvalRow>();
          for (const row of aiRows || []) {
            if (!aiEvalsByMeme.has(row.meme_id)) {
              aiEvalsByMeme.set(row.meme_id, row);
            }
          }
        }
      } catch {
        // Ignore if table not present in isolated schemas
      }
    }

    const reviewsByMeme = new Map<string, JudgeReviewRow[]>();
    for (const r of reviews) {
      if (!reviewsByMeme.has(r.meme_id)) {
        reviewsByMeme.set(r.meme_id, []);
      }
      reviewsByMeme.get(r.meme_id)!.push(r);
    }

    const data = memes.map((m) => {
      const fullUrl = m.image_url || (m.storage_path && publicBase ? `${publicBase}/${m.storage_path.replace(/^\/+/, "")}` : "") || "";
      const memeReviews = reviewsByMeme.get(m.id) || [];

      // Separate designated Human Judges (1-3) strictly from AI Judge (4)
      const humanReviewMap = new Map<string, JudgeReviewRow>();
      let aiReview: JudgeReviewRow | undefined;

      for (const r of memeReviews) {
        if (isDesignatedHumanVote({ user_id: r.user_id, username: r.username })) {
          const key = normalizeJudgeSlot(r) || r.user_id;
          if (!humanReviewMap.has(key)) {
            humanReviewMap.set(key, r);
          }
        } else {
          const uname = (r.username || "").toLowerCase();
          if (uname === "judge4" || uname === "ai-judge" || r.user_id === "user-judge4") {
            if (!aiReview) aiReview = r;
          }
        }
      }

      const humanReviews = Array.from(humanReviewMap.values());

      // Consensus evaluated strictly from designated human judges
      const voteEntries = humanReviews.map((r) => ({
        user_id: r.user_id,
        userId: r.user_id,
        username: r.username,
        corpus_status: (r.corpus_status === "keep" || r.corpus_status === "excluded" || r.corpus_status === "duplicate")
          ? (r.corpus_status as "keep" | "excluded" | "duplicate")
          : ("excluded" as const),
        duplicate_of: r.duplicate_of || null
      }));

      const consensus = evaluateConsensus(voteEntries);

      let keepCount = 0;
      let excludedCount = 0;
      let duplicateCount = 0;
      for (const r of humanReviews) {
        if (r.corpus_status === "keep") keepCount++;
        else if (r.corpus_status === "excluded") excludedCount++;
        else if (r.corpus_status === "duplicate") duplicateCount++;
      }

      const formattedHumanReviews = humanReviews.map((r) => {
        const slotUsername = normalizeJudgeSlot(r);
        const resolvedName =
          r.display_name ||
          (r.user_name && r.user_name !== "Curator" ? r.user_name : null) ||
          (slotUsername ? defaultLabels[slotUsername] : null) ||
          r.user_id;
        return {
          user_id: r.user_id,
          username: slotUsername,
          user_name: resolvedName,
          corpus_status: r.corpus_status,
          duplicate_of: r.duplicate_of,
          topics: parseJsonArray(r.topics),
          tone: r.tone,
          humour_mechanisms: parseJsonArray(r.humour_mechanisms),
          curator_note: r.curator_note,
          reviewed_at: r.reviewed_at
        };
      });

      // Build separated AI Judge advisory object
      const aiEval = aiEvalsByMeme.get(m.id);
      let aiJudgeObj = null;
      if (aiEval) {
        const dec = aiEval.decision === "keep" || aiEval.decision === "excluded" || aiEval.decision === "duplicate"
          ? aiEval.decision
          : (aiReview?.corpus_status === "keep" || aiReview?.corpus_status === "excluded" || aiReview?.corpus_status === "duplicate"
            ? aiReview.corpus_status
            : null);
        aiJudgeObj = {
          corpus_status: dec,
          topics: parseJsonArray(aiEval.topics).length ? parseJsonArray(aiEval.topics) : parseJsonArray(aiReview?.topics),
          tone: aiEval.tone ?? aiReview?.tone ?? null,
          humour_mechanisms: parseJsonArray(aiEval.humour_mechanisms).length ? parseJsonArray(aiEval.humour_mechanisms) : parseJsonArray(aiReview?.humour_mechanisms),
          confidence: aiEval.confidence ?? null,
          reasoning: aiEval.reasoning ?? aiReview?.curator_note ?? null,
          model: aiEval.model ?? null,
          updated_at: aiEval.updated_at ?? aiReview?.reviewed_at ?? null,
          error: aiEval.state === "failed" ? (aiEval.error_message || "AI evaluation failed") : null
        };
      } else if (aiReview) {
        const dec = aiReview.corpus_status === "keep" || aiReview.corpus_status === "excluded" || aiReview.corpus_status === "duplicate"
          ? aiReview.corpus_status
          : null;
        aiJudgeObj = {
          corpus_status: dec,
          topics: parseJsonArray(aiReview.topics),
          tone: aiReview.tone ?? null,
          humour_mechanisms: parseJsonArray(aiReview.humour_mechanisms),
          confidence: null,
          reasoning: aiReview.curator_note ?? null,
          model: null,
          updated_at: aiReview.reviewed_at ?? null,
          error: null
        };
      }

      return {
        id: m.id,
        title: m.title || "Untitled Meme",
        image_url: fullUrl,
        corpus_status: m.corpus_status,
        excluded_at: m.excluded_at,
        purge_at: m.purge_at,
        exclusion_reason: m.exclusion_reason,
        consensus_status: consensus.outcome,
        judges_count: humanReviews.length,
        human_votes_count: humanReviews.length,
        human_tallies: {
          total: humanReviews.length,
          keep: keepCount,
          excluded: excludedCount,
          duplicate: duplicateCount,
          is_two_zero_keep: humanReviews.length === 2 && keepCount === 2,
          is_two_zero_exclude: humanReviews.length === 2 && excludedCount === 2,
          is_two_zero_duplicate: humanReviews.length === 2 && duplicateCount === 2,
          is_tie_split: humanReviews.length === 2 && keepCount < 2 && excludedCount < 2 && duplicateCount < 2
        },
        judges: formattedHumanReviews,
        ai_judge: aiJudgeObj,
        final_decision: m.final_status ? {
          corpus_status: m.final_status,
          duplicate_of: m.final_duplicate_of,
          topics: parseJsonArray(m.final_topics),
          tone: m.final_tone,
          humour_mechanisms: parseJsonArray(m.final_mechanisms),
          curator_note: m.final_note,
          resolved_at: m.resolved_at
        } : null
      };
    });

    return json({
      page,
      per_page: perPage,
      total,
      total_pages: totalPages,
      human_judges_roster: humanJudgesRoster,
      memes: data
    });
  } catch (err: unknown) {
    if (err instanceof Response) return err;
    const msg = err instanceof Error ? err.message : "Error listing superadmin memes";
    return json({ error: msg }, { status: 500 });
  }
};
