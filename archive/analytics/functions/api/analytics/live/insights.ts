import { liveInsights } from "../../../_shared/liveAnalytics";
import type { PagesFunction } from "../../../../../../functions/_shared/pages";
import type { Env } from "../../../../../../functions/_shared/d1r2";
import { json, noStore, requireSuperadmin } from "./_shared";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await requireSuperadmin(request, env);
    const [recent, previous, latest, worker] = await Promise.all([
      env.DB.prepare("SELECT SUM(event_count) AS count FROM android_live_minute WHERE minute_utc BETWEEN strftime('%Y-%m-%dT%H:%M', 'now', '-59 minutes') AND strftime('%Y-%m-%dT%H:%M', 'now')").first<{ count: number }>(),
      env.DB.prepare("SELECT SUM(event_count) AS count FROM android_live_hourly WHERE hour_utc >= strftime('%Y-%m-%dT%H:00', 'now', '-25 hours') AND hour_utc < strftime('%Y-%m-%dT%H:00', 'now', '-24 hours')").first<{ count: number }>(),
      env.DB.prepare("SELECT MAX(received_at) AS value FROM android_analytics_events").first<{ value: string | null }>(),
      env.DB.prepare("SELECT last_ok_at FROM android_pipeline_health WHERE component = 'worker'").first<{ last_ok_at: string | null }>()
    ]);
    const current = Number(recent?.count || 0);
    const baseline = Number(previous?.count || 0);
    return json({ insights: liveInsights(current, baseline, latest?.value ?? null, worker?.last_ok_at ?? null) }, { headers: noStore() });
  } catch (error) {
    if (error instanceof Response) return error;
    return json({ error: "Live insights unavailable." }, { status: 500, headers: noStore() });
  }
};
