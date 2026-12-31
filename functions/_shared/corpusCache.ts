import { cacheMode, guardedRead, revision } from "./cacheBudget";
import type { Env } from "./d1r2";

export const CORPUS_EPOCH_KV_KEY = "corpus:epoch:v1";
export const catalogCacheKey = (nsfw = false) => `public:catalog:${nsfw ? "nsfw" : "safe"}:v2`;
export const dailyCacheKey = (day: string, nsfw = false) => `public:daily:${day}:${nsfw ? "nsfw" : "safe"}:v2`;

const CURATION_EPOCH_KV_KEY = "curation:epoch:v1";
type Invalidation = { moderation?: boolean; privateOnly?: boolean };

// Scope coalescing to a single operation. Concurrent requests never share pending writes.
const batches = new WeakMap<Partial<Env>, { pending?: Invalidation }>();

export async function withCorpusInvalidationBatch<T, E extends Partial<Env>>(
  env: E,
  work: (scoped: E) => Promise<T>
): Promise<T> {
  if (!env.ANALYTICS_KV || batches.has(env)) return work(env);
  const scoped = { ...env };
  const batch: { pending?: Invalidation } = {};
  batches.set(scoped, batch);
  try {
    return await work(scoped);
  } finally {
    batches.delete(scoped);
    if (batch.pending) await invalidateCorpusCaches(env, batch.pending);
  }
}

// Public entries depend only on the delivery epoch. Internal entries must also
// reflect drafts and pending votes. A failed epoch read bypasses the cache.
export async function getCorpusCacheEpoch(env: Partial<Env>, privateCache = false): Promise<string | null> {
  if (!env.ANALYTICS_KV) return "0";
  const mode = await cacheMode(env.DB);
  if (mode === "bypass") return null;
  if (mode === "guarded") return revision(env.DB!, privateCache ? "curation" : "delivery");
  return legacyEpoch(env.ANALYTICS_KV, privateCache);
}

async function legacyEpoch(kv: KVNamespace, privateCache: boolean): Promise<string | null> {
  try {
    const delivery = (await kv.get(CORPUS_EPOCH_KV_KEY, "text")) || "0";
    if (!privateCache) return delivery;
    return delivery + "/" + ((await kv.get(CURATION_EPOCH_KV_KEY, "text")) || "0");
  } catch {
    return null;
  }
}

export async function invalidateCorpusCaches(env: Partial<Env>, options: Invalidation = {}): Promise<void> {
  if (!env?.ANALYTICS_KV) return;
  const batch = batches.get(env);
  // Safety changes always invalidate immediately, even inside an import.
  if (batch && !options.moderation) {
    if (!batch.pending || !options.privateOnly) batch.pending = options;
    return;
  }
  const mode = await cacheMode(env.DB);
  if (mode === "bypass") return;
  if (mode === "guarded") {
    // Triggers cover votes, eligibility and final decisions atomically. Also
    // invalidate explicitly for operations on auxiliary tables (e.g. batches).
    try {
      const scope = options.privateOnly && !options.moderation ? "curation" : "delivery";
      await env.DB!.prepare(
        "UPDATE cache_revisions SET token=NULL WHERE scope IN ('curation', ?) AND token IS NOT NULL"
      ).bind(scope).run();
    } catch {
      console.warn("cache_invalidation_failed");
    }
    return;
  }
  const key = options.privateOnly && !options.moderation ? CURATION_EPOCH_KV_KEY : CORPUS_EPOCH_KV_KEY;
  try {
    const nextEpoch = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await env.ANALYTICS_KV.put(key, nextEpoch);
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

// Coalesce concurrent cold reads per KV namespace + cache key + epoch inside the same isolate.
const inFlightReads = new WeakMap<KVNamespace, Map<string, Promise<unknown>>>();

/**
 * After 049 use D1 revisions and budgeted KV. Legacy behavior before 049:
 * 1. Captures `epochBefore` prior to running D1 queries.
 * 2. Returns cached data in `0` D1 reads when `!fresh` and cached epoch matches `epochBefore`.
 * 3. Coalesces concurrent cold reads for the same key/epoch inside the isolate (single-flight).
 * 4. After computing D1 results, verifies `epochAfter === epochBefore` before writing to KV so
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

  const mode = await cacheMode(env.DB);
  if (mode === "bypass") return loader();
  if (mode === "guarded") {
    return guardedRead(env, cacheKey, ttlSeconds, fresh, loader, deliveryRevision);
  }

  const privateCache = !cacheKey.startsWith("public:");
  const epochBefore = await legacyEpoch(kv, privateCache);
  if (epochBefore === null) return loader();
  if (!fresh) {
    try {
      const raw = await kv.get(cacheKey, "text");
      if (raw) {
        const parsed = JSON.parse(raw) as { epoch?: string; data?: T; revision?: number | null; freshUntil?: number };
        if (parsed && (parsed.freshUntil ?? Infinity) > Date.now() && parsed.epoch === epochBefore && (parsed.revision ?? null) === (deliveryRevision ?? null) && parsed.data !== undefined) {
          return parsed.data;
        }
      }
    } catch {
      // Cache read/parse errors fall through cleanly to D1 loader
    }
  }

  const executeAndPublish = async (): Promise<T> => {
    const data = await loader();
    if (data === null || data === undefined) {
      return data;
    }
    try {
      const epochAfter = await legacyEpoch(kv, privateCache);
      if (epochAfter === epochBefore) {
        await kv.put(cacheKey, JSON.stringify({ epoch: epochBefore, data, revision: deliveryRevision, freshUntil: Date.now() + ttlSeconds * 1000 }), {
          expirationTtl: Math.max(60, ttlSeconds),
        });
      }
    } catch {
      // Cache write errors are non-fatal
    }
    return data;
  };

  if (fresh) {
    return executeAndPublish();
  }

  let kvFlights = inFlightReads.get(kv);
  if (!kvFlights) {
    kvFlights = new Map();
    inFlightReads.set(kv, kvFlights);
  }
  const flightKey = `${cacheKey}|${epochBefore}|${deliveryRevision ?? ""}`;
  const existingFlight = kvFlights.get(flightKey) as Promise<T> | undefined;
  if (existingFlight) {
    return existingFlight;
  }

  const flight = executeAndPublish().finally(() => {
    kvFlights?.delete(flightKey);
  });
  kvFlights.set(flightKey, flight);
  return flight;
}

// Keep only numeric pagination totals locally. Search text and page contents
// never enter KV. A private vote or a delivery change invalidates all totals.
const totals = new WeakMap<D1Database, Map<string, { epoch: string; until: number; total: number }>>();

export async function cachedPageCount(env: Env, key: string, fresh: boolean, load: () => Promise<number>) {
  if (!env.ANALYTICS_KV || !key) return load();
  const epoch = await getCorpusCacheEpoch(env, true);
  if (epoch === null) return load();
  let entries = totals.get(env.DB);
  if (!entries) {
    entries = new Map();
    totals.set(env.DB, entries);
  }
  const row = entries.get(key);
  if (!fresh && row && row.epoch === epoch && row.until > Date.now()) return row.total;
  const total = await load();
  if (entries.size >= 64) entries.delete(entries.keys().next().value!);
  entries.set(key, { total, epoch, until: Date.now() + 30000 });
  return total;
}
