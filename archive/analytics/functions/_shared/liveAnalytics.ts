import { requireAuth } from "../../../../functions/_shared/catAuth";
import type { Env } from "../../../../functions/_shared/d1r2";

export const FUTURE_EVENT_TOLERANCE_MINUTES = 5;

export const LIVE_EVENT_NAMES = new Set([
  "app_open", "app_background", "session_start", "session_end", "meme_view",
  "meme_like", "meme_share", "meme_save", "meme_scroll", "category_click",
  "onboarding_complete", "profile_open", "subscription_click", "screen_view",
  "feed_refresh", "meme_reported", "ad_impression", "ad_reward_viewed",
  "retention_checkin"
]);

export const LIVE_PROPERTY_KEYS = new Set([
  "time_on_screen_ms", "scroll_depth_pct", "rewarded_offered", "rewarded_completed",
  "ad_format", "error_code", "source", "screen", "content_type"
]);

export const eventGroup = (eventName: string): string => {
  if (eventName.startsWith("meme_") || eventName === "category_click") return "interactions";
  if (eventName === "ad_impression" || eventName === "ad_reward_viewed") return "ads";
  if (eventName === "subscription_click") return "purchases";
  if (eventName === "app_open" || eventName === "app_background" || eventName.startsWith("session_")) return "system";
  return eventName === "screen_view" || eventName === "feed_refresh" ? "views" : "system";
};

export const requireSuperadmin = (request: Request, env: Env) =>
  requireAuth(request, env, "superadmin");

export const noStore = (headers: Record<string, string> = {}) => ({
  ...headers,
  "Cache-Control": "no-store"
});

export const isoMinutesAgo = (minutes: number): string =>
  new Date(Date.now() - minutes * 60_000).toISOString().slice(0, 16);

export const isoHoursAgo = (hours: number): string =>
  new Date(Date.now() - hours * 3_600_000).toISOString();

export function liveInsights(current: number, baseline: number, last: string | null, workerAt: string | null) {
  const items: Array<Record<string, string | number>> = [];
  if (current >= 50 && baseline >= 50) {
    const change = (current - baseline) / baseline;
    if (Math.abs(change) >= 0.3) items.push({ id: "hour-over-hour", severity: change < 0 ? "warn" : "info", title: "Hourly event volume changed", message: "Compare the Android release, consent funnel, and ingestion health.", metric: "events", value: current, baseline, window: "60m vs same hour yesterday", generated_at: new Date().toISOString() });
  }
  if (!last || Date.now() - Date.parse(last) > 600_000) items.push({ id: "ingestion-silence", severity: "critical", title: "Ingestion is silent", message: "Check the APK endpoint, consent state, token, queue, and network.", metric: "last_event_age_sec", value: last ? Math.floor((Date.now() - Date.parse(last)) / 1000) : -1, baseline: 600, window: "10m", generated_at: new Date().toISOString() });
  if (!workerAt || Date.now() - Date.parse(workerAt) > 2_700_000) items.push({ id: "worker-stale", severity: "critical", title: "Analytics Worker is stale", message: "Check the Worker deployment, cron trigger, D1 binding, and migration 021.", metric: "worker_age_sec", value: workerAt ? Math.floor((Date.now() - Date.parse(workerAt)) / 1000) : -1, baseline: 2700, window: "45m", generated_at: new Date().toISOString() });
  return items.slice(0, 8);
}
