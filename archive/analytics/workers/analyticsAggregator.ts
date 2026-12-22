/**
 * Analytics Aggregation Worker
 *
 * Scheduled cron worker that runs every 30 minutes.
 * Reads raw events from meme_events, computes all metrics using
 * analyticsFormulas.ts, writes results to meme_analytics and
 * meme_daily_stats, and updates app_global_stats.
 *
 * Scale strategy:
 *   - Single SQL aggregation query grouped by meme_id
 *   - Publish 100 memes per statement in one atomic D1 batch
 *   - 25-second timeout protection
 *   - Seeds initial values from legacy columns on first run
 *   - Busts KV cache on completion
 *
 * Cron: every 30 minutes, configured in the worker's wrangler configuration
 */

import {
  computeAllMetrics,
  assignRanks,
  type RawMemeAggregation,
  type RankedMeme
} from "../functions/_shared/analyticsFormulas";
import { rankingStatements, statStatement } from "../functions/_shared/analyticsWrites";
import { bustAnalyticsCache } from "../functions/_shared/analyticsCache";

// ────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────

interface Env {
  DB: D1Database;
  ANALYTICS_KV: KVNamespace;
  ANALYTICS_RAW_RETENTION_DAYS?: string;
  ANALYTICS_WORKER_TOKEN?: string;
}

const DEFAULT_ANDROID_ANALYTICS_RETENTION_DAYS = 90;
const MAX_ANDROID_ANALYTICS_RETENTION_DAYS = 365;
const RETENTION_DELETE_BATCH_SIZE = 10_000;

const getRetentionDays = (env: Env): number => {
  const configured = Number.parseInt(env.ANALYTICS_RAW_RETENTION_DAYS || "", 10);
  if (!Number.isFinite(configured)) return DEFAULT_ANDROID_ANALYTICS_RETENTION_DAYS;
  return Math.min(Math.max(configured, 1), MAX_ANDROID_ANALYTICS_RETENTION_DAYS);
};

const purgeExpiredAndroidEvents = async (env: Env): Promise<number> => {
  const retentionDays = getRetentionDays(env);
  const result = await env.DB.prepare(`
    DELETE FROM android_analytics_events
    WHERE id IN (
      SELECT id
      FROM android_analytics_events
      WHERE timestamp_utc < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)
        -- Older imports may use a space instead of T. Check the actual instant
        -- as well, without losing the indexed upper bound for canonical rows.
        AND julianday(timestamp_utc) < julianday('now', ?)
      ORDER BY timestamp_utc, id
      LIMIT ?
    )
  `).bind(`-${retentionDays} days`, `-${retentionDays} days`, RETENTION_DELETE_BATCH_SIZE).run();

  return result.meta?.changes || 0;
};

const refreshAndroidDailySummary = async (env: Env): Promise<number> => {
  const now = new Date().toISOString();
  // Publish both changes in one transaction. A late receipt must refresh the
  // entire event day, not replace its totals with just the late arrivals.
  const results = await env.DB.batch([
    env.DB.prepare(`
      WITH days(day) AS (
        SELECT date(?, '-1 day') UNION SELECT date(?)
        UNION SELECT substr(timestamp_utc, 1, 10) FROM android_analytics_events
        WHERE received_at >= date(?, '-1 day')
          AND (timestamp_utc < date(?, '-1 day') OR timestamp_utc >= date(?, '+1 day'))
      )
      INSERT INTO android_analytics_daily_summary (
        summary_date, platform, event_name, category, app_version,
        events, users, sessions, views, likes, shares, saves, updated_at
      )
      SELECT day, platform, event_name, COALESCE(category, ''), COALESCE(app_version, ''),
        COUNT(*), COUNT(DISTINCT user_hash), COUNT(DISTINCT session_id),
        SUM(event_name = 'meme_view'), SUM(event_name = 'meme_like'),
        SUM(event_name = 'meme_share'), SUM(event_name = 'meme_save'), ?
      FROM days CROSS JOIN android_analytics_events
      WHERE timestamp_utc >= day AND timestamp_utc < date(day, '+1 day')
      GROUP BY day, platform, event_name, COALESCE(category, ''), COALESCE(app_version, '')
      ON CONFLICT(summary_date, platform, event_name, category, app_version) DO UPDATE SET
        events = excluded.events, users = excluded.users, sessions = excluded.sessions,
        views = excluded.views, likes = excluded.likes, shares = excluded.shares,
        saves = excluded.saves, updated_at = excluded.updated_at
      WHERE (events, users, sessions, views, likes, shares, saves) IS NOT
        (excluded.events, excluded.users, excluded.sessions, excluded.views,
         excluded.likes, excluded.shares, excluded.saves)
    `).bind(now, now, now, now, now, now),
    // A privacy deletion can remove the last event for a group. Only reconcile
    // the rolling window, preserving archived summaries after raw expiry.
    env.DB.prepare(`
      DELETE FROM android_analytics_daily_summary
      WHERE summary_date IN (date(?), date(?, '-1 day'))
        AND (summary_date, platform, event_name, category, app_version) NOT IN (
          SELECT substr(timestamp_utc, 1, 10), platform, event_name,
                 COALESCE(category, ''), COALESCE(app_version, '')
          FROM android_analytics_events
          WHERE timestamp_utc >= date(?, '-1 day') AND timestamp_utc < date(?, '+1 day')
        )
    `).bind(now, now, now, now)
  ]);
  return results.reduce((count, result) => count + result.meta.changes, 0);
};

const refreshLiveHourly = async (env: Env): Promise<number> => {
  // Once minute pruning reaches the middle of an hour, never overwrite that
  // completed hour with a partial total.
  const result = await env.DB.prepare(`
    INSERT INTO android_live_hourly (hour_utc, event_name, event_count)
    SELECT substr(minute_utc, 1, 13) || ':00' AS hour_utc, event_name, SUM(event_count)
    FROM android_live_minute
    WHERE minute_utc >= strftime('%Y-%m-%dT%H:00', 'now', '-48 hours', '+59 minutes')
      AND minute_utc < strftime('%Y-%m-%dT%H:00', 'now')
    GROUP BY hour_utc, event_name
    ON CONFLICT(hour_utc, event_name) DO UPDATE SET event_count = excluded.event_count
    WHERE android_live_hourly.event_count IS NOT excluded.event_count
  `).run();
  return result.meta.changes;
};

const purgeLiveTables = async (env: Env): Promise<number> => {
  const results = await Promise.all([
    env.DB.prepare("DELETE FROM android_live_minute WHERE minute_utc < strftime('%Y-%m-%dT%H:%M', 'now', '-48 hours')").run(),
    env.DB.prepare("DELETE FROM android_live_hourly WHERE hour_utc < strftime('%Y-%m-%dT%H:00', 'now', '-35 days')").run(),
    env.DB.prepare("DELETE FROM android_live_presence WHERE last_seen_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-48 hours') AND julianday(last_seen_at) < julianday('now', '-48 hours')").run()
  ]);
  return results.reduce((sum, result) => sum + (result.meta?.changes || 0), 0);
};

interface AggRow {
  meme_id: string;
  total_events: number;
  views: number;
  likes: number;
  unlikes: number;
  shares: number;
  downloads: number;
  skips: number;
  long_views: number;
  re_fetches: number;
  avg_time_ms: number | null;
  max_time_ms: number;
  unique_viewers: number;
  first_seen: number | null;
  last_seen: number | null;
}

// ────────────────────────────────────────────────────────────
// Constants
// ────────────────────────────────────────────────────────────

const TIMEOUT_MS = 25000; // 25 seconds safety margin

// D1 read budget: the legacy meme_events aggregation below scans the whole
// meme_events table four times. Only redo it when new events have arrived
// (MAX(id) moved) or the last full pass is older than this, so time-decayed
// trending scores still refresh a few times a day.
const LEGACY_FULL_REFRESH_MS = 6 * 60 * 60 * 1000;
const LEGACY_MAX_ID_KEY = "meme_events_max_id";

const checkLegacyAggregationDue = async (env: Env): Promise<{ due: boolean; maxId: number }> => {
  const [maxRow, statRows] = await Promise.all([
    env.DB.prepare("SELECT MAX(id) AS max_id FROM meme_events").first<{ max_id: number | null }>(),
    env.DB.prepare(
      "SELECT stat_key, stat_value FROM app_global_stats WHERE stat_key IN ('last_aggregation_run', ?)"
    ).bind(LEGACY_MAX_ID_KEY).all<{ stat_key: string; stat_value: number }>()
  ]);
  const maxId = Number(maxRow?.max_id || 0);
  const stats = new Map((statRows.results || []).map((row) => [row.stat_key, Number(row.stat_value)]));
  const lastRun = stats.get("last_aggregation_run") || 0;
  const lastMaxId = stats.has(LEGACY_MAX_ID_KEY) ? stats.get(LEGACY_MAX_ID_KEY) : -1;
  const due = maxId !== lastMaxId || Date.now() - lastRun >= LEGACY_FULL_REFRESH_MS;
  return { due, maxId };
};

// ────────────────────────────────────────────────────────────
// Aggregation SQL
// ────────────────────────────────────────────────────────────

const AGGREGATION_SQL = `
SELECT
  meme_id,
  COUNT(*) as total_events,
  SUM(CASE WHEN event_type = 'view' THEN 1 ELSE 0 END) as views,
  SUM(CASE WHEN event_type = 'like' THEN 1 ELSE 0 END) as likes,
  SUM(CASE WHEN event_type = 'unlike' THEN 1 ELSE 0 END) as unlikes,
  SUM(CASE WHEN event_type = 'share' THEN 1 ELSE 0 END) as shares,
  SUM(CASE WHEN event_type = 'download' THEN 1 ELSE 0 END) as downloads,
  SUM(CASE WHEN event_type = 'skip' THEN 1 ELSE 0 END) as skips,
  SUM(CASE WHEN event_type = 'long_view' THEN 1 ELSE 0 END) as long_views,
  SUM(CASE WHEN event_type = 're_fetch' THEN 1 ELSE 0 END) as re_fetches,
  AVG(CASE WHEN event_type = 'view' THEN time_on_meme_ms ELSE NULL END) as avg_time_ms,
  MAX(CASE WHEN event_type = 'view' THEN time_on_meme_ms ELSE 0 END) as max_time_ms,
  COUNT(DISTINCT device_id) as unique_viewers,
  MIN(timestamp) as first_seen,
  MAX(timestamp) as last_seen
FROM meme_events
GROUP BY meme_id
ORDER BY meme_id
`;

const DAILY_STATS_SQL = `
SELECT
  meme_id,
  strftime('%Y-%m-%d', timestamp / 1000, 'unixepoch') as date,
  SUM(CASE WHEN event_type = 'view' THEN 1 ELSE 0 END) as views,
  SUM(CASE WHEN event_type = 'like' THEN 1 ELSE 0 END) as likes,
  SUM(CASE WHEN event_type = 'share' THEN 1 ELSE 0 END) as shares,
  SUM(CASE WHEN event_type = 'download' THEN 1 ELSE 0 END) as downloads,
  SUM(CASE WHEN event_type = 'skip' THEN 1 ELSE 0 END) as skips,
  SUM(CASE WHEN event_type = 'long_view' THEN 1 ELSE 0 END) as long_views
FROM meme_events
GROUP BY meme_id, date
`;

// ────────────────────────────────────────────────────────────
// Core aggregation logic
// ────────────────────────────────────────────────────────────

const recordLegacyAggregationMarker = async (env: Env, maxId: number): Promise<void> => {
  const now = Date.now();
  await env.DB.batch([
    statStatement(env.DB, "last_aggregation_run", now, now),
    statStatement(env.DB, LEGACY_MAX_ID_KEY, maxId, now)
  ]);
};

const runAggregation = async (
  env: Env,
  options: { force?: boolean } = {}
): Promise<{ processed: number; seeded: number; androidSummaryRows: number; legacySkipped?: boolean }> => {
  const startTime = Date.now();

  // 0. Skip the full meme_events re-scan when nothing changed (see LEGACY_FULL_REFRESH_MS).
  const legacy = await checkLegacyAggregationDue(env);
  if (!options.force && !legacy.due) {
    const androidSummaryRows = await refreshAndroidDailySummary(env);
    if (env.ANALYTICS_KV && androidSummaryRows > 0) await bustAnalyticsCache(env.ANALYTICS_KV);
    return { processed: 0, seeded: 0, androidSummaryRows, legacySkipped: true };
  }

  // 1. Fetch raw aggregations from meme_events
  const { results: rawRows } = await env.DB.prepare(AGGREGATION_SQL).all<AggRow>();

  if (!rawRows || rawRows.length === 0) {
    // No events yet — seed from legacy columns if any memes exist
    const androidSummaryRows = await refreshAndroidDailySummary(env);
    const seeded = await seedFromLegacy(env);
    await recordLegacyAggregationMarker(env, legacy.maxId);
    if (env.ANALYTICS_KV && (androidSummaryRows > 0 || seeded > 0)) {
      await bustAnalyticsCache(env.ANALYTICS_KV);
    }
    return { processed: 0, seeded, androidSummaryRows };
  }

  // 2. Convert to RawMemeAggregation and compute metrics
  const rawAggregations: RawMemeAggregation[] = rawRows.map((row) => ({
    meme_id: row.meme_id,
    views: row.views ?? 0,
    likes: row.likes ?? 0,
    unlikes: row.unlikes ?? 0,
    shares: row.shares ?? 0,
    downloads: row.downloads ?? 0,
    skips: row.skips ?? 0,
    long_views: row.long_views ?? 0,
    re_fetches: row.re_fetches ?? 0,
    avg_time_ms: row.avg_time_ms,
    max_time_ms: row.max_time_ms ?? 0,
    unique_viewers: row.unique_viewers ?? 0,
    first_seen: row.first_seen,
    last_seen: row.last_seen
  }));

  const computedMemes = rawAggregations.map((raw) => ({
    meme_id: raw.meme_id,
    ...computeAllMetrics(raw)
  }));

  // 3. Assign ranks across all memes
  const rankedMemes = assignRanks(computedMemes);

  const processed = rankedMemes.length;
  if (Date.now() - startTime > TIMEOUT_MS) throw new Error("Analytics timeout before publication");
  await updateDailyStats(env);
  await updateGlobalStats(env, rankedMemes, legacy.maxId, startTime);

  const androidSummaryRows = await refreshAndroidDailySummary(env);

  // 7. Bust KV cache ONLY when analytics data actually updated
  if (env.ANALYTICS_KV && (processed > 0 || androidSummaryRows > 0)) {
    await bustAnalyticsCache(env.ANALYTICS_KV);
  }

  return { processed, seeded: 0, androidSummaryRows };
};

// ────────────────────────────────────────────────────────────
// Seed from legacy columns (first run only)
// ────────────────────────────────────────────────────────────

const seedFromLegacy = async (env: Env): Promise<number> => {
  const result = await env.DB.prepare(`
    INSERT OR IGNORE INTO meme_analytics (
      meme_id, view_count, like_count, net_like_count, share_count, last_aggregated_at
    )
    SELECT id, shown_count, likes_count, likes_count, share_count, ?
    FROM memes WHERE (shown_count > 0 OR likes_count > 0 OR share_count > 0)
      AND NOT EXISTS (SELECT 1 FROM meme_analytics)
  `).bind(Date.now()).run();
  return result.meta.changes;
};

// ────────────────────────────────────────────────────────────
// Daily stats update
// ────────────────────────────────────────────────────────────

const updateDailyStats = async (env: Env): Promise<void> => {
  // Filter before INSERT. Even a no-op conflict on this AUTOINCREMENT
  // table advances sqlite_sequence. Keep existing IDs when totals change.
  await env.DB.prepare(`
    WITH daily AS (${DAILY_STATS_SQL})
    INSERT INTO meme_daily_stats (meme_id, date, views, likes, shares, downloads, skips, long_views)
    SELECT d.meme_id, d.date, d.views, d.likes, d.shares, d.downloads, d.skips, d.long_views
    FROM daily d
    WHERE NOT EXISTS (
      SELECT 1 FROM meme_daily_stats s
      WHERE s.meme_id = d.meme_id AND s.date = d.date
        AND (s.views, s.likes, s.shares, s.downloads, s.skips, s.long_views)
          IS (d.views, d.likes, d.shares, d.downloads, d.skips, d.long_views)
    )
    ON CONFLICT(meme_id, date) DO UPDATE SET
      views = excluded.views, likes = excluded.likes, shares = excluded.shares,
      downloads = excluded.downloads, skips = excluded.skips, long_views = excluded.long_views
  `).run();
};

// ────────────────────────────────────────────────────────────
// Global stats update
// ────────────────────────────────────────────────────────────

const updateGlobalStats = async (env: Env, memes: RankedMeme[], memeEventsMaxId: number, startTime: number): Promise<void> => {
  const now = Date.now();

  const totalViews = memes.reduce((sum, m) => sum + m.view_count, 0);
  const totalLikes = memes.reduce((sum, m) => sum + m.like_count, 0);
  const totalShares = memes.reduce((sum, m) => sum + m.share_count, 0);
  const totalDownloads = memes.reduce((sum, m) => sum + m.download_count, 0);
  const totalSkips = memes.reduce((sum, m) => sum + m.skip_count, 0);
  const avgEngagement = memes.length > 0
    ? memes.reduce((sum, m) => sum + m.engagement_score, 0) / memes.length
    : 0;

  // Get total unique devices
  const devicesResult = await env.DB.prepare(
    "SELECT COUNT(DISTINCT device_id) as cnt FROM meme_events"
  ).first<{ cnt: number }>();

  // Get total memes count
  const memesResult = await env.DB.prepare(
    "SELECT COUNT(*) as cnt FROM memes WHERE is_active = 1"
  ).first<{ cnt: number }>();

  // Get total events
  const eventsResult = await env.DB.prepare(
    "SELECT COUNT(*) as cnt FROM meme_events"
  ).first<{ cnt: number }>();

  const stats: [string, number][] = [
    ["total_memes", memesResult?.cnt ?? 0],
    ["total_events", eventsResult?.cnt ?? 0],
    ["total_views", totalViews],
    ["total_likes", totalLikes],
    ["total_shares", totalShares],
    ["total_downloads", totalDownloads],
    ["total_skips", totalSkips],
    ["total_unique_devices", devicesResult?.cnt ?? 0],
    ["avg_engagement_score", avgEngagement],
    ["last_aggregation_run", now],
    [LEGACY_MAX_ID_KEY, memeEventsMaxId]
  ];

  const statements = stats.map(([key, value]) => statStatement(env.DB, key, value, now));

  const rankings = rankingStatements(env.DB, memes);
  if (Date.now() - startTime > TIMEOUT_MS) throw new Error("Analytics timeout before publication");
  await env.DB.batch([...rankings, ...statements]);
};

// ────────────────────────────────────────────────────────────
// Worker entry point
// ────────────────────────────────────────────────────────────

export default {
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    console.log("Analytics aggregation started");
    const start = Date.now();

    try {
      const result = await runAggregation(env);
      const hourly = await refreshLiveHourly(env);
      const purged = await purgeExpiredAndroidEvents(env);
      const livePurged = await purgeLiveTables(env);
      await env.DB.prepare(`
        INSERT INTO android_pipeline_health (component, last_ok_at, last_error_at, last_error, detail)
        VALUES ('worker', ?, NULL, NULL, ?)
        ON CONFLICT(component) DO UPDATE SET last_ok_at = excluded.last_ok_at, last_error_at = NULL, last_error = NULL, detail = excluded.detail
      `).bind(new Date().toISOString(), `summary_rows=${result.androidSummaryRows}; hourly_rows=${hourly}; purged=${purged + livePurged}`).run();
      const duration = Date.now() - start;
      console.log(
        `Analytics aggregation complete: ${result.processed} memes processed, ${result.seeded} seeded from legacy, ${result.androidSummaryRows} Android summary rows refreshed, ${purged} Android events purged. Duration: ${duration}ms`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      console.error("Analytics aggregation failed:", message);
      await env.DB.prepare(`
        INSERT INTO android_pipeline_health (component, last_error_at, last_error)
        VALUES ('worker', ?, ?)
        ON CONFLICT(component) DO UPDATE SET last_error_at=excluded.last_error_at, last_error=excluded.last_error
      `).bind(new Date().toISOString(), message.slice(0, 300)).run().catch(() => undefined);
      throw err;
    }
  },

  // Also expose as fetch handler for manual trigger
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }
    const configuredToken = env.ANALYTICS_WORKER_TOKEN;
    const authorization = request.headers.get("Authorization") || "";
    const bearerToken = authorization.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length).trim()
      : "";
    const headerToken = request.headers.get("X-Analytics-Worker-Token") || "";
    if (!configuredToken || (bearerToken !== configuredToken && headerToken !== configuredToken)) {
      return new Response("Unauthorized", { status: 401 });
    }

    try {
      const result = await runAggregation(env, { force: true });
      const hourly = await refreshLiveHourly(env);
      const purged = await purgeExpiredAndroidEvents(env);
      const livePurged = await purgeLiveTables(env);
      await env.DB.prepare(`
        INSERT INTO android_pipeline_health (component, last_ok_at, last_error_at, last_error, detail)
        VALUES ('worker', ?, NULL, NULL, ?)
        ON CONFLICT(component) DO UPDATE SET last_ok_at = excluded.last_ok_at, last_error_at = NULL, last_error = NULL, detail = excluded.detail
      `).bind(new Date().toISOString(), `summary_rows=${result.androidSummaryRows}; hourly_rows=${hourly}; purged=${purged + livePurged}`).run();
      return new Response(JSON.stringify({
        success: true,
        processed: result.processed,
        seeded: result.seeded,
        android_summary_rows: result.androidSummaryRows,
        android_events_purged: purged,
        live_rows_purged: livePurged,
        timestamp: new Date().toISOString()
      }), {
        headers: { "Content-Type": "application/json" }
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      return new Response(JSON.stringify({ error: message }), {
        status: 500,
        headers: { "Content-Type": "application/json" }
      });
    }
  }
};

// Export for use by the recalculate endpoint
export { runAggregation };
