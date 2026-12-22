/**
 * Analytics KV Cache Helpers
 *
 * Read/write/bust helpers for Cloudflare KV caching of analytics responses.
 * TTL constants match the spec requirements.
 */

// ────────────────────────────────────────────────────────────
// TTL Constants (in seconds)
// ────────────────────────────────────────────────────────────

/** Cache for /api/admin/analytics/overview */
export const OVERVIEW_TTL = 900; // 15 minutes

/** Cache for /api/admin/analytics/rankings (keyed by params) */
export const RANKINGS_TTL = 900; // 15 minutes

/** Cache for /api/admin/analytics/insights */
export const INSIGHTS_TTL = 1800; // 30 minutes

/** Cache for /api/admin/analytics/trends */
export const TRENDS_TTL = 900; // 15 minutes
// 5 minutes: these Android readers scan the raw events table, so a short TTL
// re-runs them about once a minute per open dashboard. Manual refresh still bypasses it.
export const ANDROID_ANALYTICS_TTL = 300;

// No TTL for /api/admin/analytics/meme/:memeId — always fresh

// ────────────────────────────────────────────────────────────
// Cache Key Builders
// ────────────────────────────────────────────────────────────

export const CACHE_PREFIX = "analytics:";
export const ANALYTICS_EPOCH_KEY = `${CACHE_PREFIX}epoch`;

export const overviewCacheKey = (): string =>
  `${CACHE_PREFIX}overview`;

export const rankingsCacheKey = (params: {
  sort_by: string;
  order: string;
  page: number;
  per_page: number;
  min_views: number;
}): string =>
  `${CACHE_PREFIX}rankings:${params.sort_by}:${params.order}:${params.page}:${params.per_page}:${params.min_views}`;

export const insightsCacheKey = (): string =>
  `${CACHE_PREFIX}insights`;

export const trendsCacheKey = (days: number): string =>
  `${CACHE_PREFIX}trends:${days}`;

export const androidAnalyticsCacheKey = (name: string, params = ""): string =>
  `${CACHE_PREFIX}android:${name}${params ? `:${params}` : ""}`;

// ────────────────────────────────────────────────────────────
// Cache Operations
// ────────────────────────────────────────────────────────────

/**
 * Read a cached value from KV. Returns null if not found or expired.
 */
export const getCached = async <T>(
  kv: KVNamespace,
  key: string
): Promise<T | null> => {
  try {
    const [raw, epochRaw] = await Promise.all([
      kv.get(key, "text"),
      kv.get(ANALYTICS_EPOCH_KEY, "text").catch(() => null),
    ]);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && "__analyticsEpoch" in parsed) {
      const envelope = parsed as { __analyticsEpoch: string; expires?: number; data: T };
      if (envelope.expires !== undefined && envelope.expires <= Date.now()) return null;
      if (envelope.__analyticsEpoch !== (epochRaw || "0")) return null;
      return envelope.data;
    }
    return parsed as T;
  } catch {
    return null;
  }
};

/**
 * Write a value to KV cache tagged with current invalidation epoch.
 */
export const setCache = async (
  kv: KVNamespace,
  key: string,
  data: unknown,
  ttlSeconds: number
): Promise<void> => {
  try {
    const epoch = (await kv.get(ANALYTICS_EPOCH_KEY, "text").catch(() => null)) || "0";
    await kv.put(key, JSON.stringify({ __analyticsEpoch: epoch, expires: Date.now() + ttlSeconds * 1000, data }), {
      expirationTtl: Math.max(60, ttlSeconds)
    });
  } catch {
    // Cache write failure is non-fatal — log and continue
    console.error(`Cache write failed for key: ${key}`);
  }
};

/**
 * Bust all analytics KV caches in O(1) with zero kv.list() or kv.delete() ops
 * by advancing the single analytics epoch token.
 */
export const bustAnalyticsCache = async (kv: KVNamespace): Promise<void> => {
  try {
    await kv.put(ANALYTICS_EPOCH_KEY, `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  } catch {
    // Non-fatal fallback: TTL expiration bounds cache lifetime cleanly
  }
};
