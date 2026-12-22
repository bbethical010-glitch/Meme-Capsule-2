import type { PagesFunction } from "../../../../../functions/_shared/pages";
import { json, type Env } from "../../../../../functions/_shared/d1r2";
import { requireSuperadmin, noStore } from "../../_shared/liveAnalytics";
import { dashboardCache, dashboardRange } from "../../_shared/androidDashboard";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await requireSuperadmin(request, env);
    const range = dashboardRange(request, 30);
    const days = range.days!;
    const chart = range.params.get("chart") === "views";
    const cache = await dashboardCache(env, chart ? "trends:views" : "trends", range);
    if (cache.cached) return json(cache.cached, { headers: noStore() });

    // The chart only needs additive views. Keep legacy callers on the
    // precomputed group totals. Exact daily distinct users require raw events
    // and are only queried for explicit full calendar reports.
    const calendar = range.params.get("window") === "calendar";
    const start = range.from.slice(0, 10);
    const { results } = chart
      ? await env.DB.prepare(`
          SELECT summary_date AS date, SUM(views) AS views, 'summary' AS source
          FROM android_analytics_daily_summary
          WHERE summary_date >= ? AND summary_date < ? GROUP BY summary_date
          UNION ALL
          SELECT ? AS date, COALESCE(SUM(CASE WHEN event_name = 'meme_view' THEN event_count ELSE 0 END), 0) AS views,
                 'live' AS source
          FROM android_live_minute WHERE minute_utc >= ? AND minute_utc < ?
          ORDER BY date ASC
        `).bind(start, range.today, range.today, range.today, range.until).all()
      : !calendar ? await env.DB.prepare(`
          SELECT summary_date AS date, SUM(events) AS events, SUM(users) AS active_users,
                 SUM(views) AS views, SUM(likes) AS likes, SUM(shares) AS shares,
                 SUM(saves) AS saves, 'summary' AS source
          FROM android_analytics_daily_summary
          WHERE summary_date >= ? AND summary_date < ? GROUP BY summary_date
          UNION ALL
          SELECT ? AS date, SUM(event_count) AS events,
                 (SELECT COUNT(*) FROM android_live_presence
                  WHERE last_seen_at >= datetime('now', '-24 hours')
                    AND julianday(last_seen_at) >= julianday('now', '-24 hours')) AS active_users,
                 SUM(CASE WHEN event_name = 'meme_view' THEN event_count ELSE 0 END) AS views,
                 SUM(CASE WHEN event_name = 'meme_like' THEN event_count ELSE 0 END) AS likes,
                 SUM(CASE WHEN event_name = 'meme_share' THEN event_count ELSE 0 END) AS shares,
                 SUM(CASE WHEN event_name = 'meme_save' THEN event_count ELSE 0 END) AS saves,
                 'live' AS source
          FROM android_live_minute WHERE minute_utc >= ? AND minute_utc < ?
          ORDER BY date ASC
        `).bind(start, range.today, range.today, range.today, range.until).all()
      : await env.DB.prepare(`
          SELECT substr(timestamp_utc, 1, 10) AS date, COUNT(*) AS events,
                 COUNT(DISTINCT user_hash) AS active_users,
                 SUM(event_name = 'meme_view') AS views, SUM(event_name = 'meme_like') AS likes,
                 SUM(event_name = 'meme_share') AS shares, SUM(event_name = 'meme_save') AS saves,
                 CASE WHEN substr(timestamp_utc, 1, 10) = ? THEN 'live' ELSE 'summary' END AS source
          FROM android_analytics_events WHERE timestamp_utc >= ? AND timestamp_utc < ?
          GROUP BY substr(timestamp_utc, 1, 10) ORDER BY date ASC
        `).bind(range.today, start, range.until).all();

    const trends = results || [];
    const response = {
      success: true,
      generated_at: new Date().toISOString(),
      days,
      live: true,
      freshness: {
        last_event_at: trends.length ? trends[trends.length - 1].date : null,
        timezone: "UTC",
        is_empty: trends.length === 0
      },
      trends
    };
    await cache.save(response);
    return json(response, { headers: noStore() });
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Android analytics trends error:", error instanceof Error ? error.message : error);
    return json({ error: "Analytics trends unavailable." }, { status: 500, headers: noStore() });
  }
};
