import { FUTURE_EVENT_TOLERANCE_MINUTES } from "../../../_shared/liveAnalytics";
import { bustAnalyticsCache } from "../../../_shared/analyticsCache";
import type { PagesFunction } from "../../../../../../functions/_shared/pages";
import type { Env } from "../../../../../../functions/_shared/d1r2";
import { json, noStore, requireSuperadmin } from "./_shared";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await requireSuperadmin(request, env);
    // Replace complete UTC event minutes atomically. Receipt time controls
    // clock-skew eligibility only. No concurrent upload can fall between steps.
    const now = Date.now();
    const start = new Date(now - 2 * 3600_000).toISOString().slice(0, 16);
    const end = new Date(now + 60_000).toISOString().slice(0, 16);
    const [, rebuilt] = await env.DB.batch([
      env.DB.prepare("DELETE FROM android_live_minute WHERE minute_utc >= ? AND minute_utc < ?")
        .bind(start, end),
      env.DB.prepare(`
        INSERT INTO android_live_minute (minute_utc, event_name, event_count)
        SELECT substr(timestamp_utc, 1, 16), event_name, COUNT(*)
        FROM android_analytics_events
        WHERE timestamp_utc >= ? AND timestamp_utc < ?
          AND julianday(timestamp_utc) <= julianday(received_at, ?)
        GROUP BY 1, 2
      `).bind(start, end, `+${FUTURE_EVENT_TOLERANCE_MINUTES} minutes`)
    ]);
    if (env.ANALYTICS_KV) await bustAnalyticsCache(env.ANALYTICS_KV);
    return json({ success: true, rebuilt_rows: rebuilt.meta.changes }, { headers: noStore() });
  } catch (error) {
    if (error instanceof Response) return error;
    return json({ error: "Live analytics rebuild failed." }, { status: 500, headers: noStore() });
  }
};
