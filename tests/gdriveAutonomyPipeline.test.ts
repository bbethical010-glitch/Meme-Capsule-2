import { describe, expect, it, vi, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import type { Env } from "../functions/_shared/d1r2";
import { extractDriveFolderId, extractDriveFolderIds, extractStructuredShortcode, parseMemeFilename } from "../functions/_shared/driveConfig";
import { encryptApiKey } from "../functions/_shared/crypto";
import { onRequestGet as driveConfigGet, onRequestPut as driveConfigPut, onRequestPost as driveConfigPost } from "../functions/api/admin/ingestion/drive-config";
import { onRequestPost as driveCronPost } from "../functions/api/admin/ingestion/drive-cron";
import { onRequestPost as driveDedupPost } from "../functions/api/admin/ingestion/drive-dedup";
import { onRequestGet as notifsGet, onRequestPost as notifsPost } from "../functions/api/admin/ingestion/drive-notifications";
import { formatDriveApiError, runAutonomousDrivePulse } from "../functions/_shared/gdrivePipeline";

const PNG_HEADER = new Uint8Array([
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
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.objects.set(key, u8);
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
        }
      }),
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

  const pkcs8KeyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"]
  );
  const pkcs8Der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pkcs8KeyPair.privateKey));
  const pkcs8B64 = Buffer.from(pkcs8Der).toString("base64");
  const serviceAccountJson = JSON.stringify({
    type: "service_account",
    client_email: "drive-bot@meme-capsule-test.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${pkcs8B64}\n-----END PRIVATE KEY-----`,
  });

  const adminToken = "test-admin-secret";
  const encKey1 = await encryptApiKey("key-primary-nvidia", adminToken);
  const encKey2 = await encryptApiKey("key-fallback-gemini", adminToken);

  sqlite.prepare(`
    INSERT INTO cat_users VALUES ('user-judge4', 'judge4', 'AI Judge', 'judge', 1);
  `).run();
  sqlite.prepare(`
    INSERT INTO cat_judge_ai_presets VALUES
      ('p-1', 'user-judge4', 'NVIDIA NIM', 'nvidia', 'https://integrate.api.nvidia.com/v1', ?, 'primary-vl-model', '{"models":["primary-vl-model"]}', '2026-12-07T00:00:00Z', '2026-12-07T02:00:00Z'),
      ('p-2', 'user-judge4', 'Google AI Studio', 'gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', ?, 'gemini-2.0-flash', '{"models":["gemini-2.0-flash"]}', '2026-12-07T00:00:00Z', '2026-12-07T01:00:00Z');
  `).run(encKey1, encKey2);

  const bucket = new MemoryR2();
  const env: Env = {
    DB: createSqliteD1(sqlite),
    MEMES_BUCKET: bucket as unknown as R2Bucket,
    ADMIN_API_TOKEN: adminToken,
    R2_PUBLIC_URL: "https://media.test",
    GOOGLE_DRIVE_SERVICE_ACCOUNT: serviceAccountJson,
    UNPAUSE_AUTOMATION_FOR_TEST: "true",
  };

  return { sqlite, bucket, env, adminToken };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Autonomous Google Drive 6-Bot Pipeline & Admin Alerts", () => {
  it("parses Drive URLs/IDs and structured shortcodes without false positives on normal words", () => {
    expect(
      extractDriveFolderId("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing")
    ).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz");
    expect(extractDriveFolderId("1AbCdEfGhIjKlMnOpQrStUvWxYz")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz");

    expect(extractStructuredShortcode("[K9P4M2]_funny_cat.jpg")).toBe("K9P4M2");
    expect(extractStructuredShortcode("meme-abc123_cat.png")).toBe("meme-abc123");
    expect(extractStructuredShortcode("mc_99ab_office.webp")).toBe("mc_99ab");
    // Must NOT treat ordinary English filenames as shortcodes!
    expect(extractStructuredShortcode("images.png")).toBeNull();
    expect(extractStructuredShortcode("download.jpg")).toBeNull();
    expect(extractStructuredShortcode("funny_office_meme.png")).toBeNull();
  });

  it("saves Drive config safely, runs end-to-end 6-bot ingestion with dedup/relocation/purge shield/AI failover to Archive, and updates notifications", async () => {
    const { sqlite, bucket, env, adminToken } = await createTestHarness();
    const hdr = { "X-Admin-Token": adminToken, "Content-Type": "application/json" };

    // 1. Save Drive folder via full Google Drive URL
    const putRes = await driveConfigPut({
      request: new Request("https://example.test/api/admin/ingestion/drive-config", {
        method: "PUT",
        headers: hdr,
        body: JSON.stringify({
          folder_id: "https://drive.google.com/drive/folders/ROOT_FOLDER_123456?usp=sharing",
          duplicate_action: "move_to_skipped",
          enabled: true,
          cadence_minutes: 15,
          ai_auto_review: true,
          ai_fallback_enabled: true,
        }),
      }),
      env,
    } as any);
    expect(putRes.status).toBe(200);
    const putJson = (await putRes.json()) as any;
    expect(putJson.config.folder_id).toBe("ROOT_FOLDER_123456");
    expect(putJson.config.service_account_email).toBe("drive-bot@meme-capsule-test.iam.gserviceaccount.com");

    // Prepare 4 virtual Drive files:
    // - file-1: Valid unique PNG ([M9K2])
    // - file-2: Duplicate bytes of file-1 with a different filename
    // - file-3: Exact bytes of a previously purged meme in meme_purge_log
    // - file-4: Corrupt non-image payload
    const validPng = makePng(101);
    const purgedPng = makePng(999);
    const purgedDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", purgedPng));
    const purgedHash = Array.from(purgedDigest).map((b) => b.toString(16).padStart(2, "0")).join("");

    sqlite.prepare(`
      INSERT INTO meme_purge_log (meme_id, storage_path, content_hash, reason, actor, r2_deleted, purged_at)
      VALUES ('old-purged-1', 'old.png', ?, 'moderator_purge', 'judge1', 1, '2026-11-01T00:00:00Z')
    `).run(purgedHash);

    const driveState = {
      files: [
        { id: "df-1", name: "[M9K2]_funny_cat.png", mimeType: "image/png", md5Checksum: "md5-unique-1", parents: ["ROOT_FOLDER_123456"] },
        { id: "df-2", name: "reupload_different_name.png", mimeType: "image/png", md5Checksum: "md5-dup-copy", parents: ["ROOT_FOLDER_123456"] },
        { id: "df-3", name: "resurfaced_banned.png", mimeType: "image/png", md5Checksum: "md5-purged", parents: ["ROOT_FOLDER_123456"] },
        { id: "df-4", name: "broken_text.jpg", mimeType: "image/jpeg", md5Checksum: "md5-corrupt", parents: ["ROOT_FOLDER_123456"] },
      ] as Array<{ id: string; name: string; mimeType: string; md5Checksum?: string; parents: string[] }>,
      subfolders: {} as Record<string, string>,
      moves: [] as Array<{ fileId: string; toFolder: string }>,
      aiCalls: [] as Array<{ model: string }>,
    };

    const payloadById: Record<string, Uint8Array> = {
      "df-1": validPng,
      "df-2": validPng,
      "df-3": purgedPng,
      "df-4": new TextEncoder().encode("not an image html error page"),
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();

      // Google OAuth JWT exchange
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "mock-drive-token", expires_in: 3600 }), { status: 200 });
      }

      // Drive folder metadata (test_connection)
      if (url.includes("/drive/v3/files/ROOT_FOLDER_123456?")) {
        return new Response(JSON.stringify({ id: "ROOT_FOLDER_123456", name: "Meme Drop", capabilities: { canAddChildren: true } }), { status: 200 });
      }

      // Drive list queries (files vs subfolders)
      if (url.includes("/drive/v3/files?q=")) {
        const parsed = new URL(url);
        const q = decodeURIComponent(parsed.searchParams.get("q") || "");
        if (q.includes("mimeType = 'application/vnd.google-apps.folder'")) {
          if (q.includes("_Uploaded_Memes") && driveState.subfolders._Uploaded_Memes) {
            return new Response(JSON.stringify({ files: [{ id: driveState.subfolders._Uploaded_Memes, name: "_Uploaded_Memes" }] }), { status: 200 });
          }
          if (q.includes("_Duplicates_Skipped") && driveState.subfolders._Duplicates_Skipped) {
            return new Response(JSON.stringify({ files: [{ id: driveState.subfolders._Duplicates_Skipped, name: "_Duplicates_Skipped" }] }), { status: 200 });
          }
          return new Response(JSON.stringify({ files: [] }), { status: 200 });
        }
        const topFiles = driveState.files.filter((f) => f.parents.includes("ROOT_FOLDER_123456"));
        return new Response(JSON.stringify({ files: topFiles }), { status: 200 });
      }

      // Create subfolder
      if (url.startsWith("https://www.googleapis.com/drive/v3/files?") && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        const subId = `sub-${body.name}`;
        driveState.subfolders[body.name] = subId;
        return new Response(JSON.stringify({ id: subId, name: body.name }), { status: 200 });
      }

      // Subfolder cache verify or move PATCH
      const fileMatch = url.match(/\/drive\/v3\/files\/([^?]+)/);
      if (fileMatch) {
        const fId = decodeURIComponent(fileMatch[1]);
        if (init?.method === "PATCH") {
          const parsed = new URL(url);
          const toFolder = parsed.searchParams.get("addParents") || "";
          const f = driveState.files.find((x) => x.id === fId);
          if (f) f.parents = [toFolder];
          driveState.moves.push({ fileId: fId, toFolder });
          return new Response(JSON.stringify({ id: fId, parents: [toFolder] }), { status: 200 });
        }
        if (url.includes("alt=media")) {
          const data = payloadById[fId];
          return new Response(data as BodyInit, { status: 200 });
        }
        return new Response(JSON.stringify({ id: fId, trashed: false }), { status: 200 });
      }

      // AI Vision Model endpoints (test primary 429 rate-limit -> fallback success!)
      if (url.includes("integrate.api.nvidia.com")) {
        driveState.aiCalls.push({ model: "primary-vl-model" });
        return new Response(JSON.stringify({ error: { message: "Rate limit exceeded (429)" } }), { status: 429 });
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        driveState.aiCalls.push({ model: "gemini-2.0-flash" });
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                corpus_status: "keep",
                topics: ["Animals", "Internet Culture"],
                tone: "Chaotic",
                humour_mechanisms: ["Absurdity"],
                confidence: 0.94,
                curator_note: "Absurd cat reaction meme with clean visual framing."
              })
            }
          }],
          usage: { total_tokens: 180 }
        }), { status: 200 });
      }

      return new Response("Not mocked: " + url, { status: 500 });
    });

    // 2. Test folder connection endpoint
    const testRes = await driveConfigPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-config", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ action: "test_connection" }),
      }),
      env,
    } as any);
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as any;
    expect(testJson.ok).toBe(true);
    expect(testJson.pending_images).toBe(4);

    // 3. Execute Autonomous Multi-Bot Pulse (max_files=4, max_ai=2)
    const pulseRes = await driveCronPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-cron", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ mode: "full", max_files: 4, max_ai: 2 }),
      }),
      env,
    } as any);
    expect(pulseRes.status).toBe(200);
    const pulseJson = (await pulseRes.json()) as any;

    expect(pulseJson.discovered_in_folder).toBe(4);
    expect(pulseJson.ingested_count).toBe(1); // Only df-1 succeeded intake
    expect(pulseJson.relocated_count).toBe(1); // df-1 relocated to _Uploaded_Memes
    expect(pulseJson.skipped_duplicates).toBe(2); // df-2 duplicate + df-3 purged duplicate
    expect(pulseJson.error_count).toBe(1); // df-4 corrupt file failed safely
    expect(pulseJson.ai_reviewed_succeeded).toBe(1); // Bot 5 promoted df-1 via fallback model!
    expect(driveState.aiCalls.map((c) => c.model)).toEqual(["primary-vl-model", "gemini-2.0-flash"]);

    // Verify invariants in D1 & R2:
    // - Only 1 meme exists in D1 and it stopped strictly at corpus_status = 'archive' (waiting for human judges!)
    const allMemes = sqlite.prepare("SELECT id, corpus_status, is_active, input_method FROM memes").all() as any[];
    expect(allMemes).toHaveLength(1);
    expect(allMemes[0].corpus_status).toBe("archive");
    expect(allMemes[0].is_active).toBe(0);
    expect(allMemes[0].input_method).toBe("google-drive");

    // - Only 1 object exists in R2 (failed duplicate temp uploads were deleted!)
    expect(bucket.objects.size).toBe(1);

    // - Drive file moves: df-1 -> _Uploaded_Memes, df-2 & df-3 -> _Duplicates_Skipped, df-4 stayed in ROOT
    expect(driveState.files.find((f) => f.id === "df-1")?.parents[0]).toBe("sub-_Uploaded_Memes");
    expect(driveState.files.find((f) => f.id === "df-2")?.parents[0]).toBe("sub-_Duplicates_Skipped");
    expect(driveState.files.find((f) => f.id === "df-3")?.parents[0]).toBe("sub-_Duplicates_Skipped");
    expect(driveState.files.find((f) => f.id === "df-4")?.parents[0]).toBe("ROOT_FOLDER_123456");

    // - Admin Notification was created for the promoted Archive batch & Drive Logs recorded
    const notifsRes = await notifsGet({
      request: new Request("https://example.test/api/admin/ingestion/drive-notifications", { headers: hdr }),
      env,
    } as any);
    const notifsJson = (await notifsRes.json()) as any;
    expect(notifsJson.unread_count).toBeGreaterThanOrEqual(1);
    expect(notifsJson.notifications[0].title).toContain("Ready in Archive");

    await notifsPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-notifications", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ action: "mark_all_read" }),
      }),
      env,
    } as any);
    const overviewAfterRead = await (await driveConfigGet({
      request: new Request("https://example.test/api/admin/ingestion/drive-config", { headers: hdr }),
      env,
    } as any)).json() as any;
    expect(overviewAfterRead.unread_notifications).toBe(0);
    expect(overviewAfterRead.ledger_stats.relocated).toBe(1);
    expect(overviewAfterRead.ledger_stats.duplicate).toBe(2);
    expect(overviewAfterRead.ledger_stats.error).toBe(1);

    // 4. Subsequent pulse skips df-1 (relocated) and skips df-4 once error attempts >= 3 (anti-starvation!)
    sqlite.prepare("UPDATE drive_file_ledger SET attempts = 3 WHERE drive_file_id = 'df-4'").run();
    const secondPulse = await runAutonomousDrivePulse(env, { trigger: "cron", mode: "full", maxFiles: 4, maxAi: 2 });
    expect(secondPulse.ingested_count).toBe(0);
    expect(secondPulse.error_count).toBe(0);
  });

  it("parses Google Drive API disabled (403 SERVICE_DISABLED) clearly without blaming folder sharing", () => {
    const rawGoogleErr = JSON.stringify({
      error: {
        code: 403,
        message: "Google Drive API has not been used in project 1063516239305 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=1063516239305 then retry.",
      },
    });
    const info = formatDriveApiError(403, rawGoogleErr, "bot@example.iam.gserviceaccount.com");
    expect(info.error_code).toBe("drive_api_disabled");
    expect(info.project_id).toBe("1063516239305");
    expect(info.enable_api_url).toBe("https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=1063516239305");
    expect(info.message).not.toContain("Make sure the folder is shared");
  });

  it("supports multi-folder scanning, carousel-safe filename parsing, dry-run dedup, and moves only confirmed duplicates", async () => {
    const { sqlite, env, adminToken } = await createTestHarness();
    const hdr = { "X-Admin-Token": adminToken, "Content-Type": "application/json" };

    // Verify filename parser handles underscores in shortcodes, carousel slides, and bare timestamps
    const parsedUnder = parseMemeFilename("Dd0K_OnOZ8j_2026-09-28_03-01-52_UTC.jpg");
    expect(parsedUnder.shortcode).toBe("Dd0K_OnOZ8j");
    expect(parsedUnder.slide).toBeNull();
    expect(parsedUnder.kind).toBe("shortcode_ts");

    const parsedSlide2 = parseMemeFilename("Dd4QYpcFMLH_2026-09-29_17-05-46_UTC_2.jpg");
    expect(parsedSlide2.shortcode).toBe("Dd4QYpcFMLH");
    expect(parsedSlide2.slide).toBe("2");
    expect(parsedSlide2.shortcodeSlideKey).toBe("dd4qypcfmlh#2");

    const parsedBareTs = parseMemeFilename("2026-07-16_17-57-49_UTC.jpg");
    expect(parsedBareTs.kind).toBe("ts_only");
    expect(parsedBareTs.shortcode).toBeNull();

    expect(
      extractDriveFolderIds("https://drive.google.com/drive/folders/SUB_A_123456\nSUB_B_654321, ROOT_9999999999", "ROOT_9999999999")
    ).toEqual(["SUB_A_123456", "SUB_B_654321"]);

    // Seed existing corpus memes (preserving all votes/rows):
    const legacyBytes = makePng(555);
    const legacySha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", legacyBytes)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const newSlide2Bytes = makePng(777);

    sqlite.prepare(`
      INSERT INTO memes (id, title, storage_path, source_link, status, corpus_status, is_active, content_hash, uploaded_at)
      VALUES
        ('m-exact-1', 'Dfzrkquom3m', 'memes/existing1.jpg', 'DfzrkQuom3m_2026-11-16_15-30-08_UTC.jpg', 'approved', 'active', 1, 'hash-m1', '2026-11-16T15:30:08Z'),
        ('m-carousel-1', 'Dd4qypcfmlh 1', 'memes/car1.jpg', 'Dd4QYpcFMLH_2026-09-29_17-05-46_UTC_1.jpg', 'archived', 'archive', 0, 'hash-car1', '2026-09-29T17:05:46Z'),
        ('m-legacy-uuid', 'Legacy Meme', 'memes/legacy-uuid-name.png', 'manual-upload', 'draft', 'draft', 0, ?, '2026-09-28T03:01:52Z')
    `).run(legacySha);

    // Save config with parent + explicit extra subfolder
    await driveConfigPut({
      request: new Request("https://example.test/api/admin/ingestion/drive-config", {
        method: "PUT",
        headers: hdr,
        body: JSON.stringify({
          folder_id: "PARENT_FOLDER_111",
          extra_folder_ids: ["SUBFOLDER_222"],
          scan_subfolders: true,
        }),
      }),
      env,
    } as any);

    const driveState = {
      files: [
        // 1. Exact filename match in DB -> confirmed_duplicate (lives in parent)
        { id: "d-confirmed", name: "DfzrkQuom3m_2026-11-16_15-30-08_UTC.jpg", mimeType: "image/jpeg", parents: ["PARENT_FOLDER_111"] },
        // 2. Carousel slide _2 while only _1 is in DB -> genuinely_new!
        { id: "d-slide2", name: "Dd4QYpcFMLH_2026-09-29_17-05-46_UTC_2.jpg", mimeType: "image/jpeg", parents: ["SUBFOLDER_222"] },
        // 3. Bare timestamp -> ALWAYS uncertain_manual_review!
        { id: "d-ts-only", name: "2026-07-16_17-57-49_UTC.jpg", mimeType: "image/jpeg", parents: ["PARENT_FOLDER_111"] },
        // 4. In .txt reference list, but filename doesn't match legacy UUID DB row until byte hash-check runs!
        { id: "d-legacy-ref", name: "Dd0K_OnOZ8j_2026-09-28_03-01-52_UTC.jpg", mimeType: "image/png", parents: ["SUBFOLDER_222"] },
      ] as Array<{ id: string; name: string; mimeType: string; parents: string[] }>,
      folders: {
        PARENT_FOLDER_111: "Main Folder",
        SUBFOLDER_222: "Batch Two",
        ALREADY_UP_ID: "already_uploaded",
      } as Record<string, string>,
      moves: [] as Array<{ fileId: string; addParents: string; removeParents: string }>,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
      }
      if (url.includes("/drive/v3/files/PARENT_FOLDER_111?")) {
        return new Response(JSON.stringify({ id: "PARENT_FOLDER_111", name: "Main Folder", capabilities: { canAddChildren: true } }), { status: 200 });
      }
      if (url.includes("/drive/v3/files/SUBFOLDER_222?")) {
        return new Response(JSON.stringify({ id: "SUBFOLDER_222", name: "Batch Two", capabilities: { canAddChildren: true } }), { status: 200 });
      }
      if (url.includes("/drive/v3/files?q=")) {
        const q = decodeURIComponent(new URL(url).searchParams.get("q") || "");
        if (q.includes("mimeType = 'application/vnd.google-apps.folder'")) {
          if (q.includes("name = 'already_uploaded'")) {
            return new Response(JSON.stringify({ files: [{ id: "ALREADY_UP_ID", name: "already_uploaded" }] }), { status: 200 });
          }
          // Return SUBFOLDER_222 and reserved already_uploaded (must be excluded cleanly)
          return new Response(JSON.stringify({
            files: [
              { id: "SUBFOLDER_222", name: "Batch Two" },
              { id: "ALREADY_UP_ID", name: "already_uploaded" },
            ],
          }), { status: 200 });
        }
        const parentMatch = q.match(/'([^']+)' in parents/);
        const pid = parentMatch?.[1] || "";
        return new Response(JSON.stringify({
          files: driveState.files.filter((f) => f.parents.includes(pid)),
        }), { status: 200 });
      }
      const patchMatch = url.match(/\/drive\/v3\/files\/([^?]+)/);
      if (patchMatch) {
        const fId = decodeURIComponent(patchMatch[1]);
        if (init?.method === "PATCH") {
          const sp = new URL(url).searchParams;
          const addParents = sp.get("addParents") || "";
          const removeParents = sp.get("removeParents") || "";
          const f = driveState.files.find((x) => x.id === fId);
          if (f) f.parents = [addParents];
          driveState.moves.push({ fileId: fId, addParents, removeParents });
          return new Response(JSON.stringify({ id: fId }), { status: 200 });
        }
        if (url.includes("alt=media")) {
          const payload = fId === "d-legacy-ref" ? legacyBytes : newSlide2Bytes;
          return new Response(payload as BodyInit, { status: 200 });
        }
        const fMeta = driveState.files.find((x) => x.id === fId);
        return new Response(JSON.stringify(fMeta || { id: fId, name: fId }), { status: 200 });
      }
      return new Response("Unmocked " + url, { status: 500 });
    });

    const referenceList = [
      "DfzrkQuom3m_2026-11-16_15-30-08_UTC.jpg",
      "2026-07-16_17-57-49_UTC.jpg",
      "Dd0K_OnOZ8j_2026-09-28_03-01-52_UTC.jpg",
    ];

    // 1. Offline check (works without Drive)
    const offRes = await driveDedupPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-dedup", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ action: "offline_reference_check", reference_filenames: referenceList }),
      }),
      env,
    } as any);
    const offJson = (await offRes.json()) as any;
    expect(offJson.total_lines).toBe(3);
    expect(offJson.confirmed_in_db).toBe(1);
    expect(offJson.uncertain_manual_review).toBe(1);
    expect(offJson.not_found_in_db).toBe(1);

    // 2. Dry-run live audit across parent + subfolder (must make ZERO moves & ZERO meme mutations)
    const dryRes = await driveDedupPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-dedup", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ action: "dry_run", reference_filenames: referenceList }),
      }),
      env,
    } as any);
    expect(dryRes.status).toBe(200);
    const dryJson = (await dryRes.json()) as any;
    expect(dryJson.detected_in_drive).toBe(4);
    expect(dryJson.confirmed_duplicates_count).toBe(1);
    expect(dryJson.genuinely_new_count).toBe(1); // carousel _2 is NOT false-flagged!
    expect(dryJson.uncertain_manual_review_count).toBe(2); // bare ts + reference-only legacy file
    expect(driveState.moves).toHaveLength(0);

    // 3. Bounded SHA-256 verification on uncertain files upgrades d-legacy-ref -> confirmed_duplicate!
    const hashRes = await driveDedupPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-dedup", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({ action: "hash_check_uncertain", drive_file_ids: ["d-legacy-ref", "d-ts-only"] }),
      }),
      env,
    } as any);
    const hashJson = (await hashRes.json()) as any;
    expect(hashJson.newly_confirmed).toBe(1);

    // 4. Move confirmed duplicates -> moves d-confirmed (from parent) & d-legacy-ref (from subfolder!), leaves d-ts-only & d-slide2 untouched!
    const moveRes = await driveDedupPost({
      request: new Request("https://example.test/api/admin/ingestion/drive-dedup", {
        method: "POST",
        headers: hdr,
        body: JSON.stringify({
          action: "move_confirmed",
          reference_filenames: referenceList,
          target_folder_name: "already_uploaded",
        }),
      }),
      env,
    } as any);
    const moveJson = (await moveRes.json()) as any;
    expect(moveJson.moved_count).toBe(2);
    expect(driveState.moves).toEqual([
      { fileId: "d-confirmed", addParents: "ALREADY_UP_ID", removeParents: "PARENT_FOLDER_111" },
      { fileId: "d-legacy-ref", addParents: "ALREADY_UP_ID", removeParents: "SUBFOLDER_222" },
    ]);
    // Uncertain bare timestamp and genuinely new slide _2 remain untouched in their folders!
    expect(driveState.files.find((f) => f.id === "d-ts-only")?.parents[0]).toBe("PARENT_FOLDER_111");
    expect(driveState.files.find((f) => f.id === "d-slide2")?.parents[0]).toBe("SUBFOLDER_222");
    // Existing memes table count strictly unchanged!
    const memeCount = (sqlite.prepare("SELECT COUNT(*) AS c FROM memes").get() as { c: number }).c;
    expect(memeCount).toBe(3);
  });
});
