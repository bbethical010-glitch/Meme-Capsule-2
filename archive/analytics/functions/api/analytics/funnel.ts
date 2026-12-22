import type { PagesFunction } from "../../../../../functions/_shared/pages";
import { json, type Env } from "../../../../../functions/_shared/d1r2";
import { requireSuperadmin, noStore } from "../../_shared/liveAnalytics";
import { dashboardCache, dashboardRange, funnelFromCounts } from "../../_shared/androidDashboard";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await requireSuperadmin(request, env);
    const range = dashboardRange(request);
    const cache = await dashboardCache(env, "funnel", range);
    if (cache.cached) return json(cache.cached, { headers: noStore() });
    const { results } = await env.DB.prepare(`
      SELECT event_name, COUNT(DISTINCT session_id) AS sessions
      FROM android_analytics_events
      WHERE ${range.filter} AND +event_name IN ('app_open', 'meme_view', 'meme_like', 'meme_share', 'meme_save')
      GROUP BY event_name
    `).bind(...range.args).all<{ event_name: string; sessions: number }>();
    const counts = Object.fromEntries(results.map(row => [row.event_name, Number(row.sessions)]));
    const response = { success: true, generated_at: new Date().toISOString(), funnel: funnelFromCounts(counts) };
    await cache.save(response);
    return json(response, { headers: noStore() });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Android funnel error:", error instanceof Error ? error.message : error);
    return json({ error: "Analytics funnel unavailable." }, { status: 500, headers: noStore() });
  }
};
