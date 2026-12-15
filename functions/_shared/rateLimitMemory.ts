/**
 * Bounded per-isolate sliding-window rate limiter.
 * Replaces per-request Cloudflare KV writes (`1,000` free writes/day limit)
 * while preventing unbounded isolate heap growth (`MAX_ENTRIES = 10,000`).
 */

type RateEntry = {
  count: number;
  resetAtMs: number;
};

const MAX_ENTRIES = 10_000;
const buckets = new Map<string, RateEntry>();

export function consumeMemoryRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  nowMs: number = Date.now()
): { allowed: boolean; retryAfterSeconds: number; count: number } {
  const existing = buckets.get(key);
  if (existing && existing.resetAtMs > nowMs) {
    if (existing.count >= limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000)),
        count: existing.count,
      };
    }
    existing.count += 1;
    // Refresh insertion order for lightweight LRU eviction
    buckets.delete(key);
    buckets.set(key, existing);
    return {
      allowed: true,
      retryAfterSeconds: 0,
      count: existing.count,
    };
  }

  // Sweep expired entries before evicting oldest active entries if full
  if (buckets.size >= MAX_ENTRIES) {
    for (const [entryKey, entry] of buckets.entries()) {
      if (entry.resetAtMs <= nowMs) {
        buckets.delete(entryKey);
      }
      if (buckets.size < MAX_ENTRIES) break;
    }
    while (buckets.size >= MAX_ENTRIES) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  buckets.set(key, {
    count: 1,
    resetAtMs: nowMs + windowSeconds * 1000,
  });

  return {
    allowed: true,
    retryAfterSeconds: 0,
    count: 1,
  };
}

export function resetMemoryRateLimitsForTest(): void {
  buckets.clear();
}
