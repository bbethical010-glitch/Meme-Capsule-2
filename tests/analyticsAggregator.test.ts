import { onRequestPost as rebuild } from "../archive/analytics/functions/api/analytics/live/rebuild";
import { onRequestPost as ingest } from "../archive/analytics/functions/api/analytics/events";
import { onRequestGet as overview } from "../archive/analytics/functions/api/analytics/overview";
import { resetMemoryRateLimitsForTest } from "../functions/_shared/rateLimitMemory";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestPost as recalculate } from "../archive/analytics/functions/api/admin/analytics/recalculate";
import worker, { runAggregation } from "../archive/analytics/workers/analyticsAggregator";

const now = "2026-12-21T12:30:00.500Z";
let sqlite: DatabaseSync;
let queries: { sql: string; args: SQLInputValue[] }[];
let env: Parameters<typeof runAggregation>[0];

function prepare(sql: string, args: SQLInputValue[] = []) {
  const execute = () => {
    const statement = sqlite.prepare(sql);
    const rows = statement.all(...args);
    const changes = statement.columns().length ? 0 : sqlite.prepare("SELECT changes() AS n").get()!.n;
    queries.push({ sql, args });
    return { success: true, results: rows, meta: { changes } };
  };
  return {
    bind: (...values: SQLInputValue[]) => prepare(sql, values),
    first: async () => execute().results[0] ?? null,
    all: async () => execute(),
    run: async () => execute(),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  queries = [];
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE memes(id TEXT PRIMARY KEY, is_active INTEGER, shown_count INTEGER, likes_count INTEGER, share_count INTEGER);
    INSERT INTO memes VALUES ('a',1,0,0,0);
  `);
  for (const file of ["002_analytics", "015_android_analytics_events", "016_android_analytics_schema_version",
    "017_android_analytics_query_indexes", "019_android_analytics_consent_version",
    "020_android_analytics_daily_summary", "021_android_live_analytics"]) {
    sqlite.exec(readFileSync("d1/migrations/" + file + ".sql", "utf8"));
  }
  sqlite.exec(`INSERT INTO meme_events(meme_id,event_type,session_id,device_id,timestamp)
    VALUES ('a','view','s','d',1700000000000)`);
  env = {
    DB: {
      prepare: (sql: string) => prepare(sql.replaceAll("'now'", "'" + now + "'")),
      batch: async (statements: ReturnType<typeof prepare>[]) => {
        sqlite.exec("BEGIN");
        try {
          const results = [];
          for (const statement of statements) results.push(await statement.run());
          sqlite.exec("COMMIT");
          return results;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      },
    } as unknown as D1Database,
    ANALYTICS_KV: { put: vi.fn() } as unknown as KVNamespace,
    ANALYTICS_WORKER_TOKEN: "test",
  };
});

afterEach(() => {
  sqlite.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const request = () => worker.fetch(new Request("https://example.test/", {
  method: "POST", headers: { Authorization: "Bearer test" },
}), env);

function event(id: string, timestamp = now, received = timestamp, user = "u", category: string | null = null) {
  sqlite.prepare(`INSERT INTO android_analytics_events
    (event_id,event_name,user_hash,session_id,timestamp_utc,platform,app_version,category,consent_status,received_at)
    VALUES (?, 'meme_view', ?, ?, ?, 'android','1',?,'granted',?)`)
    .run(id, user, id, timestamp, category, received);
}

describe("P0 analytics aggregation", () => {
  it("orders the bounded delete by indexed event time, including out-of-order uploads and exact cutoffs", async () => {
    env.ANALYTICS_RAW_RETENTION_DAYS = "2";
    event("equal", "2026-12-19T12:30:00.500Z");
    event("later", "2026-12-19 15:30:00");
    event("older", "2026-12-19T12:30:00.499Z");
    event("old-space", "2026-12-19 12:00:00");
    const response = await request();
    expect(await response.json()).toMatchObject({ success: true, android_events_purged: 2 });
    expect(sqlite.prepare("SELECT event_id FROM android_analytics_events ORDER BY id").all())
      .toEqual([{ event_id: "equal" }, { event_id: "later" }]);
    const { sql, args } = queries.find(q => q.sql.includes("DELETE FROM android_analytics_events"))!;
    const plan = sqlite.prepare("EXPLAIN QUERY PLAN " + sql).all(...args).map(r => r.detail).join(" ");
    expect(plan).toMatch(/SEARCH android_analytics_events USING COVERING INDEX idx_android_events_timestamp /);
    expect(plan).not.toMatch(/SCAN android_analytics_events|TEMP B-TREE/);
  });

  it("drains more than 10,000 expired rows in oldest-first batches with a stable tie break", async () => {
    sqlite.exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<10001)
      INSERT INTO android_analytics_events
      (event_id,event_name,user_hash,session_id,timestamp_utc,platform,app_version,consent_status,received_at)
      SELECT 'old'||i,'meme_view','u','s',CASE WHEN i=10001 THEN '2025-01-01' ELSE '2025-02-01' END,
        'android','1','granted','2025-02-01' FROM seq`);
    event("recent");
    for (const n of [10000, 1, 0]) {
      expect(await (await request()).json()).toMatchObject({ android_events_purged: n });
      if (n === 10000) expect(sqlite.prepare("SELECT event_id FROM android_analytics_events ORDER BY id LIMIT 1").get())
        .toEqual({ event_id: "old10000" });
    }
    expect(sqlite.prepare("SELECT event_id FROM android_analytics_events").all()).toEqual([{ event_id: "recent" }]);
  });

  it("leaves identical summaries and legacy IDs alone, then applies a correction once", async () => {
    event("first");
    await runAggregation(env);
    const get = () => sqlite.prepare("SELECT id, views FROM meme_daily_stats").get();
    const original = get();
    const sequence = () => sqlite.prepare("SELECT seq FROM sqlite_sequence WHERE name='meme_daily_stats'").get();
    const firstSeq = sequence();
    sqlite.exec(`CREATE TRIGGER unchanged BEFORE UPDATE ON android_analytics_daily_summary
      BEGIN SELECT RAISE(ABORT,'unexpected summary rewrite'); END;`);
    expect((await runAggregation(env, { force: true })).androidSummaryRows).toBe(0);
    expect(sequence()).toEqual(firstSeq);
    expect(get()).toEqual(original);
    sqlite.exec(`DROP TRIGGER unchanged;
      INSERT INTO meme_events(meme_id,event_type,session_id,device_id,timestamp)
      VALUES ('a','view','s2','d',1700000000001)`);
    event("second");
    expect((await runAggregation(env)).androidSummaryRows).toBe(1);
    expect(get()).toEqual({ ...original, views: 2 });
    const corrected = sequence();
    expect((await runAggregation(env, { force: true })).androidSummaryRows).toBe(0);
    expect(sequence()).toEqual(corrected);
    expect(sqlite.prepare("SELECT views,events,users,sessions FROM android_analytics_daily_summary").get())
      .toEqual({ views: 2, events: 2, users: 1, sessions: 2 });
  });

  it("shares the guarded writes with admin recalculation and still refreshes decaying scores", async () => {
    const invoke = (token: string) => recalculate({
      request: new Request("https://example.test/api/admin/analytics/recalculate", {
        method: "POST", headers: { Authorization: "Bearer " + token },
      }),
      env: { ...env, ADMIN_API_TOKEN: "local-admin" },
    } as any);
    expect((await invoke("invalid")).status).toBe(401);
    const nowMs = Date.now();
    sqlite.prepare("UPDATE meme_events SET timestamp = ?").run(nowMs);
    sqlite.prepare(`INSERT INTO meme_events(meme_id,event_type,session_id,device_id,timestamp)
      VALUES ('a','like','s','d',?)`).run(nowMs);
    await runAggregation(env);
    const ranking = () => sqlite.prepare("SELECT trending_score, last_aggregated_at FROM meme_analytics").get()!;
    const first = ranking();
    expect(first.trending_score).toBeGreaterThan(0);
    sqlite.exec(`
      CREATE TRIGGER unchanged_rank BEFORE UPDATE ON meme_analytics
        WHEN NEW.trending_score = OLD.trending_score BEGIN SELECT RAISE(ABORT,'same rank'); END;
      CREATE TRIGGER unchanged_global BEFORE UPDATE ON app_global_stats
        WHEN NEW.stat_value = OLD.stat_value BEGIN SELECT RAISE(ABORT,'same global'); END;
    `);
    expect((await invoke("local-admin")).status).toBe(200);
    expect(ranking()).toEqual(first);
    vi.setSystemTime(nowMs + 3600000);
    expect((await invoke("local-admin")).status).toBe(200);
    expect(ranking().trending_score).toBeLessThan(Number(first.trending_score));
    expect(ranking().last_aggregated_at).toBe(Date.now());
    expect(sqlite.prepare("SELECT stat_value FROM app_global_stats WHERE stat_key='last_aggregation_run'").get())
      .toEqual({ stat_value: Date.now() });
  });

  it("rolls back a failed 4,001-meme publication, reports cron failure and retries the full set", async () => {
    sqlite.exec(`
      WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<4000)
      INSERT INTO memes SELECT printf('z%04d', n),1,0,0,0 FROM seq;
      INSERT INTO meme_events(meme_id,event_type,session_id,device_id,timestamp)
        SELECT id,'view','s','d',1700000000000 FROM memes WHERE id!='a';
      CREATE TRIGGER fail BEFORE INSERT ON meme_analytics
        WHEN NEW.meme_id='z4000' BEGIN SELECT RAISE(ABORT,'ranking failed'); END;
    `);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cron = () => worker.scheduled({} as ScheduledController, env, {} as ExecutionContext);
    const count = () => sqlite.prepare("SELECT count(*) n FROM meme_analytics").get()?.n;
    const health = () => sqlite.prepare("SELECT * FROM android_pipeline_health WHERE component='worker'").get();
    await expect(cron()).rejects.toThrow("ranking failed");
    expect(count()).toBe(0);
    expect(health()).toMatchObject({ last_error: "ranking failed", last_ok_at: null });
    expect(sqlite.prepare("SELECT stat_value FROM app_global_stats WHERE stat_key='last_aggregation_run'").get()?.stat_value).toBe(0);
    sqlite.exec("DROP TRIGGER fail");
    const batch = vi.spyOn(env.DB, "batch");
    await cron();
    expect(count()).toBe(4001);
    expect(health()).toMatchObject({ last_error: null, last_ok_at: now });
    expect(batch.mock.calls.filter(([statements]) => statements.length >= 41)).toHaveLength(1);
  });

  it("does not advance the completion marker after a ranking timeout", async () => {
    const initial = Date.now();
    vi.spyOn(Date, "now").mockReturnValueOnce(initial).mockReturnValue(initial + 26000);
    await expect(runAggregation(env, { force: true })).rejects.toThrow("Analytics timeout");
    expect(sqlite.prepare("SELECT stat_value FROM app_global_stats WHERE stat_key='last_aggregation_run'").get())
      .toEqual({ stat_value: 0 });
    vi.restoreAllMocks();
    expect(await runAggregation(env)).toMatchObject({ processed: 1 });
  });

  it("merges late arrivals with prior events, prunes vanished groups and preserves archived days", async () => {
    const day = "2026-12-15T10:00:00.000Z";
    event("early", day);
    event("late", day, now, "another");
    event("yesterday", "2026-12-20T23:59:59.999Z");
    event("today");
    event("extra", now, now, "u", "food");
    expect((await runAggregation(env)).androidSummaryRows).toBe(4);
    sqlite.exec("DELETE FROM android_analytics_events");
    vi.mocked(env.ANALYTICS_KV.put).mockClear();
    expect(await runAggregation(env)).toMatchObject({ legacySkipped: true, androidSummaryRows: 3 });
    expect(env.ANALYTICS_KV.put).toHaveBeenCalledTimes(1);
    expect(sqlite.prepare("SELECT summary_date,views,users FROM android_analytics_daily_summary").all())
      .toEqual([{ summary_date: "2026-12-15", views: 2, users: 2 }]);
    await runAggregation(env);
    expect(env.ANALYTICS_KV.put).toHaveBeenCalledTimes(1);
  });

  it("rolls back the entire day refresh when reconciliation fails", async () => {
    event("old");
    await runAggregation(env);
    sqlite.exec(`DELETE FROM android_analytics_events;
      CREATE TRIGGER fail_cleanup BEFORE DELETE ON android_analytics_daily_summary
      BEGIN SELECT RAISE(ABORT,'injected cleanup failure'); END;`);
    event("new", now, now, "u", "new");
    await expect(runAggregation(env)).rejects.toThrow("injected cleanup failure");
    expect(sqlite.prepare("SELECT category FROM android_analytics_daily_summary").all()).toEqual([{ category: "" }]);
  });

  it("expires live presence strictly before 48 hours with ISO and legacy timestamps", async () => {
    for (const [id, time] of [
      ["old", "2026-12-19T12:30:00.499Z"], ["equal", "2026-12-19T12:30:00.500Z"],
      ["old-space", "2026-12-19 12:30:00.499"], ["equal-space", "2026-12-19 12:30:00.500"]
    ]) sqlite.prepare("INSERT INTO android_live_presence VALUES (?, ?, ?, '1', ?, 1)").run(id,time,time,time);
    expect((await request()).status).toBe(200);
    expect(sqlite.prepare("SELECT user_hash FROM android_live_presence ORDER BY user_hash").all())
      .toEqual([{ user_hash: "equal" }, { user_hash: "equal-space" }]);
  });

  it("skips unchanged complete hours and never replaces the oldest hour with its remaining minutes", async () => {
    sqlite.exec(`INSERT INTO android_live_hourly VALUES ('2026-12-19T12:00','view',40);
      INSERT INTO android_live_minute VALUES ('2026-12-19T12:45','view',1),
        ('2026-12-21T11:05','view',2),('2026-12-21T11:55','view',1),('2026-12-21T12:01','view',7)`);
    expect((await request()).status).toBe(200);
    const counts = () => sqlite.prepare("SELECT event_count FROM android_live_hourly ORDER BY hour_utc").all();
    expect(counts()).toEqual([{ event_count: 40 }, { event_count: 3 }]);
    sqlite.exec(`CREATE TRIGGER skip_same BEFORE UPDATE ON android_live_hourly WHEN NEW.event_count=OLD.event_count
      BEGIN SELECT RAISE(ABORT,'rewritten hour'); END;`);
    expect((await request()).status).toBe(200);
    sqlite.exec("INSERT INTO android_live_minute VALUES ('2026-12-21T11:35','view',2)");
    expect((await request()).status).toBe(200);
    expect(counts()).toEqual([{ event_count: 40 }, { event_count: 5 }]);
  });
});

describe("P1 Android ingestion and index migration", () => {
  const migration = readFileSync("d1/migrations/040_backend_usage_indexes.sql", "utf8");
  const rollback = readFileSync("scripts/rollback-040.sql", "utf8");
  const sample = (i: number, installation = i) => ({
    schema_version: 1, event_name: "meme_view", timestamp_utc: now, consent_status: "granted",
    event_id: i.toString(16).padStart(16, "0"), session_id: "1".repeat(16),
    user_hash: installation.toString(16).padStart(64, "0"), platform: "android", app_version: "1",
  });
  const upload = (events: ReturnType<typeof sample>[], max = 1000) => ingest({
    request: new Request("https://example.test/api/analytics/events", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Analytics-App-Token": "test" },
      body: JSON.stringify({ events }),
    }),
    env: { DB: env.DB, ANALYTICS_APP_TOKEN: "test", ANALYTICS_MAX_EVENTS_PER_INSTALL_HOUR: String(max) },
  } as never);
  beforeEach(() => {
    resetMemoryRateLimitsForTest();
    sqlite.exec("CREATE TABLE meme_state_log(at TEXT); CREATE TABLE meme_purge_log(purged_at TEXT);");
  });

  it("round-trips 040 twice, retaining dashboard output, uniqueness and efficient time ranges", async () => {
    sqlite.exec(`
      CREATE TABLE cat_users(id, username, display_name, role, is_active);
      CREATE TABLE cat_sessions(user_id, token, expires_at);
      INSERT INTO cat_users VALUES('u','u','u','superadmin',1);
      INSERT INTO cat_sessions VALUES('u','t','2099');
    `);
    event("one");
    event("two", "2026-11-01T00:00:00Z");
    const snapshot = async () => {
      const response = await overview({ env, request: new Request(
        "https://example.test/api/analytics/overview?days=30&platform=android&fresh=1",
        { headers: { Authorization: "Bearer t" } }
      ) } as never);
      expect(response.status).toBe(200);
      return response.json();
    };
    const indexes = () => sqlite.prepare("PRAGMA index_list(android_analytics_events)").all().map(r => r.name).sort();
    const before = indexes();
    const baseline = await snapshot();
    expect(before).toHaveLength(11);
    sqlite.exec(migration + migration);
    expect(indexes()).toHaveLength(7);
    expect(await snapshot()).toEqual(baseline);
    expect(() => event("one")).toThrow(/UNIQUE/);
    for (const [table, column, index] of [
      ["android_analytics_events","timestamp_utc","idx_android_events_timestamp"],
      ["meme_state_log","at","idx_meme_state_log_at"],
      ["meme_purge_log","purged_at","idx_meme_purge_log_purged_at"],
    ]) {
      const query = "EXPLAIN QUERY PLAN DELETE FROM " + table + " WHERE " + column + " < ?";
      expect(sqlite.prepare(query).get(now)?.detail).toContain(index);
    }
    sqlite.exec(rollback + rollback);
    expect(indexes()).toEqual(before);
    expect(await snapshot()).toEqual(baseline);
  });

  it("reserves quotas atomically for 200 installations and does not roll up retries", async () => {
    sqlite.exec(migration);
    const batch = Array.from({ length: 200 }, (_, i) => sample(i));
    expect(await (await upload(batch)).json()).toMatchObject({ accepted: 200 });
    expect(queries.filter(q => q.sql.includes("INSERT INTO android_live_presence"))).toHaveLength(1);
    expect(Math.max(...queries.map(q => q.args.length))).toBeLessThanOrEqual(100);
    expect(await (await upload(batch)).json()).toMatchObject({ accepted: 0 });
    expect(sqlite.prepare("SELECT sum(window_events) n FROM android_live_presence").get()?.n).toBe(200);
    expect(sqlite.prepare("SELECT sum(event_count) n FROM android_live_minute").get()?.n).toBe(200);
  });

  it("admits one contender for the last slot, allows replay and rolls back a mixed-install overflow", async () => {
    const uploads = [sample(1), sample(2, 1)];
    const responses = await Promise.all(uploads.map(e => upload([e], 1)));
    expect(responses.map(r => r.status).sort()).toEqual([200,429]);
    const winner = uploads[responses.findIndex(r => r.status === 200)];
    const replay = await upload([winner], 1);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ accepted: 0 });
    expect((await upload([sample(3),sample(4,1)], 1)).status).toBe(429);
    expect(sqlite.prepare("SELECT count(*) n FROM android_analytics_events").get()?.n).toBe(1);
    expect(sqlite.prepare("SELECT sum(window_events) n FROM android_live_presence").get()?.n).toBe(1);
    expect(sqlite.prepare("SELECT sum(event_count) n FROM android_live_minute").get()?.n).toBe(1);
  });

  it("retries a failed raw insert without double charging the rollups", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    sqlite.exec("CREATE TRIGGER fail BEFORE INSERT ON android_analytics_events BEGIN SELECT RAISE(ABORT,'offline'); END;");
    expect((await upload([sample(1)], 1)).status).toBe(500);
    expect(sqlite.prepare("SELECT * FROM android_live_presence").get()).toBeUndefined();
    expect(sqlite.prepare("SELECT * FROM android_live_minute").get()).toBeUndefined();
    sqlite.exec("DROP TRIGGER fail");
    expect(await (await upload([sample(1)], 1)).json()).toMatchObject({ accepted: 1 });
  });

  it("rebuilds delayed event minutes exactly once through replay, concurrent intake, rollback and deletion", async () => {
    sqlite.exec(`
      CREATE TABLE cat_sessions(user_id, token, expires_at);
      CREATE TABLE cat_users(id, username, display_name, role, is_active);
      INSERT INTO cat_users VALUES ('admin','sa','Admin','superadmin',1);
      INSERT INTO cat_sessions VALUES ('admin','session','2099-01-01');
    `);
    const run = () => rebuild({
      request: new Request("https://example.test/", { method: "POST", headers: { Authorization: "Bearer session" } }),
      env: { DB: env.DB },
    } as never);
    const delayed = (id: number) => ({ ...sample(id), timestamp_utc: "2026-12-21T12:00:00.000Z" });
    const buckets = () => sqlite.prepare("SELECT minute_utc,event_count FROM android_live_minute ORDER BY 1").all();
    expect((await upload([delayed(1), delayed(2)])).status).toBe(200);
    event("skew", now, "2026-12-21T12:20:00.000Z");
    sqlite.exec("INSERT INTO android_live_minute VALUES ('2026-12-21T12:30','meme_view',99)");
    expect((await run()).status).toBe(200);
    expect(buckets()).toEqual([{ minute_utc: "2026-12-21T12:00", event_count: 2 }]);
    const overlap = await Promise.all([run(), upload([delayed(3), delayed(2)])]);
    expect(overlap.map(r => r.status)).toEqual([200,200]);
    expect((await run()).status).toBe(200);
    expect(buckets()).toEqual([{ minute_utc: "2026-12-21T12:00", event_count: 3 }]);
    sqlite.exec("CREATE TRIGGER fail BEFORE INSERT ON android_live_minute BEGIN SELECT RAISE(ABORT,'offline'); END;");
    expect((await run()).status).toBe(500);
    expect(buckets()[0].event_count).toBe(3);
    sqlite.exec("DROP TRIGGER fail; DELETE FROM android_analytics_events");
    expect((await run()).status).toBe(200);
    expect(buckets()).toEqual([]);
  });

  it("increments the stored counter when accepted uploads overlap", async () => {
    const responses = await Promise.all([upload([sample(1)]), upload([sample(2,1)])]);
    expect(responses.map(r => r.status)).toEqual([200,200]);
    expect(sqlite.prepare("SELECT window_events FROM android_live_presence").get()?.window_events).toBe(2);
  });

  it("counts only inserts, rejects whole over-quota batches and resets expired windows without losing first seen", async () => {
    const presence = () => sqlite.prepare("SELECT * FROM android_live_presence").get();
    expect((await upload([sample(1),sample(2,1)], 1)).status).toBe(429);
    expect(presence()).toBeUndefined();
    await upload([sample(1),sample(1)]);
    await upload([sample(2,1)], 2);
    expect(presence()).toMatchObject({ first_seen_at: now, window_events: 2 });
    vi.advanceTimersByTime(3_600_000);
    expect((await upload([sample(3),sample(4,1)], 2)).status).toBe(429);
    expect(sqlite.prepare("SELECT count(*) n FROM android_analytics_events").get()?.n).toBe(2);
    vi.advanceTimersByTime(1);
    expect((await upload([sample(4,1)], 2)).status).toBe(200);
    expect(presence()).toMatchObject({ first_seen_at: now, window_events: 1, window_start: new Date().toISOString() });
  });
});
