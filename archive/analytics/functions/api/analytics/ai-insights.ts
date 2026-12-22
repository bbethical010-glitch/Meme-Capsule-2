import type { PagesFunction } from "../../../../../functions/_shared/pages";
import { json, type Env } from "../../../../../functions/_shared/d1r2";
import { requireSuperadmin, noStore } from "../../_shared/liveAnalytics";
import { dashboardCache, dashboardRange, insightsFromTotals } from "../../_shared/androidDashboard";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await requireSuperadmin(request, env);
    const range = dashboardRange(request);
    const cache = await dashboardCache(env, "ai-insights", range);
    if (cache.cached) return json(cache.cached, { headers: noStore() });
    const row = await env.DB.prepare(`
      SELECT
        COUNT(DISTINCT user_hash) AS users,
        COUNT(DISTINCT session_id) AS sessions,
        SUM(CASE WHEN event_name = 'meme_view' THEN 1 ELSE 0 END) AS views,
        SUM(CASE WHEN event_name IN ('meme_like', 'meme_share', 'meme_save') THEN 1 ELSE 0 END) AS actions,
        MAX(timestamp_utc) AS last_event_at
      FROM android_analytics_events WHERE ${range.filter}
    `).bind(...range.args).first<Record<string, number | string | null>>();
    const views = Number(row?.views || 0);
    const actions = Number(row?.actions || 0);
    const response = {
      success: true,
      generated_at: new Date().toISOString(),
      generated_by: "deterministic-analytics",
      insights: insightsFromTotals(Number(row?.users || 0), Number(row?.sessions || 0), views, actions,
        row?.last_event_at ? String(row.last_event_at) : null)
    };
    await cache.save(response);
    return json(response, { headers: noStore() });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Android analytics insights error:", error instanceof Error ? error.message : error);
    return json({ error: "Analytics insights unavailable." }, { status: 500, headers: noStore() });
  }
};
