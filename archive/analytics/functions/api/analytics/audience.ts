import type { PagesFunction } from "../../../../../functions/_shared/pages";
import { json, type Env } from "../../../../../functions/_shared/d1r2";
import { requireSuperadmin, noStore } from "../../_shared/liveAnalytics";
import { dashboardCache, dashboardRange } from "../../_shared/androidDashboard";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await requireSuperadmin(request, env);
    const range = dashboardRange(request);
    const cache = await dashboardCache(env, "audience", range);
    if (cache.cached) return json(cache.cached, { headers: noStore() });
    const [platforms, versions] = await Promise.all([
      env.DB.prepare(`
        SELECT platform, COUNT(DISTINCT user_hash) AS users, COUNT(*) AS events
        FROM android_analytics_events WHERE ${range.filter}
        GROUP BY platform
        ORDER BY users DESC
      `).bind(...range.args).all(),
      env.DB.prepare(`
        SELECT app_version, COUNT(DISTINCT user_hash) AS users, COUNT(*) AS events
        FROM android_analytics_events WHERE ${range.filter}
        GROUP BY app_version
        ORDER BY users DESC, app_version ASC
        LIMIT 10
      `).bind(...range.args).all()
    ]);

    const response = {
      success: true,
      generated_at: new Date().toISOString(),
      platforms: platforms.results || [],
      app_versions: versions.results || []
    };
    await cache.save(response);
    return json(response, { headers: noStore() });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Android audience analytics error:", error instanceof Error ? error.message : error);
    return json({ error: "Analytics audience unavailable." }, { status: 500, headers: noStore() });
  }
};
