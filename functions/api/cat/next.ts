/**
 * GET /api/cat/next
 * 
 * Returns the next uncategorised meme for the current user.
 */

import type { PagesFunction } from "../../_shared/pages";
import { json, type Env } from "../../_shared/d1r2";
import { requireAuth } from "../../_shared/catAuth";

interface NextMemeRow {
  id: string;
  image_url: string | null;
  title: string | null;
  storage_path: string | null;
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const user = await requireAuth(request, env);
    const publicBase = (env.R2_PUBLIC_URL || "").replace(/\/+$/, "");

    const [totalBatch, decidedBatch, nextBatch] = await env.DB.batch([
      env.DB.prepare("SELECT COUNT(*) as cnt FROM memes WHERE is_active = 1 AND is_nsfw = 0"),
      env.DB.prepare("SELECT COUNT(*) as cnt FROM cat_decisions WHERE user_id = ?").bind(user.id),
      env.DB.prepare(`
        SELECT m.id, m.image_url, m.title, m.storage_path
        FROM memes m
        WHERE m.is_active = 1
          AND m.is_nsfw = 0
          AND m.id NOT IN (
            SELECT meme_id FROM cat_decisions
            WHERE user_id = ?
          )
        ORDER BY m.random_key
        LIMIT 1
      `).bind(user.id)
    ]);

    const total = (totalBatch.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0;
    const position = ((decidedBatch.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0) + 1;
    const nextMeme = nextBatch.results?.[0] as NextMemeRow | undefined;

    if (!nextMeme) {
      return json({ meme: null });
    }

    const fullUrl = nextMeme.image_url || (nextMeme.storage_path && publicBase ? `${publicBase}/${nextMeme.storage_path.replace(/^\/+/, "")}` : "") || "";

    return json({
      meme: {
        id: nextMeme.id,
        image_url: fullUrl,
        title: nextMeme.title || "Untitled Meme",
        position: Math.min(position, total),
        total
      }
    });
  } catch (err: unknown) {
    if (err instanceof Response) return err;
    const msg = err instanceof Error ? err.message : "Error fetching next meme";
    return json({ error: msg }, { status: 500 });
  }
};
