import { onRequestGet as driveConfigGet } from "../functions/api/admin/ingestion/drive-config";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import type { Env } from "../functions/_shared/d1r2";
import { encryptApiKey } from "../functions/_shared/crypto";
import { claimRollingBatchSlot, getActiveRollingBatchSummary, sealRollingBatch } from "../functions/_shared/rollingBatch";
import { classifyDriveCandidate, loadCorpusLookupIndex, loadTargetedCorpusLookupIndex } from "../functions/_shared/driveDedup";
import { ensureDriveAutomationTables, getAutomationPauseState, tryAcquireBotLease } from "../functions/_shared/driveConfig";
import { runAutonomousDrivePulse } from "../functions/_shared/gdrivePipeline";
import { onRequestPost as upload } from "../functions/api/admin/ingestion/upload";
import { computeSha256 } from "../functions/_shared/intake";
import { onRequestPost as driveBridgePost } from "../functions/api/admin/ingestion/drive-bridge";
import { onRequestGet as botStatusGet, onRequestPost as botStatusPost } from "../functions/api/admin/ingestion/bot-status";
import { onRequestPost as driveCronPost } from "../functions/api/admin/ingestion/drive-cron";
import { onRequestGet as batchesGet } from "../functions/api/admin/ingestion/batches";

const PNG_HEADER = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

function makePng(tag: number): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(PNG_HEADER.length + 4);
  buf.set(PNG_HEADER, 0);
  buf[PNG_HEADER.length] = (tag >> 24) & 0xff;
  buf[PNG_HEADER.length + 1] = (tag >> 16) & 0xff;
  buf[PNG_HEADER.length + 2] = (tag >> 8) & 0xff;
  buf[PNG_HEADER.length + 3] = tag & 0xff;
  return buf;
}

function makeWebp(tag: number): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(24);
  new TextEncoder().encodeInto("RIFF", buf.subarray(0, 4));
  new TextEncoder().encodeInto("WEBP", buf.subarray(8, 12));
  new TextEncoder().encodeInto("VP8 ", buf.subarray(12, 16));
  buf[20] = (tag >> 24) & 0xff;
  buf[21] = (tag >> 16) & 0xff;
  buf[22] = (tag >> 8) & 0xff;
  buf[23] = tag & 0xff;
  return buf;
}

class MemoryKV {
  public store = new Map<string, string>();
  async get(key: string, type?: string) {
    const val = this.store.get(key);
    if (val === undefined) return null;
    if (type === "json") return JSON.parse(val);
    return val;
  }
  async put(key: string, value: string) {
    this.store.set(key, String(value));
  }
  async delete(key: string) {
    this.store.delete(key);
  }
}

class MemoryR2 {
  public objects = new Map<string, Uint8Array>();
  public getCount = 0;
  public putCount = 0;

  async put(key: string, data: Uint8Array | ArrayBuffer) {
    this.putCount++;
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.objects.set(key, u8);
    return { key, size: u8.byteLength };
  }

  async get(key: string) {
    this.getCount++;
    const data = this.objects.get(key);
    if (!data) return null;
    return {
      key,
      size: data.length,
      body: new ReadableStream({
        start(c) {
          c.enqueue(data);
          c.close();
        },
      }),
      arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
    };
  }

  async delete(key: string | string[]) {
    if (Array.isArray(key)) {
      for (const k of key) this.objects.delete(k);
    } else {
      this.objects.delete(key);
    }
  }
}

function createSqliteD1(sqlite: DatabaseSync): D1Database {
  const wrap = (sql: string, params: any[] = []) => ({
    bind: (...nextParams: any[]) => wrap(sql, nextParams),
    first: async <T = Record<string, unknown>>(col?: string): Promise<T | null> => {
      const row = (sqlite.prepare(sql).get(...params) as Record<string, unknown> | undefined) ?? null;
      if (!row) return null;
      return (col ? row[col] : row) as T;
    },
    all: async <T = Record<string, unknown>>() => ({
      results: sqlite.prepare(sql).all(...params) as T[],
      success: true,
      meta: { duration: 0 },
    }),
    run: async () => {
      if (/^\s*SELECT\b/i.test(sql)) return wrap(sql, params).all();
      const info = sqlite.prepare(sql).run(...params);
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

async function createTestHarness() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE memes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      image_url TEXT,
      storage_path TEXT,
      source_link TEXT,
      category TEXT DEFAULT 'Unsorted',
      tags TEXT DEFAULT '[]',
      rarity TEXT DEFAULT 'Common',
      status TEXT NOT NULL DEFAULT 'draft',
      corpus_status TEXT NOT NULL DEFAULT 'draft',
      excluded_at TEXT,
      purge_at TEXT,
      exclusion_reason TEXT,
      media_type TEXT DEFAULT 'image',
      input_method TEXT DEFAULT 'upload',
      is_active INTEGER NOT NULL DEFAULT 0,
      rights_note TEXT DEFAULT 'reviewed',
      share_text TEXT DEFAULT 'Spawned',
      random_key REAL DEFAULT 0.5,
      content_hash TEXT,
      uploaded_at TEXT NOT NULL
    );
    CREATE TABLE ingestion_batches (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      actor_id TEXT NOT NULL,
      actor_name TEXT,
      source TEXT,
      batch_kind TEXT NOT NULL DEFAULT 'standard',
      max_items INTEGER NOT NULL DEFAULT 1000,
      batch_sealed INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'queued',
      total_items INTEGER NOT NULL DEFAULT 0,
      total_bytes INTEGER NOT NULL DEFAULT 0,
      ready_items INTEGER NOT NULL DEFAULT 0,
      failed_items INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE TABLE ingestion_jobs (
      job_id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      batch_id TEXT NOT NULL,
      meme_id TEXT NOT NULL UNIQUE,
      original_filename TEXT NOT NULL,
      title TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      mime_type TEXT NOT NULL,
      media_type TEXT NOT NULL DEFAULT 'image',
      duplicate_of_job_id TEXT,
      upload_state TEXT NOT NULL DEFAULT 'pending',
      state TEXT NOT NULL DEFAULT 'queued',
      storage_path TEXT,
      source TEXT,
      sniffed_mime TEXT,
      checks_json TEXT,
      reject_reason TEXT,
      matched_meme_id TEXT,
      verified_at TEXT,
      error_code TEXT,
      error_message TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      lease_owner TEXT,
      lease_expires_at TEXT,
      next_attempt_at TEXT,
      last_attempt_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE ingestion_ai_evaluations (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      meme_id TEXT NOT NULL,
      judge_key TEXT NOT NULL,
      provider_key TEXT,
      model TEXT,
      state TEXT NOT NULL DEFAULT 'pending',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      decision TEXT,
      topics TEXT NOT NULL DEFAULT '[]',
      tone TEXT,
      humour_mechanisms TEXT NOT NULL DEFAULT '[]',
      confidence REAL,
      reasoning TEXT,
      result_json TEXT,
      error_code TEXT,
      error_message TEXT,
      started_at TEXT,
      finished_at TEXT,
      next_attempt_at TEXT,
      lease_owner TEXT,
      lease_expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(job_id, judge_key)
    );
    CREATE TABLE meme_state_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meme_id TEXT NOT NULL,
      from_state TEXT,
      to_state TEXT,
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
      r2_deleted INTEGER NOT NULL DEFAULT 0,
      detail TEXT,
      purged_at TEXT NOT NULL
    );
    CREATE TABLE meme_force_removals (
      meme_id TEXT PRIMARY KEY,
      removed_by TEXT,
      reason TEXT,
      removed_at TEXT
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
      corpus_status TEXT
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
    CREATE TABLE cat_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE cat_sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE cat_judge_ai_presets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      preset_name TEXT,
      provider TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key TEXT NOT NULL,
      model TEXT NOT NULL,
      settings TEXT,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE system_event_logs (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      workflow TEXT NOT NULL,
      severity TEXT NOT NULL,
      actor TEXT NOT NULL,
      batch_id TEXT,
      item_id TEXT,
      provider TEXT,
      model TEXT,
      status_code INTEGER,
      message TEXT NOT NULL,
      details_json TEXT
    );
  `);

  const adminToken = "test-admin-secret";
  const bridgeToken = "test-bridge-secret";
  const encKey = await encryptApiKey("key-primary-nvidia", adminToken);

  sqlite.prepare(`INSERT INTO cat_users VALUES ('user-judge4', 'judge4', 'AI Judge', 'judge', 1);`).run();
  sqlite
    .prepare(
      `INSERT INTO cat_judge_ai_presets VALUES ('p-1', 'user-judge4', 'NVIDIA', 'nvidia', 'https://integrate.api.nvidia.com/v1', ?, 'vision-1', '{"models":["vision-1"]}', '2026-12-08T00:00:00Z', '2026-12-08T01:00:00Z');`
    )
    .run(encKey);

  const bucket = new MemoryR2();
  const env: Env = {
    DB: createSqliteD1(sqlite),
    MEMES_BUCKET: bucket as unknown as R2Bucket,
    ADMIN_API_TOKEN: adminToken,
    APPS_SCRIPT_BRIDGE_TOKEN: bridgeToken,
    R2_PUBLIC_URL: "https://media.test",
    UNPAUSE_AUTOMATION_FOR_TEST: "true",
  };

  return { sqlite, bucket, env, adminToken, bridgeToken };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Rolling 1,000-Meme Batcher, Apps Script Bridge & Non-Overlapping Bot Timers", () => {
  it("allocates a fresh object on upload retry and preserves previously reviewed bytes", async () => {
    const { sqlite, bucket, env, adminToken } = await createTestHarness();
    const original = makePng(42);
    const replacement = makePng(43);
    await bucket.put("reviewed.png", original);
    const slot = await claimRollingBatchSlot(env.DB, "admin", replacement.length);
    sqlite.prepare(`INSERT INTO ingestion_jobs
      (job_id,idempotency_key,batch_id,meme_id,original_filename,title,content_hash,byte_size,
       mime_type,upload_state,storage_path,created_at,updated_at)
      VALUES ('retry','retry',?,'new-meme','retry.png','Retry',?,?,'image/png','failed','reviewed.png',1,1)`
    ).run(slot.batchId, await computeSha256(replacement), replacement.length);
    const form = new FormData();
    form.append("job_id", "retry");
    form.append("batch_id", slot.batchId);
    form.append("file", new File([replacement], "retry.png", { type: "image/png" }));
    const request = () => upload({
      env,
      request: new Request("https://example.test/api/admin/ingestion/upload", {
        method: "POST", headers: { "X-Admin-Token": adminToken }, body: form
      })
    } as Parameters<typeof upload>[0]);
    const result = await request();
    const data = await result.json<{ storage_path: string }>();
    expect(result.status).toBe(200);
    expect(data.storage_path).not.toBe("reviewed.png");
    expect(bucket.objects.get("reviewed.png")).toEqual(original);
    expect(bucket.objects.get(data.storage_path)).toEqual(replacement);
    expect((await request()).status).toBe(200);
    expect(bucket.putCount).toBe(2);
    sqlite.close();
  });

  it("packs partial arrivals into one rolling batch up to 1,000, seals at 1,000, and spills #1,001 safely into Batch #2", async () => {
    const { sqlite, env } = await createTestHarness();

    const s1 = await claimRollingBatchSlot(env.DB, "apps-script", 1024);
    const s2 = await claimRollingBatchSlot(env.DB, "apps-script", 2048);
    expect(s1.batchId).toBe(s2.batchId);
    expect(s1.slotNumber).toBe(1);
    expect(s2.slotNumber).toBe(2);
    expect(s2.sealed).toBe(false);

    // Simulate 997 more arrivals over hours/days bringing count to 999
    sqlite.prepare("UPDATE ingestion_batches SET total_items = 999 WHERE id = ?").run(s1.batchId);

    const s1000 = await claimRollingBatchSlot(env.DB, "apps-script", 512);
    expect(s1000.batchId).toBe(s1.batchId);
    expect(s1000.slotNumber).toBe(1000);
    expect(s1000.sealed).toBe(true);

    // 1001st item must create Drive Batch #2 at slot 1
    const s1001 = await claimRollingBatchSlot(env.DB, "apps-script", 512);
    expect(s1001.batchId).not.toBe(s1.batchId);
    expect(s1001.batchLabel).toBe("Drive Batch #2");
    expect(s1001.slotNumber).toBe(1);
    expect(s1001.sealed).toBe(false);

    // Manual Seal Early closes Batch #2 so next item starts Batch #3
    const didSeal = await sealRollingBatch(env.DB, s1001.batchId);
    expect(didSeal).toBe(true);
    const sNext = await claimRollingBatchSlot(env.DB, "apps-script", 256);
    expect(sNext.batchLabel).toBe("Drive Batch #3");
    const activeSummary = await getActiveRollingBatchSummary(env.DB);
    expect(activeSummary?.batch_id).toBe(sNext.batchId);
    expect(activeSummary?.remaining_slots).toBe(999);
  });

  it("handles precheck, rejects duplicates & purged hashes before writing R2, assigns rolling batch slots, and protects Drive relocation", async () => {
    const { sqlite, bucket, env, bridgeToken } = await createTestHarness();
    const existingPng = makePng(11);
    const purgedPng = makePng(99);
    const freshPng = makePng(22);

    const existingSha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", existingPng)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const purgedSha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", purgedPng)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    sqlite
      .prepare(
        `INSERT INTO memes (id, title, storage_path, source_link, status, corpus_status, is_active, content_hash, uploaded_at)
         VALUES ('m-existing', 'Existing', 'memes/exist.png', 'DfzrkQuom3m_2026-11-16_15-30-08_UTC.jpg', 'approved', 'active', 1, ?, '2026-11-16T15:30:08Z')`
      )
      .run(existingSha);
    sqlite
      .prepare(
        `INSERT INTO meme_purge_log (meme_id, storage_path, content_hash, reason, actor, r2_deleted, purged_at)
         VALUES ('m-purged', 'memes/banned.png', ?, 'moderator_purge', 'judge1', 1, '2026-11-01T00:00:00Z')`
      )
      .run(purgedSha);

    await ensureDriveAutomationTables(env.DB);
    // Verify targeted precheck finds exact filename match without full-table loading non-matching rows
    const idx = await loadTargetedCorpusLookupIndex(env.DB, [
      { driveFileId: "g-dup-name", fileName: "DfzrkQuom3m_2026-11-16_15-30-08_UTC.jpg" },
      { driveFileId: "g-fresh", fileName: "BrandNewMeme_2026-12-08.png" },
    ]);
    expect(idx.byExactFilename.has("dfzrkquom3m_2026-11-16_15-30-08_utc.jpg")).toBe(true);

    const preRes = await driveBridgePost({
      request: new Request("https://example.test/api/admin/ingestion/drive-bridge", {
        method: "POST",
        headers: { "X-Bridge-Token": bridgeToken, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "precheck",
          candidates: [
            { drive_file_id: "g-dup-name", file_name: "DfzrkQuom3m_2026-11-16_15-30-08_UTC.jpg", mime_type: "image/jpeg" },
            { drive_file_id: "g-fresh", file_name: "BrandNewMeme_2026-12-08.png", mime_type: "image/png" },
          ],
        }),
      }),
      env,
    } as any);
    const preJson = (await preRes.json()) as any;
    expect(preJson.decisions[0].action).toBe("skip_confirmed_dup");
    expect(preJson.decisions[1].action).toBe("upload_bytes");

    // Helper for multipart upload_one
    const uploadOne = async (fileId: string, name: string, bytes: Uint8Array<ArrayBuffer>, mime = "image/png") => {
      const form = new FormData();
      form.append("action", "upload_one");
      form.append("drive_file_id", fileId);
      form.append("parent_folder_id", "FOLDER_MAIN");
      form.append("file_name", name);
      form.append("file", new File([bytes], name, { type: mime }));
      const r = await driveBridgePost({
        request: new Request("https://example.test/api/admin/ingestion/drive-bridge", {
          method: "POST",
          headers: { Authorization: `Bearer ${bridgeToken}` },
          body: form,
        }),
        env,
      } as any);
      return { status: r.status, data: (await r.json()) as any };
    };

    // Renamed purged meme -> rejected BEFORE touching R2 or rolling batch!
    const purgedUpload = await uploadOne("g-purged", "renamed_banned.png", purgedPng);
    expect(purgedUpload.data.action).toBe("move_skipped");
    expect(bucket.objects.size).toBe(0);

    // Spoofed HTML payload -> rejected cleanly!
    const fakeImg = await uploadOne("g-fake", "fake.png", new TextEncoder().encode("<html>bad</html>"));
    expect(fakeImg.status).toBe(400);
    expect(bucket.objects.size).toBe(0);

    // Genuine new meme -> uploaded to R2, inserted in Draft, assigned slot #1
    const goodUpload = await uploadOne("g-fresh", "BrandNewMeme_2026-12-08.png", freshPng);
    expect(goodUpload.status).toBe(200);
    expect(goodUpload.data.ok).toBe(true);
    expect(goodUpload.data.action).toBe("move_uploaded");
    expect(goodUpload.data.slot_number).toBe(1);
    expect(bucket.objects.size).toBe(1);

    // Simulate Apps Script timeout/crash BEFORE moving in Drive: re-running precheck instructs recover_relocate (NO re-upload!)
    const recoverPre = await driveBridgePost({
      request: new Request("https://example.test/api/admin/ingestion/drive-bridge", {
        method: "POST",
        headers: { Authorization: `Bearer ${bridgeToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "precheck",
          candidates: [{ drive_file_id: "g-fresh", file_name: "BrandNewMeme_2026-12-08.png", mime_type: "image/png" }],
        }),
      }),
      env,
    } as any);
    expect(((await recoverPre.json()) as any).decisions[0].action).toBe("recover_relocate");

    // Confirm relocation marks status = 'relocated'
    await driveBridgePost({
      request: new Request("https://example.test/api/admin/ingestion/drive-bridge", {
        method: "POST",
        headers: { Authorization: `Bearer ${bridgeToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "confirm_relocated", drive_file_id: "g-fresh", relocated_folder: "_Uploaded_Memes" }),
      }),
      env,
    } as any);
    const ledgerRow = sqlite.prepare("SELECT status, relocated_folder FROM drive_file_ledger WHERE drive_file_id = 'g-fresh'").get() as any;
    expect(ledgerRow.status).toBe("relocated");
    expect(ledgerRow.relocated_folder).toBe("_Uploaded_Memes");
  });

  it("enforces strict non-overlapping leases across bots & GitHub outer lock, exposes live next_run_at timers, and stops AI promotion strictly at Archive", async () => {
    const { sqlite, bucket, env, adminToken } = await createTestHarness();
    const hdr = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };

    // Put 1 verified draft meme in R2 + DB
    const bytes = makePng(88);
    await bucket.put("memes/draft-88.png", bytes);
    sqlite
      .prepare(
        `INSERT INTO memes (id, title, storage_path, source_link, status, corpus_status, is_active, content_hash, uploaded_at)
         VALUES ('m-ai-1', 'Draft 88', 'memes/draft-88.png', 'd88.png', 'draft', 'draft', 0, 'sha-88', '2026-12-08T00:00:00Z')`
      )
      .run();

    // 1. Job A acquires exclusive ai_curator lease
    const lockA = await botStatusPost({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ action: "acquire_lease", bot_key: "ai_curator", owner: "gha-run-100", ttl_seconds: 600 }),
      }),
      env,
    } as any);
    expect(lockA.status).toBe(200);

    // 2. Overlapping Job B MUST be blocked cleanly with 409 busy!
    const lockB = await botStatusPost({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ action: "acquire_lease", bot_key: "ai_curator", owner: "gha-run-101", ttl_seconds: 600 }),
      }),
      env,
    } as any);
    expect(lockB.status).toBe(409);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  corpus_status: "keep",
                  topics: ["Internet Culture"],
                  tone: "Funny",
                  humour_mechanisms: ["Relatability"],
                  confidence: 0.91,
                  curator_note: "Clean relatable joke.",
                }),
              },
            },
          ],
          usage: { total_tokens: 110 },
        }),
        { status: 200 }
      )
    );

    // 3. Unowned/competing pulse without lock_owner must NOT proceed while gha-run-100 holds lock
    const competingPulse = await driveCronPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-cron", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ mode: "ai_only", max_ai: 5 }),
      }),
      env,
    } as any);
    expect(((await competingPulse.json()) as any).status).toBe("busy");

    // 4. Owner gha-run-100 executes pulse cleanly -> promotes draft -> archive (never active!)
    const validPulse = await driveCronPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-cron", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ mode: "ai_only", max_ai: 5, lock_owner: "gha-run-100" }),
      }),
      env,
    } as any);
    const validJson = (await validPulse.json()) as any;
    expect(validJson.ai_reviewed_succeeded).toBe(1);

    const memeRow = sqlite.prepare("SELECT corpus_status, is_active FROM memes WHERE id = 'm-ai-1'").get() as any;
    expect(memeRow.corpus_status).toBe("archive");
    expect(memeRow.is_active).toBe(0);
    const finalRow = sqlite.prepare("SELECT * FROM meme_curation_final WHERE meme_id = 'm-ai-1'").get();
    expect(finalRow).toBeUndefined();

    // 5. Finishing gha-run-100 updates next_run_at for Admin live countdown UI!
    const finishRes = await botStatusPost({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({
          action: "heartbeat",
          bot_key: "ai_curator",
          owner: "gha-run-100",
          phase: "finished",
          cadence_seconds: 1800,
          result_text: "Promoted 1 meme to Archive",
        }),
      }),
      env,
    } as any);
    expect(finishRes.status).toBe(200);

    const statusRes = await botStatusGet({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", { headers: hdr }),
      env,
    } as any);
    const statusJson = (await statusRes.json()) as any;
    const aiBot = statusJson.bots.find((b: any) => b.bot_key === "ai_curator");
    expect(aiBot.status).toBe("idle");
    expect(aiBot.lease_owner).toBeNull();
    expect(aiBot.run_count).toBe(1);
    expect(Date.parse(aiBot.next_run_at)).toBeGreaterThan(Date.now());
  });

  it("enforces KV-cached Admin pause & PAUSE_ALL_AUTOMATIONS with ZERO D1 reads/writes on scheduled pings", async () => {
    const { env, adminToken, bridgeToken } = await createTestHarness();

    // 1. Even if automation is enabled at test harness level, a disabled bot_schedules row (enabled = 0) MUST reject non-forced lease acquisition
    await ensureDriveAutomationTables(env.DB);
    await env.DB.prepare("UPDATE bot_schedules SET enabled = 0 WHERE bot_key = 'drive_collector'").run();
    const disabledLease = await tryAcquireBotLease(env.DB, "drive_collector", "apps-script-test", 120, false);
    expect(disabledLease.acquired).toBe(false);

    // 2. When KV cache reports both bots paused (after Admin Pause), automation checks short-circuit with 0 D1 calls!
    let dbTouched = false;
    const failingDb = {
      prepare() {
        dbTouched = true;
        throw new Error("D1 must not be queried while globally paused");
      },
      batch() {
        dbTouched = true;
        throw new Error("D1 must not be batched while globally paused");
      },
      exec() {
        dbTouched = true;
        throw new Error("D1 must not be executed while globally paused");
      },
    } as unknown as D1Database;

    const kv = new MemoryKV();
    await kv.put(
      "automation:pause_state_v1",
      JSON.stringify({
        drive_collector_enabled: false,
        ai_curator_enabled: false,
        master_paused: true,
        updated_at: new Date().toISOString(),
      })
    );

    const pausedKvEnv: Env = {
      DB: failingDb,
      MEMES_BUCKET: new MemoryR2() as unknown as R2Bucket,
      ANALYTICS_KV: kv as unknown as KVNamespace,
      ADMIN_API_TOKEN: adminToken,
      APPS_SCRIPT_BRIDGE_TOKEN: bridgeToken,
      R2_PUBLIC_URL: "https://media.test",
    };

    const getRes = await botStatusGet({
      request: new Request("https://example.test/api/admin/ingestion/bot-status?check_only=1&bot_key=ai_curator", {
        headers: { "X-Bridge-Token": bridgeToken },
      }),
      env: pausedKvEnv,
    } as any);
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as any;
    expect(getBody.paused).toBe(true);
    expect(getBody.ai_curator_enabled).toBe(false);
    expect(getBody.should_trigger_ai).toBe(false);

    const leaseRes = await botStatusPost({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bridge-Token": bridgeToken },
        body: JSON.stringify({ action: "acquire_lease", bot_key: "drive_collector", owner: "gas-1" }),
      }),
      env: pausedKvEnv,
    } as any);
    expect(leaseRes.status).toBe(423);
    expect(((await leaseRes.json()) as any).paused).toBe(true);

    const bridgeRes = await driveBridgePost({
      request: new Request("https://example.test/api/admin/ingestion/drive-bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bridge-Token": bridgeToken },
        body: JSON.stringify({ action: "precheck", candidates: [] }),
      }),
      env: pausedKvEnv,
    } as any);
    expect(bridgeRes.status).toBe(423);
    expect(((await bridgeRes.json()) as any).paused).toBe(true);

    const cronRes = await driveCronPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-cron", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ trigger: "auto_runner", mode: "ai_only" }),
      }),
      env: pausedKvEnv,
    } as any);
    expect(cronRes.status).toBe(423);
    expect(((await cronRes.json()) as any).paused).toBe(true);

    const pulseRes = await runAutonomousDrivePulse(pausedKvEnv, { trigger: "cron", mode: "full" });
    expect(pulseRes.status).toBe("disabled");
    expect(dbTouched).toBe(false);

    // 3. Explicit AUTOMATIONS_PAUSED='true' emergency env flag also blocks even without KV
    const emergencyPausedEnv: Env = {
      DB: failingDb,
      MEMES_BUCKET: new MemoryR2() as unknown as R2Bucket,
      ADMIN_API_TOKEN: adminToken,
      APPS_SCRIPT_BRIDGE_TOKEN: bridgeToken,
      R2_PUBLIC_URL: "https://media.test",
      AUTOMATIONS_PAUSED: "true",
    };
    const emergencyPulse = await runAutonomousDrivePulse(emergencyPausedEnv, { trigger: "manual_admin", mode: "ai_only" });
    expect(emergencyPulse.status).toBe("disabled");
    expect(dbTouched).toBe(false);
  });

  it("uses committed schedule flags if the bot cache cannot be updated", async () => {
    const { env, adminToken, sqlite } = await createTestHarness();
    const kv = new MemoryKV();
    const live = { ...env, UNPAUSE_AUTOMATION_FOR_TEST: undefined, ANALYTICS_KV: kv as unknown as KVNamespace };
    await ensureDriveAutomationTables(live.DB);
    await kv.put("automation:pause_state_v1", JSON.stringify({ drive_collector_enabled: true, ai_curator_enabled: true }));
    const puts = vi.spyOn(kv, "put").mockRejectedValueOnce(new Error("KV offline"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await botStatusPost({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        method: "POST", headers: { "X-Admin-Token": adminToken }, body: JSON.stringify({ action: "pause_all" }),
      }), env: live,
    } as never);
    expect(res.status).toBe(200);
    expect(kv.store.has("automation:pause_state_v1")).toBe(false);
    vi.spyOn(kv, "get").mockRejectedValueOnce(new Error("KV offline"));
    expect(await getAutomationPauseState(live)).toMatchObject({ master_paused: true, source: "d1" });
    expect(puts).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    sqlite.close();
  });

  it("persists Admin pause_all & resume_all, exposes live telemetry when paused, and aligns GitHub Actions :00/:30 UTC countdowns", async () => {
    const { env, adminToken, sqlite } = await createTestHarness();
    const kv = new MemoryKV();
    const liveEnv: Env = {
      ...env,
      UNPAUSE_AUTOMATION_FOR_TEST: undefined,
      ANALYTICS_KV: kv as unknown as KVNamespace,
    };
    await ensureDriveAutomationTables(liveEnv.DB);
    sqlite.prepare("UPDATE bot_schedules SET run_count = 77 WHERE bot_key = 'drive_collector'").run();

    const puts = vi.spyOn(kv, "put");
    // Admin pauses all bots cleanly
    const pauseRes = await botStatusPost({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${adminToken}` },
        body: JSON.stringify({ action: "pause_all" }),
      }),
      env: liveEnv,
    } as any);
    expect(pauseRes.status).toBe(200);
    const pauseJson = (await pauseRes.json()) as any;
    expect(pauseJson.paused).toBe(true);
    expect(kv.store.get("automation:pause_state_v1")).toContain('"master_paused":true');

    // Full Admin UI fetch (no check_only) MUST still return true run_count & stats while paused!
    const uiRes = await botStatusGet({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        headers: { "Authorization": `Bearer ${adminToken}` },
      }),
      env: liveEnv,
    } as any);
    expect(uiRes.status).toBe(200);
    const uiJson = (await uiRes.json()) as any;
    expect(uiJson.paused).toBe(true);
    const driveBotPaused = uiJson.bots.find((b: any) => b.bot_key === "drive_collector");
    expect(driveBotPaused.run_count).toBe(77);
    expect(driveBotPaused.enabled).toBe(false);

    const unchanged = await botStatusPost({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${adminToken}` },
        body: JSON.stringify({ action: "configure", bot_key: "drive_collector", enabled: false, cadence_seconds: 600 }),
      }),
      env: liveEnv,
    } as any);
    expect(unchanged.status).toBe(200);
    expect(puts).toHaveBeenCalledTimes(1);
    // Admin resumes all bots -> enabled=1, aligned :00/:30 UTC next_run_at for github_actions, KV updated
    const resumeRes = await botStatusPost({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${adminToken}` },
        body: JSON.stringify({ action: "resume_all" }),
      }),
      env: liveEnv,
    } as any);
    expect(resumeRes.status).toBe(200);
    expect(puts).toHaveBeenCalledTimes(2);
    const resumeJson = (await resumeRes.json()) as any;
    expect(resumeJson.paused).toBe(false);
    const aiBotResumed = resumeJson.bots.find((b: any) => b.bot_key === "ai_curator");
    expect(aiBotResumed.enabled).toBe(true);
    const nextMinute = new Date(aiBotResumed.next_run_at).getUTCMinutes();
    expect([0, 30]).toContain(nextMinute);
    expect(kv.store.get("automation:pause_state_v1")).toContain('"master_paused":false');
  });

  it("normalizes WebP-in-.jpg uploads to .webp R2 paths, batches confirm_relocated_batch, and formats open rolling Drive batches accurately", async () => {
    const { env, sqlite, adminToken, bridgeToken, bucket } = await createTestHarness();

    // 1. Upload WebP bytes under an Instagram-style .jpg filename via Apps Script bridge
    const webpBytes = makeWebp(9001);
    const fd = new FormData();
    fd.append("action", "upload_one");
    fd.append("drive_file_id", "gd-webp-1");
    fd.append("parent_folder_id", "root-folder");
    fd.append("file_name", "2026-12-08_10-00_UTC_ABC123DEF45.jpg");
    fd.append("file", new File([webpBytes], "2026-12-08_10-00_UTC_ABC123DEF45.jpg", { type: "image/jpeg" }));

    const upRes = await driveBridgePost({
      request: new Request("https://example.test/api/admin/ingestion/drive-bridge", {
        method: "POST",
        headers: { "X-Bridge-Token": bridgeToken },
        body: fd,
      }),
      env,
    } as any);
    expect(upRes.status).toBe(200);
    const upJson = (await upRes.json()) as any;
    expect(upJson.action).toBe("move_uploaded");
    expect(upJson.mime_type).toBe("image/webp");
    expect(bucket.putCount).toBe(1);
    expect(bucket.getCount).toBe(0); // Zero redundant R2 GETs after putting held bytes!
    expect(bucket.objects.size).toBe(1);
    const savedR2Key = Array.from(bucket.objects.keys())[0];
    expect(savedR2Key.endsWith(".webp")).toBe(true);

    // Precheck supports optional client sha256 to catch identical content under different timestamp names before uploading bytes
    const webpSha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", webpBytes)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const preShaRes = await driveBridgePost({
      request: new Request("https://example.test/api/admin/ingestion/drive-bridge", {
        method: "POST",
        headers: { "X-Bridge-Token": bridgeToken, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "precheck",
          candidates: [
            {
              drive_file_id: "gd-sha-dup",
              file_name: "2026-12-09_12-00-00_UTC.webp",
              mime_type: "image/webp",
              sha256: webpSha,
            },
          ],
        }),
      }),
      env,
    } as any);
    expect(preShaRes.status).toBe(200);
    const preShaJson = (await preShaRes.json()) as any;
    expect(preShaJson.decisions[0].action).toBe("skip_confirmed_dup");

    // 2. Simulate historical pre-intake mime_mismatch noise & 1 curated purge row in same rolling batch
    const batchId = upJson.batch_id as string;
    sqlite
      .prepare(
        `INSERT INTO ingestion_jobs (job_id, idempotency_key, batch_id, meme_id, original_filename, title, content_hash, byte_size, mime_type, upload_state, state, reject_reason, created_at, updated_at)
         VALUES ('job-legacy-mm', 'idem-mm-1', ?, 'meme-mm-1', 'bad.jpg', 'bad', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, 'image/webp', 'failed', 'failed', 'mime_mismatch', '2026-12-08T10:00:00Z', '2026-12-08T10:00:00Z')`
      )
      .run(batchId);
    // Simulate another rolling slot previously uploaded then purged during curation
    sqlite.prepare("UPDATE ingestion_batches SET total_items = 2 WHERE id = ?").run(batchId);

    // 3. Batch-confirm relocation & verify Batch Ledger presentation shows OPEN + source_label + curated_purged_items
    const batchConfirmRes = await driveBridgePost({
      request: new Request("https://example.test/api/admin/ingestion/drive-bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bridge-Token": bridgeToken },
        body: JSON.stringify({
          action: "confirm_relocated_batch",
          items: [{ drive_file_id: "gd-webp-1", relocated_folder: "_Uploaded_Memes", status: "relocated", batch_id: batchId }],
          batch_ids: [batchId],
        }),
      }),
      env,
    } as any);
    expect(batchConfirmRes.status).toBe(200);

    const ledgerRow = sqlite
      .prepare("SELECT status, relocated_folder FROM drive_file_ledger WHERE drive_file_id = 'gd-webp-1'")
      .get() as { status: string; relocated_folder: string };
    expect(ledgerRow.status).toBe("relocated");
    expect(ledgerRow.relocated_folder).toBe("_Uploaded_Memes");

    const batchesRes = await batchesGet({
      request: new Request("https://example.test/api/admin/ingestion/batches", {
        headers: { "Authorization": `Bearer ${adminToken}` },
      }),
      env,
    } as any);
    expect(batchesRes.status).toBe(200);
    const batchesJson = (await batchesRes.json()) as any;
    const driveBatch = batchesJson.batches.find((b: any) => b.id === batchId);
    expect(driveBatch).toBeTruthy();
    expect(driveBatch.status).toBe("open");
    expect(driveBatch.source_category).toBe("google_drive");
    expect(driveBatch.source_label).toBe("Google Drive Bot");
    expect(driveBatch.display_name).toContain("Google Drive Batch #1 (Rolling)");
    expect(driveBatch.uploaded_items).toBe(1);
    expect(driveBatch.curated_purged_items).toBe(1);
    expect(driveBatch.ignored_mime_mismatch_items).toBe(1);
    expect(driveBatch.upload_failed_items).toBe(0);
  });
});

describe("Drive precheck query budget", () => {
  const migration = readFileSync("d1/migrations/039_drive_lookup_indexes.sql", "utf8");

  it("covers the full 100-file request, including names beyond the old 25-prefix cap", async () => {
    const { env, bridgeToken, sqlite } = await createTestHarness();
    await ensureDriveAutomationTables(env.DB);
    sqlite.exec(migration);
    sqlite.exec(migration);
    const candidates = Array.from({ length: 100 }, (_, i) => ({
      drive_file_id: "file-" + i, file_name: "Test_ABC" + i + "_2026-12-12_14-00-00_UTC_2.jpg",
      md5_checksum: i.toString(16).padStart(32, "0"), sha256: i.toString(16).padStart(64, "0"),
    }));
    sqlite.exec(`
      INSERT INTO memes(id,title,uploaded_at,source_link) VALUES
        ('slide','a','2026-11-01', 'test_abc99_2026-11-01_12-00-00_UTC_2.PNG'),
        ('other','b','2026-11-01', 'Test_ABC98_2026-11-01_12-00-00_UTC_1.jpg');
      INSERT INTO drive_file_ledger(drive_file_id,folder_id,file_name,md5_checksum,status)
        VALUES ('other-drive','dir','original.jpg','0000000000000000000000000000005F','relocated');
    `);
    const batch = vi.spyOn(env.DB, "batch");
    const response = await driveBridgePost({
      request: new Request("https://example.test/bridge", {
        method: "POST", headers: { "X-Bridge-Token": bridgeToken, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "precheck", candidates }),
      }), env,
    } as any);
    expect(response.status).toBe(200);
    const { decisions } = await response.json() as any;
    expect(decisions).toHaveLength(100);
    expect(decisions[95].action).toBe("skip_confirmed_dup");
    expect(decisions[98].action).toBe("upload_bytes");
    expect(decisions[99]).toMatchObject({ action: "skip_confirmed_dup", matched_meme_id: "slide" });
    expect(batch.mock.calls.length).toBeLessThanOrEqual(9);
    expect(batch.mock.calls.every(([statements]) => statements.length <= 40)).toBe(true);
  });

  it.each(["memes", "ingestion_jobs"])("matches every slide across changed timestamps in %s, even beyond the first page", async source => {
    const { env, sqlite, bridgeToken, bucket } = await createTestHarness();
    await ensureDriveAutomationTables(env.DB);
    sqlite.exec(migration);
    const insert = source === "memes"
      ? sqlite.prepare("INSERT INTO memes(id,title,uploaded_at,source_link) VALUES (?1,'post','2026-11-01',?2)")
      : sqlite.prepare(`INSERT INTO ingestion_jobs(job_id,idempotency_key,batch_id,meme_id,original_filename,title,
          content_hash,byte_size,mime_type,created_at,updated_at)
        VALUES (?1,?1,'batch',?1,?2,'post',?1,42,'image/jpeg','2026-11-01','2026-11-01')`);
    const name = (i: number) => "_Test_Ab9_2026-11-16_12-30-00_UTC_" + i + ".JPG";
    const candidate = (i: number) => ({ fileName: "_test_ab9_2026-12-20_18-10-00_utc_" + i + ".png" });
    for (let i = 1; i <= 15; i++) insert.run({ "1": "post-" + i, "2": name(i) });
    const candidates = Array.from({ length: 15 }, (_, i) => candidate(i + 1));
    const send = () => driveBridgePost({
      request: new Request("https://example.test/bridge", {
        method: "POST", headers: { "X-Bridge-Token": bridgeToken, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "precheck", candidates: candidates.map(({ fileName }, i) =>
          ({ drive_file_id: "slide-" + i, file_name: fileName, mime_type: "image/png" })) }),
      }), env,
    } as never);
    const result = await send();
    expect(result.status).toBe(200);
    const body = await result.json() as { decisions: { action: string; matched_meme_id: string }[] };
    expect(body.decisions).toHaveLength(15);
    body.decisions.forEach((d, i) => expect(d).toMatchObject({ action: "skip_confirmed_dup", matched_meme_id: "post-" + (i + 1) }));
    expect(bucket.putCount).toBe(0);
    for (let i = 16; i <= 165; i++) insert.run({ "1": "post-" + i, "2": name(i) });
    const all = await loadCorpusLookupIndex(env.DB);
    const targeted = await loadTargetedCorpusLookupIndex(env.DB, [candidate(9)]);
    for (let i = 1; i <= 166; i++) {
      const actual = classifyDriveCandidate(candidate(i), targeted);
      expect(actual).toEqual(classifyDriveCandidate(candidate(i), all));
      expect(actual.matchedMemeId).toBe(i <= 165 ? "post-" + i : null);
    }
    const partial = { fileName: "_test_ab9_2026-10-20_18-10-00_UTC.jpg" };
    expect(classifyDriveCandidate(partial, targeted).category).toBe("uncertain_manual_review");
  });

  it("fails closed on prefix budget exhaustion without uploading or reserving a Drive file", async () => {
    const { env, sqlite, bridgeToken, bucket } = await createTestHarness();
    await ensureDriveAutomationTables(env.DB);
    sqlite.exec(migration);
    sqlite.exec(`
      WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM seq WHERE i < 600)
      INSERT INTO memes(id,title,uploaded_at,source_link)
      SELECT 'slide-'||i, 'post', '2026-11-01', 'Album_123_2026-11-16_12-30-00_UTC_'||i||'.jpg' FROM seq;
    `);
    const batch = vi.spyOn(env.DB, "batch");
    const form = new FormData();
    form.append("drive_file_id", "new");
    form.append("file_name", "Album_123_2026-12-11_12-30-00_UTC_99.jpg");
    form.append("file", new Blob([makePng(42)], { type: "image/jpeg" }), "album.jpg");
    const response = await driveBridgePost({
      request: new Request("https://example.test/bridge", {
        method: "POST", headers: { "X-Bridge-Token": bridgeToken }, body: form,
      }), env,
    } as never);
    expect(response.status).toBe(503);
    expect(batch.mock.calls.length).toBeLessThanOrEqual(11);
    expect(bucket.putCount).toBe(0);
    expect(sqlite.prepare("SELECT count(*) AS n FROM drive_file_ledger").get()?.n).toBe(0);
    expect(sqlite.prepare("SELECT count(*) AS n FROM ingestion_jobs").get()?.n).toBe(0);
  });

  it.each(["_EndCodeZ", "Mixed9", "Code_9_", "Code_9-"])("bounds a case-insensitive prefix ending in %s", async code => {
    const { env, sqlite } = await createTestHarness();
    await ensureDriveAutomationTables(env.DB);
    sqlite.exec(migration);
    const insert = sqlite.prepare("INSERT INTO memes(id,title,uploaded_at,source_link) VALUES (?, 'post','2026-11-16',?)");
    const original = code + "_2026-11-16_12-30-00_UTC_2.jpg";
    insert.run("post", original);
    insert.run("other", code.slice(0, -1) + "zz_2026-11-16_12-30-00_UTC_1.jpg");
    const item = { fileName: code.toUpperCase() + "_2026-12-12_11-20-00_UTC_2.webp" };
    const index = await loadTargetedCorpusLookupIndex(env.DB, [item]);
    expect(classifyDriveCandidate(item, index).matchedMemeId).toBe("post");
    expect(classifyDriveCandidate({ fileName: item.fileName.replace("_2.webp","_1.webp") }, index).matchedMemeId).toBeNull();
  });

  it("uses indexed prefix, timestamp and checksum probes with literal underscores", async () => {
    const { env, sqlite } = await createTestHarness();
    await ensureDriveAutomationTables(env.DB);
    sqlite.exec(migration);
    sqlite.exec(`INSERT INTO memes(id,title,uploaded_at,source_link) VALUES
      ('x','a','2026-11-01', 'TestXABC99_2026-11-01_12-00-00_UTC_2.jpg'),
      ('y','b','2026-11-01', 'OldName9_2026-11-01_12-00-00_UTC_1.JPG')`);
    const prepared = vi.spyOn(env.DB, "prepare");
    const lookup = await loadTargetedCorpusLookupIndex(env.DB, [
      { fileName: "Test_ABC99_2026-12-12_14-00-00_UTC_2.jpg", md5Checksum: "abcd" },
      { fileName: "2026-11-01_12-00-00_UTC_1.jpg" },
    ]);
    expect(lookup.byRawShortcode.has("testxabc99")).toBe(false);
    expect(lookup.byTimestampKey.get("2026-11-01_12-00-00_utc_1")?.[0].memeId).toBe("y");
    const plans = prepared.mock.calls.map(([query]) => {
      const params = Array.from(query.matchAll(/\?/g), () => "test!_abc99%");
      return sqlite.prepare("EXPLAIN QUERY PLAN " + query).all(...params).map(row => row.detail).join(" ");
    });
    for (const name of ["source_prefix", "filename_prefix", "uploaded_md5", "source_timestamp"]) {
      expect(plans.some(p => p.includes("SEARCH") && p.includes("idx_drive_" + name))).toBe(true);
    }
  });

  it("fails closed on missing batch results or a D1 failure before writing any bytes", async () => {
    const { env, bucket, bridgeToken, sqlite } = await createTestHarness();
    await ensureDriveAutomationTables(env.DB);
    const send = (body: BodyInit) => driveBridgePost({
      request: new Request("https://example.test/bridge", {
        method: "POST", headers: { "X-Bridge-Token": bridgeToken }, body,
      }), env,
    } as any);
    const batch = vi.spyOn(env.DB, "batch");
    batch.mockResolvedValueOnce([]);
    const failed = await send(JSON.stringify({ action: "precheck", candidates: [{ drive_file_id: "new", file_name: "new.png" }] }));
    expect(failed.status).toBe(503);
    batch.mockRejectedValueOnce(new Error("D1 unavailable"));
    const form = new FormData();
    form.append("drive_file_id", "new");
    form.append("file_name", "new.png");
    form.append("file", new Blob([makePng(23)], { type: "image/png" }), "new.png");
    expect((await send(form)).status).toBe(503);
    expect(bucket.putCount).toBe(0);
    expect(sqlite.prepare("SELECT count(*) AS n FROM drive_file_ledger").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT count(*) AS n FROM ingestion_jobs").get()).toEqual({ n: 0 });
  });
});

describe("P2 Drive dashboard", () => {
  it("shares the draft count without writing the pause key or exposing config to a bridge token", async () => {
    const { env, adminToken, bridgeToken, sqlite } = await createTestHarness();
    await ensureDriveAutomationTables(env.DB);
    const store = new MemoryKV();
    env.ANALYTICS_KV = store as unknown as KVNamespace;
    const call = (token: string, bots = true) => driveConfigGet({ env, request: new Request(
      "https://example.test/api/admin/ingestion/drive-config" + (bots ? "?include_bots=1" : ""),
      { headers: { Authorization: "Bearer " + token } }
    ) } as never);
    expect((await call(bridgeToken)).status).toBe(401);
    const prepare = vi.spyOn(env.DB, "prepare");
    const data = await (await call(adminToken)).json() as any;
    expect(data.success).toBe(true);
    expect(data.bot_status.bots.length).toBeGreaterThan(0);
    expect(data.pending_drafts_for_ai).toBe(data.bot_status.drafts_awaiting_ai);
    expect(prepare.mock.calls.filter(([q]) => q.includes("COUNT(DISTINCT m.id)"))).toHaveLength(1);
    expect(store.store.size).toBe(0);
    expect(await (await call(adminToken, false)).json()).not.toHaveProperty("bot_status");
    sqlite.close();
  });
});
