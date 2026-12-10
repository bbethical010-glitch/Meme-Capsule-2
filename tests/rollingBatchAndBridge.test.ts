import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import type { Env } from "../functions/_shared/d1r2";
import { encryptApiKey } from "../functions/_shared/crypto";
import { claimRollingBatchSlot, getActiveRollingBatchSummary, sealRollingBatch } from "../functions/_shared/rollingBatch";
import { loadTargetedCorpusLookupIndex } from "../functions/_shared/driveDedup";
import { ensureDriveAutomationTables, tryAcquireBotLease } from "../functions/_shared/driveConfig";
import { runAutonomousDrivePulse } from "../functions/_shared/gdrivePipeline";
import { onRequestPost as driveBridgePost } from "../functions/api/admin/ingestion/drive-bridge";
import { onRequestGet as botStatusGet, onRequestPost as botStatusPost } from "../functions/api/admin/ingestion/bot-status";
import { onRequestPost as driveCronPost } from "../functions/api/admin/ingestion/drive-cron";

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

function makePng(tag: number): Uint8Array {
  const buf = new Uint8Array(PNG_HEADER.length + 4);
  buf.set(PNG_HEADER, 0);
  buf[PNG_HEADER.length] = (tag >> 24) & 0xff;
  buf[PNG_HEADER.length + 1] = (tag >> 16) & 0xff;
  buf[PNG_HEADER.length + 2] = (tag >> 8) & 0xff;
  buf[PNG_HEADER.length + 3] = tag & 0xff;
  return buf;
}

class MemoryR2 {
  public objects = new Map<string, Uint8Array>();

  async put(key: string, data: Uint8Array | ArrayBuffer) {
    this.objects.set(key, data instanceof Uint8Array ? data : new Uint8Array(data));
  }

  async get(key: string) {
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
    const uploadOne = async (fileId: string, name: string, bytes: Uint8Array, mime = "image/png") => {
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

  it("hard-pauses all automation endpoints with ZERO D1 reads/writes and blocks disabled bot leases", async () => {
    const { env, adminToken, bridgeToken } = await createTestHarness();

    // 1. Even if automation is enabled at test harness level, a disabled bot_schedules row (enabled = 0) MUST reject non-forced lease acquisition
    await ensureDriveAutomationTables(env.DB);
    await env.DB.prepare("UPDATE bot_schedules SET enabled = 0 WHERE bot_key = 'drive_collector'").run();
    const disabledLease = await tryAcquireBotLease(env.DB, "drive_collector", "apps-script-test", 120, false);
    expect(disabledLease.acquired).toBe(false);

    // 2. Without UNPAUSE_AUTOMATION_FOR_TEST, all automation routes MUST short-circuit BEFORE any D1 call!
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

    const pausedEnv: Env = {
      DB: failingDb,
      MEMES_BUCKET: new MemoryR2() as unknown as R2Bucket,
      ADMIN_API_TOKEN: adminToken,
      APPS_SCRIPT_BRIDGE_TOKEN: bridgeToken,
      R2_PUBLIC_URL: "https://media.test",
    };

    const getRes = await botStatusGet({
      request: new Request("https://example.test/api/admin/ingestion/bot-status?check_only=1", {
        headers: { "X-Bridge-Token": bridgeToken },
      }),
      env: pausedEnv,
    } as any);
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as any;
    expect(getBody.paused).toBe(true);
    expect(getBody.should_trigger_ai).toBe(false);

    const leaseRes = await botStatusPost({
      request: new Request("https://example.test/api/admin/ingestion/bot-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bridge-Token": bridgeToken },
        body: JSON.stringify({ action: "acquire_lease", bot_key: "drive_collector", owner: "gas-1" }),
      }),
      env: pausedEnv,
    } as any);
    expect(leaseRes.status).toBe(423);
    expect(((await leaseRes.json()) as any).paused).toBe(true);

    const bridgeRes = await driveBridgePost({
      request: new Request("https://example.test/api/admin/ingestion/drive-bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Bridge-Token": bridgeToken },
        body: JSON.stringify({ action: "precheck", candidates: [] }),
      }),
      env: pausedEnv,
    } as any);
    expect(bridgeRes.status).toBe(423);
    expect(((await bridgeRes.json()) as any).paused).toBe(true);

    const cronRes = await driveCronPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-cron", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": adminToken },
        body: JSON.stringify({ trigger: "auto_runner", mode: "ai_only" }),
      }),
      env: pausedEnv,
    } as any);
    expect(cronRes.status).toBe(423);
    expect(((await cronRes.json()) as any).paused).toBe(true);

    const pulseRes = await runAutonomousDrivePulse(pausedEnv, { trigger: "cron", mode: "full" });
    expect(pulseRes.success).toBe(false);
    expect(pulseRes.status).toBe("disabled");
    expect(dbTouched).toBe(false);
  });
});
