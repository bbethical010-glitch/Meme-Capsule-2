import type { Env } from "./d1r2";

export const CORPUS_EPOCH_KV_KEY = "corpus:epoch:v1";
export const catalogCacheKey = (nsfw = false) => `public:catalog:${nsfw ? "nsfw" : "safe"}:v2`;
export const dailyCacheKey = (day: string, nsfw = false) => `public:daily:${day}:${nsfw ? "nsfw" : "safe"}:v2`;

/**
 * Reads the monotonic corpus mutation epoch from Workers KV.
 * Returns "0" cleanly when KV is unbound or not yet initialized.
 */
export async function getCorpusCacheEpoch(env: Partial<Env>): Promise<string> {
  if (!env?.ANALYTICS_KV) return "0";
  try {
    return (await env.ANALYTICS_KV.get(CORPUS_EPOCH_KV_KEY, "text")) || "0";
  } catch {
    return "0";
  }
}

/**
 * Advances the corpus invalidation epoch in O(1) (`1` KV write total) across
 * Admin Summary, SuperAdmin Summary, Curation Stats, Batches Queue, and Catalog caches.
 */
export async function invalidateCorpusCaches(env: Partial<Env>, options?: { moderation: boolean }): Promise<void> {
  if (!env?.ANALYTICS_KV) return;
  try {
    const nextEpoch = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await env.ANALYTICS_KV.put(CORPUS_EPOCH_KV_KEY, nextEpoch);
  } catch {
    // A burst of moderation actions can exceed the KV write rate on the epoch key.
    // Evict public entries directly if the epoch write fails. Avoid extra writes on normal ticks.
    if (options?.moderation) {
      const day = new Date().toISOString().slice(0, 10);
      const keys = [catalogCacheKey(), catalogCacheKey(true), dailyCacheKey(day), dailyCacheKey(day, true)];
      const kv = env.ANALYTICS_KV;
      await Promise.allSettled(keys.map(async key => kv.delete(key)));
    }
  }
}

/**
 * Race-safe KV read-through cache helper:
 * 1. Captures `epochBefore` prior to running D1 queries.
 * 2. Returns cached data in `0` D1 reads when `!fresh` and cached epoch matches `epochBefore`.
 * 3. After computing D1 results, verifies `epochAfter === epochBefore` before writing to KV so
 *    an in-flight read during a concurrent vote/transition can NEVER poison the cache with stale data.
 */
export async function readThroughCorpusCache<T>(
  env: Partial<Env>,
  cacheKey: string,
  ttlSeconds: number,
  fresh: boolean,
  loader: () => Promise<T>,
  deliveryRevision?: number | null
): Promise<T> {
  const kv = env?.ANALYTICS_KV;
  if (!kv) {
    return loader();
  }

  const epochBefore = await getCorpusCacheEpoch(env);
  if (!fresh) {
    try {
      const raw = await kv.get(cacheKey, "text");
      if (raw) {
        const parsed = JSON.parse(raw) as { epoch?: string; data?: T; revision?: number | null };
        if (parsed && parsed.epoch === epochBefore && (parsed.revision ?? null) === (deliveryRevision ?? null) && parsed.data !== undefined) {
          return parsed.data;
        }
      }
    } catch {
      // Cache read/parse errors fall through cleanly to D1 loader
    }
  }

  const data = await loader();
  if (data === null || data === undefined) {
    return data;
  }
  try {
    const epochAfter = await getCorpusCacheEpoch(env);
    if (epochAfter === epochBefore) {
      await kv.put(cacheKey, JSON.stringify({ epoch: epochBefore, data, revision: deliveryRevision }), {
        expirationTtl: Math.max(15, ttlSeconds),
      });
    }
  } catch {
    // Cache write errors are non-fatal
  }

  return data;
}
