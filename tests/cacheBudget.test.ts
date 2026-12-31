import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPublicAppConfig } from "../functions/_shared/appConfig";
import { allowBotCacheWrite, cacheMode, limits } from "../functions/_shared/cacheBudget";
import {
  catalogCacheKey,
  dailyCacheKey,
  invalidateCorpusCaches,
  readThroughCorpusCache,
  withCorpusInvalidationBatch,
} from "../functions/_shared/corpusCache";
import type { Env } from "../functions/_shared/d1r2";
import { onRequestGet } from "../functions/api/catalog";

let sql: DatabaseSync;
let store: Map<string, string>;
const get = vi.fn(async (key: string, format: string) => {
  const value = store.get(key) ?? null;
  return value && format === "json" ? JSON.parse(value) : value;
});
const put = vi.fn(async (key: string, value: string, _options: unknown) => {
  store.set(key, value);
});

// Independent binding identities, shared durable database and KV.
function worker(): Env {
  const prepare = (query: string, args: string[] = []) => ({
    bind: (...values: string[]) => prepare(query, values),
    all: async () => ({ results: sql.prepare(query).all(...args) }),
    first: async () => sql.prepare(query).get(...args) ?? null,
    run: async () => ({ meta: sql.prepare(query).run(...args) }),
  });
  return { DB: { prepare }, ANALYTICS_KV: { get, put } } as unknown as Env;
}
const token = (scope: string) => sql.prepare("SELECT token FROM cache_revisions WHERE scope=?").get(scope)?.token;
const catalog = (env: Env, load: () => Promise<string>, fresh = false, moderation = 0) =>
  readThroughCorpusCache(env, catalogCacheKey(), 300, fresh, load, moderation);

beforeEach(() => {
  vi.clearAllMocks();
  store = new Map();
  sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("d1/schema.sql", "utf8"));
  for (const migration of ["004_curation", "005_curation_final", "044_app_config", "045_app_config_play_sync"]) {
    sql.exec(readFileSync(`d1/migrations/${migration}.sql`, "utf8"));
  }
  sql.exec(`INSERT INTO memes(id,corpus_status,is_active,status,image_url) VALUES ('a','active',1,'active','a.png');
  INSERT INTO meme_curation_final(meme_id,corpus_status) VALUES ('a','keep');`);
  sql.exec(readFileSync("d1/migrations/049_cache_revisions.sql", "utf8"));
});
afterEach(() => {
  sql.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("budgeted caches after migration 049", () => {
  it("coalesces 1,000 votes into one dirty row without shared private reads or writes", async () => {
    const env = worker();
    const draft = sql.prepare("INSERT INTO memes(id,image_url) VALUES (?,?)");
    for (let i = 0; i < 1000; i++) draft.run(String(i), i + ".png");
    const load = vi.fn(async () => ({ votes: sql.prepare("SELECT COUNT(*) AS n FROM meme_curation").get()!.n }));
    const stats = () => readThroughCorpusCache(env, "curate:stats:v1", 60, false, load);
    const first = await stats();
    first.votes = 99;
    expect((await stats()).votes).toBe(0);
    expect(load).toHaveBeenCalledTimes(1);
    const changes = () => Number(sql.prepare("SELECT total_changes() AS n").get()!.n);
    const before = changes();
    const insert = sql.prepare("INSERT INTO meme_curation(meme_id,user_id,corpus_status) VALUES (?,?,'keep')");
    await withCorpusInvalidationBatch(worker(), async (scoped) => {
      for (let i = 0; i < 1000; i++) {
        insert.run(String(i), "judge1");
        await invalidateCorpusCaches(scoped, { privateOnly: true });
      }
    });
    expect(changes() - before).toBe(1001);
    expect(token("curation")).toBeNull();
    expect((await stats()).votes).toBe(1000);
    expect(get).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("keeps public entries across private votes but immediately filters NSFW after commit, even with stale KV", async () => {
    const env = worker();
    const list = async (binding: Env) => {
      const response = await onRequestGet({
        env: binding,
        request: new Request("https://example.test/api/catalog"),
      } as never);
      expect(response.status).toBe(200);
      return ((await response.json()) as { total: number }).total;
    };
    expect(await list(env)).toBe(1);
    const prior = token("delivery");
    sql.exec(
      "INSERT INTO meme_curation(meme_id,user_id,corpus_status) VALUES ('a','judge1','keep'); BEGIN; UPDATE memes SET is_nsfw=1; ROLLBACK;",
    );
    expect(token("delivery")).toBe(prior);
    expect(await list(worker())).toBe(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][2]).toEqual({ expirationTtl: 3600 });
    const stale = new Map(store);
    sql.exec("UPDATE memes SET is_nsfw=1");
    expect(await list(env)).toBe(0);
    store = stale;
    expect(await list(worker())).toBe(0);
    sql.exec("UPDATE memes SET is_nsfw=0; DELETE FROM meme_curation_final");
    expect(await list(env)).toBe(0);
  });

  it("checks the independent moderation revision and avoids publishing fresh or racing loads", async () => {
    const env = worker();
    const load = vi.fn(async () => "initial");
    await Promise.all([catalog(env, load), catalog(env, load)]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(await catalog(env, async () => "held", false, 1)).toBe("held");
    expect(await catalog(env, async () => "fresh", true, 1)).toBe("fresh");
    expect(get).toHaveBeenCalledTimes(2);
    expect(put).toHaveBeenCalledTimes(2);
    await catalog(
      env,
      async () => {
        sql.exec("UPDATE memes SET status='archived'");
        return "stale";
      },
      false,
      2,
    );
    expect(put).toHaveBeenCalledTimes(2);
    expect(await catalog(env, async () => "hidden", false, 2)).toBe("hidden");
  });

  it("invalidates app config across Workers only when public settings change", async () => {
    const env = worker();
    expect((await getPublicAppConfig(env)).android.minVersionCode).toBe(31);
    sql.exec("UPDATE app_config SET updated_at='later',last_synced_at='later',title=title");
    await getPublicAppConfig(worker());
    expect(put).toHaveBeenCalledTimes(1);
    sql.exec("UPDATE app_config SET min_version_code=42,latest_version_code=42,force_update=1");
    expect((await getPublicAppConfig(env)).android).toMatchObject({ minVersionCode: 42, forceUpdate: true });
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("honors the final read lease and write across cold isolates and resets on UTC rollover", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T23:59:59Z"));
    sql
      .prepare("UPDATE cache_kv_budget SET day='2026-01-01',reads=?,writes=? WHERE component='catalog'")
      .run(limits.catalog.reads - 16, limits.catalog.writes - 1);
    const workers = Array.from({ length: 10 }, worker);
    const load = async () => "result";
    expect(await Promise.all(workers.map((env) => catalog(env, load)))).toEqual(Array(10).fill("result"));
    expect(get).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    sql.exec("UPDATE memes SET title='new'");
    await Promise.all(workers.map((env) => catalog(env, load)));
    expect(put).toHaveBeenCalledTimes(1);
    const counts = () => sql.prepare("SELECT reads,writes FROM cache_kv_budget WHERE component='catalog'").get();
    expect(counts()).toEqual(limits.catalog);
    vi.setSystemTime(new Date("2026-01-02T00:00:00Z"));
    sql.exec("UPDATE memes SET title='newer'");
    await catalog(workers[0], load);
    expect(counts()).toEqual({ reads: 16, writes: 1 });
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("isolates daily and app allowances and falls back to D1 with no budget", async () => {
    sql
      .prepare("UPDATE cache_kv_budget SET day=?,reads=?,writes=? WHERE component='daily'")
      .run(new Date().toISOString().slice(0, 10), limits.daily.reads, limits.daily.writes);
    const env = worker();
    const load = vi.fn(async () => "daily");
    for (let i = 0; i < 3; i++)
      expect(await readThroughCorpusCache(env, dailyCacheKey("today"), 3600, false, load)).toBe("daily");
    expect(load).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    await getPublicAppConfig(env);
    expect(put).toHaveBeenCalledTimes(1);
    expect(Object.values(limits).reduce((n, b) => n + b.reads, 0)).toBeLessThanOrEqual(80000);
    expect(Object.values(limits).reduce((n, b) => n + b.writes, 0)).toBeLessThanOrEqual(800);
  });

  it("uses 120 public KV fills over a stable UTC day with traffic every five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const env = worker();
    const load = async () => "payload";
    for (let minute = 0; minute < 1440; minute += 5) {
      vi.setSystemTime(Date.UTC(2026, 0, 1, 0, minute));
      for (const nsfw of [false, true]) {
        await readThroughCorpusCache(env, catalogCacheKey(nsfw), 300, false, load);
        await readThroughCorpusCache(env, dailyCacheKey("2026-01-01", nsfw), 3600, false, load);
      }
      await getPublicAppConfig(env);
    }
    expect(get).toHaveBeenCalledTimes(120);
    expect(put).toHaveBeenCalledTimes(120);
    expect(sql.prepare("SELECT SUM(writes) AS n FROM cache_kv_budget").get()?.n).toBe(120);
  });

  it("bounds bot publications independently and still allows public reads", async () => {
    const env = worker();
    const claims = await Promise.all(Array.from({ length: 100 }, () => allowBotCacheWrite(worker().DB)));
    expect(claims.filter(Boolean)).toHaveLength(limits.bots.writes);
    expect(await allowBotCacheWrite(env.DB)).toBe(false);
    expect(await catalog(env, async () => "public")).toBe("public");
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("bypasses stale caches if migration, revision or quota checks fail", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = worker();
    await catalog(env, async () => "old");
    sql.exec("DELETE FROM cache_revisions WHERE scope='ready'");
    expect(await cacheMode(worker().DB)).toBe("bypass");
    sql.exec("UPDATE memes SET title='new'; DROP TABLE cache_kv_budget");
    expect(await catalog(env, async () => "new")).toBe("new");
    sql.exec("DROP TABLE cache_revisions");
    expect(await catalog(env, async () => "uncached")).toBe("uncached");
    expect(put).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(3);
  });
});
