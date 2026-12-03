/**
 * POST /api/admin/rebalance-random-keys
 * Evenly spaces authoritative keep meme random keys across the [0, 1) range.
 */
import type { PagesFunction } from "../../_shared/pages";
import { json, requireAdmin, type Env, handleD1Error } from "../../_shared/d1r2";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const authError = requireAdmin(request, env);
  if (authError) return authError;

  try {
    const result = await env.DB.prepare(`
      WITH ranked AS MATERIALIZED (
        SELECT
          m.id,
          ROW_NUMBER() OVER (ORDER BY random()) - 1 AS position,
          COUNT(*) OVER () AS total
        FROM memes m
        INNER JOIN meme_curation_final f ON m.id = f.meme_id
        WHERE m.is_active = 1
          AND m.status = 'active'
          AND m.corpus_status = 'active'
          AND f.corpus_status = 'keep'
          AND (m.category IS NULL OR LOWER(m.category) != 'archived')
      )
      UPDATE memes
      SET random_key = (
        SELECT CAST(ranked.position AS REAL) / ranked.total
        FROM ranked
        WHERE ranked.id = memes.id
      )
      WHERE id IN (SELECT id FROM ranked)
    `).run();
    return json({
      success: true,
      updated: result.meta.changes || 0,
      message: "Authoritative keep meme random keys were evenly spaced.",
    });
  } catch (error) {
    return handleD1Error(error, "Failed to rebalance meme random keys");
  }
};
