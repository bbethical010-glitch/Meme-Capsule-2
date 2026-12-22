import { describe, expect, it } from "vitest";
import type { Env } from "../functions/_shared/d1r2";
import { onRequestPost as syncR2Post } from "../functions/api/admin/sync-r2";
import { onRequestPost as catForceRemovePost } from "../functions/api/cat/force-remove";
import { onRequestPost as hardDeletePost } from "../functions/api/admin/memes/hard-delete";
import { onRequestPost as verifyPost } from "../functions/api/admin/intake/verify";
import { onRequestPost as backfillPost, onRequestGet as backfillGet } from "../functions/api/admin/intake/backfill";
import { onRequestPost as runAiPost } from "../functions/api/admin/intake/run-ai";
import { onRequestGet as curateNextGet } from "../functions/api/curate/next";
import { onRequestPost as advisorySavePost } from "../functions/api/curate/advisory-save";
import { runLegacyDataMigration } from "../functions/_shared/corpus";
import { scanGhosts, purgeGhosts } from "../functions/_shared/ghosts";

// Valid minimal 1x1 PNG bytes for R2 magic-byte verification
const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82
]);

function makeUniquePng(seed: number): Uint8Array {
  const bytes = new Uint8Array(VALID_PNG.length + 4);
  bytes.set(VALID_PNG, 0);
  bytes[VALID_PNG.length] = (seed >> 24) & 0xff;
  bytes[VALID_PNG.length + 1] = (seed >> 16) & 0xff;
  bytes[VALID_PNG.length + 2] = (seed >> 8) & 0xff;
  bytes[VALID_PNG.length + 3] = seed & 0xff;
  return bytes;
}

class MockR2Bucket {
  public objects = new Map<string, Uint8Array>();

  put(key: string, data: Uint8Array) {
    this.objects.set(key, data);
  }

  async head(key: string) {
    const data = this.objects.get(key);
    if (!data) return null;
    return { key, version: "snapshot", size: data.length, httpMetadata: { contentType: "image/png" } };
  }

  async get(key: string) {
    const data = this.objects.get(key);
    if (!data) return null;
    return {
      key,
      size: data.length,
      httpMetadata: { contentType: "image/png" },
      arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
    };
  }

  async delete(key: string | string[]) {
    if (Array.isArray(key)) {
      for (const k of key) this.objects.delete(k);
    } else {
      this.objects.delete(key);
    }
  }

  async list(options: { limit?: number; cursor?: string; startAfter?: string; prefix?: string } = {}) {
    let keys = Array.from(this.objects.keys()).sort();
    if (options.prefix) keys = keys.filter((k) => k.startsWith(options.prefix!));
    if (options.startAfter) keys = keys.filter((k) => k > options.startAfter!);
    const startIdx = options.cursor ? Number(options.cursor) : 0;
    const limit = options.limit ?? 1000;
    const slice = keys.slice(startIdx, startIdx + limit);
    const nextIdx = startIdx + slice.length;
    const truncated = nextIdx < keys.length;
    return {
      objects: slice.map((k) => ({
        key: k,
        size: this.objects.get(k)!.length
      })),
      delimitedPrefixes: [],
      truncated,
      ...(truncated ? { cursor: String(nextIdx) } : {})
    };
  }
}

type TableRow = Record<string, any>;

function createMockDb(initial: {
  memes?: TableRow[];
  ingestion_jobs?: TableRow[];
  ingestion_batches?: TableRow[];
  ingestion_ai_evaluations?: TableRow[];
  meme_curation?: TableRow[];
  cat_users?: TableRow[];
  cat_sessions?: TableRow[];
} = {}) {
  const state = {
    memes: (initial.memes || []).map((r) => ({ ...r })),
    ingestion_jobs: (initial.ingestion_jobs || []).map((r) => ({ ...r })),
    ingestion_batches: (initial.ingestion_batches || []).map((r) => ({ ...r })),
    ingestion_ai_evaluations: (initial.ingestion_ai_evaluations || []).map((r) => ({ ...r })),
    meme_curation: (initial.meme_curation || []).map((r) => ({ ...r })),
    meme_curation_final: [] as TableRow[],
    ai_curation_predictions: [] as TableRow[],
    meme_state_log: [] as TableRow[],
    meme_purge_log: [] as TableRow[],
    meme_force_removals: [] as TableRow[],
    corpus_maintenance_runs: [] as TableRow[],
    cat_users: (initial.cat_users || []).map((r) => ({ ...r })),
    cat_sessions: (initial.cat_sessions || []).map((r) => ({ ...r }))
  };

  const recordedQueries: Array<{ sql: string; params: any[] }> = [];

  const runStatement = async (sqlRaw: string, params: any[]) => {
    const sql = sqlRaw.replace(/\s+/g, " ").trim();
    recordedQueries.push({ sql, params });

    // Schema introspection queries
    if (sql.includes("FROM sqlite_master") && sql.includes("ingestion_batches")) {
      return {
        results: [
          { name: "ingestion_batches" },
          { name: "ingestion_jobs" },
          { name: "ingestion_ai_evaluations" }
        ],
        meta: { changes: 0 }
      };
    }
    if (sql.includes("PRAGMA table_info(memes)")) {
      return {
        results: [{ name: "id" }, { name: "corpus_status" }, { name: "content_hash" }, { name: "status" }],
        meta: { changes: 0 }
      };
    }

    // Session auth lookup
    if (sql.includes("FROM cat_sessions s JOIN cat_users u")) {
      const token = params[0];
      const now = params[1];
      const sess = state.cat_sessions.find((s) => s.token === token && s.expires_at > now);
      if (!sess) return { results: [], meta: { changes: 0 } };
      const user = state.cat_users.find((u) => u.id === sess.user_id && u.is_active === 1);
      if (!user) return { results: [], meta: { changes: 0 } };
      return { results: [user], meta: { changes: 0 } };
    }

    // Basic memes lookup by id or storage_path or content_hash
    if (sql === "SELECT id FROM memes WHERE id = ?") {
      const found = state.memes.find((m) => m.id === params[0]);
      return { results: found ? [{ id: found.id }] : [], meta: { changes: 0 } };
    }
    if (sql.startsWith("SELECT id, storage_path FROM memes WHERE content_hash = ?")) {
      const found = state.memes.find((m) => m.content_hash === params[0]);
      return {
        results: found ? [{ id: found.id, storage_path: found.storage_path }] : [],
        meta: { changes: 0 }
      };
    }
    if (sql === "SELECT id, content_hash FROM memes WHERE storage_path = ?") {
      const found = state.memes.find((m) => m.storage_path === params[0]);
      return {
        results: found ? [{ id: found.id, content_hash: found.content_hash }] : [],
        meta: { changes: 0 }
      };
    }
    if (sql === "SELECT storage_path FROM memes WHERE storage_path IS NOT NULL") {
      return {
        results: state.memes
          .filter((m) => m.storage_path)
          .map((m) => ({ storage_path: m.storage_path })),
        meta: { changes: 0 }
      };
    }
    if (sql.startsWith("SELECT storage_path FROM memes WHERE storage_path IN (")) {
      const targetSet = new Set(params.map(String));
      return {
        results: state.memes
          .filter((m) => m.storage_path && targetSet.has(m.storage_path))
          .map((m) => ({ storage_path: m.storage_path })),
        meta: { changes: 0 }
      };
    }
    if (sql === "SELECT storage_path FROM ingestion_jobs WHERE storage_path IS NOT NULL AND reject_reason IS NOT NULL") {
      return {
        results: state.ingestion_jobs
          .filter((j) => j.storage_path && j.reject_reason)
          .map((j) => ({ storage_path: j.storage_path })),
        meta: { changes: 0 }
      };
    }
    if (sql.startsWith("SELECT storage_path FROM ingestion_jobs WHERE storage_path IN (") && sql.includes("reject_reason IS NOT NULL")) {
      const targetSet = new Set(params.map(String));
      return {
        results: state.ingestion_jobs
          .filter((j) => j.storage_path && j.reject_reason && targetSet.has(j.storage_path))
          .map((j) => ({ storage_path: j.storage_path })),
        meta: { changes: 0 }
      };
    }
    if (sql.includes("FROM meme_purge_log WHERE content_hash = ?")) {
      return { results: [], meta: { changes: 0 } };
    }
    if (sql.includes("FROM meme_purge_log WHERE meme_id = ?")) {
      const found = state.meme_purge_log.find((p) => p.meme_id === params[0]);
      return { results: found ? [{ found: 1 }] : [], meta: { changes: 0 } };
    }

    // Transactional purge statements. SQLite integration tests exercise the guards.
    if (sql.includes("FROM memes WHERE id IN (") && sql.includes("storage_path, image_url, content_hash")) {
      return { results: state.memes.filter(m => params.includes(m.id)).map(m => ({ ...m, guards: 12 })), meta: { changes: 0 } };
    }
    if (sql.startsWith("DELETE FROM memes WHERE id IN (") && sql.includes("WITH targets")) {
      const before = state.memes.length;
      state.memes = state.memes.filter(m => m.id !== params[0]);
      return { results: [], meta: { changes: before - state.memes.length } };
    }
    if (/^(INSERT INTO meme_force_removals|INSERT INTO moderation_jobs|UPDATE moderation_jobs|UPDATE meme_purge_log)/.test(sql)) {
      return { results: [], meta: { changes: 1 } };
    }
    // purgeMeme helpers
    if (sql.includes("FROM memes WHERE id = ?") && sql.includes("storage_path")) {
      const found = state.memes.find((m) => m.id === params[0]);
      return { results: found ? [found] : [], meta: { changes: 0 } };
    }
    if (sql.startsWith("DELETE FROM ") && sql.includes("WHERE meme_id = ?")) {
      const table = sql.match(/^DELETE FROM (\w+)/)?.[1] as keyof typeof state;
      if (table && Array.isArray(state[table])) {
        const before = (state[table] as TableRow[]).length;
        (state[table] as TableRow[]) = (state[table] as TableRow[]).filter((r) => r.meme_id !== params[0]);
        return { results: [], meta: { changes: before - (state[table] as TableRow[]).length } };
      }
      return { results: [], meta: { changes: 0 } };
    }
    if (sql === "DELETE FROM memes WHERE id = ?") {
      const before = state.memes.length;
      state.memes = state.memes.filter((m) => m.id !== params[0]);
      return { results: [], meta: { changes: before - state.memes.length } };
    }
    if (sql.startsWith("INSERT INTO meme_purge_log")) {
      state.meme_purge_log.push({ meme_id: params[4], reason: params[1] });
      return { results: [], meta: { changes: 1, last_row_id: state.meme_purge_log.length } };
    }

    // ingestion_batches insert
    if (sql.startsWith("INSERT OR IGNORE INTO ingestion_batches")) {
      const id = params[0];
      if (!state.ingestion_batches.some((b) => b.id === id)) {
        state.ingestion_batches.push({ id });
      }
      return { results: [], meta: { changes: 1 } };
    }

    // ingestion_jobs duplicate lookup
    if (sql.includes("FROM ingestion_jobs WHERE content_hash = ? AND upload_state = 'uploaded'")) {
      const found = state.ingestion_jobs.find(
        (j) =>
          j.content_hash === params[0] &&
          j.upload_state === "uploaded" &&
          ["queued", "processing", "human_ready"].includes(j.state)
      );
      return { results: found ? [found] : [], meta: { changes: 0 } };
    }

    // ingestion_jobs insert
    if (sql.startsWith("INSERT OR IGNORE INTO ingestion_jobs")) {
      const hasFailed = sql.includes("'failed', 'failed'");
      const job_id = params[0];
      if (!state.ingestion_jobs.some((j) => j.job_id === job_id)) {
        if (hasFailed) {
          state.ingestion_jobs.push({
            job_id,
            batch_id: params[2],
            meme_id: params[3],
            content_hash: params[6],
            upload_state: "failed",
            state: "failed",
            storage_path: params[8],
            reject_reason: params[11]
          });
        } else {
          // distinguish fixed 'queued' / 'human_ready' / parameterized state
          const stateLiteral = sql.includes("'queued'")
            ? "queued"
            : sql.includes("'human_ready'")
              ? "human_ready"
              : params[9];
          const storagePath = sql.includes("'queued'") || sql.includes("'human_ready'") ? params[9] : params[10];
          state.ingestion_jobs.push({
            job_id,
            batch_id: params[2],
            meme_id: params[3],
            content_hash: params[6],
            upload_state: "uploaded",
            state: stateLiteral,
            storage_path: storagePath,
            reject_reason: null,
            duplicate_of_job_id: null
          });
        }
      }
      return { results: [], meta: { changes: 1 } };
    }

    // memes insert (intakeMeme)
    if (sql.startsWith("INSERT OR IGNORE INTO memes")) {
      const id = params[0];
      if (!state.memes.some((m) => m.id === id)) {
        state.memes.push({
          id,
          title: params[1],
          image_url: params[2],
          storage_path: params[3],
          source_link: params[4],
          status: "draft",
          corpus_status: "draft",
          is_active: 0,
          content_hash: params[6],
          uploaded_at: params[7],
          curation_status: null
        });
      }
      return { results: [], meta: { changes: 1 } };
    }

    // run-ai verified drafts query (must come before unverified drafts check)
    if (
      sql.includes("FROM memes m LEFT JOIN ingestion_jobs j ON m.id = j.meme_id") &&
      sql.includes("WHERE m.corpus_status = 'draft' AND m.content_hash IS NOT NULL")
    ) {
      const eligible = state.memes
        .filter((m) => m.corpus_status === "draft" && Boolean(m.content_hash))
        .slice(0, Number(params[0] || 25))
        .map((m) => {
          const job = state.ingestion_jobs.find((j) => j.meme_id === m.id);
          return {
            id: m.id,
            storage_path: m.storage_path,
            content_hash: m.content_hash,
            title: m.title || null,
            job_id: job?.job_id || null
          };
        });
      return { results: eligible, meta: { changes: 0 } };
    }

    // unverified drafts count/select
    if (sql.includes("FROM memes m LEFT JOIN ingestion_jobs j ON m.id = j.meme_id") && sql.includes("m.corpus_status = 'draft'")) {
      const unverified = state.memes.filter((m) => {
        if (m.corpus_status !== "draft" || !m.storage_path) return false;
        const job = state.ingestion_jobs.find((j) => j.meme_id === m.id);
        if (job?.state === "failed") return false;
        return !m.content_hash || !job;
      });
      if (sql.startsWith("SELECT COUNT")) {
        return { results: [{ cnt: unverified.length }], meta: { changes: 0 } };
      }
      const limit = Number(params[0] || 25);
      return {
        results: unverified.slice(0, limit).map((m) => {
          const job = state.ingestion_jobs.find((j) => j.meme_id === m.id);
          return {
            id: m.id,
            storage_path: m.storage_path,
            title: m.title || null,
            uploaded_at: m.uploaded_at || null,
            content_hash: m.content_hash || null,
            job_id: job?.job_id || null
          };
        }),
        meta: { changes: 0 }
      };
    }

    // backfill count/select
    if (sql.includes("FROM memes m LEFT JOIN ingestion_jobs j ON m.id = j.meme_id") && !sql.includes("m.corpus_status = 'draft'")) {
      const pending = state.memes.filter((m) => {
        if (!m.storage_path) return false;
        const job = state.ingestion_jobs.find((j) => j.meme_id === m.id);
        if (job?.state === "failed") return false;
        return !m.content_hash || !job;
      });
      if (sql.startsWith("SELECT COUNT")) {
        return { results: [{ cnt: pending.length }], meta: { changes: 0 } };
      }
      const limit = Number(params[0] || 25);
      return {
        results: pending.slice(0, limit).map((m) => {
          const job = state.ingestion_jobs.find((j) => j.meme_id === m.id);
          return {
            id: m.id,
            storage_path: m.storage_path,
            title: m.title || null,
            uploaded_at: m.uploaded_at || null,
            content_hash: m.content_hash || null,
            corpus_status: m.corpus_status || "draft",
            job_id: job?.job_id || null
          };
        }),
        meta: { changes: 0 }
      };
    }

    // Update content_hash on memes
    if (sql === "UPDATE memes SET content_hash = ? WHERE id = ?") {
      const m = state.memes.find((row) => row.id === params[1]);
      if (m) m.content_hash = params[0];
      return { results: [], meta: { changes: m ? 1 : 0 } };
    }

    // AI evaluations / meme_curation / advisory save / transitionMeme helpers
    if (sql.includes("FROM memes WHERE id = ?") && sql.includes("corpus_status")) {
      const m = state.memes.find((row) => row.id === params[0]);
      return { results: m ? [m] : [], meta: { changes: 0 } };
    }
    if (sql.startsWith("UPDATE memes SET corpus_status =")) {
      const toState = params[0];
      const isActive = params[1];
      const statusMirror = params[2];
      const memeId = params[6];
      const fromState = params[7];
      const m = state.memes.find((row) => row.id === memeId && row.corpus_status === fromState);
      if (m) {
        m.corpus_status = toState;
        m.status = statusMirror;
        m.is_active = isActive;
      }
      return { results: [], meta: { changes: m ? 1 : 0 } };
    }
    if (sql.startsWith("INSERT INTO meme_curation ")) {
      const meme_id = params[1];
      const user_id = params[2];
      const existing = state.meme_curation.find((c) => c.meme_id === meme_id && c.user_id === user_id);
      if (existing) {
        existing.corpus_status = params[4];
      } else {
        state.meme_curation.push({ id: params[0], meme_id, user_id, corpus_status: params[4] });
      }
      return { results: [], meta: { changes: 1 } };
    }
    if (sql.startsWith("INSERT INTO ingestion_ai_evaluations")) {
      state.ingestion_ai_evaluations.push({
        id: params[0],
        job_id: params[1],
        meme_id: params[2],
        judge_key: "judge4",
        state: "succeeded"
      });
      return { results: [], meta: { changes: 1 } };
    }

    // Stuck job reconciliation in runLegacyDataMigration
    if (sql.startsWith("UPDATE ingestion_jobs SET state = 'human_ready'") && sql.includes("WHERE upload_state = 'uploaded'")) {
      let changes = 0;
      for (const job of state.ingestion_jobs) {
        const meme = state.memes.find((m) => m.id === job.meme_id);
        if (
          job.upload_state === "uploaded" &&
          ["queued", "processing", "retry_wait"].includes(job.state) &&
          meme &&
          ["archive", "active", "conflict", "excluded"].includes(meme.corpus_status)
        ) {
          job.state = "human_ready";
          changes++;
        }
      }
      return { results: [], meta: { changes } };
    }

    // Corpus summary counts
    if (sql.includes("GROUP BY corpus_status")) {
      const counts = new Map<string, number>();
      for (const m of state.memes) {
        const st = m.corpus_status || "draft";
        counts.set(st, (counts.get(st) || 0) + 1);
      }
      return {
        results: Array.from(counts.entries()).map(([corpus_status, count]) => ({ corpus_status, count })),
        meta: { changes: 0 }
      };
    }

    // curate/next AI stats & queue queries
    if (sql.includes("FROM memes m") && sql.includes("WHERE m.corpus_status = 'draft' AND m.content_hash IS NOT NULL")) {
      const verifiedDrafts = state.memes.filter((m) => {
        if (m.corpus_status !== "draft" || !m.content_hash) return false;
        const job = state.ingestion_jobs.find((j) => j.meme_id === m.id);
        if (job && job.upload_state !== "uploaded") return false;
        const evaluated = state.ingestion_ai_evaluations.some(
          (e) => e.meme_id === m.id && e.judge_key === "judge4" && e.state === "succeeded"
        );
        return !evaluated;
      });
      if (sql.startsWith("SELECT COUNT(")) {
        return { results: [{ cnt: verifiedDrafts.length }], meta: { changes: 0 } };
      }
      return { results: verifiedDrafts, meta: { changes: 0 } };
    }

    if (sql.includes("WHERE m.corpus_status = 'draft' AND m.content_hash IS NULL")) {
      const cnt = state.memes.filter((m) => m.corpus_status === "draft" && !m.content_hash).length;
      return { results: [{ cnt }], meta: { changes: 0 } };
    }

    if (sql.includes("FROM ingestion_ai_evaluations aie WHERE aie.judge_key = ? AND aie.state = 'succeeded'")) {
      const cnt = state.ingestion_ai_evaluations.filter(
        (e) => e.judge_key === params[0] && e.state === "succeeded"
      ).length;
      return { results: [{ cnt }], meta: { changes: 0 } };
    }

    // Default fallback
    return { results: [], meta: { changes: 0 } };
  };

  const prepare = (sql: string) => {
    let boundParams: any[] = [];
    const stmt = {
      bind: (...args: any[]) => {
        boundParams = args;
        return stmt;
      },
      all: async <T = any>() => {
        const res = await runStatement(sql, boundParams);
        return { results: (res.results || []) as T[], meta: res.meta };
      },
      first: async <T = any>(col?: string) => {
        const res = await runStatement(sql, boundParams);
        const row = res.results?.[0] || null;
        if (!row) return null;
        return (col ? row[col] : row) as T;
      },
      run: async () => {
        const res = await runStatement(sql, boundParams);
        return { success: true, meta: res.meta };
      }
    };
    return stmt;
  };

  return {
    state,
    recordedQueries,
    db: {
      prepare,
      exec: async () => ({ count: 0, duration: 0 }),
      batch: async (stmts: Array<{ run: () => Promise<any> }>) => {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        return out;
      }
    } as unknown as D1Database
  };
}

describe("R2 Sync, Force Remove, AI Judge Queue & Blocked Jobs Fixes", () => {
  it("force-remove endpoints execute cleanly without ReferenceError and purge R2 + D1", async () => {
    const bucket = new MockR2Bucket();
    bucket.put("2026/meme-1.png", makeUniquePng(1));
    bucket.put("2026/meme-2.png", makeUniquePng(2));
    bucket.put("2026/meme-3.png", makeUniquePng(3));

    const sessionToken = "session-superadmin-1";
    const { db, state } = createMockDb({
      memes: [
        { id: "m1", title: "M1", storage_path: "2026/meme-1.png", corpus_status: "archive", status: "archived", is_active: 0 },
        { id: "m2", title: "M2", storage_path: "2026/meme-2.png", corpus_status: "active", status: "active", is_active: 1 },
        { id: "m3", title: "M3", storage_path: "2026/meme-3.png", corpus_status: "draft", status: "draft", is_active: 0 }
      ],
      cat_users: [
        { id: "user-8FBD6EF5", username: "superadmin", display_name: "SuperAdmin", role: "superadmin", is_active: 1 }
      ],
      cat_sessions: [{ id: "s1", user_id: "user-8FBD6EF5", token: sessionToken, expires_at: "2099-01-01T00:00:00.000Z" }]
    });

    const env = { DB: db, MEMES_BUCKET: bucket as unknown as R2Bucket, ADMIN_API_TOKEN: "secret-admin" } as Env;

    env.R2_PUBLIC_URL = "https://media.test";
    // 1. cat/force-remove (previously crashed with ReferenceError: r2Key is not defined)
    const catRes = await catForceRemovePost({
      request: new Request("https://example.test/api/cat/force-remove", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({ meme_id: "m1", reason: "Not a meme" })
      }),
      env
    } as any);
    expect(catRes.status).toBe(200);
    const catJson = (await catRes.json()) as any;
    expect(catJson.success).toBe(true);
    expect(catJson.r2_deleted).toBe(true);
    expect(bucket.objects.has("2026/meme-1.png")).toBe(false);
    expect(state.memes.some((m) => m.id === "m1")).toBe(false);

    // 2. admin/memes/hard-delete (previously crashed with ReferenceError: failedR2 is not defined)
    const hardRes = await hardDeletePost({
      request: new Request("https://example.test/api/admin/memes/hard-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": "secret-admin" },
        body: JSON.stringify({ ids: ["m2", "m3"] })
      }),
      env
    } as any);
    expect(hardRes.status).toBe(200);
    const hardJson = (await hardRes.json()) as any;
    expect(hardJson.success).toBe(true);
    expect(hardJson.deletedCount).toBe(2);
    expect(hardJson.deleted).toEqual(["m2", "m3"]);
    expect(bucket.objects.size).toBe(0);
    expect(state.memes.length).toBe(0);
  });

  it("sync-r2 paginates via start_after without skipping items, ignores non-meme prefixes, and verifies legacy drafts in phase 2", async () => {
    const bucket = new MockR2Bucket();
    // 15 new Wrangler-uploaded PNG files + ignored asset prefixes + 2 legacy drafts
    for (let i = 1; i <= 15; i++) {
      bucket.put(`wrangler-batch/meme-${String(i).padStart(2, "0")}.png`, makeUniquePng(100 + i));
    }
    bucket.put("notification-content/banner.png", makeUniquePng(901));
    bucket.put("active-decks/shard-0.json", new TextEncoder().encode("{}"));
    bucket.put("legacy/unverified-draft-1.png", makeUniquePng(902));

    const { db, state, recordedQueries } = createMockDb({
      memes: [
        {
          id: "legacy-draft-1",
          title: "Legacy Draft 1",
          storage_path: "legacy/unverified-draft-1.png",
          corpus_status: "draft",
          status: "archived",
          is_active: 0,
          content_hash: null,
          uploaded_at: "2026-01-01T00:00:00Z"
        },
        {
          id: "existing-leading-slash",
          title: "Existing Leading Slash",
          storage_path: "/wrangler-batch/meme-01.png",
          corpus_status: "archive",
          status: "archived",
          is_active: 0,
          content_hash: "already-hashed-01",
          uploaded_at: "2026-01-01T00:00:00Z"
        }
      ]
    });
    const env = { DB: db, MEMES_BUCKET: bucket as unknown as R2Bucket, ADMIN_API_TOKEN: "secret-admin" } as Env;

    // First check dry_run sees 14 unindexed memes (meme-01 already matched via leading-/ normalization) and 1 unverified draft
    const dryRes = await syncR2Post({
      request: new Request("https://example.test/api/admin/sync-r2", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": "secret-admin" },
        body: JSON.stringify({ dry_run: true })
      }),
      env
    } as any);
    const dryJson = (await dryRes.json()) as any;
    expect(dryJson.added).toBe(14);
    expect(dryJson.unverified_drafts_remaining).toBe(1);
    expect(dryJson.has_more).toBe(false);

    // Clear query log after dry_run so we can prove phase === 'r2' uses targeted IN lookups only
    recordedQueries.length = 0;

    // Execute full cursor/phase sync loop (MAX_INTAKE_PER_CALL = 6 means incremental chunks with IN lookups)
    let phase: "r2" | "verify_drafts" = "r2";
    let startAfter: string | null = null;
    let totalAdded = 0;
    let totalDraftsVerified = 0;
    let iterations = 0;

    while (iterations < 10) {
      iterations++;
      const res = await syncR2Post({
        request: new Request("https://example.test/api/admin/sync-r2", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Admin-Token": "secret-admin" },
          body: JSON.stringify({ phase, start_after: startAfter })
        }),
        env
      } as any);
      expect(res.status).toBe(200);
      const jsonBody = (await res.json()) as any;
      totalAdded += jsonBody.added || 0;
      totalDraftsVerified += jsonBody.drafts_verified || 0;
      if (!jsonBody.has_more || jsonBody.next_phase === "done") break;
      phase = jsonBody.next_phase;
      startAfter = jsonBody.next_start_after;
    }

    expect(totalAdded).toBe(14);
    expect(totalDraftsVerified).toBe(1);
    expect(state.memes.length).toBe(16);
    expect(state.memes.every((m) => Boolean(m.content_hash))).toBe(true);
    expect(state.memes.some((m) => m.storage_path?.startsWith("notification-content/"))).toBe(false);
    expect(state.memes.some((m) => m.storage_path?.startsWith("active-decks/"))).toBe(false);
    // Incremental phase === 'r2' must NOT run full-table storage_path scans
    expect(recordedQueries.some((q) => q.sql === "SELECT storage_path FROM memes WHERE storage_path IS NOT NULL")).toBe(false);
    expect(recordedQueries.some((q) => q.sql.startsWith("SELECT storage_path FROM memes WHERE storage_path IN ("))).toBe(true);
  });

  it("curate/next serves verified corpus_status='draft' memes regardless of legacy m.status and reports unverified_drafts", async () => {
    const aiToken = "session-ai-judge";
    const { db } = createMockDb({
      memes: [
        {
          id: "draft-unverified",
          title: "Unverified Draft",
          storage_path: "2026/u1.png",
          corpus_status: "draft",
          status: "archived",
          is_active: 0,
          content_hash: null,
          uploaded_at: "2026-01-01T00:00:00Z"
        },
        {
          id: "draft-verified-legacy-status",
          title: "Verified Draft Legacy Status",
          storage_path: "2026/v1.png",
          corpus_status: "draft",
          status: "archived",
          is_active: 0,
          content_hash: "abc123",
          uploaded_at: "2026-01-02T00:00:00Z"
        }
      ],
      cat_users: [
        { id: "user-judge4", username: "ai-judge", display_name: "AI Judge", role: "judge", is_active: 1 }
      ],
      cat_sessions: [{ id: "s-ai", user_id: "user-judge4", token: aiToken, expires_at: "2099-01-01T00:00:00.000Z" }]
    });

    const env = { DB: db, MEMES_BUCKET: new MockR2Bucket() as unknown as R2Bucket } as Env;
    const res = await curateNextGet({
      request: new Request("https://example.test/api/curate/next?filter=draft&include_stats=true", {
        headers: { Authorization: `Bearer ${aiToken}` }
      }),
      env
    } as any);
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.meme?.id).toBe("draft-verified-legacy-status");
    expect(data.stats?.unverified_drafts).toBe(1);
    expect(data.stats?.remaining).toBe(1);
  });

  it("curate/next Human queues strictly enforce corpus_status = 'archive' for unreviewed/review_later and exclude drafts", async () => {
    const humanToken = "session-human-judge1";
    const { db, recordedQueries } = createMockDb({
      memes: [],
      cat_users: [
        { id: "user-45767420", username: "judge1", display_name: "Judge 1", role: "judge", is_active: 1 }
      ],
      cat_sessions: [{ id: "s-h1", user_id: "user-45767420", token: humanToken, expires_at: "2099-01-01T00:00:00.000Z" }]
    });

    const env = { DB: db, MEMES_BUCKET: new MockR2Bucket() as unknown as R2Bucket } as Env;
    await curateNextGet({
      request: new Request("https://example.test/api/curate/next?filter=unreviewed&include_stats=true", {
        headers: { Authorization: `Bearer ${humanToken}` }
      }),
      env
    } as any);

    const humanQueueQuery = recordedQueries.find((q) => q.sql.includes("c.corpus_status IS NULL AND mcf.corpus_status IS NULL"));
    expect(humanQueueQuery).toBeDefined();
    expect(humanQueueQuery!.sql).toContain("m.corpus_status = 'archive'");
  });

  it("verify.ts, backfill.ts, advisory-save.ts, and run-ai.ts use j.job_id and always transition draft -> archive", async () => {
    const bucket = new MockR2Bucket();
    bucket.put("2026/draft-a.png", makeUniquePng(201));
    bucket.put("2026/draft-b.png", makeUniquePng(202));

    const aiToken = "session-ai-judge";
    const { db, state, recordedQueries } = createMockDb({
      memes: [
        {
          id: "draft-a",
          title: "Draft A",
          storage_path: "2026/draft-a.png",
          corpus_status: "draft",
          status: "archived",
          is_active: 0,
          content_hash: null,
          uploaded_at: "2026-01-01T00:00:00Z"
        },
        {
          id: "draft-b",
          title: "Draft B",
          storage_path: "2026/draft-b.png",
          corpus_status: "draft",
          status: "draft",
          is_active: 0,
          content_hash: null,
          uploaded_at: "2026-01-02T00:00:00Z"
        }
      ],
      cat_users: [
        { id: "user-judge4", username: "ai-judge", display_name: "AI Judge", role: "judge", is_active: 1 }
      ],
      cat_sessions: [{ id: "s-ai", user_id: "user-judge4", token: aiToken, expires_at: "2099-01-01T00:00:00.000Z" }]
    });

    const env = { DB: db, MEMES_BUCKET: bucket as unknown as R2Bucket, ADMIN_API_TOKEN: "secret-admin" } as Env;

    // Verify intake never queries invalid j.id and never writes state = 'verified'
    const verifyRes = await verifyPost({
      request: new Request("https://example.test/api/admin/intake/verify?limit=1", {
        method: "POST",
        headers: { "X-Admin-Token": "secret-admin" }
      }),
      env
    } as any);
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as any;
    expect(verifyJson.verified).toBe(1);
    expect(verifyJson.remaining).toBe(1);
    expect(recordedQueries.some((q) => q.sql.includes("j.id IS NULL"))).toBe(false);
    expect(state.ingestion_jobs.some((j) => j.state === "verified")).toBe(false);
    expect(state.ingestion_batches.some((b) => b.id === "intake-verification")).toBe(true);

    // Backfill remaining meme cleanly using j.job_id
    const bfCount = await (await backfillGet({
      request: new Request("https://example.test/api/admin/intake/backfill", {
        headers: { "X-Admin-Token": "secret-admin" }
      }),
      env
    } as any)).json() as any;
    expect(bfCount.remaining).toBe(1);

    const bfRes = await backfillPost({
      request: new Request("https://example.test/api/admin/intake/backfill?limit=5", {
        method: "POST",
        headers: { "X-Admin-Token": "secret-admin" }
      }),
      env
    } as any);
    expect(bfRes.status).toBe(200);
    const bfJson = (await bfRes.json()) as any;
    expect(bfJson.updated).toBe(1);
    expect(bfJson.remaining).toBe(0);

    // Simulate jobless verified draft evaluated by advisory-save -> must still transition to archive
    state.ingestion_jobs = state.ingestion_jobs.filter((j) => j.meme_id !== "draft-a");
    const advRes = await advisorySavePost({
      request: new Request("https://example.test/api/curate/advisory-save", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${aiToken}` },
        body: JSON.stringify({
          meme_id: "draft-a",
          decision: "keep",
          topics: ["Everyday Life"],
          tone: "Neutral",
          humour_mechanisms: ["Relatability"],
          confidence: 0.9,
          reasoning: "Good meme."
        })
      }),
      env
    } as any);
    expect(advRes.status).toBe(200);
    expect(state.memes.find((m) => m.id === "draft-a")?.corpus_status).toBe("archive");

    // Manual run-ai transitions remaining verified draft -> archive cleanly
    const runAiRes = await runAiPost({
      request: new Request("https://example.test/api/admin/intake/run-ai?limit=5", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": "secret-admin" },
        body: JSON.stringify({})
      }),
      env
    } as any);
    expect(runAiRes.status).toBe(200);
    const runAiJson = (await runAiRes.json()) as any;
    expect(runAiJson.promoted).toBe(1);
    expect(state.memes.find((m) => m.id === "draft-b")?.corpus_status).toBe("archive");
  });

  it("runLegacyDataMigration reconciles blocked uploaded jobs on archive memes to human_ready without breaking other jobs", async () => {
    const { db, state } = createMockDb({
      memes: [
        { id: "m-arch-1", corpus_status: "archive", status: "archived", is_active: 0, storage_path: "a1.png", content_hash: "h1" },
        { id: "m-arch-2", corpus_status: "archive", status: "archived", is_active: 0, storage_path: "a2.png", content_hash: "h2" },
        { id: "m-draft-1", corpus_status: "draft", status: "draft", is_active: 0, storage_path: "d1.png", content_hash: "h3" }
      ],
      ingestion_jobs: [
        { job_id: "j1", meme_id: "m-arch-1", upload_state: "uploaded", state: "queued" },
        { job_id: "j2", meme_id: "m-arch-2", upload_state: "uploaded", state: "retry_wait" },
        { job_id: "j3", meme_id: "m-draft-1", upload_state: "uploaded", state: "queued" }
      ]
    });

    const env = { DB: db, MEMES_BUCKET: new MockR2Bucket() as unknown as R2Bucket } as Env;
    const res = await runLegacyDataMigration(env, "test");
    expect(res.actions.jobs_reconciled_human_ready).toBe(2);
    expect(state.ingestion_jobs.find((j) => j.job_id === "j1")?.state).toBe("human_ready");
    expect(state.ingestion_jobs.find((j) => j.job_id === "j2")?.state).toBe("human_ready");
    // Valid draft queued job remains queued!
    expect(state.ingestion_jobs.find((j) => j.job_id === "j3")?.state).toBe("queued");

    // Verify ghosts scan & purge SQL no longer indiscriminately delete uploaded draft/archive jobs
    await scanGhosts(env);
    await purgeGhosts(env, { classes: ["d"], confirm: true, actor: "test" });
    expect(state.ingestion_jobs.length).toBe(3);
  });
});
