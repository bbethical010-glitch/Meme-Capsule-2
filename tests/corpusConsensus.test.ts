import { hardRemoveMeme } from "../functions/_shared/forceRemove";
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { recoverModerationJobs } from "../functions/_shared/moderationCleanup";
import { DatabaseSync } from "node:sqlite";
import {
  applyConsensus,
  purgeExpiredMemes,
  evaluateConsensus,
  isLegalTransition,
  runLegacyDataMigration,
  getCorpusSummary,
  CORPUS_STATES,
  VOTE_OPTIONS,
  STATE_METADATA,
  LEGAL_TRANSITIONS,
  type RawJudgeVote
} from "../functions/_shared/corpus";
import type { Env } from "../functions/_shared/d1r2";
import { onRequestPost as approvePost } from "../functions/api/curate/approve";
import { onRequestPost as savePost } from "../functions/api/curate/save";
import { onRequestGet as superMemesGet } from "../functions/api/curate/super/memes";
import { onRequestPost as superResolvePost } from "../functions/api/curate/super/resolve";
import { onRequestPost as bulkResolvePost } from "../functions/api/curate/super/bulk-resolve";
import { runMaintenance } from "../workers/curationMaintenance";
import * as FrontEndCorpus from "../src/types/corpus";

describe("Corpus Constants Equality", () => {
  it("backend and frontend CORPUS_STATES must be strictly identical", () => {
    expect(CORPUS_STATES).toEqual(FrontEndCorpus.CORPUS_STATES);
  });

  it("backend and frontend VOTE_OPTIONS must be strictly identical", () => {
    expect(VOTE_OPTIONS).toEqual(FrontEndCorpus.VOTE_OPTIONS);
  });

  it("backend and frontend STATE_METADATA keys and labels match", () => {
    expect(Object.keys(STATE_METADATA)).toEqual(Object.keys(FrontEndCorpus.STATE_METADATA));
    for (const key of CORPUS_STATES) {
      expect(STATE_METADATA[key].label).toBe(FrontEndCorpus.STATE_METADATA[key].label);
      expect(STATE_METADATA[key].color).toBe(FrontEndCorpus.STATE_METADATA[key].color);
    }
  });

  it("backend and frontend LEGAL_TRANSITIONS match", () => {
    expect(LEGAL_TRANSITIONS).toEqual(FrontEndCorpus.LEGAL_TRANSITIONS);
  });
});

describe("Corpus Legal Transitions", () => {
  it("allows legal forward transitions", () => {
    expect(isLegalTransition("new", "draft")).toBe(true);
    expect(isLegalTransition("draft", "archive")).toBe(true);
    expect(isLegalTransition("archive", "active")).toBe(true);
    expect(isLegalTransition("archive", "excluded")).toBe(true);
    expect(isLegalTransition("archive", "conflict")).toBe(true);
    expect(isLegalTransition("conflict", "active")).toBe(true);
    expect(isLegalTransition("conflict", "excluded")).toBe(true);
    expect(isLegalTransition("excluded", "active")).toBe(true);
    expect(isLegalTransition("excluded", "conflict")).toBe(true);
    expect(isLegalTransition("excluded", "excluded")).toBe(true);
  });

  it("allows purging from any state", () => {
    for (const state of CORPUS_STATES) {
      expect(isLegalTransition(state, "purged")).toBe(true);
    }
  });

  it("rejects illegal transitions", () => {
    expect(isLegalTransition("draft", "active")).toBe(false);
    expect(isLegalTransition("draft", "conflict")).toBe(false);
    expect(isLegalTransition("active", "archive")).toBe(false);
    expect(isLegalTransition("active", "draft")).toBe(false);
    expect(isLegalTransition("conflict", "draft")).toBe(false);
    expect(isLegalTransition("conflict", "archive")).toBe(false);
  });
});

describe("Corpus evaluateConsensus — All 27 Ordered Profiles", () => {
  const options = ["keep", "excluded", "duplicate"] as const;
  const judges = ["user-judge1", "user-judge2", "user-judge3"];

  // Helper to generate expected outcome for any K, E, D
  function getExpectedOutcome(K: number, E: number, D: number) {
    if (K >= 2) return { outcome: "active", reason: "consensus" };
    if (E === 3) return { outcome: "purge", reason: "unanimous_exclude" };
    if (E === 2) return { outcome: "excluded", reason: "consensus" };
    if (D >= 2) return { outcome: "excluded", reason: "duplicate" };
    return { outcome: "conflict", reason: "split" };
  }

  const profiles: Array<{ votes: RawJudgeVote[]; K: number; E: number; D: number }> = [];

  for (const v1 of options) {
    for (const v2 of options) {
      for (const v3 of options) {
        const vList = [v1, v2, v3];
        const K = vList.filter((x) => x === "keep").length;
        const E = vList.filter((x) => x === "excluded").length;
        const D = vList.filter((x) => x === "duplicate").length;
        profiles.push({
          votes: [
            { user_id: judges[0], corpus_status: v1 },
            { user_id: judges[1], corpus_status: v2 },
            { user_id: judges[2], corpus_status: v3 }
          ],
          K, E, D
        });
      }
    }
  }

  it("generates exactly 27 ordered vote profiles", () => {
    expect(profiles.length).toBe(27);
  });

  for (const { votes, K, E, D } of profiles) {
    const desc = `K=${K}, E=${E}, D=${D} [${votes.map((v) => v.corpus_status).join(", ")}]`;
    const expected = getExpectedOutcome(K, E, D);

    it(`correctly resolves ${desc} to ${expected.outcome} (${expected.reason})`, () => {
      const res = evaluateConsensus(votes);
      expect(res.outcome).toBe(expected.outcome);
      if (res.outcome !== "pending") {
        expect(res.reason).toBe(expected.reason);
        expect(res.split).toBe(`${K}:${E}:${D}`);
      }
    });
  }
});

describe("Corpus evaluateConsensus — Edge Cases & Guards", () => {
  it("returns pending with fewer than 3 designated human votes", () => {
    const res1 = evaluateConsensus([]);
    expect(res1).toEqual({ outcome: "pending", votesCount: 0 });

    const res2 = evaluateConsensus([
      { user_id: "user-judge1", corpus_status: "keep" }
    ]);
    expect(res2).toEqual({ outcome: "pending", votesCount: 1 });

    const res3 = evaluateConsensus([
      { user_id: "user-judge1", corpus_status: "keep" },
      { user_id: "user-judge2", corpus_status: "keep" }
    ]);
    expect(res3).toEqual({ outcome: "pending", votesCount: 2 });
  });

  it("ignores non-designated judge votes (AI Judge 4, superadmin)", () => {
    const votes: RawJudgeVote[] = [
      { user_id: "user-judge1", corpus_status: "keep" },
      { user_id: "user-judge2", corpus_status: "keep" },
      { user_id: "user-judge4", corpus_status: "excluded" }, // AI judge advisory
      { user_id: "user-superadmin", corpus_status: "duplicate" }
    ];
    // Only judge1 and judge2 are designated, so count is 2 (pending)
    const res = evaluateConsensus(votes);
    expect(res).toEqual({ outcome: "pending", votesCount: 2 });
  });

  it("deduplicates multiple votes from the same judge", () => {
    const votes: RawJudgeVote[] = [
      { user_id: "user-judge1", corpus_status: "excluded" },
      { user_id: "user-judge1", corpus_status: "keep" }, // updated vote
      { user_id: "user-judge2", corpus_status: "keep" },
      { user_id: "user-judge3", corpus_status: "duplicate" }
    ];
    const res = evaluateConsensus(votes);
    expect(res.outcome).toBe("active");
    expect(res.split).toBe("2:0:1");
  });

  it("routes conflicting duplicate_of targets to conflict while allowing agreed targets", () => {
    const splitTargets = evaluateConsensus([
      { user_id: "user-45767420", username: "judge1", corpus_status: "duplicate", duplicate_of: "meme-A" },
      { user_id: "user-4F3313FB", username: "judge2", corpus_status: "duplicate", duplicate_of: "meme-B" },
      { user_id: "user-763C7ACC", username: "judge3", corpus_status: "duplicate", duplicate_of: "meme-A" }
    ]);
    expect(splitTargets).toEqual({ outcome: "conflict", reason: "split", split: "0:0:3" });

    const twoDupSplit = evaluateConsensus([
      { user_id: "user-45767420", username: "judge1", corpus_status: "duplicate", duplicate_of: "meme-A" },
      { user_id: "user-4F3313FB", username: "judge2", corpus_status: "duplicate", duplicate_of: "meme-B" },
      { user_id: "user-763C7ACC", username: "judge3", corpus_status: "excluded" }
    ]);
    expect(twoDupSplit).toEqual({ outcome: "conflict", reason: "split", split: "0:1:2" });

    const agreedTarget = evaluateConsensus([
      { user_id: "user-45767420", username: "judge1", corpus_status: "duplicate", duplicate_of: "meme-A" },
      { user_id: "user-4F3313FB", username: "judge2", corpus_status: "duplicate", duplicate_of: "meme-A" },
      { user_id: "user-763C7ACC", username: "judge3", corpus_status: "duplicate", duplicate_of: "meme-A" }
    ]);
    expect(agreedTarget).toEqual({ outcome: "excluded", reason: "duplicate", split: "0:0:3", duplicateOf: "meme-A" });
  });
});

function setupConsensusE2EDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE memes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Meme',
      random_key REAL,
      image_url TEXT,
      storage_path TEXT,
      source_link TEXT,
      category TEXT,
      tags TEXT,
      status TEXT NOT NULL DEFAULT 'archived',
      corpus_status TEXT NOT NULL DEFAULT 'archive',
      is_active INTEGER NOT NULL DEFAULT 0,
      uploaded_at TEXT NOT NULL DEFAULT '2026-12-01T10:00:00Z',
      curation_status TEXT,
      duplicate_of TEXT,
      topics TEXT,
      tone TEXT,
      humour_mechanisms TEXT,
      excluded_at TEXT,
      purge_at TEXT,
      exclusion_reason TEXT,
      content_hash TEXT,
      is_nsfw INTEGER NOT NULL DEFAULT 0,
      nsfw_flagged_by TEXT
    );
    CREATE TABLE cat_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL DEFAULT 'hash',
      role TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE cat_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE meme_curation (
      id TEXT PRIMARY KEY,
      meme_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT,
      corpus_status TEXT NOT NULL,
      duplicate_of TEXT,
      topics TEXT DEFAULT '[]',
      tone TEXT,
      humour_mechanisms TEXT DEFAULT '[]',
      curator_note TEXT,
      reviewed_at TEXT,
      updated_at TEXT,
      UNIQUE(meme_id, user_id)
    );
    CREATE TABLE meme_curation_final (
      meme_id TEXT PRIMARY KEY,
      corpus_status TEXT NOT NULL,
      duplicate_of TEXT,
      topics TEXT DEFAULT '[]',
      tone TEXT,
      humour_mechanisms TEXT DEFAULT '[]',
      curator_note TEXT,
      resolved_by TEXT,
      resolved_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE meme_state_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meme_id TEXT NOT NULL,
      from_state TEXT,
      to_state TEXT NOT NULL,
      actor TEXT NOT NULL,
      reason TEXT,
      at TEXT NOT NULL
    );
    CREATE TABLE meme_purge_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meme_id TEXT NOT NULL,
      storage_path TEXT,
      content_hash TEXT,
      reason TEXT NOT NULL,
      actor TEXT NOT NULL,
      detail TEXT,
      r2_deleted INTEGER DEFAULT 0,
      purged_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE meme_force_removals (
      id TEXT PRIMARY KEY, meme_id TEXT UNIQUE, title TEXT, image_url TEXT, storage_path TEXT, r2_key TEXT,
      removed_by TEXT, removed_by_name TEXT, reason TEXT, r2_deleted INTEGER DEFAULT 0, r2_error TEXT,
      removed_at TEXT, r2_deleted_at TEXT
    );
    CREATE TABLE ingestion_jobs (
      job_id TEXT PRIMARY KEY,
      batch_id TEXT,
      meme_id TEXT,
      storage_path TEXT,
      upload_state TEXT,
      state TEXT,
      duplicate_of_job_id TEXT,
      updated_at TEXT
    );
    CREATE TABLE ingestion_ai_evaluations (
      id TEXT PRIMARY KEY,
      job_id TEXT,
      meme_id TEXT,
      judge_key TEXT,
      state TEXT,
      decision TEXT,
      topics TEXT,
      tone TEXT,
      humour_mechanisms TEXT,
      confidence REAL,
      reasoning TEXT,
      model TEXT,
      error_message TEXT,
      updated_at TEXT
    );
    CREATE TABLE ai_curation_predictions (
      meme_id TEXT PRIMARY KEY,
      topics TEXT,
      tone TEXT,
      humour_mechanisms TEXT
    );
    CREATE TABLE corpus_maintenance_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT,
      started_at TEXT,
      finished_at TEXT,
      ok INTEGER,
      summary_json TEXT
    );
    CREATE TABLE ai_judge_processed (meme_id TEXT PRIMARY KEY);
    CREATE TABLE ai_cat_decisions (meme_id TEXT PRIMARY KEY);
    CREATE TABLE cat_decisions (meme_id TEXT PRIMARY KEY);
    CREATE TABLE cat_consensus (meme_id TEXT PRIMARY KEY);
    CREATE TABLE meme_reports (meme_id TEXT);
    CREATE TABLE meme_events (meme_id TEXT);
    CREATE TABLE meme_analytics (meme_id TEXT PRIMARY KEY);
    CREATE TABLE meme_daily_stats (meme_id TEXT);
    CREATE TABLE android_analytics_events (meme_id TEXT);
    CREATE TABLE analytics_events (meme_id TEXT);
    CREATE TABLE media_operations (meme_id TEXT);
    CREATE TABLE curation_legacy_later_votes (meme_id TEXT);

    INSERT INTO cat_users (id, username, display_name, role, is_active) VALUES
      ('user-45767420', 'judge1', 'Judge One', 'judge', 1),
      ('user-4F3313FB', 'judge2', 'Judge Two', 'judge', 1),
      ('user-763C7ACC', 'judge3', 'Judge Three', 'judge', 1),
      ('user-judge4', 'judge4', 'AI Judge', 'judge', 1),
      ('user-8FBD6EF5', 'superadmin', 'Super Admin', 'superadmin', 1);

    INSERT INTO cat_sessions (id, user_id, token, expires_at) VALUES
      ('s1', 'user-45767420', 'tok-j1', '2099-01-01T00:00:00Z'),
      ('s2', 'user-4F3313FB', 'tok-j2', '2099-01-01T00:00:00Z'),
      ('s3', 'user-763C7ACC', 'tok-j3', '2099-01-01T00:00:00Z'),
      ('s4', 'user-judge4', 'tok-j4', '2099-01-01T00:00:00Z'),
      ('sa', 'user-8FBD6EF5', 'tok-sa', '2099-01-01T00:00:00Z');
  `);

  sqlite.exec(readFileSync("d1/migrations/036_report_integrity.sql","utf8"));
  sqlite.exec(readFileSync("d1/migrations/041_cleanup_guards.sql", "utf8"));
  sqlite.exec(readFileSync("d1/migrations/042_force_history.sql", "utf8"));
  const calls = { d1: 0, kvWrites: 0 };
  const deletedR2: string[] = [];
  const kvStore = new Map<string, string>();
  const wrap = (sql: string, params: any[] = []) => ({
    bind: (...next: any[]) => wrap(sql, next),
    first: async <T = Record<string, unknown>>(col?: string): Promise<T | null> => {
      calls.d1++;
      const row = (sqlite.prepare(sql).get(...params) as Record<string, unknown> | undefined) ?? null;
      if (!row) return null;
      return (col ? row[col] : row) as T;
    },
    all: async <T = Record<string, unknown>>() => {
      calls.d1++;
      return { results: sqlite.prepare(sql).all(...params) as T[], success: true, meta: { duration: 0 } };
    },
    run: async () => {
      calls.d1++;
      const info = sqlite.prepare(sql).run(...params);
      return {
        results: [],
        success: true,
        meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0), duration: 0 },
      };
    },
  });

  const env = {
    DB: {
      prepare: (sql: string) => wrap(sql),
      batch: async (stmts: any[]) => {
        const before = calls.d1;
        sqlite.exec("BEGIN");
        try {
          const results = [];
          for (const stmt of stmts) results.push(await stmt.run());
          sqlite.exec("COMMIT");
          return results;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        } finally { calls.d1 = before + 1; }
      },
      exec: async (sql: string) => {
        sqlite.exec(sql);
        return { count: 0, duration: 0 };
      },
      dump: async () => new ArrayBuffer(0),
    } as unknown as D1Database,
    R2_PUBLIC_URL: "https://media.test",
    MEMES_BUCKET: {
      head: async () => ({ version: "original" }),
      delete: async (k: string) => { deletedR2.push(k); },
    } as unknown as R2Bucket,
    ANALYTICS_KV: {
      get: async (k: string) => kvStore.get(k) ?? null,
      put: async (k: string, v: string) => { calls.kvWrites++; kvStore.set(k, v); },
      delete: async (k: string) => { kvStore.delete(k); },
    } as unknown as KVNamespace,
    ADMIN_API_TOKEN: "admin-secret",
  } as Env;

  return { sqlite, env, deletedR2, kvStore, calls };
}

describe("End-to-End Majority Consensus Workflow (Production Judge IDs)", () => {
  it("enforces auth, runs 2:1 keep consensus, resolves AI metadata fallback, and blocks stale re-votes", async () => {
    const { sqlite, env, kvStore } = setupConsensusE2EDb();
    sqlite.exec(`
      INSERT INTO memes (id, title, storage_path, status, corpus_status, is_active) VALUES ('m-keep', 'M Keep', 'm/keep.png', 'archived', 'archive', 0);
      INSERT INTO ingestion_jobs (job_id, meme_id, storage_path, upload_state, state) VALUES ('j-keep', 'm-keep', 'm/keep.png', 'uploaded', 'human_ready');
      INSERT INTO ingestion_ai_evaluations (id, job_id, meme_id, judge_key, state, topics, tone, humour_mechanisms)
        VALUES ('e-keep', 'j-keep', 'm-keep', 'judge4', 'succeeded', '["Gaming"]', 'Absurd', '["Irony"]');
      INSERT INTO meme_curation (id, meme_id, user_id, user_name, corpus_status) VALUES ('c-j4', 'm-keep', 'user-judge4', 'AI Judge', 'excluded');
    `);

    // Unauthenticated request rejected (401)
    const unauth = await approvePost({
      request: new Request("https://example.test/api/curate/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meme_id: "m-keep", corpus_status: "keep" }),
      }),
      env,
    } as any);
    expect(unauth.status).toBe(401);

    // AI Judge rejected on human voting endpoints (403)
    const aiBlock = await savePost({
      request: new Request("https://example.test/api/curate/save", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-j4" },
        body: JSON.stringify({ meme_id: "m-keep", corpus_status: "keep" }),
      }),
      env,
    } as any);
    expect(aiBlock.status).toBe(403);

    // Admin save maps to real cat_users judge1 ('user-45767420'), NOT phantom 'user-judge1'
    const adminVote = await savePost({
      request: new Request("https://example.test/api/curate/save", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer admin-secret" },
        body: JSON.stringify({ meme_id: "m-keep", corpus_status: "keep", topics: ["Internet Culture"] }),
      }),
      env,
    } as any);
    expect(adminVote.status).toBe(200);
    expect(kvStore.has("curation:epoch:v1")).toBe(true);
    expect(kvStore.has("corpus:epoch:v1")).toBe(false);
    const adminVoteJson = (await adminVote.json()) as any;
    expect(adminVoteJson.user_id).toBe("user-45767420");
    expect(adminVoteJson.consensus.outcome).toBe("pending");

    // Judge 2 votes excluded -> still pending (2/3 votes; AI Judge excluded is ignored!)
    const j2Res = await approvePost({
      request: new Request("https://example.test/api/curate/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-j2" },
        body: JSON.stringify({ meme_id: "m-keep", corpus_status: "excluded" }),
      }),
      env,
    } as any);
    expect(((await j2Res.json()) as any).outcome).toBe("pending");

    // Judge 3 votes keep -> 2:1 Keep consensus settles automatically!
    const j3Res = await approvePost({
      request: new Request("https://example.test/api/curate/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-j3" },
        body: JSON.stringify({ meme_id: "m-keep", corpus_status: "keep", topics: ["Internet Culture"] }),
      }),
      env,
    } as any);
    const j3Json = (await j3Res.json()) as any;
    expect(j3Json.is_final).toBe(true);
    expect(j3Json.outcome).toBe("finalized");
    expect(j3Json.corpus_status).toBe("active");
    expect(j3Json.split).toBe("2:1:0");

    const memeRow = sqlite.prepare("SELECT corpus_status, is_active, curation_status, topics FROM memes WHERE id = 'm-keep'").get() as any;
    expect(memeRow.corpus_status).toBe("active");
    expect(memeRow.is_active).toBe(1);
    expect(memeRow.curation_status).toBe("keep");
    expect(JSON.parse(memeRow.topics)).toEqual(["Internet Culture"]);

    const finalRow = sqlite.prepare("SELECT corpus_status, topics, tone, humour_mechanisms FROM meme_curation_final WHERE meme_id = 'm-keep'").get() as any;
    expect(finalRow.corpus_status).toBe("keep");
    expect(JSON.parse(finalRow.topics)).toEqual(["Internet Culture"]);
    // Tone & mechanism gracefully fell back from judge4 succeeded eval because humans didn't set tone/mechanism
    expect(finalRow.tone).toBe("Absurd");
    expect(JSON.parse(finalRow.humour_mechanisms)).toEqual(["Irony"]);
    expect(kvStore.has("corpus:epoch:v1")).toBe(true);

    // Late vote blocked after settlement
    const lateVote = await approvePost({
      request: new Request("https://example.test/api/curate/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-j2" },
        body: JSON.stringify({ meme_id: "m-keep", corpus_status: "keep" }),
      }),
      env,
    } as any);
    expect(lateVote.status).toBe(409);
  });

  it("handles 1:1:1 conflict -> SuperAdmin dashboard display -> arbitration + 2:1 excluded -> edit_vote -> 3:0 purge", async () => {
    const { sqlite, env, deletedR2 } = setupConsensusE2EDb();
    sqlite.exec(`
      INSERT INTO memes (id, title, storage_path, status, corpus_status, is_active) VALUES
        ('m-split', 'M Split', 'm/split.png', 'archived', 'archive', 0),
        ('m-excl',  'M Excl',  'm/excl.png',  'archived', 'archive', 0),
        ('m-purge', 'M Purge', 'm/purge.png', 'archived', 'archive', 0);
    `);

    const cast = (token: string, meme_id: string, corpus_status: "keep" | "excluded" | "duplicate", extra = {}) =>
      approvePost({
        request: new Request("https://example.test/api/curate/approve", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ meme_id, corpus_status, ...extra }),
        }),
        env,
      } as any);

    // 1. 1:1:1 split -> conflict
    await cast("tok-j1", "m-split", "keep");
    await cast("tok-j2", "m-split", "excluded");
    const splitRes = await (await cast("tok-j3", "m-split", "duplicate", { duplicate_of: "m-other" })).json() as any;
    expect(splitRes.outcome).toBe("arbitration");
    expect(sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'm-split'").get()).toEqual({ corpus_status: "conflict" });

    // SuperAdmin /super/memes sees real consensus_status ('conflict'), NOT 'pending'
    const superList = await (await superMemesGet({
      request: new Request("https://example.test/api/curate/super/memes?filter=conflict", {
        headers: { Authorization: "Bearer tok-sa" },
      }),
      env,
    } as any)).json() as any;
    expect(superList.memes[0].id).toBe("m-split");
    expect(superList.memes[0].consensus_status).toBe("conflict");

    // SuperAdmin arbitrates conflict -> active with custom topics/tone/note
    const arbRes = await superResolvePost({
      request: new Request("https://example.test/api/curate/super/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-sa" },
        body: JSON.stringify({
          meme_id: "m-split",
          corpus_status: "keep",
          topics: ["Technology", "Gaming"],
          tone: "Ironic",
          humour_mechanisms: ["Satire"],
          curator_note: "Arbitrated keep by SuperAdmin",
        }),
      }),
      env,
    } as any);
    expect(arbRes.status).toBe(200);
    const arbFinal = sqlite.prepare("SELECT corpus_status, topics, tone, curator_note FROM meme_curation_final WHERE meme_id = 'm-split'").get() as any;
    expect(arbFinal.corpus_status).toBe("keep");
    expect(JSON.parse(arbFinal.topics)).toEqual(["Technology", "Gaming"]);
    expect(arbFinal.tone).toBe("Ironic");
    expect(arbFinal.curator_note).toBe("Arbitrated keep by SuperAdmin");

    // 2. 2:1 excluded -> edit_vote promotes excluded -> active via re-run consensus
    await cast("tok-j1", "m-excl", "excluded");
    await cast("tok-j2", "m-excl", "excluded");
    const exclRes = await (await cast("tok-j3", "m-excl", "keep")).json() as any;
    expect(exclRes.corpus_status).toBe("excluded");

    const editVoteRes = await (await superResolvePost({
      request: new Request("https://example.test/api/curate/super/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-sa" },
        body: JSON.stringify({
          action: "edit_vote",
          meme_id: "m-excl",
          judge_id: "user-4F3313FB",
          new_vote: "keep",
        }),
      }),
      env,
    } as any)).json() as any;
    expect(editVoteRes.consensus).toEqual({ settled: true, outcome: "active", split: "2:1:0" });
    expect(sqlite.prepare("SELECT corpus_status, is_active FROM memes WHERE id = 'm-excl'").get()).toEqual({ corpus_status: "active", is_active: 1 });

    // 3. 3:0 unanimous exclude -> hard purge (R2 + D1 + purge log)
    await cast("tok-j1", "m-purge", "excluded");
    await cast("tok-j2", "m-purge", "excluded");
    const purgeRes = await (await cast("tok-j3", "m-purge", "excluded")).json() as any;
    expect(purgeRes.outcome).toBe("purged");
    expect(deletedR2).toContain("m/purge.png");
    expect(sqlite.prepare("SELECT id FROM memes WHERE id = 'm-purge'").get()).toBeUndefined();
    expect(sqlite.prepare("SELECT reason FROM meme_purge_log WHERE meme_id = 'm-purge'").get()).toEqual({ reason: "unanimous_exclude" });
  });

  it("bulk-resolve, curationMaintenance, and runLegacyDataMigration handle real production judge IDs and ledger contradictions", async () => {
    const { sqlite, env } = setupConsensusE2EDb();
    sqlite.exec(`
      INSERT INTO memes (id, title, storage_path, status, corpus_status, is_active) VALUES
        ('m-bulk',   'Bulk Meme',  'm/bulk.png',  'archived', 'archive', 0),
        ('m-maint',  'Maint Meme', 'm/maint.png', 'archived', 'archive', 0),
        ('m-active-bad', 'Bad Final', 'm/ab.png', 'active', 'active', 1),
        ('m-draft-bad',  'Draft Final', 'm/db.png', 'archived', 'draft', 0);

      INSERT INTO meme_curation (id, meme_id, user_id, user_name, corpus_status) VALUES
        ('c1', 'm-bulk',  'user-45767420', 'Judge One',   'keep'),
        ('c2', 'm-bulk',  'user-4F3313FB', 'Judge Two',   'keep'),
        ('c3', 'm-bulk',  'user-763C7ACC', 'Judge Three', 'excluded'),
        ('c4', 'm-maint', 'user-45767420', 'Judge One',   'excluded'),
        ('c5', 'm-maint', 'user-4F3313FB', 'Judge Two',   'excluded'),
        ('c6', 'm-maint', 'user-763C7ACC', 'Judge Three', 'keep');

      INSERT INTO meme_curation_final (meme_id, corpus_status, resolved_by) VALUES
        ('m-active-bad', 'excluded', 'Super Admin'),
        ('m-draft-bad',  'excluded', 'Batch (Super Admin)');
    `);

    const bulkRes = await (await bulkResolvePost({
      request: new Request("https://example.test/api/curate/super/bulk-resolve", {
        method: "POST",
        headers: { Authorization: "Bearer tok-sa" },
      }),
      env,
    } as any)).json() as any;
    expect(bulkRes.resolved).toBe(2);
    expect(sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'm-bulk'").get()).toEqual({ corpus_status: "active" });
    expect(sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'm-maint'").get()).toEqual({ corpus_status: "excluded" });

    // Put another unsettled 3-vote meme in archive and verify runMaintenance settles it
    sqlite.exec(`
      INSERT INTO memes (id, title, storage_path, status, corpus_status, is_active) VALUES ('m-maint2', 'Maint 2', 'm/m2.png', 'archived', 'archive', 0);
      INSERT INTO meme_curation (id, meme_id, user_id, user_name, corpus_status) VALUES
        ('cm1', 'm-maint2', 'user-45767420', 'Judge One', 'keep'),
        ('cm2', 'm-maint2', 'user-4F3313FB', 'Judge Two', 'keep'),
        ('cm3', 'm-maint2', 'user-763C7ACC', 'Judge Three', 'keep');
    `);
    const maintRes = await runMaintenance(env as any);
    expect(maintRes.settled_archive).toBe(1);
    expect(sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'm-maint2'").get()).toEqual({ corpus_status: "active" });

    // runLegacyDataMigration repairs active/excluded ledger contradiction and removes stale draft ledger rows
    await runLegacyDataMigration(env, "test");
    expect(sqlite.prepare("SELECT corpus_status FROM meme_curation_final WHERE meme_id = 'm-active-bad'").get()).toEqual({ corpus_status: "keep" });
    expect(sqlite.prepare("SELECT corpus_status FROM meme_curation_final WHERE meme_id = 'm-draft-bad'").get()).toBeUndefined();
  });

  it("reuses the Archive count between pages and keeps searches and fresh requests independent", async () => {
    const { sqlite, env, calls } = setupConsensusE2EDb();
    sqlite.exec(`
      INSERT INTO memes (id, title, storage_path, status, corpus_status, is_active, uploaded_at) VALUES
        ('left', 'First', 'm/a.png', 'archived', 'archive', 0, '2026-12-16'),
        ('right', 'Second', 'm/b.png', 'archived', 'archive', 0, '2026-12-17');
    `);
    async function page(options = "") {
      calls.d1 = 0;
      const response = await superMemesGet({
        request: new Request("https://example.test/api/curate/super/memes?filter=archive&per_page=1" + options, {
          headers: { Authorization: "Bearer tok-sa" }
        }),
        env
      } as any);
      expect(response.status).toBe(200);
      return response.json() as Promise<any>;
    }
    expect((await page()).total).toBe(2);
    expect((await page("&page=2")).memes[0].id).toBe("left");
    const warm = calls.d1;
    expect((await page("&fresh=1")).total).toBe(2);
    expect(calls.d1).toBe(warm + 1);
    expect((await page("&search=Second")).total).toBe(1);
    expect((await page()).total).toBe(2);
    sqlite.close();
  });

  it("separates Human Judges 1-3 from AI Judge in Archive, sorts human votes upfront, computes consensus_breakdown, and safely bulk-resolves 2:0 Keep + >7d stale 2:0 Keep", async () => {
    const { sqlite, env } = setupConsensusE2EDb();
    const oldVoteTs = "2026-10-01T00:00:00.000Z";
    const freshVoteTs = new Date().toISOString();

    sqlite.exec(`
      INSERT INTO memes (id, title, storage_path, status, corpus_status, is_active, uploaded_at) VALUES
        ('m-ai-only',     'AI Only Newest',    'm/ai.png',   'archived', 'archive', 0, '2026-12-17T12:00:00.000Z'),
        ('m-one-vote',    'One Human Vote',    'm/one.png',  'archived', 'archive', 0, '2026-12-16T12:00:00.000Z'),
        ('m-2keep-stale', 'Two Keep Stale',    'm/2ks.png',  'archived', 'archive', 0, '2026-12-01T12:00:00.000Z'),
        ('m-2keep-fresh', 'Two Keep Fresh',    'm/2kf.png',  'archived', 'archive', 0, '2026-12-15T12:00:00.000Z'),
        ('m-2excl-stale', 'Two Excl Stale',    'm/2es.png',  'archived', 'archive', 0, '2026-12-02T12:00:00.000Z'),
        ('m-tie-split',   'Tie 1:1 Split',     'm/tie.png',  'archived', 'archive', 0, '2026-12-10T12:00:00.000Z');

      INSERT INTO meme_curation (id, meme_id, user_id, user_name, corpus_status, topics, tone, humour_mechanisms, reviewed_at, updated_at) VALUES
        -- AI Judge advisory votes across all archive memes
        ('ai0', 'm-ai-only',     'user-judge4',   'AI Judge',    'keep',     '["Gaming"]',        'Witty',   '["Irony"]',      '${freshVoteTs}', '${freshVoteTs}'),
        ('ai1', 'm-one-vote',    'user-judge4',   'AI Judge',    'keep',     '["Animals"]',       'Wholesome','["Relatability"]', '${freshVoteTs}', '${freshVoteTs}'),
        ('ai2', 'm-2keep-stale', 'user-judge4',   'AI Judge',    'keep',     '["Technology"]',    'Dry',     '["Satire"]',     '${oldVoteTs}', '${oldVoteTs}'),
        -- 1 human vote
        ('v1',  'm-one-vote',    'user-45767420', 'Judge One',   'keep',     '["Animals"]',       'Wholesome','["Relatability"]', '${freshVoteTs}', '${freshVoteTs}'),
        -- 2:0 Keep (>7d old)
        ('v2a', 'm-2keep-stale', 'user-45767420', 'Judge One',   'keep',     '["Technology"]',    'Dry',     '["Satire"]',     '${oldVoteTs}', '${oldVoteTs}'),
        ('v2b', 'm-2keep-stale', 'user-4F3313FB', 'Judge Two',   'keep',     '["Technology"]',    'Dry',     '["Satire"]',     '${oldVoteTs}', '${oldVoteTs}'),
        -- 2:0 Keep (fresh <7d)
        ('v3a', 'm-2keep-fresh', 'user-45767420', 'Judge One',   'keep',     '["Food"]',          'Absurd',  '["Exaggeration"]', '${freshVoteTs}', '${freshVoteTs}'),
        ('v3b', 'm-2keep-fresh', 'user-4F3313FB', 'Judge Two',   'keep',     '["Food"]',          'Absurd',  '["Exaggeration"]', '${freshVoteTs}', '${freshVoteTs}'),
        -- 0:2 Exclude (>7d old) - must stay waiting for Judge 3 (3:0 Purge vs 2:1 Soft Exclude)
        ('v4a', 'm-2excl-stale', 'user-45767420', 'Judge One',   'excluded', '[]',                NULL,      '[]',             '${oldVoteTs}', '${oldVoteTs}'),
        ('v4b', 'm-2excl-stale', 'user-4F3313FB', 'Judge Two',   'excluded', '[]',                NULL,      '[]',             '${oldVoteTs}', '${oldVoteTs}'),
        -- 1:1 Split (>7d old) - must stay waiting for Judge 3 tie-break
        ('v5a', 'm-tie-split',   'user-45767420', 'Judge One',   'keep',     '["Work / Education"]',NULL,      '[]',             '${oldVoteTs}', '${oldVoteTs}'),
        ('v5b', 'm-tie-split',   'user-4F3313FB', 'Judge Two',   'excluded', '[]',                NULL,      '[]',             '${oldVoteTs}', '${oldVoteTs}');
    `);

    // 1. Default Archive query puts human-voted (2-vote) memes before 1-vote and AI-only memes,
    //    NEVER counts AI Judge inside judges_count / human_votes_count, and populates separated ai_judge.
    const archList = await (await superMemesGet({
      request: new Request("https://example.test/api/curate/super/memes?filter=archive", {
        headers: { Authorization: "Bearer tok-sa" },
      }),
      env,
    } as any)).json() as any;

    expect(archList.total).toBe(6);
    expect(archList.human_judges_roster.map((j: any) => j.username)).toEqual(["judge1", "judge2", "judge3"]);

    const byId = new Map<string, any>(archList.memes.map((m: any) => [m.id, m]));
    const aiOnlyItem = byId.get("m-ai-only");
    expect(aiOnlyItem.human_votes_count).toBe(0);
    expect(aiOnlyItem.judges_count).toBe(0);
    expect(aiOnlyItem.judges).toEqual([]);
    expect(aiOnlyItem.ai_judge.corpus_status).toBe("keep");
    expect(aiOnlyItem.ai_judge.topics).toEqual(["Gaming"]);

    // Order: 2-vote items come before 1-vote, which comes before 0-vote AI-only
    expect(archList.memes[archList.memes.length - 1].id).toBe("m-ai-only");
    expect(archList.memes[archList.memes.length - 2].id).toBe("m-one-vote");
    expect(byId.get("m-2keep-fresh").human_tallies.is_two_zero_keep).toBe(true);
    expect(byId.get("m-2excl-stale").human_tallies.is_two_zero_exclude).toBe(true);
    expect(byId.get("m-tie-split").human_tallies.is_tie_split).toBe(true);

    // 2. Sub-filters match exact buckets
    const keepFilterRes = await (await superMemesGet({
      request: new Request("https://example.test/api/curate/super/memes?filter=majority_keep", {
        headers: { Authorization: "Bearer tok-sa" },
      }),
      env,
    } as any)).json() as any;
    expect(keepFilterRes.memes.map((m: any) => m.id).sort()).toEqual(["m-2keep-fresh", "m-2keep-stale"]);

    const splitFilterRes = await (await superMemesGet({
      request: new Request("https://example.test/api/curate/super/memes?filter=tie_split", {
        headers: { Authorization: "Bearer tok-sa" },
      }),
      env,
    } as any)).json() as any;
    expect(splitFilterRes.memes.map((m: any) => m.id)).toEqual(["m-tie-split"]);

    // 3. Cached summary consensus_breakdown matches DB exactly
    const summary = await getCorpusSummary(env, { fresh: true });
    expect(summary.consensus_breakdown).toEqual({
      archive_total: 6,
      complete_backlog: 0,
      majority_keep_2_0: 2,
      majority_keep_2_0_stale_7d: 1,
      majority_keep_ready: 2,
      majority_exclude_2_0: 1,
      majority_exclude_ready: 0,
      majority_duplicate_2_0: 0,
      tie_split_1_1: 1,
      incomplete_1_vote: 1,
      ai_only_0_votes: 1,
      has_human_votes: 5,
    });

    // 4. Stale (>7d) 2:0 Keep auto-settles in hourly maintenance, while fresh 2:0 Keep, >7d 0:2 Exclude, and >7d 1:1 Split remain in archive
    const maintRes = await runMaintenance(env as any);
    expect(maintRes.settled_stale_2_0_keep).toBe(1);
    expect(sqlite.prepare("SELECT corpus_status, is_active FROM memes WHERE id = 'm-2keep-stale'").get()).toEqual({ corpus_status: "active", is_active: 1 });
    expect(sqlite.prepare("SELECT corpus_status FROM meme_curation_final WHERE meme_id = 'm-2keep-stale'").get()).toEqual({ corpus_status: "keep" });
    expect(sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'm-2keep-fresh'").get()).toEqual({ corpus_status: "archive" });
    expect(sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'm-2excl-stale'").get()).toEqual({ corpus_status: "archive" });
    expect(sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'm-tie-split'").get()).toEqual({ corpus_status: "archive" });

    // 5. Hold-to-Resolve bulk-resolve mode='majority_keep' promotes remaining 2:0 Keep -> active, skips 0:2 Exclude & 1:1 Split, and is idempotent on repeat
    const bulkKeep = await (await bulkResolvePost({
      request: new Request("https://example.test/api/curate/super/bulk-resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-sa" },
        body: JSON.stringify({ mode: "majority_keep", limit: 50 }),
      }),
      env,
    } as any)).json() as any;
    expect(bulkKeep.resolved).toBe(1);
    expect(bulkKeep.remaining).toBe(0);
    expect(sqlite.prepare("SELECT corpus_status, is_active FROM memes WHERE id = 'm-2keep-fresh'").get()).toEqual({ corpus_status: "active", is_active: 1 });
    expect(sqlite.prepare("SELECT corpus_status FROM meme_curation_final WHERE meme_id = 'm-2keep-fresh'").get()).toEqual({ corpus_status: "keep" });
    expect(sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'm-2excl-stale'").get()).toEqual({ corpus_status: "archive" });
    expect(sqlite.prepare("SELECT corpus_status FROM memes WHERE id = 'm-tie-split'").get()).toEqual({ corpus_status: "archive" });

    // Repeat bulk-resolve is safe and does nothing extra
    const bulkKeepRepeat = await (await bulkResolvePost({
      request: new Request("https://example.test/api/curate/super/bulk-resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-sa" },
        body: JSON.stringify({ mode: "majority_keep", limit: 50 }),
      }),
      env,
    } as any)).json() as any;
    expect(bulkKeepRepeat.resolved).toBe(0);
    expect(bulkKeepRepeat.remaining).toBe(0);
  });
});

describe("P1 curation backlog and cache budgets", () => {
  function backlog() {
    const state = setupConsensusE2EDb();
    state.sqlite.exec(`
      WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<100)
      INSERT INTO memes(id, storage_path, corpus_status, purge_at)
        SELECT 'old-'||n, 'img/'||n, 'excluded', '2020-01-01' FROM seq;
      INSERT INTO memes(id) VALUES ('three'), ('stale'), ('fresh'), ('invalid'), ('advisory');
      INSERT INTO meme_curation(id,meme_id,user_id,corpus_status,updated_at)
        SELECT m.id || u.id, m.id, u.id, 'keep',
          CASE WHEN m.id = 'fresh' THEN datetime('now')
               WHEN m.id = 'invalid' AND u.username='judge1' THEN NULL
               ELSE strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days') END
        FROM memes m CROSS JOIN cat_users u WHERE m.corpus_status='archive'
          AND (u.username IN ('judge1','judge4') OR (u.username = 'judge2' AND m.id <> 'advisory')
               OR (u.username = 'judge3' AND m.id = 'three'));
      INSERT INTO meme_state_log(meme_id,to_state,actor,at) VALUES ('old','active','x','2020-01-01');
    `);
    return state;
  }
  it("copies the original FK-backed history exactly once and protects both copies", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`
        CREATE TABLE memes(id TEXT PRIMARY KEY, image_url TEXT, storage_path TEXT);
        CREATE TABLE cat_users(id TEXT PRIMARY KEY);
        CREATE TABLE meme_purge_log(id INTEGER PRIMARY KEY, storage_path TEXT, r2_deleted INTEGER, reason TEXT, meme_id TEXT, purged_at TEXT);
        CREATE TABLE moderation_jobs(purge_id INTEGER PRIMARY KEY, public_url TEXT, status TEXT);
        INSERT INTO cat_users VALUES('judge1');
        INSERT INTO memes(id) VALUES('original');
      `);
      db.exec(readFileSync("d1/migrations/011_force_removals.sql", "utf8"));
      db.exec("INSERT INTO meme_force_removals(meme_id,removed_by,reason) VALUES('original','judge1','history')");
      const original = db.prepare("SELECT * FROM meme_force_removals").all();
      const guards = readFileSync("d1/migrations/041_cleanup_guards.sql", "utf8");
      const history = readFileSync("d1/migrations/042_force_history.sql", "utf8");
      db.exec(guards + guards);
      db.exec(readFileSync("scripts/rollback-041.sql", "utf8"));
      db.exec(guards + history);
      expect(() => db.exec(history)).toThrow(/already/i);
      for (const table of ["meme_force_removals", "meme_force_removals_legacy"]) {
        expect(db.prepare("SELECT * FROM " + table).all()).toEqual(original);
        expect(() => db.exec("DELETE FROM " + table)).toThrow("Protected judge evidence");
        expect(() => db.exec("UPDATE " + table + " SET removed_by='other'")).toThrow("Protected judge evidence");
      }
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(db.prepare("PRAGMA integrity_check").get()?.integrity_check).toBe("ok");
    } finally { db.close(); }
  });

  it("refuses purges before all database safeguards are installed", async () => {
    const { env, sqlite, deletedR2 } = backlog();
    sqlite.exec("DROP TRIGGER cleanup_guard_insert");
    await expect(purgeExpiredMemes(env, ["old-1"], [])).rejects.toThrow("041 and 042");
    expect(sqlite.prepare("SELECT * FROM memes WHERE id='old-1'").get()).toBeDefined();
    expect(deletedR2).toEqual([]);
  });

  it("keeps both force-removal records after parent deletion, retry and maintenance", async () => {
    const { env, sqlite, deletedR2 } = backlog();
    const remove = () => hardRemoveMeme(env, "old-1", "duplicate", "user-45767420", "Judge One");
    expect(await remove()).toMatchObject({ success: true, r2_deleted: 1, cleanupPending: false });
    await remove();
    expect(deletedR2).toEqual(["img/1"]);
    expect(sqlite.prepare("SELECT * FROM memes WHERE id='old-1'").get()).toBeUndefined();
    expect(sqlite.prepare("SELECT * FROM meme_force_removals").all()).toMatchObject([{
      removed_by: "user-45767420", removed_by_name: "Judge One", reason: "force_remove: duplicate",
      meme_id: "old-1", r2_key: "img/1", r2_deleted: 1
    }]);
    expect(sqlite.prepare("SELECT * FROM meme_purge_log").all()).toMatchObject([{
      actor: "user-45767420", r2_deleted: 1, meme_id: "old-1"
    }]);
    expect(() => sqlite.exec("UPDATE meme_force_removals SET reason='changed'")).toThrow("Protected judge evidence");
    expect(() => sqlite.exec("DELETE FROM meme_purge_log")).toThrow("Protected force removal receipt");
    expect((await runMaintenance(env)).errors).toEqual([]);
  });

  it("rolls back the receipt, lease and children without touching storage when the parent delete fails", async () => {
    const { env, sqlite, deletedR2 } = backlog();
    sqlite.exec(`
      INSERT INTO android_analytics_events(meme_id) VALUES ('old-1');
      CREATE TRIGGER fail BEFORE DELETE ON memes BEGIN SELECT RAISE(ABORT,'rollback'); END;
    `);
    await expect(purgeExpiredMemes(env, ["old-1"], [])).rejects.toThrow("rollback");
    expect(deletedR2).toEqual([]);
    expect(sqlite.prepare("SELECT meme_id FROM android_analytics_events").get()?.meme_id).toBe("old-1");
    expect(sqlite.prepare("SELECT * FROM meme_purge_log").get()).toBeUndefined();
    expect(sqlite.prepare("SELECT * FROM moderation_jobs").get()).toBeUndefined();
  });

  it("retains judge evidence and blocks cleanup of shared paths and URL-only owners", async () => {
    const { env, sqlite, deletedR2 } = backlog();
    sqlite.exec(`
      INSERT INTO memes(id,storage_path,corpus_status) VALUES ('alias','img/1','active');
      INSERT INTO memes(id,image_url,corpus_status) VALUES ('url','https://media.test/img/2?x=1','active');
      INSERT INTO meme_force_removals(meme_id,removed_by,reason) VALUES ('old-3','judge1','reviewed');
    `);
    const errors: string[] = [];
    expect(await purgeExpiredMemes(env, ["old-1","old-2","old-3"], errors)).toBe(2);
    expect(errors).toHaveLength(3);
    expect(deletedR2).toEqual([]);
    expect(sqlite.prepare("SELECT count(*) n FROM moderation_jobs WHERE status='blocked'").get()?.n).toBe(2);
    expect(sqlite.prepare("SELECT * FROM meme_purge_log WHERE meme_id='old-3'").get()).toBeUndefined();
    expect(() => sqlite.exec("DELETE FROM memes WHERE id='old-3'")).toThrow("Protected judge evidence");
    expect(() => sqlite.exec("DELETE FROM meme_force_removals")).toThrow("Protected judge evidence");
    expect(sqlite.prepare("SELECT * FROM meme_force_removals").get()).toMatchObject({ removed_by: "judge1", reason: "reviewed" });
  });

  it("rolls back the full force removal when history cannot be written", async () => {
    const { env, sqlite, deletedR2 } = backlog();
    sqlite.exec("CREATE TRIGGER fail BEFORE INSERT ON meme_force_removals BEGIN SELECT RAISE(ABORT,'audit offline'); END;");
    await expect(hardRemoveMeme(env, "old-1", "duplicate", "judge1", "Judge One")).rejects.toThrow("audit offline");
    expect(deletedR2).toEqual([]);
    expect(sqlite.prepare("SELECT id FROM memes WHERE id='old-1'").get()).toBeDefined();
    expect(sqlite.prepare("SELECT * FROM meme_purge_log").get()).toBeUndefined();
    expect(sqlite.prepare("SELECT * FROM moderation_jobs").get()).toBeUndefined();
  });

  it("keeps an object replaced between snapshot and cleanup", async () => {
    const { env, sqlite, deletedR2 } = backlog();
    let calls = 0;
    env.MEMES_BUCKET.head = async () => ({ version: ++calls === 1 ? "original" : "new" } as R2Object);
    await purgeExpiredMemes(env, ["old-1"], []);
    expect(deletedR2).toEqual([]);
    expect(sqlite.prepare("SELECT * FROM moderation_jobs").get()).toMatchObject({ status: "blocked", object_version: "original" });
  });

  it("prevents key reuse while a failed storage delete awaits recovery, then releases it", async () => {
    const { env, sqlite, deletedR2 } = backlog();
    const remove = env.MEMES_BUCKET.delete;
    env.MEMES_BUCKET.delete = async () => { throw Error("storage offline"); };
    expect(await purgeExpiredMemes(env, ["old-1"], [])).toBe(1);
    const reuse = "INSERT INTO memes(id,storage_path) VALUES ('reuse','/img/1')";
    expect(() => sqlite.exec(reuse)).toThrow("Media cleanup pending");
    expect(() => sqlite.exec("UPDATE memes SET image_url='https://media.test/img/1#f' WHERE id='fresh'"))
      .toThrow("Media cleanup pending");
    expect(sqlite.prepare("SELECT status FROM moderation_jobs").get()?.status).toBe("pending");
    env.MEMES_BUCKET.delete = remove;
    sqlite.exec("UPDATE moderation_jobs SET next_attempt_at=0");
    expect(await recoverModerationJobs(env)).toMatchObject({ completed: 1 });
    expect(await recoverModerationJobs(env)).toMatchObject({ attempted: 0 });
    expect(deletedR2).toEqual(["img/1"]);
    sqlite.exec(reuse);
  });

  it("recovers from a crash immediately after commit and reports pending status on client retry", async () => {
    const { env, sqlite, deletedR2 } = backlog();
    const batch = env.DB.batch.bind(env.DB);
    env.DB.batch = async statements => {
      await batch(statements);
      throw Error("lost commit response");
    };
    const remove = () => hardRemoveMeme(env, "old-1", "duplicate", "judge1", "Judge One");
    await expect(remove()).rejects.toThrow("lost commit response");
    env.DB.batch = batch;
    expect(deletedR2).toEqual([]);
    expect(sqlite.prepare("SELECT id FROM memes WHERE id='old-1'").get()).toBeUndefined();
    expect(await remove()).toMatchObject({ cleanupPending: true, r2_deleted: 0 });
    expect(sqlite.prepare("SELECT count(*) n FROM meme_purge_log").get()?.n).toBe(1);
    expect((await recoverModerationJobs(env)).attempted).toBe(0);
    sqlite.exec("UPDATE moderation_jobs SET next_attempt_at=0");
    expect((await recoverModerationJobs(env)).completed).toBe(1);
    expect(await remove()).toMatchObject({ cleanupPending: false, r2_deleted: 1 });
    expect(sqlite.prepare("SELECT r2_deleted FROM meme_force_removals").get()?.r2_deleted).toBe(1);
    expect(deletedR2).toEqual(["img/1"]);
  });

  it("recovers a lost acknowledgement without deleting an absent object twice", async () => {
    const { env, sqlite, deletedR2 } = backlog();
    sqlite.exec("CREATE TRIGGER fail BEFORE UPDATE ON meme_purge_log BEGIN SELECT RAISE(ABORT,'offline'); END;");
    const errors: string[] = [];
    expect(await purgeExpiredMemes(env, ["old-1"], errors)).toBe(1);
    expect(errors).toEqual(["Storage acknowledgement pending recovery"]);
    expect(sqlite.prepare("SELECT status FROM moderation_jobs").get()?.status).toBe("running");
    expect(sqlite.prepare("SELECT r2_deleted FROM meme_purge_log").get()?.r2_deleted).toBe(0);
    sqlite.exec("DROP TRIGGER fail; UPDATE moderation_jobs SET next_attempt_at=0");
    env.MEMES_BUCKET.head = async () => null;
    expect(await recoverModerationJobs(env)).toMatchObject({ completed: 1 });
    expect(sqlite.prepare("SELECT r2_deleted FROM meme_purge_log").get()?.r2_deleted).toBe(1);
    expect(deletedR2).toEqual(["img/1"]);
  });

  it("shares a 50-call budget, drains 100 expirations over repeated runs and settles only eligible items", async () => {
    const { env, sqlite, calls, deletedR2 } = backlog();
    let runs = 0;
    do {
      calls.d1 = calls.kvWrites = 0;
      const result = await runMaintenance(env);
      expect(result.errors).toEqual([]);
      expect(calls.d1).toBeLessThanOrEqual(50);
      expect(calls.kvWrites).toBe(1);
      if (!runs) {
        expect(result).toMatchObject({ settled_archive: 1, settled_stale_2_0_keep: 1, pruned_logs: 1 });
        expect(result.deferred).toBe(100-result.purged_expired);
      }
      runs++;
      if (!result.deferred) break;
    } while (runs < 15);
    expect(new Set(deletedR2).size).toBe(100);
    expect(deletedR2).toHaveLength(100);
    expect(sqlite.prepare("SELECT count(*) n FROM corpus_maintenance_runs WHERE ok = 1").get()?.n).toBe(runs);
    expect(sqlite.prepare("SELECT id FROM memes WHERE corpus_status='archive' ORDER BY id").all()
      .map(r=>r.id)).toEqual(["advisory","fresh","invalid"]);
    expect((await runMaintenance(env)).purged_expired).toBe(0);
  });
  it("rechecks vote age and archive state after discovery, then retries an R2 failure", async () => {
    const { env, sqlite } = backlog();
    sqlite.exec("UPDATE meme_curation SET updated_at = datetime('now') WHERE meme_id='stale'");
    sqlite.exec("UPDATE memes SET corpus_status='conflict' WHERE id='three'");
    for (const id of ["stale","three"]) {
      expect((await applyConsensus(env, id, { allowTwoZeroKeep: true, maintenance: true })).settled).toBe(false);
    }
    const bucket = env.MEMES_BUCKET;
    env.MEMES_BUCKET = { head: async () => { throw Error("unavailable"); } } as unknown as R2Bucket;
    const failed = await runMaintenance(env);
    expect(failed.errors.length).toBeGreaterThan(0);
    expect(failed.purged_expired).toBe(0);
    env.MEMES_BUCKET = bucket;
    expect((await runMaintenance(env)).purged_expired).toBeGreaterThan(0);
  });
  it("filters child cleanup and receipts to unchanged expired targets with successful storage cleanup", async () => {
    const { env, sqlite } = backlog();
    sqlite.exec(`
      INSERT INTO android_analytics_events(meme_id) VALUES ('old-1'),('old-1'),('old-2'),('old-3'),('old-4'),('fresh');
      INSERT INTO meme_reports(meme_id) VALUES ('old-1');
    `);
    const errors: string[] = [];
    env.MEMES_BUCKET = {
      head: async (key: string) => {
        if (key === "img/2") throw Error("storage unavailable");
        if (key === "img/3") sqlite.exec("UPDATE memes SET storage_path='replacement' WHERE id='old-3'");
        if (key === "img/4") sqlite.exec("UPDATE memes SET corpus_status='active' WHERE id='old-4'");
        return { version: "original" };
      },
      delete: async (key: string) => { expect(key).toBe("img/1"); },
    } as unknown as R2Bucket;
    expect(await purgeExpiredMemes(env, ["old-1","old-2","old-3","old-4","fresh"], errors)).toBe(1);
    expect(errors).toHaveLength(3);
    expect(sqlite.prepare("SELECT meme_id, r2_deleted FROM meme_purge_log").all()).toEqual([{meme_id:"old-1", r2_deleted:1}]);
    expect(sqlite.prepare("SELECT meme_id FROM android_analytics_events ORDER BY meme_id").all().map(r=>r.meme_id))
      .toEqual(["fresh","old-2","old-3","old-4"]);
    expect(sqlite.prepare("SELECT meme_id FROM meme_reports").get()?.meme_id).toBe("old-1");
  });

  it("continues bulk resolution in chunks, with one KV invalidation per chunk", async () => {
    const { env, sqlite, calls } = setupConsensusE2EDb();
    sqlite.exec(`
      INSERT INTO memes(id) VALUES('a'),('b'),('c'),('d'),('e'),('f');
      INSERT INTO meme_curation(id,meme_id,user_id,corpus_status)
        SELECT m.id || u.id,m.id,u.id,'keep' FROM memes m CROSS JOIN cat_users u
        WHERE u.username IN ('judge1','judge2','judge3');
    `);
    for (const remaining of [2,0]) {
      calls.d1 = calls.kvWrites = 0;
      const res = await bulkResolvePost({ env, request: new Request("https://example.test/", {
        method: "POST", headers: { Authorization: "Bearer tok-sa" }, body: JSON.stringify({limit:50}),
      }) } as never);
      expect(await res.json()).toMatchObject({ remaining, has_more: remaining > 0 });
      expect(calls.d1).toBeLessThanOrEqual(50);
      expect(calls.kvWrites).toBe(1);
    }
  });
});
