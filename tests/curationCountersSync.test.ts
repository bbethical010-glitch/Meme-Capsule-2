import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import type { Env } from "../functions/_shared/d1r2";
import { getCorpusSummary } from "../functions/_shared/corpus";
import { invalidateCorpusCaches, readThroughCorpusCache } from "../functions/_shared/corpusCache";
import { onRequestGet as curateNextGet } from "../functions/api/curate/next";
import { onRequestGet as curateBatchesGet } from "../functions/api/curate/batches";
import { onRequestGet as curateStatsGet } from "../functions/api/curate/stats";
import { onRequestPost as advisorySavePost } from "../functions/api/curate/advisory-save";
import { onRequestGet as failuresGet, onRequestPost as failuresPost } from "../functions/api/curate/failures";

function createSqliteD1Adapter(sqlite: DatabaseSync): D1Database {
  const wrap = (sql: string, params: any[] = []) => ({
    bind: (...nextParams: any[]) => wrap(sql, nextParams),
    first: async <T = Record<string, unknown>>(col?: string): Promise<T | null> => {
      const stmt = sqlite.prepare(sql);
      const row = (stmt.get(...params) as Record<string, unknown> | undefined) ?? null;
      if (!row) return null;
      return (col ? row[col] : row) as T;
    },
    all: async <T = Record<string, unknown>>() => {
      const stmt = sqlite.prepare(sql);
      const results = stmt.all(...params) as T[];
      return { results, success: true, meta: { duration: 0 } };
    },
    run: async () => {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...params);
      return {
        results: [],
        success: true,
        meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0), duration: 0 },
      };
    },
  });

  return {
    prepare: (sql: string) => wrap(sql),
    batch: async (stmts: any[]) => {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
    exec: async (sql: string) => {
      sqlite.exec(sql);
      return { count: 0, duration: 0 };
    },
    dump: async () => new ArrayBuffer(0),
  } as unknown as D1Database;
}

function setupTestDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE memes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      image_url TEXT,
      storage_path TEXT,
      source_link TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      corpus_status TEXT NOT NULL DEFAULT 'draft',
      is_active INTEGER NOT NULL DEFAULT 0,
      uploaded_at TEXT NOT NULL DEFAULT '2026-12-03T10:00:00.000Z',
      curation_status TEXT,
      curated_by TEXT,
      curated_at TEXT,
      content_hash TEXT,
      is_nsfw INTEGER DEFAULT 0,
      nsfw_flagged_by TEXT
    );
    CREATE TABLE cat_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE cat_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE meme_curation (
      id TEXT PRIMARY KEY,
      meme_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT,
      corpus_status TEXT NOT NULL,
      duplicate_of TEXT,
      topics TEXT,
      tone TEXT,
      humour_mechanisms TEXT,
      curator_note TEXT,
      reviewed_at TEXT,
      updated_at TEXT,
      UNIQUE(meme_id, user_id)
    );
    CREATE TABLE meme_curation_final (
      meme_id TEXT PRIMARY KEY,
      corpus_status TEXT,
      duplicate_of TEXT,
      topics TEXT,
      tone TEXT,
      humour_mechanisms TEXT,
      curator_note TEXT,
      resolved_by TEXT,
      resolved_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE meme_force_removals (
      meme_id TEXT PRIMARY KEY,
      removed_by TEXT NOT NULL,
      reason TEXT,
      removed_at TEXT NOT NULL
    );
    CREATE TABLE ai_curation_predictions (
      meme_id TEXT PRIMARY KEY,
      storage_path TEXT,
      image_url TEXT,
      corpus_status TEXT,
      topics TEXT,
      tone TEXT,
      humour_mechanisms TEXT,
      confidence REAL,
      reasoning TEXT,
      model TEXT,
      tokens_used INTEGER,
      processing_ms INTEGER,
      raw_response TEXT,
      error TEXT,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE ingestion_batches (
      id TEXT PRIMARY KEY,
      source TEXT,
      actor_name TEXT,
      status TEXT NOT NULL,
      total_items INTEGER DEFAULT 0,
      total_bytes INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT
    );
    CREATE TABLE ingestion_jobs (
      job_id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      meme_id TEXT,
      storage_path TEXT,
      upload_state TEXT NOT NULL,
      state TEXT NOT NULL,
      reject_reason TEXT,
      duplicate_of_job_id TEXT,
      error_code TEXT,
      error_message TEXT,
      next_attempt_at TEXT,
      lease_owner TEXT,
      lease_expires_at TEXT,
      completed_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE ingestion_ai_evaluations (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      meme_id TEXT NOT NULL,
      judge_key TEXT NOT NULL,
      provider_key TEXT,
      model TEXT,
      state TEXT NOT NULL,
      decision TEXT,
      topics TEXT,
      tone TEXT,
      humour_mechanisms TEXT,
      confidence REAL,
      reasoning TEXT,
      result_json TEXT,
      error_code TEXT,
      error_message TEXT,
      lease_owner TEXT,
      lease_expires_at TEXT,
      started_at TEXT,
      finished_at TEXT,
      created_at TEXT,
      updated_at TEXT,
      UNIQUE(job_id, judge_key)
    );
    CREATE TABLE corpus_state_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meme_id TEXT NOT NULL,
      from_state TEXT,
      to_state TEXT NOT NULL,
      actor TEXT NOT NULL,
      reason TEXT,
      changed_at TEXT NOT NULL
    );
    CREATE TABLE corpus_maintenance_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      finished_at TEXT
    );
  `);

  sqlite.exec(`
    INSERT INTO cat_users VALUES
      ('user-judge1', 'judge1', 'Judge One', 'judge', 1),
      ('user-judge2', 'judge2', 'Judge Two', 'judge', 1),
      ('user-judge3', 'judge3', 'Judge Three', 'judge', 1),
      ('user-judge4', 'judge4', 'AI Judge', 'judge', 1);

    INSERT INTO cat_sessions VALUES
      ('sess-j3', 'user-judge3', 'token-j3', '2099-01-01T00:00:00.000Z'),
      ('sess-j4', 'user-judge4', 'token-j4', '2099-01-01T00:00:00.000Z');

    INSERT INTO ingestion_batches VALUES
      ('batch-alpha', 'admin', 'Alpha Batch', 'running', 5, 1000, '2026-12-03T12:00:00Z', '2026-12-03T12:00:00Z'),
      ('batch-beta', 'admin', 'Beta Batch', 'running', 1, 500, '2026-12-04T12:00:00Z', '2026-12-04T12:00:00Z');

    -- Drafts: 3 valid (2 have legacy user-judge4 votes!), 1 duplicate failed, 1 leftover force-removed
    INSERT INTO memes (id, title, storage_path, status, corpus_status, is_active, uploaded_at, curation_status, content_hash) VALUES
      ('draft-1', 'Draft 1', 'm/d1.png', 'draft', 'draft', 0, '2026-12-03T10:00:00Z', NULL, 'hash-d1'),
      ('draft-2', 'Draft 2', 'm/d2.png', 'draft', 'draft', 0, '2026-12-03T10:00:00Z', NULL, 'hash-d2'),
      ('draft-3', 'Draft 3', 'm/d3.png', 'draft', 'draft', 0, '2026-12-04T10:00:00Z', NULL, 'hash-d3'),
      ('draft-dup', 'Draft Dup', 'm/ddup.png', 'draft', 'draft', 0, '2026-12-03T11:00:00Z', NULL, NULL),
      ('draft-fr', 'Draft ForceRemoved', 'm/dfr.png', 'draft', 'draft', 0, '2026-12-03T11:30:00Z', NULL, 'hash-dfr'),

      -- Archive: 2 unreviewed for Judge 3 (including one with legacy curation_status!), 1 voted by Judge 3, 1 force-removed
      ('arch-1', 'Arch 1', 'm/a1.png', 'archived', 'archive', 0, '2026-12-01T10:00:00Z', NULL, 'hash-a1'),
      ('arch-legacy-cs', 'Arch Legacy CS', 'm/a2.png', 'archived', 'archive', 0, '2026-12-01T10:00:00Z', 'excluded', 'hash-a2'),
      ('arch-voted-j3', 'Arch Voted J3', 'm/a3.png', 'archived', 'archive', 0, '2026-12-01T11:00:00Z', NULL, 'hash-a3'),
      ('arch-fr', 'Arch ForceRemoved', 'm/a4.png', 'archived', 'archive', 0, '2026-12-01T12:00:00Z', NULL, 'hash-a4'),

      -- Active historical
      ('act-1', 'Active 1', 'm/act1.png', 'active', 'active', 1, '2026-11-01T10:00:00Z', 'keep', 'hash-act1');

    INSERT INTO ingestion_jobs (job_id, batch_id, meme_id, storage_path, upload_state, state, reject_reason, duplicate_of_job_id, updated_at) VALUES
      ('job-d1', 'batch-alpha', 'draft-1', 'm/d1.png', 'uploaded', 'queued', NULL, NULL, '2026-12-03T10:00:00Z'),
      ('job-d2', 'batch-alpha', 'draft-2', 'm/d2.png', 'uploaded', 'queued', NULL, NULL, '2026-12-03T10:00:00Z'),
      ('job-d3', 'batch-beta',  'draft-3', 'm/d3.png', 'uploaded', 'queued', NULL, NULL, '2026-12-04T10:00:00Z'),
      ('job-dup', 'batch-alpha', 'draft-dup', 'm/ddup.png', 'failed', 'failed', 'duplicate', 'job-act1', '2026-12-03T11:00:00Z'),
      ('job-dfr', 'batch-alpha', 'draft-fr', 'm/dfr.png', 'uploaded', 'queued', NULL, NULL, '2026-12-03T11:30:00Z'),
      ('job-a1', 'batch-alpha', 'arch-1', 'm/a1.png', 'uploaded', 'human_ready', NULL, NULL, '2026-12-01T10:00:00Z'),
      ('job-act1', 'batch-alpha', 'act-1', 'm/act1.png', 'uploaded', 'human_ready', NULL, NULL, '2026-11-01T10:00:00Z');

    INSERT INTO meme_force_removals VALUES
      ('draft-fr', 'user-judge1', 'spam', '2026-12-03T12:00:00Z'),
      ('arch-fr',  'user-judge1', 'broken', '2026-12-01T12:00:00Z');

    -- Legacy user-judge4 vote on draft-1 & draft-2 must NEVER lock AI Judge out of Draft Queue!
    INSERT INTO meme_curation (id, meme_id, user_id, user_name, corpus_status, reviewed_at, updated_at) VALUES
      ('cur-old-d1', 'draft-1', 'user-judge4', 'AI Judge', 'excluded', '2026-09-01T00:00:00Z', '2026-09-01T00:00:00Z'),
      ('cur-old-d2', 'draft-2', 'user-judge4', 'AI Judge', 'keep', '2026-09-01T00:00:00Z', '2026-09-01T00:00:00Z'),
      ('cur-j3-a3',  'arch-voted-j3', 'user-judge3', 'Judge Three', 'keep', '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
      ('cur-j3-act1', 'act-1', 'user-judge3', 'Judge Three', 'keep', '2026-11-02T00:00:00Z', '2026-11-02T00:00:00Z');

    -- Historical AI evaluation on arch-1 and act-1
    INSERT INTO ingestion_ai_evaluations (id, job_id, meme_id, judge_key, state, created_at, updated_at) VALUES
      ('eval-a1', 'job-a1', 'arch-1', 'judge4', 'succeeded', '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z'),
      ('eval-act1', 'job-act1', 'act-1', 'judge4', 'succeeded', '2026-11-01T10:00:00Z', '2026-11-01T10:00:00Z');
  `);

  return {
    sqlite,
    env: { DB: createSqliteD1Adapter(sqlite) } as Env,
  };
}

describe("Curation counters, batches, failures & non-repeat synchronization", () => {
  it("synchronizes Admin summary, AI Judge Draft Queue, Batches Queue, and Human Judge Archive counts 1:1", async () => {
    const { env } = setupTestDatabase();

    // 1. Authoritative Corpus Summary
    const summary = await getCorpusSummary(env);
    expect(summary.total).toBe(10);
    expect(summary.integrity.ok).toBe(true);
    expect(summary.draft).toBe(5);
    expect(summary.draft_breakdown).toEqual({ ready: 3, failed: 1, force_removed: 1 });
    expect(summary.archive).toBe(4);
    expect(summary.archive_breakdown).toEqual({ ready: 3, force_removed: 1 });
    expect(summary.ai_judge).toEqual({ judged: 2, ready: 3, failed: 1, force_removed: 1 });

    const j3Summary = summary.judges.find((j) => j.name === "Judge Three");
    expect(j3Summary?.reviewed).toBe(2); // 1 archive + 1 active
    expect(j3Summary?.queue_left).toBe(2); // arch-1 + arch-legacy-cs (excludes arch-fr and arch-voted-j3)

    // 2. AI Judge Draft Queue (/api/curate/next): ignores historical denominator & never locks legacy user-judge4 rows
    const aiRes = await curateNextGet({
      request: new Request("https://example.test/api/curate/next?filter=draft&include_stats=true&limit=10", {
        headers: { Authorization: "Bearer token-j4" },
      }),
      env,
    } as any);
    expect(aiRes.status).toBe(200);
    const aiData = (await aiRes.json()) as any;
    expect(aiData.stats.remaining).toBe(3);
    expect(aiData.stats.failed).toBe(1);
    expect(aiData.stats.lifetime_reviewed).toBe(2);
    expect(aiData.memes.map((m: any) => m.id)).toEqual(["draft-1", "draft-2", "draft-3"]);
    // Critical: legacy meme_curation row for user-judge4 must NOT populate meme.curation lock
    expect(aiData.memes[0].curation).toBeNull();
    expect(aiData.memes[0].ai_judgements.judge4.corpus_status).toBe("excluded");

    // 3. Batches Queue sum equals Draft Queue remaining & failed 1:1
    const batchesRes = await curateBatchesGet({
      request: new Request("https://example.test/api/curate/batches", {
        headers: { Authorization: "Bearer token-j3" },
      }),
      env,
    } as any);
    expect(batchesRes.status).toBe(200);
    const batchesData = (await batchesRes.json()) as any;
    const alpha = batchesData.batches.find((b: any) => b.id === "batch-alpha");
    const beta = batchesData.batches.find((b: any) => b.id === "batch-beta");
    expect(alpha.ai_remaining).toBe(2);
    expect(alpha.ai_failed).toBe(1);
    expect(beta.ai_remaining).toBe(1);
    expect(beta.ai_failed).toBe(0);
    expect(alpha.ai_remaining + beta.ai_remaining).toBe(aiData.stats.remaining);
    expect(alpha.ai_failed + beta.ai_failed).toBe(aiData.stats.failed);
    expect(alpha.archive_pool).toBe(1);
    expect(alpha.user_progress.remaining).toBe(1);

    // 4. Human Judge Unreviewed Queue matches getCorpusSummary queue_left & serves legacy m.curation_status items
    const j3Res = await curateNextGet({
      request: new Request("https://example.test/api/curate/next?filter=unreviewed&include_stats=true&limit=10", {
        headers: { Authorization: "Bearer token-j3" },
      }),
      env,
    } as any);
    expect(j3Res.status).toBe(200);
    const j3Data = (await j3Res.json()) as any;
    expect(j3Data.stats.remaining).toBe(2);
    expect(j3Data.stats.pool_total).toBe(3);
    expect(j3Data.stats.reviewed).toBe(1);
    expect(j3Data.stats.lifetime_reviewed).toBe(2);
    expect(j3Data.memes.map((m: any) => m.id)).toEqual(["arch-1", "arch-legacy-cs"]);
  });

  it("uses tie-safe keyset cursors and respects exclude_ids without wrap-around duplicates", async () => {
    const { env } = setupTestDatabase();

    // arch-1 and arch-legacy-cs share identical uploaded_at; cursor after arch-1 must return arch-legacy-cs!
    const afterRes = await curateNextGet({
      request: new Request("https://example.test/api/curate/next?filter=unreviewed&current_id=arch-1&direction=next", {
        headers: { Authorization: "Bearer token-j3" },
      }),
      env,
    } as any);
    const afterData = (await afterRes.json()) as any;
    expect(afterData.meme?.id).toBe("arch-legacy-cs");

    // Once arch-1 and arch-legacy-cs are excluded (e.g. in-flight or buffered), wrap-around must NOT replay arch-1!
    const exhaustedRes = await curateNextGet({
      request: new Request(
        "https://example.test/api/curate/next?filter=unreviewed&current_id=arch-legacy-cs&direction=next&exclude_ids=arch-1,arch-legacy-cs",
        { headers: { Authorization: "Bearer token-j3" } }
      ),
      env,
    } as any);
    const exhaustedData = (await exhaustedRes.json()) as any;
    expect(exhaustedData.meme).toBeNull();
    expect(exhaustedData.memes).toEqual([]);
  });

  it("records AI failures with inspectable reasons and allows one-click retry back into Draft Queue", async () => {
    const { env, sqlite } = setupTestDatabase();

    const failSave = await advisorySavePost({
      request: new Request("https://example.test/api/curate/advisory-save", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-j4" },
        body: JSON.stringify({
          meme_id: "draft-1",
          status: "failed",
          error_code: "fatal_model_error",
          error_message: "Vision endpoint timed out after 3 attempts",
          model: "meta/llama-3.2-90b-vision-instruct",
        }),
      }),
      env,
    } as any);
    expect(failSave.status).toBe(200);
    const failJson = (await failSave.json()) as any;
    expect(failJson.state).toBe("failed");

    // draft-1 stays in draft, historical vote count preserved, remaining drops from 3 -> 2, failed increases 1 -> 2
    const memeRow = sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'draft-1'").get() as { corpus_status: string };
    expect(memeRow.corpus_status).toBe("draft");

    const aiAfterFail = await (await curateNextGet({
      request: new Request("https://example.test/api/curate/next?filter=draft&include_stats=true", {
        headers: { Authorization: "Bearer token-j4" },
      }),
      env,
    } as any)).json() as any;
    expect(aiAfterFail.stats.remaining).toBe(2);
    expect(aiAfterFail.stats.failed).toBe(2);

    // Inspectable failures list shows both intake duplicate and AI failure with clear reasons
    const listJson = await (await failuresGet({
      request: new Request("https://example.test/api/curate/failures?filter=draft", {
        headers: { Authorization: "Bearer token-j4" },
      }),
      env,
    } as any)).json() as any;
    expect(listJson.total).toBe(2);
    const aiFailItem = listJson.failures.find((f: any) => f.meme_id === "draft-1");
    const dupItem = listJson.failures.find((f: any) => f.meme_id === "draft-dup");
    expect(aiFailItem.category).toBe("ai_evaluation");
    expect(aiFailItem.reason).toContain("Vision endpoint timed out");
    expect(aiFailItem.can_retry_ai).toBe(true);
    expect(dupItem.category).toBe("intake_duplicate");
    expect(dupItem.can_retry_ai).toBe(false);

    // Retry AI failure moves draft-1 right back to Awaiting AI (remaining 2 -> 3, failed 2 -> 1)
    const retryRes = await failuresPost({
      request: new Request("https://example.test/api/curate/failures", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-j4" },
        body: JSON.stringify({ action: "retry_ai", meme_id: "draft-1", job_id: "job-d1" }),
      }),
      env,
    } as any);
    expect(retryRes.status).toBe(200);
    expect(((await retryRes.json()) as any).retried).toBe(1);

    const aiAfterRetry = await (await curateNextGet({
      request: new Request("https://example.test/api/curate/next?filter=draft&include_stats=true", {
        headers: { Authorization: "Bearer token-j4" },
      }),
      env,
    } as any)).json() as any;
    expect(aiAfterRetry.stats.remaining).toBe(3);
    expect(aiAfterRetry.stats.failed).toBe(1);
  });

  it("caches getCorpusSummary, /curate/stats & /curate/batches via epoch key, avoids stale overwrites, and busts on vote", async () => {
    const { env, sqlite } = setupTestDatabase();
    sqlite.exec(`
      ALTER TABLE memes ADD COLUMN excluded_at TEXT;
      ALTER TABLE memes ADD COLUMN purge_at TEXT;
      ALTER TABLE memes ADD COLUMN exclusion_reason TEXT;
      CREATE TABLE IF NOT EXISTS meme_state_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        meme_id TEXT NOT NULL,
        from_state TEXT,
        to_state TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT,
        at TEXT NOT NULL
      );
    `);
    const kvStore = new Map<string, string>();
    const kv = {
      get: async (key: string) => kvStore.get(key) ?? null,
      put: async (key: string, val: string) => {
        kvStore.set(key, val);
      },
      delete: async (key: string) => {
        kvStore.delete(key);
      },
      list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
    } as unknown as KVNamespace;

    let prepareCount = 0;
    const countingDb = {
      ...env.DB,
      prepare: (sql: string) => {
        prepareCount++;
        return env.DB.prepare(sql);
      },
    } as unknown as D1Database;
    const cachedEnv = { DB: countingDb, ANALYTICS_KV: kv } as Env;

    // 1. Cold summary read queries D1 and caches into KV
    const firstSummary = await getCorpusSummary(cachedEnv);
    expect(firstSummary.draft).toBe(5);
    expect(firstSummary.draft_breakdown).toEqual({ ready: 3, failed: 1, force_removed: 1 });
    expect(firstSummary.archive_breakdown).toEqual({ ready: 3, force_removed: 1 });
    expect(prepareCount).toBeGreaterThan(0);

    // 2. Warm summary read consumes 0 D1 prepares
    prepareCount = 0;
    const warmSummary = await getCorpusSummary(cachedEnv);
    expect(warmSummary).toEqual(firstSummary);
    expect(prepareCount).toBe(0);

    // 3. /api/curate/stats and /api/curate/batches cache hits consume 0 D1 prepares on repeat reads
    const statsCold = await curateStatsGet({
      request: new Request("https://example.test/api/curate/stats"),
      env: cachedEnv,
    } as any);
    expect(statsCold.status).toBe(200);
    const statsJson = (await statsCold.json()) as any;
    expect(statsJson.counts.total).toBe(8); // 10 meme rows minus 2 force-removed
    expect(statsJson.counts.reviewed).toBe(4); // 4 meme_curation rows on non-force-removed memes

    prepareCount = 0;
    const statsWarm = await curateStatsGet({
      request: new Request("https://example.test/api/curate/stats"),
      env: cachedEnv,
    } as any);
    expect((await statsWarm.json()) as any).toEqual(statsJson);
    expect(prepareCount).toBe(0);

    // Warm /api/curate/batches caches per user (1 prepare for cat_sessions auth lookup, 0 batch aggregation queries)
    await curateBatchesGet({
      request: new Request("https://example.test/api/curate/batches", {
        headers: { Authorization: "Bearer token-j3" },
      }),
      env: cachedEnv,
    } as any);
    prepareCount = 0;
    const batchesWarm = await curateBatchesGet({
      request: new Request("https://example.test/api/curate/batches", {
        headers: { Authorization: "Bearer token-j3" },
      }),
      env: cachedEnv,
    } as any);
    expect(batchesWarm.status).toBe(200);
    expect(prepareCount).toBe(1); // validateSession only

    // 4. Mid-flight epoch bump prevents stale write race
    let releaseSlowLoader!: () => void;
    const slowPromise = readThroughCorpusCache(
      cachedEnv,
      "race:test:v1",
      60,
      false,
      async () => {
        await new Promise<void>((resolve) => {
          releaseSlowLoader = resolve;
        });
        return { version: "stale" };
      }
    );
    await new Promise((r) => setTimeout(r, 10));
    await invalidateCorpusCaches(cachedEnv);
    releaseSlowLoader();
    await slowPromise;
    // Key for the NEW epoch must NOT have been populated with "stale"
    const newEpoch = kvStore.get("corpus:epoch:v1");
    expect(kvStore.get(`e:${newEpoch}:race:test:v1`)).toBeUndefined();

    // 5. Advisory save promotes draft-1 -> archive and busts KV epoch immediately
    const saveRes = await advisorySavePost({
      request: new Request("https://example.test/api/curate/advisory-save", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-j4" },
        body: JSON.stringify({
          meme_id: "draft-1",
          corpus_status: "keep",
          topics: ["Internet Culture"],
          tone: "Absurd",
        }),
      }),
      env: cachedEnv,
    } as any);
    expect(saveRes.status).toBe(200);

    const freshAfterSave = await getCorpusSummary(cachedEnv);
    expect(freshAfterSave.draft).toBe(4);
    expect(freshAfterSave.archive).toBe(5);
    expect(freshAfterSave.draft_breakdown.ready).toBe(2);
    expect(freshAfterSave.archive_breakdown.ready).toBe(4);
  });

  it("coalesces concurrent cold getCorpusSummary calls (single-flight) and counts failed AI evals accurately", async () => {
    const { env, sqlite } = setupTestDatabase();
    // Mark one ready draft (job-d1 / draft-1) as having a failed judge4 evaluation
    sqlite.exec(`
      INSERT INTO ingestion_ai_evaluations (id, job_id, meme_id, judge_key, state, created_at, updated_at)
      VALUES ('eval-d1-fail', 'job-d1', 'draft-1', 'judge4', 'failed', '2026-12-03T10:05:00Z', '2026-12-03T10:05:00Z');
    `);

    const kvStore = new Map<string, string>();
    const kv = {
      get: async (key: string) => kvStore.get(key) ?? null,
      put: async (key: string, val: string) => {
        kvStore.set(key, val);
      },
      delete: async (key: string) => {
        kvStore.delete(key);
      },
      list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
    } as unknown as KVNamespace;

    let prepareCount = 0;
    const countingDb = {
      ...env.DB,
      prepare: (sql: string) => {
        prepareCount++;
        return env.DB.prepare(sql);
      },
    } as unknown as D1Database;
    const cachedEnv = { DB: countingDb, ANALYTICS_KV: kv } as Env;

    const [a, b, c] = await Promise.all([
      getCorpusSummary(cachedEnv),
      getCorpusSummary(cachedEnv),
      getCorpusSummary(cachedEnv),
    ]);

    expect(a).toEqual(b);
    expect(b).toEqual(c);
    // 1 single-flight execution instead of 3x queries (around 10 prepares, well below 20)
    expect(prepareCount).toBeLessThan(15);
    expect(a.draft_breakdown).toEqual({ ready: 2, failed: 2, force_removed: 1 });
  });
});
