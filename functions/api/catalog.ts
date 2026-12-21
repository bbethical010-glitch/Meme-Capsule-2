import { deliveryRevision } from "../_shared/moderationSchema";
/**
 * GET /api/catalog
 * Returns the current curated meme index for client-side shuffled decks.
 */
import type { PagesFunction } from "../_shared/pages";
import { json, type Env, handleD1Error, publicMemeEligibility } from "../_shared/d1r2";
import { catalogCacheKey, readThroughCorpusCache } from "../_shared/corpusCache";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const CACHE_HEADERS = {
  ...CORS_HEADERS,
  "Cache-Control": "public, no-cache, must-revalidate",
};

type CatalogRow = {
  id: string;
  image_url: string | null;
  storage_path: string | null;
  title: string | null;
  category: string | null;
  rarity: string | null;
  uploaded_at: string | null;
};

const publicUrl = (env: Env, storagePath: string) => {
  const base = (env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
  return base ? `${base}/${storagePath.replace(/^\/+/, "")}` : "";
};

export const onRequestOptions: PagesFunction<Env> = async () => {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
};

async function computeCatalogEtag(memes: Array<{ id: string; uploaded_at: string | null }>): Promise<string> {
  const fingerprint = memes.map((m) => `${m.id}:${m.uploaded_at || ""}`).join("|");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
  const hex = Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `"cat-${memes.length}-${hex}"`;
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const url = new URL(request.url);
    const fresh = url.searchParams.get("fresh") === "1" || url.searchParams.get("fresh") === "true";

    const nsfw = url.searchParams.get("nsfw");
    const includeNsfw = nsfw === "1" || nsfw?.toLowerCase() === "true";
    const revision = await deliveryRevision(env.DB);
    const cacheKey = catalogCacheKey(includeNsfw);
    const cached = await readThroughCorpusCache(env, cacheKey, 300, fresh, async () => {
      const result = await env.DB.prepare(`
        SELECT
          m.id,
          m.image_url,
          m.storage_path,
          m.title,
          m.category,
          m.rarity,
          m.uploaded_at
        FROM memes m
        INNER JOIN meme_curation_final f ON m.id = f.meme_id
        WHERE ${publicMemeEligibility(includeNsfw, revision !== null)}
        ORDER BY m.uploaded_at DESC
      `).all<CatalogRow>();

      const memes = (result.results || []).map((row) => ({
        ...row,
        image_url: row.image_url || (row.storage_path ? publicUrl(env, row.storage_path) : null),
      }));
      const etag = await computeCatalogEtag(memes);
      return { memes, total: memes.length, etag };
    }, revision);

    const ifNoneMatch = request.headers.get("If-None-Match");
    if (
      ifNoneMatch &&
      ifNoneMatch
        .split(",")
        .map((tag) => tag.trim().replace(/^W\//i, ""))
        .includes(cached.etag)
    ) {
      return new Response(null, {
        status: 304,
        headers: {
          ...CACHE_HEADERS,
          ETag: cached.etag,
        },
      });
    }

    return json(
      { memes: cached.memes, total: cached.total },
      { headers: { ...CACHE_HEADERS, ETag: cached.etag } }
    );
  } catch (error) {
    return handleD1Error(error, "Failed to load meme catalog");
  }
};
