import { liveInsights } from "../../../_shared/liveAnalytics";
import type { PagesFunction } from "../../../../../../functions/_shared/pages";
import type { Env } from "../../../../../../functions/_shared/d1r2";
import { cachedLive, json, noStore, requireSuperadmin } from "./_shared";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    await requireSuperadmin(request, env);
    const url = new URL(request.url);
    const fresh = url.searchParams.get("fresh") === "1";
    const response = await cachedLive(env, fresh, async () => {
      const now = new Date().toISOString();
      // Probe the timestamp index for canonical ISO values and the legacy
      // space-separated portion of the cutoff day. Compare milliseconds exactly.
      const presence = (columns: string, minutes: number, group = "") => {
        const cutoff = new Date(Date.parse(now) - minutes * 60000).toISOString();
        const seconds = cutoff.slice(0, 19);
        return env.DB.prepare(`
          SELECT ${columns} FROM android_live_presence
          WHERE (last_seen_at >= ? OR (last_seen_at >= ? AND last_seen_at < ?))
            AND julianday(last_seen_at) BETWEEN julianday(?) AND julianday(?)
          ${group}
        `).bind(seconds, seconds.replace("T", " "), cutoff.slice(0, 10) + "T", cutoff, now);
      };
      const minute = (ago: number) => new Date(Date.parse(now) - ago * 60000).toISOString().slice(0, 16);
      const [windows, minutes, versions, today, worker, latest, previous] = await Promise.all([
        presence("COUNT(*) AS count", 30).first<{ count: number }>(),
        env.DB.prepare(`
          SELECT minute_utc, event_name, event_count FROM android_live_minute
          WHERE minute_utc BETWEEN ? AND ? ORDER BY minute_utc
        `).bind(minute(59), minute(0)).all<{ minute_utc: string; event_name: string; event_count: number }>(),
        presence("app_version, COUNT(*) AS users", 5, "GROUP BY app_version ORDER BY users DESC")
          .all<{ app_version: string; users: number }>(),
        env.DB.prepare(`
          SELECT (SELECT COALESCE(SUM(event_count), 0) FROM android_live_minute
                    WHERE minute_utc BETWEEN ? AND ?) AS events,
                 (SELECT COUNT(*) FROM android_live_presence
                    WHERE last_seen_at BETWEEN ? AND ? AND julianday(last_seen_at) <= julianday(?)) AS active_users
        `).bind(now.slice(0, 10), minute(0), now.slice(0, 10), now, now).first<{ events: number; active_users: number }>(),
        env.DB.prepare("SELECT last_ok_at FROM android_pipeline_health WHERE component = 'worker'").first<{ last_ok_at: string | null }>(),
        env.DB.prepare("SELECT MAX(received_at) AS value FROM android_analytics_events").first<{ value: string | null }>(),
        env.DB.prepare(`SELECT SUM(event_count) AS count FROM android_live_hourly
          WHERE hour_utc = strftime('%Y-%m-%dT%H:00', 'now', '-25 hours')`).first<{ count: number }>()
      ]);
      const byMinute = new Map<string, number>();
      const byEvent = new Map<string, number>();
      let recent = 0, prior = 0, total = 0;
      const start = minute(4), previousStart = minute(9);
      for (const { minute_utc: time, event_name: name, event_count: count } of minutes.results) {
        byMinute.set(time, (byMinute.get(time) || 0) + count);
        byEvent.set(name, (byEvent.get(name) || 0) + count);
        total += count;
        if (time >= start) recent += count;
        else if (time >= previousStart) prior += count;
      }
      const lastEventAt = latest?.value || null;
      const age = lastEventAt ? Math.max(0, Math.floor((Date.now() - Date.parse(lastEventAt)) / 1000)) : null;
      return {
        server_time: now,
        active_now: versions.results.reduce((n, v) => n + v.users, 0),
        active_30m: Number(windows?.count || 0),
        events_5m: recent,
        events_prev_5m: prior,
        insights: liveInsights(total, previous?.count || 0, lastEventAt, worker?.last_ok_at ?? null),
        last_event_at: lastEventAt,
        per_minute: Array.from(byMinute, ([minute, count]) => ({ minute, count })),
        by_event_last_hour: Array.from(byEvent, ([event_name, count]) => ({ event_name, count })).sort((a, b) => b.count - a.count),
        active_versions: versions.results || [],
        today: { events: Number(today?.events || 0), active_users: Number(today?.active_users || 0) },
        pipeline: { status: age === null ? "stale" : age > 600 ? "stale" : "live", last_worker_ok_at: worker?.last_ok_at || null, last_event_age_sec: age },
        next_poll_ms: 10_000
      };
    });
    return json(response, { headers: noStore() });
  } catch (error) {
    if (error instanceof Response) return error;
    return json({ error: "Live analytics summary unavailable." }, { status: 500, headers: noStore() });
  }
};
