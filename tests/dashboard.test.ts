import { readFeedBurst, mergeFeed } from "../archive/analytics/src/curate/analytics-preview/liveFeed";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dashboardCache, dashboardRange } from "../archive/analytics/functions/_shared/androidDashboard";
import { bustAnalyticsCache, getCached, setCache } from "../archive/analytics/functions/_shared/analyticsCache";
import { onRequestGet as overview } from "../archive/analytics/functions/api/analytics/overview";
import { onRequestGet as trends } from "../archive/analytics/functions/api/analytics/trends";
import { onRequestGet as content } from "../archive/analytics/functions/api/analytics/content";
import { onRequestGet as audience } from "../archive/analytics/functions/api/analytics/audience";
import { onRequestGet as retention } from "../archive/analytics/functions/api/analytics/retention";
import { onRequestGet as funnel } from "../archive/analytics/functions/api/analytics/funnel";
import { onRequestGet as insights } from "../archive/analytics/functions/api/analytics/ai-insights";
import { onRequestGet as live } from "../archive/analytics/functions/api/analytics/live/summary";
import { onRequestGet as alerts } from "../archive/analytics/functions/api/analytics/live/insights";
import { onRequestGet as feed } from "../archive/analytics/functions/api/analytics/live/feed";
import { onRequestPost as deletion } from "../functions/api/analytics/deletion";
import { onRequestGet as vault } from "../functions/api/admin/memes";
import { onRequestGet as aiStats } from "../functions/api/admin/ai-stats";
import { onRequestGet as curationStats } from "../functions/api/curate/stats";
import { invalidateCorpusCaches } from "../functions/_shared/corpusCache";
import { pollWhileVisible } from "../src/lib/visiblePolling";
import type { Env } from "../functions/_shared/d1r2";

const now = "2026-12-21T00:03:00.500Z";
const user = "a".repeat(64);
const range = "?days=7&window=calendar";
const store = new Map<string,string>();
const queries: string[] = [];
let db: DatabaseSync;
let env: Env;

function prepare(sql: string, args: SQLInputValue[] = []) {
  function execute() {
    queries.push(sql);
    const results = db.prepare(sql.replaceAll("'now'", "'" + now + "'")).all(...args);
    return { results, success: true, meta: {} };
  }
  return {
    bind: (...values: SQLInputValue[]) => prepare(sql, values),
    first: async () => execute().results[0] || null,
    all: async () => execute(),
    run: async () => execute(),
  };
}
function context(path: string, token = "authorized", body?: object) {
  return { env, request: new Request("https://example.test/" + path, {
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {})
  }) } as never;
}
async function read(handler: typeof overview, path = "") {
  const result = await handler(context(path));
  expect(result.status).toBe(200);
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  return result.json() as Promise<any>;
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Android dashboard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    store.clear();
    queries.length = 0;
    db = new DatabaseSync(":memory:");
    for (const file of ["015_android_analytics_events","016_android_analytics_schema_version",
      "017_android_analytics_query_indexes","018_android_analytics_deletion_audit",
      "019_android_analytics_consent_version","020_android_analytics_daily_summary","021_android_live_analytics"]) {
      db.exec(readFileSync("d1/migrations/" + file + ".sql","utf8"));
    }
    db.exec(`
      CREATE TABLE meme_state_log(at TEXT);
      CREATE TABLE meme_purge_log(purged_at TEXT);
      CREATE TABLE cat_users(id,username,display_name,role,is_active);
      CREATE TABLE cat_sessions(user_id,token,expires_at);
      INSERT INTO cat_users VALUES(1,'owner','Owner','superadmin',1),(2,'reviewer','Reviewer','judge',1);
      INSERT INTO cat_sessions VALUES(1,'authorized','2099'),(2,'judge','2099');
    `);
    db.exec(readFileSync("d1/migrations/040_backend_usage_indexes.sql","utf8"));
    env = {
      DB: { prepare, batch: async (list: ReturnType<typeof prepare>[]) => Promise.all(list.map(s => s.run())) },
      ANALYTICS_KV: {
        get: vi.fn(async (key: string) => store.get(key) ?? null),
        put: vi.fn(async (key: string, value: string, opts?: { expirationTtl: number }) => {
          if (opts && opts.expirationTtl < 60) throw Error("invalid ttl");
          store.set(key,value);
        })
      }
    } as unknown as Env;
    const insert = db.prepare(`INSERT INTO android_analytics_events
      (event_id,event_name,user_hash,session_id,timestamp_utc,platform,app_version,category,consent_status,received_at)
      VALUES(?,?,?,?,?,'android','1',?,'granted',?)`);
    for (const [index, [event,hash,session,time,category]] of [
      ["meme_view", user, "past","2026-11-13T03:00:00.000Z","old"],
      ["app_open", user, "new","2026-12-15T00:00:00.000Z","current"],
      ["meme_view",user,"new","2026-12-15T00:00:01.000Z","current"],
      ["meme_view",user,"new","2026-12-15T00:01:00.000Z","current"],
      ["meme_share",user,"new",now,"current"],
      ["meme_save","b","two",now,"other"]
    ].entries()) insert.run(String(index),event,hash,session,time,category,time);
  });
  afterEach(() => db.close());

  it("shares exact distinct counts and insights without losing the first UTC day", async () => {
    const report = await read(overview,range+"&dashboard=1");
    expect(report.kpis).toMatchObject({ total_events:5, active_users:2, sessions:2, views:2, saves:1 });
    expect(report.funnel).toEqual((await read(funnel,range)).funnel);
    expect(report.funnel[1].sessions).toBe(1);
    expect(report.insights).toEqual((await read(insights,range)).insights);
    expect((await read(audience,range)).platforms[0]).toMatchObject({events:5,users:2});
    expect((await read(content,range)).content.map((x:any)=>x.category)).toEqual(["current","other"]);
    expect((await read(content)).content).toHaveLength(3);
    expect((await read(overview,range)).funnel).toBeUndefined();
    expect((await read(overview,"?days=90")).kpis.total_events).toBe(6);
  });

  it("retains original first-seen cohorts and reuses one exact timeline across filters", async () => {
    const first = await read(retention,range);
    expect(first.cohorts).toEqual([{cohort_date:"2026-12-21",users:1,d1:0,d7:0,d30:0}]);
    queries.length = 0;
    const all = await read(retention,"?days=90");
    expect(all.cohorts[1]).toEqual({cohort_date:"2026-11-13",users:1,d1:1,d7:1,d30:1});
    expect(queries).toHaveLength(1);
  });

  it("uses summary and minute totals for charts and never sums daily distinct users", async () => {
    db.exec(`INSERT INTO android_analytics_daily_summary(summary_date,platform,event_name,users,views,updated_at)
      VALUES('2026-12-15','android','meme_view',1,2,'now'),('2026-12-15','android','app_open',1,0,'now');
      INSERT INTO android_live_minute VALUES('2026-12-21T00:00','meme_share',1);`);
    const chart = await read(trends,range+"&chart=views");
    expect(queries.some(q=>q.includes("android_analytics_events"))).toBe(false);
    expect(chart.trends.map((d:any)=>d.views)).toEqual([2,0]);
    const full = await read(trends,range);
    expect(full.trends.map((d:any)=>d.active_users)).toEqual([1,2]);
  });

  it("counts ISO and historical timestamps at precise boundaries across midnight", async () => {
    const timestamps = [now, "2026-12-20T23:58:00.500Z", "2026-12-20 23:58:00.500",
      "2026-12-20T23:58:00.499Z","2026-12-20T23:33:00.500Z","2026-12-20 23:33:00.499",
      "2026-12-21 00:02:45", "2026-12-21T00:04:00.000Z"];
    for (const t of timestamps) db.prepare("INSERT INTO android_live_presence VALUES(?,?,?,'1',?,1)").run(t,t,t,t);
    db.exec(`INSERT INTO android_live_minute VALUES
      ('2026-12-20T23:53','app_open',80), ('2026-12-20T23:54','app_open',4),
      ('2026-12-20T23:58','app_open',3), ('2026-12-20T23:59','app_open',10),
      ('2026-12-21T00:00','meme_view',2), ('2026-12-21T00:03','app_open',5),
      ('2026-12-21T00:04','app_open',123);`);
    const result = await read(live);
    expect(result).toMatchObject({active_now:4,active_30m:6,events_5m:17,events_prev_5m:7,
      today:{active_users:2,events:7}, active_versions:[{app_version:"1",users:4}]});
    expect(result.insights).toEqual((await read(alerts)).insights);
    expect(env.ANALYTICS_KV!.put).not.toHaveBeenCalled();
  });

  it("requires a live superadmin session even on cache hits", async () => {
    for (const handler of [overview,trends,content,retention,audience,funnel,insights,live,alerts,feed]) {
      await read(handler);
      expect((await handler(context("", "unknown"))).status).toBe(401);
      expect((await handler(context("", "judge"))).status).toBe(403);
    }
  });

  it("keeps legacy trends on daily summaries even when raw history has expired", async () => {
    db.exec("DELETE FROM android_analytics_events");
    const report = await read(trends, "?days=7");
    expect(report.trends.at(-1)).toMatchObject({ date: "2026-12-21", source: "live" });
    expect(queries.some(sql => sql.includes("android_analytics_events"))).toBe(false);
  });

  it("counts Vault pages once, retaining all filter joins, invalidation and fresh reads", async () => {
    env.ADMIN_API_TOKEN = "authorized";
    db.exec(`
      CREATE TABLE memes(id TEXT PRIMARY KEY, title, uploaded_at, status, corpus_status, curation_status, category, tags);
      INSERT INTO memes VALUES ('a','First',1,'draft','draft',NULL,NULL,NULL),('b','Second',2,'draft','draft',NULL,NULL,NULL);
      CREATE TABLE ingestion_jobs(meme_id TEXT UNIQUE, batch_id, created_at, original_filename);
      INSERT INTO ingestion_jobs VALUES ('a','test',1,'first.png');
      CREATE TABLE meme_curation_final(meme_id TEXT PRIMARY KEY, corpus_status);
      INSERT INTO meme_curation_final VALUES ('b','keep');
    `);
    async function page(query = "") {
      queries.length = 0;
      const res = await vault(context("?stats=0&per_page=1" + query));
      expect(res.status).toBe(200);
      return res.json() as Promise<any>;
    }
    const count = () => queries.find(sql => sql.includes("filtered_count"));
    expect((await page()).pagination.total_count).toBe(2);
    expect(count()).not.toContain("JOIN");
    expect((await page("&page=2")).memes[0].id).toBe("a");
    expect(count()).toBeUndefined();
    expect((await page("&batch_id=test")).pagination.total_count).toBe(1);
    expect(count()).toContain("ingestion_jobs");
    expect((await page("&curation_status=keep")).pagination.total_count).toBe(1);
    expect(count()).toContain("meme_curation_final");
    for (const query of ["&q=first","&q=first","&fresh=1"]) {
      await page(query);
      expect(count()).toBeDefined();
    }
    await invalidateCorpusCaches(env,{ privateOnly: true });
    await page();
    expect(count()).toBeDefined();
    expect((await vault(context("?stats=0","other"))).status).toBe(401);
  });

  it("weights repeated curation metadata, ignoring removed rows and malformed tags", async () => {
    db.exec(`
      CREATE TABLE memes(id TEXT PRIMARY KEY);
      INSERT INTO memes VALUES ('a'),('b'),('c'),('d');
      CREATE TABLE meme_force_removals(meme_id TEXT PRIMARY KEY);
      INSERT INTO meme_force_removals VALUES ('d');
      CREATE TABLE meme_curation(meme_id, corpus_status, topics, tone, humour_mechanisms);
      INSERT INTO meme_curation VALUES
        ('a','keep','["Food"]','Dark','["Irony"]'),('b','keep','["Food"]','Dark','["Irony"]'),
        ('c','excluded','invalid',NULL,'invalid'),('d','keep','["Food"]','Dark','["Irony"]');
    `);
    const report = await (await curationStats(context(""))).json() as any;
    expect(report.counts).toMatchObject({ total: 3, reviewed: 3, kept: 2, excluded: 1 });
    expect(report.distributions.topics).toContainEqual({ topic: "Food", count: 2, percent: 100 });
    expect(report.distributions.humour_mechanisms).toContainEqual({ mechanism: "Irony", count: 2, percent: 100 });
  });

  it("computes AI progress and low confidence totals with two statements", async () => {
    env.ADMIN_API_TOKEN = "authorized";
    db.exec(`
      CREATE TABLE memes(is_active, ai_category, ai_confidence);
      INSERT INTO memes VALUES (1,'Food',0.5),(1,'Food',0.9),(1,NULL,NULL);
    `);
    const report = await (await aiStats(context(""))).json();
    expect(report).toMatchObject({ total_memes: 3, total_ai_categorised: 2, total_uncategorised: 1,
      percent_complete: 67, avg_confidence: 0.7, low_confidence_count: 1 });
    expect(queries).toHaveLength(2);
  });

  it("drains a 200-event burst and advances larger backlogs in bounded cycles", async () => {
    const add = (count: number) => db.exec(`
      WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<${count})
      INSERT INTO android_analytics_events(event_id,event_name,user_hash,session_id,timestamp_utc,platform,app_version,consent_status,received_at)
      SELECT 'burst-' || (SELECT MAX(id) FROM android_analytics_events) || '-' || n, 'meme_view', 'u', 's',
        '${now}', 'android', '1', 'granted', '${now}' FROM seq`);
    const signal = new AbortController().signal;
    const fetchPage = vi.fn((cursor: number | null) => read(feed, cursor === null ? "" : "?cursor=" + cursor));
    const initial = await readFeedBurst(null, fetchPage, signal);
    expect(initial.cursor).toBe(6);
    add(200);
    fetchPage.mockClear();
    const first = await readFeedBurst(initial.cursor, fetchPage, signal);
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(first.items.map(r => r.id)).toEqual(Array.from({ length: 200 }, (_, i) => i + 7));
    expect(first).toMatchObject({ pending: false, cursor: 206 });
    add(453);
    fetchPage.mockClear();
    const second = await readFeedBurst(first.cursor, fetchPage, signal);
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(second).toMatchObject({ pending: true, cursor: 506 });
    const last = await readFeedBurst(second.cursor, fetchPage, signal);
    expect(last).toMatchObject({ pending: false, cursor: 659 });
    const merged = mergeFeed(second.items, [...last.items, ...last.items]);
    expect(merged.map(r => r.id)).toEqual(Array.from({ length: 200 }, (_, i) => 659 - i));
    expect(await readFeedBurst(700, fetchPage, signal)).toEqual({ reset: true, items: [], pending: false, cursor: null });
  });

  it("preserves the first burst after an empty feed by requesting cursor zero", async () => {
    const signal = new AbortController().signal;
    const fetchPage = (cursor: number | null) => read(feed, cursor === null ? "" : "?cursor=" + cursor);
    db.exec("DELETE FROM android_analytics_events");
    const initial = await readFeedBurst(null, fetchPage, signal);
    expect(initial.cursor).toBe(0);
    db.exec(`
      WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<200)
      INSERT INTO android_analytics_events(event_id,event_name,user_hash,session_id,timestamp_utc,platform,app_version,consent_status,received_at)
      SELECT 'first-'||n, 'meme_view', 'u', 's', '${now}', 'android', '1', 'granted', '${now}' FROM seq`);
    expect((await readFeedBurst(initial.cursor, fetchPage, signal)).items).toHaveLength(200);
  });

  it("does not advance through a stalled, interrupted or aborted feed page", async () => {
    const controller = new AbortController();
    const page = { cursor: 8, has_more: true, items: [{ id: 8 }] };
    const stalled = vi.fn(async () => page);
    await expect(readFeedBurst(7, stalled, controller.signal)).rejects.toThrow("cursor");
    expect(stalled).toHaveBeenCalledTimes(2);
    await expect(readFeedBurst(7, async cursor => {
      if (cursor === 8) throw Error("offline");
      return page;
    }, controller.signal)).rejects.toThrow("offline");
    const abort = vi.fn(async () => { controller.abort(); return page; });
    await expect(readFeedBurst(7, abort, controller.signal)).rejects.toThrow();
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it("keeps the feed uncached, resets stale cursors and handles fresh/expiry", async () => {
    await read(live);
    queries.length = 0;
    await read(live);
    expect(queries).toHaveLength(1);
    await read(live,"?fresh=1");
    expect(queries.length).toBeGreaterThan(2);
    vi.advanceTimersByTime(15000);
    queries.length = 0;
    await read(live);
    expect(queries.length).toBeGreaterThan(1);
    expect((await read(feed,"?cursor=4")).items.map((x:any)=>x.id)).toEqual([5,6]);
    expect((await read(feed,"?cursor=999")).reset).toBe(true);
  });

  it("rejects stale publication, bypasses a broken cache, and clears results on deletion", async () => {
    const pending = await dashboardCache(env,"overview",dashboardRange(new Request("https://example.test/")));
    await bustAnalyticsCache(env.ANALYTICS_KV!);
    await pending.save({stale:true});
    expect(store.size).toBe(1);
    await read(overview,range);
    const response = await deletion(context("", "authorized", {user_hash:user,request_reference:"erase-1"}));
    expect(response.status).toBe(200);
    expect((await read(overview,range)).kpis.total_events).toBe(1);
    vi.mocked(env.ANALYTICS_KV!.get).mockRejectedValueOnce(Error("offline"));
    queries.length = 0;
    await read(overview,range);
    expect(queries).toHaveLength(2);
    await setCache(env.ANALYTICS_KV!, "short", 1, 15);
    expect(await getCached(env.ANALYTICS_KV!, "short")).toBe(1);
    vi.advanceTimersByTime(15000);
    expect(await getCached(env.ANALYTICS_KV!, "short")).toBeNull();
  });
});

describe("visible polling", () => {
  const doc = Object.assign(new EventTarget(), {hidden:false});
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("document", doc);
    doc.hidden = false;
  });
  it("prevents overlap, cancels hidden requests and resumes once", async () => {
    let release!: () => void;
    const load = vi.fn(async (_signal: AbortSignal) => new Promise<void>(resolve => { release = resolve; }));
    const stop = pollWhileVisible(30000,load);
    await vi.advanceTimersByTimeAsync(90000);
    expect(load).toHaveBeenCalledTimes(1);
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(load.mock.calls[0][0].aborted).toBe(true);
    release();
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    release();
    await vi.advanceTimersByTimeAsync(29999);
    expect(load).toHaveBeenCalledTimes(2);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("allows one manual load with auto off, and backs off repeated errors", async () => {
    const once = vi.fn(async () => {});
    pollWhileVisible(0,once);
    await vi.advanceTimersByTimeAsync(100000);
    expect(once).toHaveBeenCalledTimes(1);
    const fail = vi.fn(async () => { throw Error("offline"); });
    const stop = pollWhileVisible(10000,fail);
    await vi.advanceTimersByTimeAsync(39999);
    expect(fail).toHaveBeenCalledTimes(3);
    stop();
  });
});
