import { json, type Env } from "../../../../../../functions/_shared/d1r2";
import { ANALYTICS_EPOCH_KEY } from "../../../_shared/analyticsCache";
import { noStore, requireSuperadmin } from "../../../_shared/liveAnalytics";

export { json, noStore, requireSuperadmin };

// Short-lived aggregate only. Avoid one KV write per viewer refresh and
// keep feed items, headers and in-flight requests out of isolate state.
const entries = new WeakMap<D1Database, { epoch: string; until: number; value: unknown }>();

export async function cachedLive<T>(env: Env, fresh: boolean, loader: () => Promise<T>): Promise<T> {
  const kv = env.ANALYTICS_KV;
  if (!kv) return loader();
  const epoch = await kv.get(ANALYTICS_EPOCH_KEY, "text").then(v => v || "0").catch(() => null);
  if (epoch === null) return loader();
  const entry = entries.get(env.DB);
  const now = Date.now();
  if (!fresh && entry && entry.epoch === epoch && entry.until > now) return entry.value as T;
  const value = await loader();
  if (entries.get(env.DB) === entry) {
    const midnight = (Math.floor(now / 86400000) + 1) * 86400000;
    entries.set(env.DB, { epoch, until: Math.min(now + 15000, midnight), value });
  }
  return value;
}
