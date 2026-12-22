import type { PagesFunction } from "../../../../../functions/_shared/pages";
import { json, type Env } from "../../../../../functions/_shared/d1r2";
import { requireSuperadmin, noStore } from "../../_shared/liveAnalytics";
import { dashboardCache, dashboardRange } from "../../_shared/androidDashboard";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await requireSuperadmin(request, env);
    const range = dashboardRange(request);
    const cache = await dashboardCache(env, "content", range);
    if (cache.cached) return json(cache.cached, { headers: noStore() });
    const { results } = await env.DB.prepare(`
      SELECT
        COALESCE(category, 'Uncategorised') AS category,
        SUM(CASE WHEN event_name = 'meme_view' THEN 1 ELSE 0 END) AS views,
        SUM(CASE WHEN event_name = 'meme_like' THEN 1 ELSE 0 END) AS likes,
        SUM(CASE WHEN event_name = 'meme_share' THEN 1 ELSE 0 END) AS shares,
        SUM(CASE WHEN event_name = 'meme_save' THEN 1 ELSE 0 END) AS saves,
        COUNT(DISTINCT user_hash) AS users
      FROM android_analytics_events
      WHERE ${range.filter} AND category IS NOT NULL
      GROUP BY COALESCE(category, 'Uncategorised')
      ORDER BY views DESC, category ASC
      LIMIT 20
    `).bind(...range.args).all();

    const response = { success: true, generated_at: new Date().toISOString(), content: results || [] };
    await cache.save(response);
    return json(response, { headers: noStore() });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Android content analytics error:", error instanceof Error ? error.message : error);
    return json({ error: "Analytics content unavailable." }, { status: 500, headers: noStore() });
  }
};
