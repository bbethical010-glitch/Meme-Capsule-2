import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { onRequestGet, onRequestOptions } from "../functions/api/app-config";
import {
  onRequestGet as onAdminGet,
  onRequestOptions as onAdminOptions,
  onRequestPut as onAdminPut,
} from "../functions/api/admin/app-config";
import { APP_CONFIG_KV_KEY, DEFAULT_ANDROID_APP_CONFIG } from "../functions/_shared/appConfig";
import type { Env } from "../functions/_shared/d1r2";

function createSqliteD1(withMigration = true) {
  const sql = new DatabaseSync(":memory:");
  if (withMigration) {
    sql.exec(fs.readFileSync("d1/migrations/044_app_config.sql", "utf8"));
  }
  let reads = 0;
  let writes = 0;

  const prepare = (query: string, args: unknown[] = []) => {
    const execute = () => {
      const stmt = sql.prepare(query);
      const isSelect = /^\s*SELECT/i.test(query);
      if (isSelect) {
        reads++;
        const rows = stmt.all(...(args as any[]));
        return { results: rows, success: true, meta: { changes: 0 } };
      }
      writes++;
      const info = stmt.run(...(args as any[]));
      return { results: [], success: true, meta: { changes: Number(info.changes ?? 0) } };
    };
    return {
      bind: (...bound: unknown[]) => prepare(query, bound),
      execute,
      run: async () => execute(),
      all: async () => execute(),
      first: async <T>() => (execute().results[0] ?? null) as T | null,
    };
  };

  const DB = {
    prepare,
    batch: async (stmts: Array<{ execute: () => unknown }>) => {
      sql.exec("BEGIN");
      try {
        const res = stmts.map((s) => s.execute());
        sql.exec("COMMIT");
        return res;
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  } as unknown as D1Database;

  return {
    sql,
    DB,
    counts: () => ({ reads, writes }),
    resetCounts: () => {
      reads = 0;
      writes = 0;
    },
  };
}

function createKvMock() {
  const store = new Map<string, string>();
  let gets = 0;
  let puts = 0;
  const kv = {
    get: async (key: string) => {
      gets++;
      return store.get(key) ?? null;
    },
    put: async (key: string, value: string) => {
      puts++;
      store.set(key, value);
    },
    delete: async (key: string) => {
      store.delete(key);
    },
    list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
  } as unknown as KVNamespace;
  return { kv, store, counts: () => ({ gets, puts }) };
}

function makeCtx(request: Request, env: Partial<Env>) {
  return {
    request,
    env: env as Env,
    params: {},
    data: {},
    waitUntil: () => undefined,
    next: async () => new Response(),
  };
}

describe("GET /api/app-config & /api/admin/app-config", () => {
  const dbsToClose: DatabaseSync[] = [];

  afterEach(() => {
    while (dbsToClose.length > 0) {
      dbsToClose.pop()?.close();
    }
  });

  it("handles OPTIONS preflight with standard CORS headers", async () => {
    const res = await onRequestOptions(
      makeCtx(new Request("https://meme-capsule-eww.pages.dev/api/app-config", { method: "OPTIONS" }), {})
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("GET, OPTIONS");
    expect(res.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type");
  });

  it("returns 200, no-store Cache-Control, CORS headers, and valid default v3.9 (code 31) contract", async () => {
    const { sql, DB } = createSqliteD1(true);
    dbsToClose.push(sql);

    const res = await onRequestGet(
      makeCtx(new Request("https://meme-capsule-eww.pages.dev/api/app-config"), { DB })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("Cache-Control")).toBe("no-store, no-cache, must-revalidate");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("GET, OPTIONS");

    const body = (await res.json()) as { android: Record<string, unknown> };
    expect(body).toEqual({ android: DEFAULT_ANDROID_APP_CONFIG });
    expect(Number.isInteger(body.android.minVersionCode)).toBe(true);
    expect(Number.isInteger(body.android.latestVersionCode)).toBe(true);
    expect(body.android.minVersionCode).toBe(31);
    expect(body.android.latestVersionCode).toBe(31);
    expect(body.android.forceUpdate).toBe(false);
  });

  it("fails open to hardcoded v3.9 (code 31) defaults when app_config table is missing or D1 fails", async () => {
    const { sql, DB } = createSqliteD1(false); // No 044 migration applied
    dbsToClose.push(sql);
    const { kv, store } = createKvMock();

    const res = await onRequestGet(
      makeCtx(new Request("https://meme-capsule-eww.pages.dev/api/app-config"), { DB, ANALYTICS_KV: kv })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store, no-cache, must-revalidate");
    const body = (await res.json()) as { android: typeof DEFAULT_ANDROID_APP_CONFIG };
    expect(body.android).toEqual(DEFAULT_ANDROID_APP_CONFIG);
    // Error fallback must not be cached into KV
    expect(store.has(APP_CONFIG_KV_KEY)).toBe(false);
  });

  it("falls back to default 31 when app_config table exists but has no android row", async () => {
    const { sql, DB } = createSqliteD1(true);
    dbsToClose.push(sql);
    sql.exec("DELETE FROM app_config WHERE id = 'android'");

    const res = await onRequestGet(
      makeCtx(new Request("https://meme-capsule-eww.pages.dev/api/app-config"), { DB })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { android: typeof DEFAULT_ANDROID_APP_CONFIG };
    expect(body.android).toEqual(DEFAULT_ANDROID_APP_CONFIG);
  });

  it("protects /api/admin/app-config with ADMIN_API_TOKEN and validates payloads", async () => {
    const { sql, DB } = createSqliteD1(true);
    dbsToClose.push(sql);

    const optsRes = await onAdminOptions(
      makeCtx(new Request("https://example.test/api/admin/app-config", { method: "OPTIONS" }), { DB })
    );
    expect(optsRes.status).toBe(204);

    const unauthGet = await onAdminGet(
      makeCtx(new Request("https://example.test/api/admin/app-config"), { DB, ADMIN_API_TOKEN: "secret" })
    );
    expect(unauthGet.status).toBe(401);

    const unauthPut = await onAdminPut(
      makeCtx(
        new Request("https://example.test/api/admin/app-config", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ minVersionCode: 32 }),
        }),
        { DB, ADMIN_API_TOKEN: "secret" }
      )
    );
    expect(unauthPut.status).toBe(401);

    // Invalid: latestVersionCode < minVersionCode
    const invalidPut = await onAdminPut(
      makeCtx(
        new Request("https://example.test/api/admin/app-config", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer secret",
          },
          body: JSON.stringify({
            ...DEFAULT_ANDROID_APP_CONFIG,
            minVersionCode: 33,
            latestVersionCode: 32,
          }),
        }),
        { DB, ADMIN_API_TOKEN: "secret" }
      )
    );
    expect(invalidPut.status).toBe(400);
  });

  it("persists admin updates to D1, warms KV, and serves subsequent GET /api/app-config with 0 D1 reads", async () => {
    const { sql, DB, counts, resetCounts } = createSqliteD1(false); // Also verifies ensureAppConfigTable self-healing
    dbsToClose.push(sql);
    const { kv } = createKvMock();
    const env: Partial<Env> = { DB, ANALYTICS_KV: kv, ADMIN_API_TOKEN: "secret" };

    // 1. Admin GET initializes table safely and returns defaults
    const getRes = await onAdminGet(
      makeCtx(
        new Request("https://example.test/api/admin/app-config", {
          headers: { "X-Admin-Token": "secret" },
        }),
        env
      )
    );
    expect(getRes.status).toBe(200);
    const initialAdmin = (await getRes.json()) as { android: typeof DEFAULT_ANDROID_APP_CONFIG; source: string };
    expect(initialAdmin.android).toEqual(DEFAULT_ANDROID_APP_CONFIG);
    expect(initialAdmin.source).toBe("d1");

    // 2. Admin PUT bumps latestVersionCode to 32 (optional update) while keeping minVersionCode at 31
    const updatedPayload = {
      minVersionCode: 31,
      latestVersionCode: 32,
      latestVersionName: "3.10",
      forceUpdate: false,
      title: "NEW UPDATE LIVE",
      message: "v3.10 is now live on Google Play!",
      storeUrl: "https://play.google.com/store/apps/details?id=com.meme.capsule",
    };

    const putRes = await onAdminPut(
      makeCtx(
        new Request("https://example.test/api/admin/app-config", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer secret",
          },
          body: JSON.stringify({ android: updatedPayload }),
        }),
        env
      )
    );
    expect(putRes.status).toBe(200);
    const saved = (await putRes.json()) as { success: boolean; android: typeof updatedPayload };
    expect(saved.success).toBe(true);
    expect(saved.android).toEqual(updatedPayload);

    // 3. Public GET /api/app-config serves the updated config from KV with 0 D1 reads
    resetCounts();
    const publicRes = await onRequestGet(
      makeCtx(new Request("https://meme-capsule-eww.pages.dev/api/app-config"), env)
    );
    expect(publicRes.status).toBe(200);
    expect(publicRes.headers.get("Cache-Control")).toBe("no-store, no-cache, must-revalidate");
    expect(counts().reads).toBe(0);
    const publicBody = (await publicRes.json()) as { android: typeof updatedPayload };
    expect(publicBody.android).toEqual(updatedPayload);
  });
});
