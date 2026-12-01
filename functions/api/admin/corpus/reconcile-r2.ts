import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import { reconcileR2Corpus, purgeGhostMemes } from "../../../_shared/corpus";

/**
 * GET /api/admin/corpus/reconcile-r2
 * Read-only audit comparing physical Cloudflare R2 bucket objects with D1 memes rows.
 * Detects all ghost rows where the physical file is missing from R2.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const adminError = requireAdmin(request, env);
  const sessionUser = adminError ? await validateSession(request, env) : null;

  if (adminError && (!sessionUser || (sessionUser.role !== "superadmin" && sessionUser.role !== "admin"))) {
    return json({ error: "Authentication required (Admin Token or Superadmin session)." }, { status: 401 });
  }

  try {
    const report = await reconcileR2Corpus(env);
    return json(report);
  } catch (error: any) {
    return json({
      error: "Failed reconciling R2 bucket with D1",
      detail: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  }
};

/**
 * POST /api/admin/corpus/reconcile-r2
 * Machine 7: The Recycling Furnace — Purges ghost rows (missing R2 objects).
 * Completely vanishes database records with missing files, cascades child tables,
 * and writes to meme_purge_log.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const adminError = requireAdmin(request, env);
  const sessionUser = adminError ? await validateSession(request, env) : null;

  if (adminError && (!sessionUser || (sessionUser.role !== "superadmin" && sessionUser.role !== "admin"))) {
    return json({ error: "Authentication required (Admin Token or Superadmin session)." }, { status: 401 });
  }

  let limit: number | undefined;
  try {
    const body = await request.json() as { limit?: number };
    if (typeof body?.limit === "number" && body.limit > 0) {
      limit = body.limit;
    }
  } catch {}

  const actor = sessionUser ? `${sessionUser.role}:${sessionUser.username}` : "admin_token";

  try {
    const result = await purgeGhostMemes(env, { actor, limit });
    return json({
      success: true,
      message: `Successfully purged ${result.purged_count} ghost rows.`,
      ...result
    });
  } catch (error: any) {
    return json({
      success: false,
      error: "Failed purging ghost rows",
      detail: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  }
};
