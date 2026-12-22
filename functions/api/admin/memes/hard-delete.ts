/**
 * POST /api/admin/memes/hard-delete
 *
 * Remove metadata and report pending cleanup of associated R2 objects.
 */

import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { hardRemoveMeme } from "../../../_shared/forceRemove";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const adminError = requireAdmin(request, env);
  if (adminError) return adminError;

  try {
    const body = (await request.json().catch(() => ({}))) as { ids?: string[] };
    if (!body.ids || !Array.isArray(body.ids) || body.ids.length === 0) {
      return json({ error: "An array of meme ids is required." }, { status: 400 });
    }

    const ids = [...new Set(body.ids)];
    const pending: string[] = [];

    for (const id of ids) {
      const result = await hardRemoveMeme(env, id, "Manual admin hard delete", "superadmin", "SuperAdmin");
      if (result.cleanupPending) pending.push(id);
    }

    return json({
      success: true,
      deletedCount: ids.length,
      deleted: ids,
      cleanup_pending: pending.length > 0,
      pending_ids: pending,
      message: `Removed ${ids.length} meme(s) from the database. Storage cleanup pending for ${pending.length}.`
    });

  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unable to hard-delete memes." }, { status: 500 });
  }
};
