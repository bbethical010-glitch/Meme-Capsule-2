import { ANALYTICS_EPOCH_KEY, ANDROID_ANALYTICS_TTL, androidAnalyticsCacheKey } from "./analyticsCache";
import type { Env } from "../../../../functions/_shared/d1r2";

// The dashboard uses UTC calendar days. Older callers that omit days retain
// the full-history detail endpoints and the rolling overview window.
export function dashboardRange(request: Request, defaultDays?: number) {
  const params = new URL(request.url).searchParams;
  const days = params.has("days") || defaultDays
    ? Math.min(90, Math.max(1, Number.parseInt(params.get("days") || "30", 10) || 30))
    : undefined;
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const rolling = defaultDays && params.get("window") !== "calendar";
  const from = days
    ? new Date(now.getTime() - (rolling ? days : days - 1) * 86400000).toISOString().slice(0, rolling ? 24 : 10)
    : "";
  const until = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  return {
    days, from, today, until, params,
    key: days ? [today, days, rolling ? "rolling" : "utc"].join(":") : "all",
    filter: days ? "timestamp_utc >= ? AND timestamp_utc < ?" : "1",
    args: days ? [from, until] : [],
  };
}

// Call after requireSuperadmin. Capture the epoch before starting SQL so a
// refresh or a deletion cannot relabel an older result with the newer epoch.
export async function dashboardCache(env: Env, name: string, range: ReturnType<typeof dashboardRange>) {
  const key = androidAnalyticsCacheKey("v2:" + name, range.key);
  const kv = env.ANALYTICS_KV;
  const readEpoch = async () => kv ? (await kv.get(ANALYTICS_EPOCH_KEY, "text")) || "0" : null;
  const epoch = await readEpoch().catch(() => null);
  let cached: unknown = null;
  if (kv && epoch !== null && range.params.get("fresh") !== "1") {
    try {
      const raw = await kv.get(key, "text");
      const entry = raw && JSON.parse(raw);
      if (entry?.epoch === epoch && entry.until > Date.now()) cached = entry.data;
    } catch { /* Recompute on an unavailable or malformed entry. */ }
  }
  async function save(data: unknown) {
    if (!kv || epoch === null) return;
    try {
      if (epoch !== await readEpoch()) return;
      const until = Date.now() + ANDROID_ANALYTICS_TTL * 1000;
      await kv.put(key, JSON.stringify({ data, epoch, until }), { expirationTtl: ANDROID_ANALYTICS_TTL });
    } catch { /* KV is optional. Always return the computed result. */ }
  }
  return { cached, save };
}

export const funnelStages = [
  ["app_open", "App open"], ["meme_view", "Meme viewed"], ["meme_like", "Liked"],
  ["meme_share", "Shared"], ["meme_save", "Saved"]
] as const;

export function funnelFromCounts(counts: Record<string, number>) {
  const first = counts.app_open || 0;
  return funnelStages.map(([event, label]) => {
    const sessions = counts[event] || 0;
    return { event, label, sessions, conversion_rate: first ? sessions / first : 0 };
  });
}

export function insightsFromTotals(users: number, sessions: number, views: number, actions: number, last: string | null) {
  return [
    { title: "Engagement signal", value: ((views ? actions / views : 0) * 100).toFixed(1) + "%",
      note: "Likes, shares, and saves divided by Android meme views." },
    { title: "Audience health", value: users.toLocaleString() + " users",
      note: sessions.toLocaleString() + " consented sessions observed." },
    { title: "Data freshness", value: last || "Awaiting events", note: "Latest accepted Android event timestamp." }
  ];
}
