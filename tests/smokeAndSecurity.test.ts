import { beforeEach, describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { onRequestGet as healthGet } from "../functions/api/health";
import { onRequestGet as curateExportGet } from "../functions/api/curate/export";
import { onRequestGet as curateListGet } from "../functions/api/curate/list";
import { onRequestGet as adminMemesGet } from "../functions/api/admin/memes";
import { onRequestGet as adminSummaryGet } from "../functions/api/admin/corpus/summary";
import { onRequestGet as superSummaryGet } from "../functions/api/curate/super/summary";
import { onRequestPost as notifRegisterPost } from "../functions/api/notifications/register";
import { onRequestPost as likePost } from "../functions/api/like";
import { onRequestPost as contactPost } from "../functions/api/contact";
import { resetMemoryRateLimitsForTest } from "../functions/_shared/rateLimitMemory";
import type { Env } from "../functions/_shared/d1r2";

function makeSqliteDb(sqlite: DatabaseSync): D1Database {
  const wrap = (sql: string, params: unknown[] = []) => ({
    bind: (...next: unknown[]) => wrap(sql, next),
    first: async <T = Record<string, unknown>>(col?: string): Promise<T | null> => {
      const row = (sqlite.prepare(sql).get(...(params as any[])) as Record<string, unknown> | undefined) ?? null;
      if (!row) return null;
      return (col ? row[col] : row) as T;
    },
    all: async <T = Record<string, unknown>>() => ({
      results: sqlite.prepare(sql).all(...(params as any[])) as T[],
      success: true,
      meta: { duration: 0 },
    }),
    run: async () => {
      const info = sqlite.prepare(sql).run(...(params as any[]));
      return {
        results: [],
        success: true,
        meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0), duration: 0 },
      };
    },
  });
  return {
    prepare: (sql: string) => wrap(sql),
    batch: async (stmts: any[]) => Promise.all(stmts.map((s) => s.run())),
    exec: async (sql: string) => {
      sqlite.exec(sql);
    },
  } as unknown as D1Database;
}

describe("Smoke, Auth & Rate-Limiting Regression Suite", () => {
  beforeEach(() => {
    resetMemoryRateLimitsForTest();
  });

  it("GET /api/health returns 200 with binding readiness and 503 when D1 fails", async () => {
    const sqlite = new DatabaseSync(":memory:");
    const okEnv = {
      DB: makeSqliteDb(sqlite),
      MEMES_BUCKET: {} as R2Bucket,
      ANALYTICS_KV: {} as KVNamespace,
    } as Env;

    const okRes = await healthGet({ request: new Request("https://example.test/api/health"), env: okEnv } as any);
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Cache-Control")).toContain("no-store");
    expect(await okRes.json()).toMatchObject({
      ok: true,
      status: "healthy",
      bindings: { db: true, r2: true, kv: true },
    });

    const failingEnv = {
      DB: {
        prepare: () => ({
          first: async () => {
            throw new Error("D1 unreachable");
          },
        }),
      },
    } as unknown as Env;

    const failRes = await healthGet({ request: new Request("https://example.test/api/health"), env: failingEnv } as any);
    expect(failRes.status).toBe(503);
    expect(await failRes.json()).toMatchObject({
      ok: false,
      status: "degraded",
      error: "D1 unreachable",
    });
  });

  it("enforces authentication (401) across protected admin and curation endpoints", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`
      CREATE TABLE cat_users (id TEXT PRIMARY KEY, username TEXT, display_name TEXT, role TEXT, is_active INTEGER);
      CREATE TABLE cat_sessions (token TEXT PRIMARY KEY, user_id TEXT, expires_at TEXT);
      CREATE TABLE memes (id TEXT PRIMARY KEY, title TEXT, image_url TEXT, storage_path TEXT, corpus_status TEXT, uploaded_at TEXT);
      CREATE TABLE meme_curation (id TEXT PRIMARY KEY, meme_id TEXT, user_id TEXT, corpus_status TEXT, duplicate_of TEXT, topics TEXT, tone TEXT, humour_mechanisms TEXT, curator_note TEXT, reviewed_at TEXT, updated_at TEXT);
      CREATE TABLE meme_force_removals (meme_id TEXT PRIMARY KEY);
      INSERT INTO cat_users VALUES ('u-j1', 'judge1', 'Judge 1', 'judge', 1);
      INSERT INTO cat_sessions VALUES ('valid-judge-tok', 'u-j1', '2099-01-01T00:00:00Z');
      INSERT INTO memes VALUES ('m1', 'Test Meme', NULL, 'm/1.png', 'archive', '2026-12-01T00:00:00Z');
      INSERT INTO meme_curation VALUES ('c1', 'm1', 'u-j1', 'keep', NULL, '["Food"]', 'Wholesome', '["Relatability"]', 'Good', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
    `);
    const env = { DB: makeSqliteDb(sqlite), ADMIN_API_TOKEN: "adm-secret" } as Env;

    const unauthRequests = [
      curateExportGet({ request: new Request("https://example.test/api/curate/export?format=json"), env } as any),
      curateListGet({ request: new Request("https://example.test/api/curate/list"), env } as any),
      adminMemesGet({ request: new Request("https://example.test/api/admin/memes"), env } as any),
      adminSummaryGet({ request: new Request("https://example.test/api/admin/corpus/summary"), env } as any),
      superSummaryGet({ request: new Request("https://example.test/api/curate/super/summary"), env } as any),
    ];

    const responses = await Promise.all(unauthRequests);
    for (const res of responses) {
      expect(res.status).toBe(401);
    }

    // Valid judge session succeeds on /api/curate/export and /api/curate/list
    const exportOk = await curateExportGet({
      request: new Request("https://example.test/api/curate/export?format=csv", {
        headers: { Authorization: "Bearer valid-judge-tok" },
      }),
      env,
    } as any);
    expect(exportOk.status).toBe(200);
    expect(await exportOk.text()).toContain("Test Meme");

    const listOk = await curateListGet({
      request: new Request("https://example.test/api/curate/list", {
        headers: { Authorization: "Bearer valid-judge-tok" },
      }),
      env,
    } as any);
    expect(listOk.status).toBe(200);
    expect(((await listOk.json()) as any).memes).toHaveLength(1);
  });

  it("enforces per-IP rate limits (429 + Retry-After) on public write endpoints", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`
      CREATE TABLE notification_tokens (token TEXT PRIMARY KEY, platform TEXT, app_version TEXT, is_active INTEGER, updated_at TEXT);
      CREATE TABLE memes (id TEXT PRIMARY KEY, likes_count INTEGER DEFAULT 0);
    `);
    const env = { DB: makeSqliteDb(sqlite), RESEND_API_KEY: "re_test" } as unknown as Env & { RESEND_API_KEY: string };

    // 1. /api/notifications/register allows 20 requests/min per IP, rejects 21st
    for (let i = 0; i < 20; i++) {
      const r = await notifRegisterPost({
        request: new Request("https://example.test/api/notifications/register", {
          method: "POST",
          headers: { "CF-Connecting-IP": "203.0.113.10", "Content-Type": "application/json" },
          body: JSON.stringify({ token: `fcm-token-long-enough-${i}` }),
        }),
        env,
      } as any);
      expect(r.status).toBe(200);
    }
    const notifBlocked = await notifRegisterPost({
      request: new Request("https://example.test/api/notifications/register", {
        method: "POST",
        headers: { "CF-Connecting-IP": "203.0.113.10", "Content-Type": "application/json" },
        body: JSON.stringify({ token: "fcm-token-long-enough-21" }),
      }),
      env,
    } as any);
    expect(notifBlocked.status).toBe(429);
    expect(notifBlocked.headers.get("Retry-After")).toBeTruthy();

    // 2. /api/like allows 60 requests/min per IP, rejects 61st
    for (let i = 0; i < 60; i++) {
      const r = await likePost({
        request: new Request("https://example.test/api/like", {
          method: "POST",
          headers: { "CF-Connecting-IP": "203.0.113.11", "Content-Type": "application/json" },
          body: JSON.stringify({ id: "missing-meme", action: "like" }),
        }),
        env,
      } as any);
      expect(r.status).toBe(200);
    }
    const likeBlocked = await likePost({
      request: new Request("https://example.test/api/like", {
        method: "POST",
        headers: { "CF-Connecting-IP": "203.0.113.11", "Content-Type": "application/json" },
        body: JSON.stringify({ id: "missing-meme", action: "like" }),
      }),
      env,
    } as any);
    expect(likeBlocked.status).toBe(429);

    // 3. /api/contact allows 5 requests/5m per IP, rejects 6th
    for (let i = 0; i < 5; i++) {
      const r = await contactPost({
        request: new Request("https://example.test/api/contact", {
          method: "POST",
          headers: { "CF-Connecting-IP": "203.0.113.12", "Content-Type": "application/json" },
          body: JSON.stringify({ name: "User", email: "user@example.com", message: "Hi", _hp: "bot" }),
        }),
        env: env as any,
      });
      expect(r.status).toBe(200);
    }
    const contactBlocked = await contactPost({
      request: new Request("https://example.test/api/contact", {
        method: "POST",
        headers: { "CF-Connecting-IP": "203.0.113.12", "Content-Type": "application/json" },
        body: JSON.stringify({ name: "User", email: "user@example.com", message: "Hi" }),
      }),
      env: env as any,
    });
    expect(contactBlocked.status).toBe(429);
  });
});
