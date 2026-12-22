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
import { applyConsensus, archiveVoteTotals } from "../../../_shared/corpus";
import { withCorpusInvalidationBatch } from "../../../_shared/corpusCache";

type BulkResolveMode = "complete_backlog" | "majority_keep";

export const onRequestPost: PagesFunction<Env> = ({ request, env: bindings }) => withCorpusInvalidationBatch(bindings, async env => {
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
    // The dashboard continues using has_more. Reserve room for authentication,
    // discovery and the most expensive settlement path within 50 D1 calls.
    const chunkLimit = Math.max(1, Math.min(4, Math.floor(Number(body.limit) || 4)));
    const { sql, ids } = await archiveVoteTotals(env.DB);
    const eligible = `FROM (${sql}) WHERE ${mode === "majority_keep" ? "keeps >= 2" : "votes >= 3"}`;
    const { results } = await env.DB.prepare(`
      SELECT id, COUNT(*) OVER () AS total ${eligible}
      ORDER BY uploaded_at ASC, id ASC LIMIT ?
    `).bind(...ids, chunkLimit).all<{ id: string; total: number }>();
    const totalEligibleBefore = Number(results[0]?.total || 0);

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

    const totalAfterRes = resolvedCount > 0
      ? await env.DB.prepare(`SELECT COUNT(*) AS cnt ${eligible}`).bind(...ids).first<{ cnt: number }>()
      : null;
    const remaining = Number(totalAfterRes?.cnt ?? totalEligibleBefore);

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
});
