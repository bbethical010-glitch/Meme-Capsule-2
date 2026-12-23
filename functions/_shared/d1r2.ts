import { deliveryRevision, hasHolds } from "./moderationSchema";
import { dailyFallbackMeme, randomFallbackMeme } from "./fallbackMemes";
import { dailyCacheKey, readThroughCorpusCache } from "./corpusCache";
import type { Meme } from "../../src/types";

export type Env = {
  DB: D1Database;
  MEMES_BUCKET: R2Bucket;
  ADMIN_API_TOKEN?: string;
  R2_PUBLIC_URL?: string;
  ANALYTICS_KV?: KVNamespace;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  FIREBASE_SERVICE_ACCOUNT?: string;
  NOTIFICATION_WORKER_TOKEN?: string;
  NOTIFICATION_TEST_TOKEN?: string;
  NOTIFICATION_ANNOUNCEMENT_TOKEN?: string;
  GOOGLE_DRIVE_FOLDER_ID?: string;
  GOOGLE_DRIVE_SERVICE_ACCOUNT?: string;
  GOOGLE_PLAY_SERVICE_ACCOUNT?: string;
  DRIVE_WORKER_TOKEN?: string;
  ENABLE_CF_DRIVE_CRON?: string;
  APPS_SCRIPT_BRIDGE_TOKEN?: string;
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_REPO?: string;
  AUTOMATIONS_PAUSED?: string;
  UNPAUSE_AUTOMATION_FOR_TEST?: string;
};

export interface CatUser {
  id: string;
  username: string;
  display_name: string;
  role: "judge" | "superadmin";
  is_active: number;
}

export type D1MemeRow = {
  id: string;
  title: string | null;
  image_url: string | null;
  storage_path: string | null;
  source_link: string | null;
  category: string | null;
  tags: string | null;
  is_nsfw: number;
  rarity: string | null;
  status: string | null;
  curation_status?: string | null;
  media_type: string | null;
  input_method: string | null;
  is_active: number;
  uploaded_at: string | null;
  share_text: string | null;
  rights_note: string | null;
  shown_count: number;
  share_count: number;
  likes_count: number;
  random_key: number;
  nsfw_flagged_by?: string | null;
};

const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate"
};
const MAX_RANDOM_EXCLUDE_IDS = 100;

export const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: {
      ...jsonHeaders,
      ...init.headers
    }
  });

export const handleD1Error = (err: unknown, fallbackMessage: string = "Database operation failed") => {
  if (err instanceof Response) return err;
  const msg = err instanceof Error ? err.message : fallbackMessage;
  const isQuota = /quota|limit exceeded|resource limit/i.test(msg);
  return json(
    {
      error: isQuota ? "Cloudflare D1 daily quota limit reached. Operations temporarily paused." : msg,
      isQuotaExceeded: isQuota
    },
    {
      status: isQuota ? 429 : 500,
      headers: { "Access-Control-Allow-Origin": "*" }
    }
  );
};

export const requireAdmin = (request: Request, env: Env) => {
  if (!env.ADMIN_API_TOKEN) {
    return json({ error: "ADMIN_API_TOKEN is not configured." }, { status: 503 });
  }

  const auth = request.headers.get("Authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const headerToken = request.headers.get("X-Admin-Token") || "";

  if (bearer !== env.ADMIN_API_TOKEN && headerToken !== env.ADMIN_API_TOKEN) {
    return json({ error: "Unauthorized admin request." }, { status: 401 });
  }

  return null;
};

const parseTags = (raw: string | null): string[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const toPublicUrl = (env: Env, storagePath: string) => {
  const base = (env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
  const trimmedPath = storagePath.replace(/^\/+/, "");
  return base ? `${base}/${trimmedPath}` : "";
};

export const normalizeRow = (env: Env, row: D1MemeRow): Meme & { corpus_status?: string } => ({
  id: row.id,
  title: row.title || undefined,
  url: row.image_url || (row.storage_path ? toPublicUrl(env, row.storage_path) : ""),
  storage_path: row.storage_path || undefined,
  corpus_status: (row as any).corpus_status || row.status || undefined,
  source_link: row.source_link || row.image_url || row.storage_path || undefined,
  category: row.category || "Unsorted",
  tags: parseTags(row.tags),
  rarity: (row.rarity as Meme["rarity"]) || "Common",
  status: (row.status as Meme["status"]) || "active",
  curation_status: (row.curation_status as Meme["curation_status"]) || null,
  media_type: (row.media_type as Meme["media_type"]) || "image",
  input_method: (row.input_method as Meme["input_method"]) || "url",
  uploaded_at: row.uploaded_at || new Date().toISOString(),
  share_text: row.share_text || "Spawned from Meme Capsule",
  rights_note: row.rights_note || undefined,
  likes_count: row.likes_count ?? 0,
  is_nsfw: row.is_nsfw ?? 0,
  nsfw_flagged_by: row.nsfw_flagged_by ?? null
});

// Shared by random draws, the daily pick and the public catalog (aliases m/f).
export const publicMemeEligibility = (includeNsfw: boolean | undefined, checkHolds: boolean) => `
  m.is_active = 1
  AND m.status = 'active'
  AND m.corpus_status = 'active'
  AND f.corpus_status = 'keep'
  AND (m.category IS NULL OR LOWER(m.category) != 'archived')
  ${checkHolds ? "AND NOT EXISTS (SELECT 1 FROM moderation_holds h WHERE h.meme_id = m.id)" : ""}
  ${includeNsfw ? "" : "AND m.is_nsfw = 0"}`;

export const getRandomMeme = async (
  env: Env,
  options?: { nsfw?: boolean; excludeIds?: string[] }
): Promise<Meme | null> => {
  const excludeIds = [...new Set(options?.excludeIds || [])].filter(Boolean).slice(0, MAX_RANDOM_EXCLUDE_IDS);

  const cryptoRandom = (): number => {
    const bytes = new Uint32Array(1);
    crypto.getRandomValues(bytes);
    return bytes[0] / 0x1_0000_0000;
  };
  const randomKey = cryptoRandom();
  const checkHolds = await hasHolds(env.DB);

  const pickOne = async (ids: string[]): Promise<D1MemeRow | undefined> => {
    const exclusionClause = ids.length ? `AND m.id NOT IN (${ids.map(() => "?").join(", ")})` : "";
    const baseWhere = `
      FROM memes m
      INNER JOIN meme_curation_final f ON m.id = f.meme_id
      WHERE ${publicMemeEligibility(options?.nsfw, checkHolds)} ${exclusionClause}`;
    // The threshold is generated locally in [0, 1); all client-controlled IDs stay bound.
    const first = await env.DB.prepare(
      `SELECT m.* ${baseWhere} AND m.random_key >= ${randomKey}
       ORDER BY m.random_key ASC, m.id ASC LIMIT 1`
    ).bind(...ids).first<D1MemeRow>();
    if (first) return first;

    const wrapped = await env.DB.prepare(
      `SELECT m.* ${baseWhere} AND m.random_key < ${randomKey}
       ORDER BY m.random_key ASC, m.id ASC LIMIT 1`
    ).bind(...ids).first<D1MemeRow>();
    return wrapped || undefined;
  };

  let row = await pickOne(excludeIds);
  if (!row && excludeIds.length) row = await pickOne([]);

  if (!row) return null;

  const meme = normalizeRow(env, row);
  return meme.url ? meme : null;
};

export const getDailyMeme = async (env: Env, options?: { nsfw?: boolean }): Promise<Meme | null> => {
  const now = new Date();
  const dayStamp = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dayKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;
  const revision = await deliveryRevision(env.DB);
  const cacheKey = dailyCacheKey(dayKey, options?.nsfw);

  return readThroughCorpusCache<Meme | null>(env, cacheKey, 3600, false, async () => {
    const { results } = await env.DB.prepare(
      `SELECT m.* FROM memes m
       INNER JOIN meme_curation_final f ON m.id = f.meme_id
       WHERE ${publicMemeEligibility(options?.nsfw, revision !== null)}
       ORDER BY m.uploaded_at DESC LIMIT 50`
    ).all<D1MemeRow>();

    if (results.length === 0) return null;

    const row = results[Math.floor(dayStamp / 86_400_000) % results.length];
    const meme = normalizeRow(env, row);
    return meme.url ? meme : null;
  }, revision);
};

export const randomMemeOrFallback = async (
  env: Env,
  options?: { nsfw?: boolean; excludeIds?: string[] }
) => {
  try {
    return (await getRandomMeme(env, options)) || randomFallbackMeme();
  } catch (error) {
    console.error("[randomMemeOrFallback] getRandomMeme failed", error);
    return randomFallbackMeme();
  }
};

export const dailyMemeOrFallback = async (env: Env, options?: { nsfw?: boolean }) => {
  try {
    return (await getDailyMeme(env, options)) || dailyFallbackMeme();
  } catch {
    return dailyFallbackMeme();
  }
};
