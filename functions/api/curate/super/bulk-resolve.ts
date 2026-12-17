/**
 * POST /api/curate/super/bulk-resolve
 *
 * Safely settles qualifying majority decisions in bounded chunks:
 * - mode = "complete_backlog" (default): Settles archive memes with >= 3 designated human votes.
 * - mode = "majority_keep": Settles archive memes where >= 2 designated human judges voted Keep
 *   (covering both 2:0 Keep leads, which mathematically guarantee Active, and any 2:1 / 3:0 Keep backlog).
 *
 * Never guesses 0:2 Exclude (which still needs Judge 3 to distinguish 3:0 Purge vs 2:1 Soft Exclude)
 * and never resolves 1:1 ties or single-vote memes.
 */

import type { PagesFunction } from "../../../_shared/pages";
import { json, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import { ensureCurationTables } from "../../../_shared/curateDb";
import { applyConsensus } from "../../../_shared/corpus";
import { invalidateCorpusCaches } from "../../../_shared/corpusCache";

type BulkResolveMode = "complete_backlog" | "majority_keep";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await ensureCurationTables(env.DB);
    const sessionUser = await validateSession(request, env);
    if (!sessionUser || sessionUser.role !== "superadmin") {
      return json({ error: "Superadmin credentials required." }, { status: 401 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      mode?: string;
      action?: string;
      limit?: number;
    };

    const rawMode = (body.mode || body.action || "complete_backlog").trim().toLowerCase();
    const mode: BulkResolveMode =
      rawMode === "majority_keep" ? "majority_keep" : "complete_backlog";
    const chunkLimit = Math.max(1, Math.min(50, Number(body.limit || 50)));

    // Resolve live designated human judge IDs once
    const { results: judgeUsers } = await env.DB.prepare(
      "SELECT id FROM cat_users WHERE username IN ('judge1', 'judge2', 'judge3')"
    ).all<{ id: string }>();
    const designatedJudgeIds = Array.from(
      new Set([...(judgeUsers || []).map((u) => u.id), "user-judge1", "user-judge2", "user-judge3"])
    );
    const judgePh = designatedJudgeIds.map(() => "?").join(", ");

    const havingClause =
      mode === "majority_keep"
        ? "HAVING COUNT(DISTINCT CASE WHEN c.corpus_status = 'keep' THEN c.user_id END) >= 2"
        : "HAVING COUNT(DISTINCT c.user_id) >= 3";

    const eligibleBaseSql = `
      FROM memes m
      JOIN (
        SELECT c.meme_id
        FROM meme_curation c
        WHERE c.user_id IN (${judgePh})
          AND c.corpus_status IN ('keep', 'excluded', 'duplicate')
        GROUP BY c.meme_id
        ${havingClause}
      ) v ON m.id = v.meme_id
      WHERE m.corpus_status = 'archive'
    `;

    const totalBeforeRes = await env.DB.prepare(`SELECT COUNT(*) AS cnt ${eligibleBaseSql}`)
      .bind(...designatedJudgeIds)
      .first<{ cnt: number }>();
    const totalEligibleBefore = Number(totalBeforeRes?.cnt || 0);

    const { results } = await env.DB.prepare(`
      SELECT m.id
      ${eligibleBaseSql}
      ORDER BY m.uploaded_at ASC
      LIMIT ?
    `).bind(...designatedJudgeIds, chunkLimit).all<{ id: string }>();

    const candidates = results || [];
    let resolvedCount = 0;
    const errors: string[] = [];

    for (const row of candidates) {
      try {
        const res = await applyConsensus(env, row.id, {
          allowTwoZeroKeep: mode === "majority_keep",
          actor: `superadmin_bulk:${sessionUser.username || sessionUser.id}`
        });
        if (res.settled) resolvedCount++;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${row.id}: ${msg}`);
      }
    }

    if (resolvedCount > 0) {
      await invalidateCorpusCaches(env);
    }

    const totalAfterRes = await env.DB.prepare(`SELECT COUNT(*) AS cnt ${eligibleBaseSql}`)
      .bind(...designatedJudgeIds)
      .first<{ cnt: number }>();
    const remaining = Number(totalAfterRes?.cnt || 0);

    return json({
      success: true,
      mode,
      message:
        mode === "majority_keep"
          ? `Resolved ${resolvedCount} Keep-majority memes to ACTIVE (${remaining} remaining).`
          : `Settled ${resolvedCount} completed 3-vote memes (${remaining} remaining).`,
      resolved: resolvedCount,
      processed: candidates.length,
      total_candidates: totalEligibleBefore,
      remaining,
      has_more: remaining > 0 && resolvedCount > 0,
      ...(errors.length > 0 ? { errors: errors.slice(0, 10) } : {})
    });
  } catch (err: unknown) {
    if (err instanceof Response) return err;
    const msg = err instanceof Error ? err.message : "Error executing bulk resolve";
    return json({ error: msg }, { status: 500 });
  }
};
