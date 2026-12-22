import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const adminError = requireAdmin(request, env);
  if (adminError) return adminError;

  const body = await request.json().catch(() => ({})) as {
    dry_run?: boolean;
    confirm_legacy_force_removals?: boolean;
  };
  const dryRun = body.dry_run !== false;

  const candidates = await env.DB.prepare(`
    SELECT m.id, m.storage_path
    FROM memes m
    INNER JOIN meme_force_removals f ON f.meme_id = m.id
    WHERE f.r2_deleted = 1
    ORDER BY m.uploaded_at ASC
  `).all<{ id: string; storage_path: string | null }>();

  const ids = (candidates.results || []).map((row) => row.id);
  if (dryRun) {
    return json({
      dry_run: true,
      candidate_count: 0,
      protected_count: ids.length,
      samples: (candidates.results || []).slice(0, 20),
    });
  }

  if (!body.confirm_legacy_force_removals) {
    return json({ error: "confirm_legacy_force_removals is required." }, { status: 400 });
  }

  return json({
    dry_run: false, purged: 0, remaining: ids.length, protected_count: ids.length,
    ...(ids.length ? { error: "Protected judge evidence. Legacy force-removal rows cannot be purged." } : {})
  }, { status: ids.length ? 409 : 200 });
};
