import { describe, expect, it } from "vitest";
import { onRequestPost } from "../archive/analytics/functions/api/analytics/events";
import { onRequestPost as eventsPost } from "../archive/analytics/functions/api/events";
import { bustAnalyticsCache, getCached, setCache } from "../archive/analytics/functions/_shared/analyticsCache";
import { resetMemoryRateLimitsForTest } from "../functions/_shared/rateLimitMemory";

const token = "phase7-test-token";
const userHash = "a".repeat(64);

const createKv = () => {
  const values = new Map<string, string>();
  return {
    async get(key: string) {
      return values.get(key) || null;
    },
    async put(key: string, value: string) {
      values.set(key, value);
    }
  } as unknown as KVNamespace;
};

const createDb = (changes = 1) => {
  const statements: unknown[] = [];
  return {
    statements,
    prepare(sql: string) {
      return {
        bind(...bindings: unknown[]) {
          statements.push({ sql, bindings });
          return { sql, bindings, async all() { return { results: [] }; } };
        }
      };
    },
    async batch(stmts: unknown[]) {
      return stmts.map(() => ({ meta: { changes } }));
    }
  } as unknown as D1Database;
};

const event = (overrides: Record<string, unknown> = {}) => ({
  schema_version: 1,
  event_id: "a1b2c3d4e5f60708",
  event_name: "meme_view",
  user_hash: userHash,
  session_id: "b1c2d3e4f5a60718",
  timestamp_utc: new Date().toISOString(),
  platform: "android",
  app_version: "1.0.0",
  consent_status: "granted",
  consent_version: "v2",
  ...overrides
});

const post = (body: unknown, options: { token?: string; contentType?: string; db?: D1Database } = {}) => {
  const request = new Request("https://example.test/api/analytics/events", {
    method: "POST",
    headers: {
      "Content-Type": options.contentType || "application/json",
      "X-Analytics-App-Token": options.token || token
    },
    body: JSON.stringify(body)
  });
  return onRequestPost({
    request,
    env: {
      DB: options.db || createDb(),
      MEMES_BUCKET: {} as R2Bucket,
      ANALYTICS_APP_TOKEN: token,
      ANALYTICS_KV: createKv()
    }
  } as never);
};

describe("Android analytics ingestion contract", () => {
  it("accepts a valid consented event and persists consent lineage", async () => {
    const db = createDb();
    const response = await post({ events: [event()] }, { db });
    const body = await response.json() as { accepted: number };

    expect(response.status).toBe(200);
    expect(body.accepted).toBe(1);
    expect(JSON.stringify(db.statements)).toContain('"v2"');
  });

  it("rejects invalid consent without writing to D1", async () => {
    const db = createDb();
    const response = await post({ events: [event({ consent_status: "denied" })] }, { db });

    expect(response.status).toBe(400);
    expect(db.statements).toHaveLength(0);
  });

  it("rejects invalid tokens and non-JSON requests", async () => {
    expect((await post({ events: [event()] }, { token: "wrong" })).status).toBe(401);
    expect((await post({ events: [event()] }, { contentType: "text/plain" })).status).toBe(415);
  });

  it("rejects forbidden nested PII and unsupported schema versions", async () => {
    expect((await post({ events: [event({ properties: { nested: { email: "x" } } })] })).status).toBe(400);
    expect((await post({ events: [event({ schema_version: 2 })] })).status).toBe(400);
  });

  it("deduplicates event IDs through conflict-aware result accounting", async () => {
    const response = await post({ events: [event()] }, { db: createDb(0) });
    const body = await response.json() as { accepted: number; rejected: number };

    expect(response.status).toBe(200);
    expect(body.accepted).toBe(0);
    expect(body.rejected).toBe(1);
  });

  it("performs 0 KV writes/gets on healthy telemetry batches and still enforces isolate 429 burst limits", async () => {
    resetMemoryRateLimitsForTest();
    let kvGets = 0;
    let kvPuts = 0;
    const kvSpy = {
      async get() { kvGets++; return null; },
      async put() { kvPuts++; },
    } as unknown as KVNamespace;

    const dbStatements: unknown[] = [];
    const healthyDb = {
      prepare(sql: string) {
        return {
          bind(...bindings: unknown[]) {
            dbStatements.push({ sql, bindings });
            return {
              sql,
              bindings,
              async first() { return null; },
              async all() { return { results: [] }; },
              async run() { return { meta: { changes: 1 } }; },
            };
          },
        };
      },
      async batch(stmts: unknown[]) {
        return stmts.map(() => ({ meta: { changes: 1 } }));
      },
    } as unknown as D1Database;

    const res1 = await onRequestPost({
      request: new Request("https://example.test/api/analytics/events", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Analytics-App-Token": token },
        body: JSON.stringify({ events: [event()] }),
      }),
      env: { DB: healthyDb, MEMES_BUCKET: {} as R2Bucket, ANALYTICS_APP_TOKEN: token, ANALYTICS_KV: kvSpy } as never,
    } as never);
    expect(res1.status).toBe(200);

    // /api/events batch (10/min limit per device)
    const devId = "b".repeat(64);
    const sessId = "11111111-2222-4333-8444-555555555555";
    for (let i = 0; i < 10; i++) {
      const r = await eventsPost({
        request: new Request("https://example.test/api/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            device_id: devId,
            session_id: sessId,
            app_version: "3.9",
            events: [{ meme_id: `m-${i}`, event_type: "view", time_on_meme_ms: 1000, timestamp: Date.now(), sequence: i }],
          }),
        }),
        env: { DB: healthyDb, MEMES_BUCKET: {} as R2Bucket, ANALYTICS_KV: kvSpy } as never,
      } as never);
      expect(r.status).toBe(200);
    }

    const throttled = await eventsPost({
      request: new Request("https://example.test/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_id: devId,
          session_id: sessId,
          app_version: "3.9",
          events: [{ meme_id: "m-over", event_type: "view", time_on_meme_ms: 500, timestamp: Date.now(), sequence: 99 }],
        }),
      }),
      env: { DB: healthyDb, MEMES_BUCKET: {} as R2Bucket, ANALYTICS_KV: kvSpy } as never,
    } as never);
    expect(throttled.status).toBe(429);
    expect(kvGets).toBe(0);
    expect(kvPuts).toBe(0);
  });

  it("invalidates analytics KV cache in O(1) via epoch without kv.list or kv.delete", async () => {
    const store = new Map<string, string>();
    let lists = 0;
    let deletes = 0;
    const kv = {
      async get(k: string) { return store.get(k) ?? null; },
      async put(k: string, v: string) { store.set(k, String(v)); },
      async list() { lists++; return { keys: [] }; },
      async delete() { deletes++; },
    } as unknown as KVNamespace;

    await setCache(kv, "analytics:android:live:summary", { ok: true }, 60);
    expect(await getCached<{ ok: boolean }>(kv, "analytics:android:live:summary")).toEqual({ ok: true });

    await bustAnalyticsCache(kv);
    expect(await getCached<{ ok: boolean }>(kv, "analytics:android:live:summary")).toBeNull();
    expect(lists).toBe(0);
    expect(deletes).toBe(0);
  });
});
