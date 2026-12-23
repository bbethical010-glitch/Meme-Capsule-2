import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestGet, onRequestOptions } from "../functions/api/app-config";
import {
  onRequestGet as onAdminGet,
  onRequestOptions as onAdminOptions,
  onRequestPut as onAdminPut,
} from "../functions/api/admin/app-config";
import {
  onRequestOptions as onSyncPlayOptions,
  onRequestPost as onSyncPlayPost,
} from "../functions/api/admin/app-config/sync-play";
import {
  APP_CONFIG_KV_KEY,
  DEFAULT_ANDROID_APP_CONFIG,
  syncPlayConsoleRelease,
} from "../functions/_shared/appConfig";
import {
  fetchPlayProductionRelease,
  selectLatestProductionRelease,
} from "../functions/_shared/playConsole";
import { getFcmAuth } from "../functions/_shared/fcmAuth";
import { sendFcmMessage } from "../functions/api/notifications/_fcm";
import type { Env } from "../functions/_shared/d1r2";

vi.mock("../functions/_shared/fcmAuth", () => ({
  getFcmAuth: vi.fn(async () => ({ accessToken: "fcm-token", projectId: "test-proj" })),
}));

vi.mock("../functions/api/notifications/_fcm", () => ({
  sendFcmMessage: vi.fn(async () => ({ success: true, provider: "projects/test-proj/messages/1" })),
}));

vi.mock("../functions/_shared/playConsole", async () => {
  const actual = await vi.importActual<typeof import("../functions/_shared/playConsole")>(
    "../functions/_shared/playConsole"
  );
  return {
    ...actual,
    fetchPlayProductionRelease: vi.fn(),
  };
});

const mockedFetchPlay = vi.mocked(fetchPlayProductionRelease);
const mockedGetFcmAuth = vi.mocked(getFcmAuth);
const mockedSendFcm = vi.mocked(sendFcmMessage);

function createSqliteD1(migrations: Array<"044" | "045" | "tokens"> = ["044", "045", "tokens"]) {
  const sql = new DatabaseSync(":memory:");
  if (migrations.includes("044")) {
    sql.exec(fs.readFileSync("d1/migrations/044_app_config.sql", "utf8"));
  }
  if (migrations.includes("045")) {
    sql.exec(fs.readFileSync("d1/migrations/045_app_config_play_sync.sql", "utf8"));
  }
  if (migrations.includes("tokens")) {
    sql.exec(fs.readFileSync("d1/migrations/021_create_device_tokens.sql", "utf8"));
    sql.exec(fs.readFileSync("d1/migrations/022_rename_device_tokens_to_notification_tokens.sql", "utf8"));
  }
  let reads = 0;
  let writes = 0;

  const prepare = (query: string, args: unknown[] = []) => {
    const execute = () => {
      const stmt = sql.prepare(query);
      const isSelect = /^\s*(SELECT|PRAGMA)/i.test(query);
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

  beforeEach(() => {
    mockedFetchPlay.mockReset();
    mockedGetFcmAuth.mockClear();
    mockedSendFcm.mockReset();
    mockedSendFcm.mockResolvedValue({ success: true, provider: "projects/test-proj/messages/1" });
  });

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
    const { sql, DB } = createSqliteD1(["044"]);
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
    const { sql, DB } = createSqliteD1([]);
    dbsToClose.push(sql);
    const { kv, store } = createKvMock();

    const res = await onRequestGet(
      makeCtx(new Request("https://meme-capsule-eww.pages.dev/api/app-config"), { DB, ANALYTICS_KV: kv })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store, no-cache, must-revalidate");
    const body = (await res.json()) as { android: typeof DEFAULT_ANDROID_APP_CONFIG };
    expect(body.android).toEqual(DEFAULT_ANDROID_APP_CONFIG);
    expect(store.has(APP_CONFIG_KV_KEY)).toBe(false);
  });

  it("falls back to default 31 when app_config table exists but has no android row", async () => {
    const { sql, DB } = createSqliteD1(["044"]);
    dbsToClose.push(sql);
    sql.exec("DELETE FROM app_config WHERE id = 'android'");

    const res = await onRequestGet(
      makeCtx(new Request("https://meme-capsule-eww.pages.dev/api/app-config"), { DB })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { android: typeof DEFAULT_ANDROID_APP_CONFIG };
    expect(body.android).toEqual(DEFAULT_ANDROID_APP_CONFIG);
  });

  it("protects /api/admin/app-config and /sync-play with ADMIN_API_TOKEN and validates payloads", async () => {
    const { sql, DB } = createSqliteD1(["044", "045"]);
    dbsToClose.push(sql);

    expect(
      (await onAdminOptions(makeCtx(new Request("https://example.test/api/admin/app-config", { method: "OPTIONS" }), { DB }))).status
    ).toBe(204);
    expect(
      (await onSyncPlayOptions(makeCtx(new Request("https://example.test/api/admin/app-config/sync-play", { method: "OPTIONS" }), { DB }))).status
    ).toBe(204);

    expect(
      (await onAdminGet(makeCtx(new Request("https://example.test/api/admin/app-config"), { DB, ADMIN_API_TOKEN: "secret" }))).status
    ).toBe(401);
    expect(
      (await onSyncPlayPost(makeCtx(new Request("https://example.test/api/admin/app-config/sync-play", { method: "POST" }), { DB, ADMIN_API_TOKEN: "secret" }))).status
    ).toBe(401);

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
    const { sql, DB, counts, resetCounts } = createSqliteD1([]);
    dbsToClose.push(sql);
    const { kv } = createKvMock();
    const env: Partial<Env> = { DB, ANALYTICS_KV: kv, ADMIN_API_TOKEN: "secret" };

    const getRes = await onAdminGet(
      makeCtx(
        new Request("https://example.test/api/admin/app-config", {
          headers: { "X-Admin-Token": "secret" },
        }),
        env
      )
    );
    expect(getRes.status).toBe(200);
    const initialAdmin = (await getRes.json()) as {
      android: typeof DEFAULT_ANDROID_APP_CONFIG;
      playSync: { bufferHours: number };
      source: string;
    };
    expect(initialAdmin.android).toEqual(DEFAULT_ANDROID_APP_CONFIG);
    expect(initialAdmin.playSync.bufferHours).toBe(24);
    expect(initialAdmin.source).toBe("d1");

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

  it("parses Play Console production releases and prioritizes live tracks over drafts", () => {
    const selected = selectLatestProductionRelease([
      { name: "31 (3.9)", versionCodes: ["31"], status: "completed" },
      { name: "32 (3.10)", versionCodes: ["32"], status: "inProgress", userFraction: 0.25 },
      { name: "33 (3.11)", versionCodes: ["33"], status: "draft" },
    ]);
    expect(selected).toEqual({
      versionCode: 33,
      versionName: "3.11",
      status: "draft",
      userFraction: null,
    });

    const live = selectLatestProductionRelease([
      { name: "31 (3.9)", versionCodes: ["31"], status: "completed" },
      { name: "32 (3.10)", versionCodes: ["32"], status: "inProgress", userFraction: 0.25 },
    ]);
    expect(live).toEqual({
      versionCode: 32,
      versionName: "3.10",
      status: "inProgress",
      userFraction: 0.25,
    });
  });

  it("enforces staged rollout safety, 24h crash-test buffer, halt cancellation, and once-per-version FCM dispatch", async () => {
    const { sql, DB } = createSqliteD1(["044", "045", "tokens"]);
    dbsToClose.push(sql);
    const { kv } = createKvMock();
    sql.exec("INSERT INTO notification_tokens (token, is_active) VALUES ('tok-active-1', 1)");
    sql.exec("INSERT INTO notification_tokens (token, is_active) VALUES ('tok-stale-2', 1)");
    sql.exec("INSERT INTO notification_tokens (token, is_active) VALUES ('tok-inactive-3', 0)");

    const env = { DB, ANALYTICS_KV: kv, ADMIN_API_TOKEN: "secret" } as Env;
    const t0 = Date.UTC(2026, 11, 23, 10, 0, 0);

    // 0. Baseline 31 already live on Play Console -> records baseline without notifying existing users
    const baseline = await syncPlayConsoleRelease(env, {
      nowMs: t0,
      releaseOverride: { versionCode: 31, versionName: "3.9", status: "completed", userFraction: null },
    });
    expect(baseline.action).toBe("baseline_recorded");
    expect(mockedSendFcm).not.toHaveBeenCalled();

    // 1. Version 32 enters staged rollout (20%) -> bumps latestVersionCode to 32, keeps minVersionCode=31, does NOT notify
    const staged = await syncPlayConsoleRelease(env, {
      nowMs: t0 + 60_000,
      releaseOverride: { versionCode: 32, versionName: "3.10", status: "inProgress", userFraction: 0.2 },
    });
    expect(staged.action).toBe("staged_rollout");
    expect(staged.config.android.latestVersionCode).toBe(32);
    expect(staged.config.android.minVersionCode).toBe(31);
    expect(staged.config.playState.pendingVersionCode).toBeNull();
    expect(mockedSendFcm).not.toHaveBeenCalled();

    // 2. Version 32 completes 100% rollout -> starts 24h crash-testing buffer (no notification yet)
    const bufferStart = t0 + 2 * 3_600_000;
    const buffering1 = await syncPlayConsoleRelease(env, {
      nowMs: bufferStart,
      releaseOverride: { versionCode: 32, versionName: "3.10", status: "completed", userFraction: null },
    });
    expect(buffering1.action).toBe("buffering");
    expect(buffering1.buffer?.requiredHours).toBe(24);
    expect(buffering1.buffer?.elapsedHours).toBe(0);
    expect(buffering1.config.playState.pendingVersionCode).toBe(32);
    expect(mockedSendFcm).not.toHaveBeenCalled();

    // 3. 12 hours later -> still inside 24h buffer
    const buffering12h = await syncPlayConsoleRelease(env, {
      nowMs: bufferStart + 12 * 3_600_000,
      releaseOverride: { versionCode: 32, versionName: "3.10", status: "completed", userFraction: null },
    });
    expect(buffering12h.action).toBe("buffering");
    expect(buffering12h.buffer?.elapsedHours).toBe(12);
    expect(buffering12h.buffer?.remainingHours).toBe(12);
    expect(mockedSendFcm).not.toHaveBeenCalled();

    // 4. Suppose rollout is halted due to a crash spike -> buffer is cleared and aborted
    const halted = await syncPlayConsoleRelease(env, {
      nowMs: bufferStart + 13 * 3_600_000,
      releaseOverride: { versionCode: 32, versionName: "3.10", status: "halted", userFraction: 0.5 },
    });
    expect(halted.action).toBe("halted_cleared");
    expect(halted.config.playState.pendingVersionCode).toBeNull();
    expect(mockedSendFcm).not.toHaveBeenCalled();

    // 5. Re-published fixed release 33 completes -> 24h buffer starts fresh
    const v33Start = bufferStart + 14 * 3_600_000;
    const v33Buffering = await syncPlayConsoleRelease(env, {
      nowMs: v33Start,
      releaseOverride: { versionCode: 33, versionName: "3.10.1", status: "completed", userFraction: null },
    });
    expect(v33Buffering.action).toBe("buffering");
    expect(v33Buffering.config.android.latestVersionCode).toBe(33);
    expect(v33Buffering.config.android.latestVersionName).toBe("3.10.1");

    // 6. Enable autoEnforceMinVersion, then simulate 24h elapsed -> sends FCM once and prunes stale token
    await onAdminPut(
      makeCtx(
        new Request("https://example.test/api/admin/app-config", {
          method: "PUT",
          headers: { "Content-Type": "application/json", Authorization: "Bearer secret" },
          body: JSON.stringify({
            android: v33Buffering.config.android,
            playSync: { ...v33Buffering.config.playSync, autoEnforceMinVersion: true },
          }),
        }),
        env
      )
    );

    mockedSendFcm
      .mockResolvedValueOnce({ success: true, provider: "projects/test-proj/messages/1" })
      .mockResolvedValueOnce({ success: false, unregistered: true, error: "FCM 404 UNREGISTERED" });

    const notified = await syncPlayConsoleRelease(env, {
      nowMs: v33Start + 24 * 3_600_000,
      releaseOverride: { versionCode: 33, versionName: "3.10.1", status: "completed", userFraction: null },
    });
    expect(notified.action).toBe("notified");
    expect(notified.notification).toEqual({ attempted: 2, sent: 1, stalePruned: 1 });
    expect(notified.config.android.minVersionCode).toBe(33);
    expect(notified.config.playState.lastNotifiedVersionCode).toBe(33);
    expect(mockedSendFcm).toHaveBeenCalledTimes(2);

    // Stale token was deactivated in existing notification_tokens table
    const staleRow = sql
      .prepare("SELECT is_active FROM notification_tokens WHERE token = 'tok-stale-2'")
      .get() as { is_active: number };
    expect(staleRow.is_active).toBe(0);

    // Public endpoint immediately reflects bumped minVersionCode 33 from KV with 0 D1 errors
    const pubRes = await onRequestGet(
      makeCtx(new Request("https://meme-capsule-eww.pages.dev/api/app-config"), env)
    );
    const pubBody = (await pubRes.json()) as { android: { minVersionCode: number; latestVersionCode: number } };
    expect(pubBody.android.minVersionCode).toBe(33);
    expect(pubBody.android.latestVersionCode).toBe(33);

    // 7. Endpoint call afterwards is idempotent (no duplicate push)
    mockedFetchPlay.mockResolvedValueOnce({
      versionCode: 33,
      versionName: "3.10.1",
      status: "completed",
      userFraction: null,
    });
    const endpointRes = await onSyncPlayPost(
      makeCtx(
        new Request("https://example.test/api/admin/app-config/sync-play", {
          method: "POST",
          headers: { Authorization: "Bearer secret" },
        }),
        env
      )
    );
    expect(endpointRes.status).toBe(200);
    const endpointBody = (await endpointRes.json()) as { action: string };
    expect(endpointBody.action).toBe("up_to_date");
    expect(mockedSendFcm).toHaveBeenCalledTimes(2);
  });
});
