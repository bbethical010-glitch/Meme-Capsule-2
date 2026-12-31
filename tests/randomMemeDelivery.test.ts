import { describe, expect, it } from "vitest";
import {
  getDailyMeme,
  getRandomMeme,
  handleD1Error,
  type D1MemeRow,
  type Env,
} from "../functions/_shared/d1r2";
import { onRequestGet as onRequestCatalogGet } from "../functions/api/catalog";
import { onRequestGet } from "../functions/api/memes/random";
import { onRequestGet as onRequestRandomMemeGet } from "../functions/api/random-meme";

type QueryCall = { sql: string; values: unknown[] };

const memeRow: D1MemeRow = {
  id: "meme-keep-001",
  title: "Test meme",
  image_url: "https://cdn.example/meme.jpg",
  storage_path: null,
  source_link: null,
  category: "Test",
  tags: "[]",
  is_nsfw: 0,
  rarity: "Common",
  status: "active",
  curation_status: "keep",
  media_type: "image",
  input_method: "upload",
  is_active: 1,
  uploaded_at: "2026-01-01T00:00:00.000Z",
  share_text: "Test",
  rights_note: "reviewed",
  shown_count: 0,
  share_count: 0,
  likes_count: 0,
  random_key: 0,
};

const createEnv = (results: Array<D1MemeRow | null>) => {
  const calls: QueryCall[] = [];
  let resultIndex = 0;
  const DB = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          calls.push({ sql, values });
          const result = results[resultIndex++];
          return {
            first: async <T>() => (result ?? null) as T | null,
          };
        },
        all: async <T>() => {
          if (sql === "PRAGMA table_info(moderation_holds)" || sql === "PRAGMA table_info(cache_revisions)") return { results: [] };
          calls.push({ sql, values: [] });
          return { results: results as unknown as T[] };
        },
      };
    },
  };
  return { env: { DB } as unknown as Env, calls };
};

describe("random meme delivery", () => {
  it("uses indexed random-key range sampling with the strict keep gate and 100 bound excludes", async () => {
    const excludeIds = Array.from({ length: 100 }, (_value, index) => `meme-${index}`);
    const { env, calls } = createEnv([memeRow]);

    await getRandomMeme(env, { excludeIds });

    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("m.is_active = 1");
    expect(calls[0].sql).toContain("m.status = 'active'");
    expect(calls[0].sql).toContain("m.corpus_status = 'active'");
    expect(calls[0].sql).toContain("f.corpus_status = 'keep'");
    expect(calls[0].sql).toContain("m.is_nsfw = 0");
    expect(calls[0].sql).not.toContain("m.is_nsfw IS NULL");
    expect(calls[0].sql).toContain("LOWER(m.category) != 'archived'");
    expect(calls[0].sql).toContain("m.id NOT IN");
    expect(calls[0].sql).not.toMatch(/COUNT\s*\(|OFFSET/i);
    expect(calls[0].values).toHaveLength(100);
  });

  it("falls back to an unexcluded range query when exclusions exhaust the pool", async () => {
    const { env, calls } = createEnv([null, null, memeRow]);

    const meme = await getRandomMeme(env, { excludeIds: ["meme-keep-001"] });

    expect(meme?.id).toBe("meme-keep-001");
    expect(calls).toHaveLength(3);
    expect(calls[0].sql).toContain("m.id NOT IN");
    expect(calls[1].sql).toContain("m.id NOT IN");
    expect(calls[2].sql).not.toContain("m.id NOT IN");
    expect(calls.every(({ sql }) => sql.includes("f.corpus_status = 'keep'"))).toBe(true);
  });

  it("sanitizes and caps exclusions for /api/memes/random", async () => {
    const { env, calls } = createEnv([memeRow]);
    const exclude = Array.from({ length: 102 }, (_value, index) => `id${index}!`).join(",");
    const context: Parameters<typeof onRequestGet>[0] = {
      request: new Request(`https://example.test/api/memes/random?exclude=${encodeURIComponent(exclude)}`),
      env,
      params: {},
      data: {},
      waitUntil: () => undefined,
      next: async () => new Response(),
    };

    const response = await onRequestGet(context);

    expect(calls[0].values).toHaveLength(100);
    expect(calls[0].values[0]).toBe("id0");
    expect(calls[0].values[99]).toBe("id99");
    expect(response.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store, no-cache, must-revalidate");
  });

  it("applies explicit JSON and no-cache headers to /api/random-meme", async () => {
    const { env } = createEnv([memeRow]);
    const context: Parameters<typeof onRequestRandomMemeGet>[0] = {
      request: new Request("https://example.test/api/random-meme"),
      env,
      params: {},
      data: {},
      waitUntil: () => undefined,
      next: async () => new Response(),
    };

    const response = await onRequestRandomMemeGet(context);

    expect(response.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store, no-cache, must-revalidate");
  });

  it("does not select the missing likes_count column in /api/catalog", async () => {
    const { env, calls } = createEnv([memeRow]);
    const context: Parameters<typeof onRequestCatalogGet>[0] = {
      request: new Request("https://example.test/api/catalog"),
      env,
      params: {},
      data: {},
      waitUntil: () => undefined,
      next: async () => new Response(),
    };

    const response = await onRequestCatalogGet(context);

    expect(response.status).toBe(200);
    expect(calls[0].sql).not.toContain("likes_count");
    expect(calls[0].sql).toContain("f.corpus_status = 'keep'");
  });

  it("adds permissive CORS to D1 error responses", () => {
    const response = handleD1Error(new Error("database unavailable"));

    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("caches /api/catalog and /api/daily-meme in KV and returns 304 Not Modified on matching ETag", async () => {
    const { env, calls } = createEnv([memeRow]);
    const kvStore = new Map<string, string>();
    const kv = {
      get: async (k: string) => kvStore.get(k) ?? null,
      put: async (k: string, v: string) => {
        kvStore.set(k, v);
      },
      delete: async (k: string) => {
        kvStore.delete(k);
      },
      list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
    } as unknown as KVNamespace;
    const cachedEnv = { ...env, ANALYTICS_KV: kv };

    // 1. Cold /api/catalog read populates KV and emits ETag
    const res1 = await onRequestCatalogGet({
      request: new Request("https://example.test/api/catalog"),
      env: cachedEnv,
      params: {},
      data: {},
      waitUntil: () => undefined,
      next: async () => new Response(),
    });
    expect(res1.status).toBe(200);
    const etag = res1.headers.get("ETag");
    expect(etag).toMatch(/^"cat-1-[0-9a-f]{16}"$/);
    expect(calls).toHaveLength(1);

    // 2. Repeat request with matching If-None-Match gets 304 Not Modified without reloading the catalog rows.
    const res2 = await onRequestCatalogGet({
      request: new Request("https://example.test/api/catalog", {
        headers: { "If-None-Match": etag! },
      }),
      env: cachedEnv,
      params: {},
      data: {},
      waitUntil: () => undefined,
      next: async () => new Response(),
    });
    expect(res2.status).toBe(304);
    expect(res2.headers.get("ETag")).toBe(etag);
    expect(calls).toHaveLength(1);

    // 3. Daily meme uses KV cache cleanly after cold DB read
    const d1 = await getDailyMeme(cachedEnv);
    expect(d1?.id).toBe("meme-keep-001");
    expect(calls).toHaveLength(2);

    const d2 = await getDailyMeme(cachedEnv);
    expect(d2?.id).toBe("meme-keep-001");
    expect(calls).toHaveLength(2);
  });
});
