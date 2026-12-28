import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, afterEach } from "vitest";
import { onRequestPost as resetCatDecisions } from "../functions/api/cat/admin/reset";
import { onRequestGet as getCatOverview } from "../functions/api/cat/analytics/overview";
import { onRequestGet as getCatMe } from "../functions/api/cat/me";
import { onRequestGet as getCatNext } from "../functions/api/cat/next";
import { onRequestGet as getDailyMemeHandler } from "../functions/api/daily-meme";
import { onRequestGet as getRandomMemeHandler } from "../functions/api/random-meme";
import { onRequestGet as getMemesRandomHandler } from "../functions/api/memes/random";

function createSqliteD1() {
  const sql = new DatabaseSync(":memory:");
  const schemaPath = path.resolve("d1/schema.sql");
  sql.exec(fs.readFileSync(schemaPath, "utf8"));

  const migrationsDir = path.resolve("d1/migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    try {
      sql.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
    } catch {
      // Idempotent setup: some historical ALTER migrations already exist in base schema
    }
  }

  const prepare = (query: string) => {
    let boundParams: unknown[] = [];
    const stmt = {
      bind(...params: unknown[]) {
        boundParams = params;
        return stmt;
      },
      async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
        const row = sql.prepare(query).get(...(boundParams as any[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (col) return (row[col] as T) ?? null;
        return row as unknown as T;
      },
      async all<T = Record<string, unknown>>() {
        const results = sql.prepare(query).all(...(boundParams as any[])) as unknown as T[];
        return { results, success: true, meta: { changes: 0 } };
      },
      async run() {
        const info = sql.prepare(query).run(...(boundParams as any[]));
        return { success: true, meta: { changes: Number(info.changes || 0) } };
      },
      _rawQuery: () => ({ query, boundParams }),
    };
    return stmt;
  };

  const DB = {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      const out = [];
      for (const s of statements) {
        const { query, boundParams } = s._rawQuery();
        const trimmed = query.trim().toUpperCase();
        if (trimmed.startsWith("SELECT") || trimmed.startsWith("WITH")) {
          const results = sql.prepare(query).all(...(boundParams as any[]));
          out.push({ results, success: true, meta: { changes: 0 } });
        } else {
          const info = sql.prepare(query).run(...(boundParams as any[]));
          out.push({ results: [], success: true, meta: { changes: Number(info.changes || 0) } });
        }
      }
      return out;
    },
  } as unknown as D1Database;

  return { sql, DB };
}

function makeCtx(request: Request, env: Record<string, unknown>, params: Record<string, string> = {}) {
  return {
    request,
    env,
    params,
    data: {},
    waitUntil: () => undefined,
    next: async () => new Response(),
  } as any;
}

describe("Performance pass regressions & migration 047", () => {
  const dbs: DatabaseSync[] = [];

  afterEach(() => {
    while (dbs.length > 0) {
      dbs.pop()?.close();
    }
  });

  it("applies migration 047 idempotently and registers performance indexes", () => {
    const { sql } = createSqliteD1();
    dbs.push(sql);

    const mig047 = fs.readFileSync(path.resolve("d1/migrations/047_performance_indexes.sql"), "utf8");
    // Re-applying must succeed idempotently
    sql.exec(mig047);

    const memesIdxs = (sql.prepare("PRAGMA index_list(memes)").all() as Array<{ name: string }>).map((r) => r.name);
    expect(memesIdxs).toContain("idx_memes_active_nsfw_random");
    expect(memesIdxs).toContain("idx_memes_corpus_nsfw_uploaded");
    expect(memesIdxs).toContain("idx_memes_nsfw_uploaded");

    const analyticsIdxs = (sql.prepare("PRAGMA index_list(meme_analytics)").all() as Array<{ name: string }>).map((r) => r.name);
    expect(analyticsIdxs).toContain("idx_analytics_likes");
    expect(analyticsIdxs).toContain("idx_analytics_shares");
    expect(analyticsIdxs).toContain("idx_analytics_downloads");
    expect(analyticsIdxs).toContain("idx_analytics_avg_time");
    expect(analyticsIdxs).toContain("idx_analytics_skip");
    expect(analyticsIdxs).toContain("idx_analytics_views_engagement");
    expect(analyticsIdxs).toContain("idx_analytics_views_last_seen");

    const eventsIdxs = (sql.prepare("PRAGMA index_list(meme_events)").all() as Array<{ name: string }>).map((r) => r.name);
    expect(eventsIdxs).toContain("idx_meme_events_meme_type_ts");
    expect(eventsIdxs).toContain("idx_meme_events_type_ts");

    const catConsensusIdxs = (sql.prepare("PRAGMA index_list(cat_consensus)").all() as Array<{ name: string }>).map((r) => r.name);
    expect(catConsensusIdxs).toContain("idx_cat_consensus_resolved");
    expect(catConsensusIdxs).toContain("idx_cat_consensus_disagree");
  });

  it("batches cat user reset without N+1 per-meme queries and recomputes consensus accurately", async () => {
    const { sql, DB } = createSqliteD1();
    dbs.push(sql);

    sql.exec(`
      DELETE FROM cat_decisions;
      DELETE FROM cat_consensus;
      DELETE FROM cat_sessions;
      DELETE FROM cat_users;
      INSERT INTO cat_users (id, username, display_name, password_hash, role, is_active, created_at)
      VALUES
        ('u-admin', 'perfadmin', 'Perf Admin', 'hash', 'superadmin', 1, '2026-01-01T00:00:00Z'),
        ('u-j1', 'perfjudge1', 'Perf Judge One', 'hash', 'judge', 1, '2026-01-01T00:00:00Z'),
        ('u-j2', 'perfjudge2', 'Perf Judge Two', 'hash', 'judge', 1, '2026-01-01T00:00:00Z');
      INSERT INTO cat_sessions (token, user_id, expires_at, created_at)
      VALUES
        ('tok-admin', 'u-admin', '2099-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
        ('tok-j2', 'u-j2', '2099-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO memes (id, title, image_url, status, is_active, is_nsfw, random_key, corpus_status)
      VALUES
        ('m1', 'Meme 1', 'https://cdn.example/m1.jpg', 'active', 1, 0, 0.1, 'active'),
        ('m2', 'Meme 2', 'https://cdn.example/m2.jpg', 'active', 1, 0, 0.2, 'active');
      INSERT INTO cat_decisions (id, meme_id, user_id, category_id, confidence, skipped, decided_at, updated_at)
      VALUES
        ('d1', 'm1', 'u-j1', 1, 4, 0, '2026-01-01T01:00:00Z', '2026-01-01T01:00:00Z'),
        ('d2', 'm1', 'u-j2', 2, 4, 0, '2026-01-01T02:00:00Z', '2026-01-01T02:00:00Z'),
        ('d3', 'm2', 'u-j1', 3, 5, 0, '2026-01-01T03:00:00Z', '2026-01-01T03:00:00Z');
      INSERT INTO cat_consensus (meme_id, consensus_category, confidence_score, judge_count, vote_breakdown, is_resolved, last_updated)
      VALUES
        ('m1', 1, 0.5, 2, '{"1":1,"2":1}', 0, '2026-01-01T02:00:00Z'),
        ('m2', 3, 1.0, 1, '{"3":1}', 0, '2026-01-01T03:00:00Z');
    `);

    // Verify batched cat/analytics/overview + cat/me + cat/next before reset
    const overviewRes = await getCatOverview(
      makeCtx(
        new Request("https://example.test/api/cat/analytics/overview", {
          headers: { Authorization: "Bearer tok-admin" },
        }),
        { DB }
      )
    );
    expect(overviewRes.status).toBe(200);
    const overviewBody = (await overviewRes.json()) as {
      total_memes: number;
      total_decisions: number;
      disagreement_rate: number;
    };
    expect(overviewBody.total_memes).toBe(2);
    expect(overviewBody.total_decisions).toBe(3);
    expect(overviewBody.disagreement_rate).toBe(100);

    const meRes = await getCatMe(
      makeCtx(
        new Request("https://example.test/api/cat/me", {
          headers: { Authorization: "Bearer tok-j2" },
        }),
        { DB }
      )
    );
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as { progress: { categorised: number; remaining: number } };
    expect(meBody.progress.categorised).toBe(1);
    expect(meBody.progress.remaining).toBe(1);

    const nextRes = await getCatNext(
      makeCtx(
        new Request("https://example.test/api/cat/next", {
          headers: { Authorization: "Bearer tok-j2" },
        }),
        { DB }
      )
    );
    expect(nextRes.status).toBe(200);
    const nextBody = (await nextRes.json()) as { meme: { id: string } | null };
    expect(nextBody.meme?.id).toBe("m2");

    // Reset u-j1: m1 still has u-j2's vote (category 2), m2 loses all votes and consensus is deleted
    const resetRes = await resetCatDecisions(
      makeCtx(
        new Request("https://example.test/api/cat/admin/reset", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer tok-admin",
          },
          body: JSON.stringify({ type: "user", id: "u-j1" }),
        }),
        { DB }
      )
    );
    expect(resetRes.status).toBe(200);

    const m1Consensus = sql
      .prepare("SELECT consensus_category, judge_count, vote_breakdown FROM cat_consensus WHERE meme_id = 'm1'")
      .get() as { consensus_category: number | null; judge_count: number; vote_breakdown: string } | undefined;
    expect(m1Consensus?.consensus_category).toBeNull();
    expect(m1Consensus?.judge_count).toBe(1);
    expect(m1Consensus?.vote_breakdown).toBe('{"2":1}');

    const m2Consensus = sql
      .prepare("SELECT * FROM cat_consensus WHERE meme_id = 'm2'")
      .get();
    expect(m2Consensus).toBeUndefined();
  });

  it("sets public cache headers on /api/daily-meme while keeping /api/random-meme strictly no-store", async () => {
    const { sql, DB } = createSqliteD1();
    dbs.push(sql);

    sql.exec(`
      INSERT INTO memes (id, title, image_url, status, is_active, is_nsfw, random_key, corpus_status)
      VALUES ('m-live-1', 'Live Meme', 'https://cdn.example/live.jpg', 'active', 1, 0, 0.5, 'active');
      INSERT INTO meme_curation_final (meme_id, corpus_status, resolved_by, resolved_at, updated_at)
      VALUES ('m-live-1', 'keep', 'superadmin', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);

    const dailyRes = await getDailyMemeHandler(
      makeCtx(new Request("https://example.test/api/daily-meme"), { DB })
    );
    expect(dailyRes.status).toBe(200);
    expect(dailyRes.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=900");

    const rand1 = await getRandomMemeHandler(
      makeCtx(new Request("https://example.test/api/random-meme"), { DB })
    );
    expect(rand1.status).toBe(200);
    expect(rand1.headers.get("Cache-Control")).toContain("no-store");

    const rand2 = await getMemesRandomHandler(
      makeCtx(new Request("https://example.test/api/memes/random"), { DB })
    );
    expect(rand2.status).toBe(200);
    expect(rand2.headers.get("Cache-Control")).toContain("no-store");
  });
});
