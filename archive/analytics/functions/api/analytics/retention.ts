import type { PagesFunction } from "../../../../../functions/_shared/pages";
import { json, type Env } from "../../../../../functions/_shared/d1r2";
import { requireSuperadmin, noStore } from "../../_shared/liveAnalytics";
import { dashboardCache, dashboardRange } from "../../_shared/androidDashboard";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await requireSuperadmin(request, env);
    const range = dashboardRange(request);
    // Every date filter is a suffix of the same timeline. Cache the newest
    // 30 cohorts once (the API's existing limit), then filter for each viewer.
    const cache = await dashboardCache(env, "retention", { ...range, key: range.today });
    const respond = (data: { cohorts: { cohort_date: string }[] }) =>
      json({ ...data, cohorts: data.cohorts.filter(row => row.cohort_date >= range.from) }, { headers: noStore() });
    if (cache.cached) return respond(cache.cached as { cohorts: { cohort_date: string }[] });
    // A user belongs to their first retained day, even if a later visit falls
    // inside the selected window. Return-on-or-after Dn only needs their last day.
    const { results } = await env.DB.prepare(`
      WITH visits AS (
        SELECT MIN(substr(timestamp_utc, 1, 10)) AS cohort_date,
               MAX(substr(timestamp_utc, 1, 10)) AS last_day
        FROM android_analytics_events
        GROUP BY user_hash
      )
      SELECT cohort_date, COUNT(*) AS cohort_users,
        SUM(last_day >= date(cohort_date, '+1 day')) AS d1_users,
        SUM(last_day >= date(cohort_date, '+7 days')) AS d7_users,
        SUM(last_day >= date(cohort_date, '+30 days')) AS d30_users
      FROM visits
      WHERE cohort_date < ?
      GROUP BY cohort_date
      ORDER BY cohort_date DESC
      LIMIT 30
    `).bind(range.until).all<{ cohort_date: string; cohort_users: number; d1_users: number; d7_users: number; d30_users: number }>();

    const response = {
      success: true,
      generated_at: new Date().toISOString(),
      cohorts: (results || []).map((cohort) => {
        const users = Number(cohort.cohort_users || 0);
        return {
          cohort_date: cohort.cohort_date,
          users,
          d1: users ? Number(cohort.d1_users || 0) / users : 0,
          d7: users ? Number(cohort.d7_users || 0) / users : 0,
          d30: users ? Number(cohort.d30_users || 0) / users : 0
        };
      })
    };
    await cache.save(response);
    return respond(response);
  } catch (error) {
    if (error instanceof Response) return error;
    console.error("Android retention error:", error instanceof Error ? error.message : error);
    return json({ error: "Analytics retention unavailable." }, { status: 500, headers: noStore() });
  }
};
