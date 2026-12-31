import { allowBotCacheWrite } from "./cacheBudget";
import type { Env } from "./d1r2";
import { decryptApiKey, encryptApiKey } from "./crypto";
import { getDriveServiceAccountInfo } from "./googleDriveAuth";

/**
 * Persisted KV + D1 pause controller for Drive Bridge, Cron, and AI Curator bots.
 * External cron/script check_only pings hit ANALYTICS_KV first (`0` D1 row reads when paused),
 * while Admin UI Pause / Resume controls update both D1 `bot_schedules` and KV immediately.
 * Emergency env override: set `AUTOMATIONS_PAUSED = "true"` to hard-lock all runners at edge.
 */
export const AUTOMATIONS_GLOBALLY_PAUSED = false;
export const AUTOMATION_PAUSE_KV_KEY = "automation:pause_state_v1";

export interface AutomationPauseState {
  drive_collector_enabled: boolean;
  ai_curator_enabled: boolean;
  master_paused: boolean;
  updated_at: string;
  source: "kv" | "d1" | "env";
}

export function isAutomationsPaused(env?: Partial<Env> | null): boolean {
  if (env?.UNPAUSE_AUTOMATION_FOR_TEST === "true") return false;
  if (env?.AUTOMATIONS_PAUSED === "true") return true;
  if (env?.AUTOMATIONS_PAUSED === "false") return false;
  return AUTOMATIONS_GLOBALLY_PAUSED;
}

export type DuplicateAction = "move_to_skipped" | "leave_in_folder";

export interface DriveIngestionConfigRow {
  id: string;
  folder_id: string | null;
  extra_folder_ids: string | null;
  scan_subfolders: number | null;
  uploaded_folder_name: string;
  skipped_folder_name: string;
  uploaded_folder_id: string | null;
  skipped_folder_id: string | null;
  duplicate_action: DuplicateAction;
  enabled: number;
  cadence_minutes: number;
  ai_auto_review: number;
  ai_fallback_enabled: number;
  encrypted_service_account: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  last_run_at: string | null;
  last_run_status: string | null;
  last_run_summary: string | null;
  updated_at: string;
}

export interface ResolvedDriveConfig {
  folderId: string;
  extraFolderIds: string[];
  scanSubfolders: boolean;
  folderIdSource: "db" | "env" | "none";
  uploadedFolderName: string;
  skippedFolderName: string;
  uploadedFolderId: string | null;
  skippedFolderId: string | null;
  duplicateAction: DuplicateAction;
  enabled: boolean;
  cadenceMinutes: number;
  aiAutoReview: boolean;
  aiFallbackEnabled: boolean;
  decryptedServiceAccount: string | undefined;
  serviceAccountEmail: string | null;
  serviceAccountSource: "custom_db" | "drive_secret" | "firebase_secret" | "none";
  lastRunAt: string | null;
  lastRunStatus: string | null;
  lastRunSummary: Record<string, unknown> | null;
  updatedAt: string | null;
}

const ensuredDriveDbs = new WeakSet<D1Database>();
const ensuredLogDbs = new WeakSet<D1Database>();

export async function ensureDriveAutomationTables(db: D1Database): Promise<void> {
  if (ensuredDriveDbs.has(db)) return;

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS drive_ingestion_config (
        id                        TEXT PRIMARY KEY DEFAULT 'default',
        folder_id                 TEXT,
        extra_folder_ids          TEXT NOT NULL DEFAULT '[]',
        scan_subfolders           INTEGER NOT NULL DEFAULT 1,
        uploaded_folder_name      TEXT NOT NULL DEFAULT '_Uploaded_Memes',
        skipped_folder_name       TEXT NOT NULL DEFAULT '_Duplicates_Skipped',
        uploaded_folder_id        TEXT,
        skipped_folder_id         TEXT,
        duplicate_action          TEXT NOT NULL DEFAULT 'move_to_skipped',
        enabled                   INTEGER NOT NULL DEFAULT 1,
        cadence_minutes           INTEGER NOT NULL DEFAULT 15,
        ai_auto_review            INTEGER NOT NULL DEFAULT 1,
        ai_fallback_enabled       INTEGER NOT NULL DEFAULT 1,
        encrypted_service_account TEXT,
        lease_owner               TEXT,
        lease_expires_at          TEXT,
        last_run_at               TEXT,
        last_run_status           TEXT,
        last_run_summary          TEXT,
        updated_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )
    `),
    db.prepare(`INSERT OR IGNORE INTO drive_ingestion_config (id) VALUES ('default')`),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS drive_file_ledger (
        drive_file_id    TEXT PRIMARY KEY,
        folder_id        TEXT NOT NULL,
        file_name        TEXT NOT NULL,
        shortcode        TEXT,
        md5_checksum     TEXT,
        sha256           TEXT,
        byte_size        INTEGER,
        mime_type        TEXT,
        status           TEXT NOT NULL,
        meme_id          TEXT,
        job_id           TEXT,
        batch_id         TEXT,
        relocated_folder TEXT,
        error_message    TEXT,
        match_confidence TEXT,
        match_reason     TEXT,
        matched_meme_id  TEXT,
        attempts         INTEGER NOT NULL DEFAULT 0,
        created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS admin_notifications (
        id           TEXT PRIMARY KEY,
        created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        read_at      TEXT,
        severity     TEXT NOT NULL DEFAULT 'info',
        category     TEXT NOT NULL,
        title        TEXT NOT NULL,
        message      TEXT NOT NULL,
        batch_id     TEXT,
        details_json TEXT
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS bot_schedules (
        bot_key              TEXT PRIMARY KEY,
        display_name         TEXT NOT NULL,
        runner_platform      TEXT NOT NULL,
        enabled              INTEGER NOT NULL DEFAULT 1,
        cadence_seconds      INTEGER NOT NULL DEFAULT 900,
        threshold_trigger    INTEGER NOT NULL DEFAULT 0,
        status               TEXT NOT NULL DEFAULT 'idle',
        lease_owner          TEXT,
        lease_expires_at     TEXT,
        last_started_at      TEXT,
        last_finished_at     TEXT,
        next_run_at          TEXT,
        last_result          TEXT,
        last_error           TEXT,
        run_count            INTEGER NOT NULL DEFAULT 0,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )
    `),
    db.prepare(`
      INSERT OR IGNORE INTO bot_schedules (bot_key, display_name, runner_platform, enabled, cadence_seconds, threshold_trigger, status)
      VALUES
        ('drive_collector', 'Drive Collector (Apps Script)', 'apps_script', 1, 900, 0, 'idle'),
        ('ai_curator', 'AI Judge Bot (GitHub Actions)', 'github_actions', 1, 1800, 100, 'idle')
    `),
  ]).catch(() => undefined);

  // Additive migration 032 column guards for pre-existing tables
  const ensureColumns = async (table: string, defs: Array<[string, string]>) => {
    const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>().catch(() => ({ results: [] }));
    const existing = new Set((info.results || []).map((col) => col.name));
    if (existing.size === 0) return;
    for (const [name, colDef] of defs) {
      if (!existing.has(name)) {
        await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${colDef}`).run().catch(() => undefined);
      }
    }
  };

  await Promise.all([
    ensureColumns("drive_ingestion_config", [
      ["extra_folder_ids", "TEXT NOT NULL DEFAULT '[]'"],
      ["scan_subfolders", "INTEGER NOT NULL DEFAULT 1"],
    ]),
    ensureColumns("drive_file_ledger", [
      ["match_confidence", "TEXT"],
      ["match_reason", "TEXT"],
      ["matched_meme_id", "TEXT"],
    ]),
  ]);

  ensuredDriveDbs.add(db);
}

/**
 * Extracts a clean Google Drive Folder ID whether the admin pastes a raw ID
 * or a full Google Drive URL such as https://drive.google.com/drive/folders/1AbC...
 */
export function extractDriveFolderId(rawInput: string): string {
  const value = (rawInput || "").trim();
  if (!value) return "";

  const folderPathMatch = value.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderPathMatch?.[1]) return folderPathMatch[1];

  const queryMatch = value.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryMatch?.[1]) return queryMatch[1];

  return value.replace(/[^a-zA-Z0-9_-]/g, "");
}

/**
 * Normalizes a list or newline/comma-separated string of Drive folder IDs / share links
 * into deduplicated clean folder IDs.
 */
export function extractDriveFolderIds(rawInput: string | string[] | null | undefined, excludeId?: string): string[] {
  const tokens = Array.isArray(rawInput)
    ? rawInput
    : String(rawInput || "").split(/[\r\n,;]+/);
  const seen = new Set<string>();
  const exclude = (excludeId || "").trim();
  const out: string[] = [];
  for (const token of tokens) {
    const clean = extractDriveFolderId(String(token || ""));
    if (!clean || clean === exclude || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export interface ParsedMemeFilename {
  lowerBase: string;
  stemNoExt: string;
  kind: "shortcode_ts" | "shortcode_only" | "ts_only" | "other";
  shortcode: string | null;
  slide: string | null;
  timestampKey: string | null;
  shortcodeSlideKey: string | null;
}

/**
 * Parses basename, timestamp, Instagram-style shortcode (including underscores),
 * and carousel slide index so multi-slide posts are never conflated.
 */
export function parseMemeFilename(filename: string): ParsedMemeFilename {
  const trimmed = (filename || "").trim();
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const base = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
  const lowerBase = base.toLowerCase();
  const stemNoExt = lowerBase.replace(/\.[a-z0-9]{2,5}$/i, "");
  const origNoExt = base.replace(/\.[a-z0-9]{2,5}$/i, "");

  // 1. Shortcode + UTC timestamp (+ optional carousel slide suffix _1.._20)
  const scTsMatch = origNoExt.match(/^([a-zA-Z0-9_-]{6,20})_(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_UTC)(?:_(\d{1,3}))?$/i);
  if (scTsMatch) {
    const shortcode = scTsMatch[1];
    const ts = scTsMatch[2].toLowerCase();
    const slide = scTsMatch[3] || null;
    const timestampKey = slide ? `${ts}_${slide}` : ts;
    const shortcodeSlideKey = `${shortcode.toLowerCase()}#${slide || "0"}`;
    return { lowerBase, stemNoExt, kind: "shortcode_ts", shortcode, slide, timestampKey, shortcodeSlideKey };
  }

  // 2. Timestamp-only filename (+ optional slide suffix) without shortcode — inherently ambiguous!
  const tsOnlyMatch = origNoExt.match(/^(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_UTC)(?:_(\d{1,3}))?$/i);
  if (tsOnlyMatch) {
    const ts = tsOnlyMatch[1].toLowerCase();
    const slide = tsOnlyMatch[2] || null;
    return {
      lowerBase,
      stemNoExt,
      kind: "ts_only",
      shortcode: null,
      slide,
      timestampKey: slide ? `${ts}_${slide}` : ts,
      shortcodeSlideKey: null,
    };
  }

  // 3. Compact legacy shortcode + optional carousel slide (e.g. C38rd2GroX1.jpg or C-1AoAgSZdK_2.jpg)
  // Avoid swallowing explicit prefix patterns like meme-abc123_cat or mc_99ab_office
  const isPrefixedToken = /^(?:meme|mc)[_-]/i.test(origNoExt);
  const scOnlyMatch = !isPrefixedToken ? origNoExt.match(/^([a-zA-Z0-9_-]{8,16})(?:_(\d{1,3}))?$/) : null;
  if (
    scOnlyMatch &&
    /[0-9]/.test(scOnlyMatch[1]) &&
    /[a-zA-Z]/.test(scOnlyMatch[1]) &&
    !/_[a-z]{3,}$/.test(scOnlyMatch[1])
  ) {
    const shortcode = scOnlyMatch[1];
    const slide = scOnlyMatch[2] || null;
    return {
      lowerBase,
      stemNoExt,
      kind: "shortcode_only",
      shortcode,
      slide,
      timestampKey: null,
      shortcodeSlideKey: `${shortcode.toLowerCase()}#${slide || "0"}`,
    };
  }

  return {
    lowerBase,
    stemNoExt,
    kind: "other",
    shortcode: null,
    slide: null,
    timestampKey: null,
    shortcodeSlideKey: null,
  };
}

/**
 * Parses an explicit shortcode from a Drive filename while avoiding false positives
 * on common English words like "images", "meme", or "download".
 */
export function extractStructuredShortcode(filename: string): string | null {
  const parsed = parseMemeFilename(filename);
  if (parsed.shortcode) return parsed.shortcode;

  const base = (filename || "").replace(/\.[^.]+$/, "").trim();
  if (!base) return null;

  // 1. Explicit bracketed token: e.g. [ABCD1234]_cat.png or cat_[mc_91k2].jpg
  const bracketMatch = base.match(/\[([a-zA-Z0-9_-]{4,24})\]/);
  if (bracketMatch?.[1]) return bracketMatch[1];

  // 2. Explicit meme prefix: e.g. meme-abc123def or mc_8a7b9c
  const prefixMatch = base.match(/(?:^|[_\-\s])((?:meme|mc)[_-][a-zA-Z0-9]{4,20})(?:$|[_\-\s])/i);
  if (prefixMatch?.[1]) return prefixMatch[1];

  // 3. Standalone alphanumeric ID token containing at least one digit (6-20 chars)
  const tokens = base.split(/[\s._]+/);
  for (const tok of tokens) {
    if (/^[a-zA-Z0-9-]{6,20}$/.test(tok) && /[0-9]/.test(tok) && /[a-zA-Z]/.test(tok)) {
      return tok;
    }
  }

  return null;
}

export async function loadDriveConfig(env: Env): Promise<ResolvedDriveConfig> {
  await ensureDriveAutomationTables(env.DB);
  const row = await env.DB.prepare(
    "SELECT * FROM drive_ingestion_config WHERE id = 'default'"
  ).first<DriveIngestionConfigRow>().catch(() => null);

  const secretSeed = env.ADMIN_API_TOKEN || "meme-capsule-secret-token";
  let decryptedSa: string | undefined;
  if (row?.encrypted_service_account) {
    try {
      const dec = await decryptApiKey(row.encrypted_service_account, secretSeed);
      if (dec.trim()) decryptedSa = dec.trim();
    } catch {
      decryptedSa = undefined;
    }
  }

  const dbFolder = (row?.folder_id || "").trim();
  const envFolder = (env.GOOGLE_DRIVE_FOLDER_ID || "").trim();
  const folderId = dbFolder || envFolder;
  const folderIdSource = dbFolder ? "db" : envFolder ? "env" : "none";

  let extraFolderIds: string[] = [];
  if (row?.extra_folder_ids) {
    try {
      const parsed = JSON.parse(row.extra_folder_ids);
      extraFolderIds = extractDriveFolderIds(Array.isArray(parsed) ? parsed : String(parsed || ""), folderId);
    } catch {
      extraFolderIds = extractDriveFolderIds(row.extra_folder_ids, folderId);
    }
  }

  const saInfo = getDriveServiceAccountInfo(env, decryptedSa);

  let parsedSummary: Record<string, unknown> | null = null;
  if (row?.last_run_summary) {
    try {
      parsedSummary = JSON.parse(row.last_run_summary);
    } catch {
      parsedSummary = null;
    }
  }

  return {
    folderId,
    extraFolderIds,
    scanSubfolders: row?.scan_subfolders === undefined || row?.scan_subfolders === null ? true : Number(row.scan_subfolders) !== 0,
    folderIdSource,
    uploadedFolderName: row?.uploaded_folder_name || "_Uploaded_Memes",
    skippedFolderName: row?.skipped_folder_name || "_Duplicates_Skipped",
    uploadedFolderId: row?.uploaded_folder_id || null,
    skippedFolderId: row?.skipped_folder_id || null,
    duplicateAction: row?.duplicate_action === "leave_in_folder" ? "leave_in_folder" : "move_to_skipped",
    enabled: row ? Number(row.enabled) !== 0 : true,
    cadenceMinutes: Math.max(5, Math.min(1440, Number(row?.cadence_minutes || 15))),
    aiAutoReview: row ? Number(row.ai_auto_review) !== 0 : true,
    aiFallbackEnabled: row ? Number(row.ai_fallback_enabled) !== 0 : true,
    decryptedServiceAccount: decryptedSa,
    serviceAccountEmail: saInfo.email,
    serviceAccountSource: saInfo.source,
    lastRunAt: row?.last_run_at || null,
    lastRunStatus: row?.last_run_status || null,
    lastRunSummary: parsedSummary,
    updatedAt: row?.updated_at || null,
  };
}

export async function saveDriveConfig(
  env: Env,
  patch: {
    folder_id?: string | null;
    extra_folder_ids?: string[] | string | null;
    scan_subfolders?: boolean;
    uploaded_folder_name?: string;
    skipped_folder_name?: string;
    duplicate_action?: DuplicateAction;
    enabled?: boolean;
    cadence_minutes?: number;
    ai_auto_review?: boolean;
    ai_fallback_enabled?: boolean;
    service_account_json?: string | null;
    clear_service_account?: boolean;
  }
): Promise<ResolvedDriveConfig> {
  await ensureDriveAutomationTables(env.DB);
  const current = await env.DB.prepare(
    "SELECT * FROM drive_ingestion_config WHERE id = 'default'"
  ).first<DriveIngestionConfigRow>();

  const nextFolderId =
    patch.folder_id !== undefined
      ? extractDriveFolderId(patch.folder_id || "") || null
      : current?.folder_id || null;

  let currentExtra: string[] = [];
  if (current?.extra_folder_ids) {
    try {
      const parsed = JSON.parse(current.extra_folder_ids);
      currentExtra = extractDriveFolderIds(Array.isArray(parsed) ? parsed : String(parsed || ""), nextFolderId || "");
    } catch {
      currentExtra = extractDriveFolderIds(current.extra_folder_ids, nextFolderId || "");
    }
  }
  const nextExtraFolderIds =
    patch.extra_folder_ids !== undefined
      ? extractDriveFolderIds(patch.extra_folder_ids || [], nextFolderId || "")
      : currentExtra;
  const nextScanSubfolders =
    patch.scan_subfolders !== undefined
      ? (patch.scan_subfolders ? 1 : 0)
      : (current?.scan_subfolders ?? 1);

  const folderChanged = nextFolderId !== (current?.folder_id || null);
  const nextUploadedName = (patch.uploaded_folder_name || current?.uploaded_folder_name || "_Uploaded_Memes").trim().slice(0, 80) || "_Uploaded_Memes";
  const nextSkippedName = (patch.skipped_folder_name || current?.skipped_folder_name || "_Duplicates_Skipped").trim().slice(0, 80) || "_Duplicates_Skipped";
  const nextDupAction: DuplicateAction = patch.duplicate_action
    ? (patch.duplicate_action === "leave_in_folder" ? "leave_in_folder" : "move_to_skipped")
    : (current?.duplicate_action === "leave_in_folder" ? "leave_in_folder" : "move_to_skipped");
  const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : (current?.enabled ?? 1);
  const nextCadence = patch.cadence_minutes !== undefined
    ? Math.max(5, Math.min(1440, Math.round(Number(patch.cadence_minutes) || 15)))
    : (current?.cadence_minutes ?? 15);
  const nextAiAuto = patch.ai_auto_review !== undefined ? (patch.ai_auto_review ? 1 : 0) : (current?.ai_auto_review ?? 1);
  const nextAiFallback = patch.ai_fallback_enabled !== undefined ? (patch.ai_fallback_enabled ? 1 : 0) : (current?.ai_fallback_enabled ?? 1);

  let nextEncryptedSa = current?.encrypted_service_account || null;
  if (patch.clear_service_account) {
    nextEncryptedSa = null;
  } else if (patch.service_account_json && patch.service_account_json.trim()) {
    const raw = patch.service_account_json.trim();
    const parsed = JSON.parse(raw) as { client_email?: string; private_key?: string };
    if (!parsed.client_email || !parsed.private_key) {
      throw new Error("Service account JSON must contain client_email and private_key.");
    }
    const secretSeed = env.ADMIN_API_TOKEN || "meme-capsule-secret-token";
    nextEncryptedSa = await encryptApiKey(raw, secretSeed);
  }

  const now = new Date().toISOString();
  await env.DB.prepare(`
    UPDATE drive_ingestion_config
    SET folder_id = ?,
        extra_folder_ids = ?,
        scan_subfolders = ?,
        uploaded_folder_name = ?,
        skipped_folder_name = ?,
        uploaded_folder_id = ?,
        skipped_folder_id = ?,
        duplicate_action = ?,
        enabled = ?,
        cadence_minutes = ?,
        ai_auto_review = ?,
        ai_fallback_enabled = ?,
        encrypted_service_account = ?,
        updated_at = ?
    WHERE id = 'default'
  `).bind(
    nextFolderId,
    JSON.stringify(nextExtraFolderIds),
    nextScanSubfolders,
    nextUploadedName,
    nextSkippedName,
    folderChanged ? null : current?.uploaded_folder_id || null,
    folderChanged ? null : current?.skipped_folder_id || null,
    nextDupAction,
    nextEnabled,
    nextCadence,
    nextAiAuto,
    nextAiFallback,
    nextEncryptedSa,
    now
  ).run();

  return loadDriveConfig(env);
}

export async function createAdminNotification(
  env: Env,
  input: {
    severity: "success" | "info" | "warning" | "error" | "fatal";
    category: string;
    title: string;
    message: string;
    batchId?: string | null;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    await ensureDriveAutomationTables(env.DB);
    const id = `notif-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    await env.DB.prepare(`
      INSERT INTO admin_notifications (
        id, created_at, severity, category, title, message, batch_id, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      now,
      input.severity,
      input.category.slice(0, 64),
      input.title.slice(0, 140),
      input.message.slice(0, 500),
      input.batchId || null,
      input.details ? JSON.stringify(input.details).slice(0, 2000) : null
    ).run();

    // Keep table compact on Free Tier (prune read/oldest entries > 200 probabilistically so inserts stay 1-write fast)
    if (Math.random() < 0.05) {
      await env.DB.prepare(`
        DELETE FROM admin_notifications
        WHERE id NOT IN (SELECT id FROM admin_notifications ORDER BY created_at DESC LIMIT 200)
      `).run().catch(() => undefined);
    }
  } catch {
    // Notifications must never crash pipeline execution
  }
}

export async function writePipelineLog(
  env: Env,
  input: {
    workflow?: string;
    severity?: "info" | "warning" | "error" | "fatal";
    actor: string;
    message: string;
    batchId?: string | null;
    itemId?: string | null;
    provider?: string | null;
    model?: string | null;
    statusCode?: number | null;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    if (!ensuredLogDbs.has(env.DB)) {
      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS system_event_logs (
          id           TEXT PRIMARY KEY,
          created_at   TEXT NOT NULL DEFAULT (datetime('now')),
          workflow     TEXT NOT NULL,
          severity     TEXT NOT NULL,
          actor        TEXT NOT NULL,
          batch_id     TEXT,
          item_id      TEXT,
          provider     TEXT,
          model        TEXT,
          status_code  INTEGER,
          message      TEXT NOT NULL,
          details_json TEXT
        )
      `).run().catch(() => undefined);
      ensuredLogDbs.add(env.DB);
    }

    await env.DB.prepare(`
      INSERT INTO system_event_logs (
        id, created_at, workflow, severity, actor, batch_id, item_id, provider, model, status_code, message, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      `log-${crypto.randomUUID()}`,
      new Date().toISOString(),
      input.workflow || "gdrive_ingestion",
      input.severity || "info",
      input.actor,
      input.batchId || null,
      input.itemId || null,
      input.provider || null,
      input.model || null,
      input.statusCode ?? null,
      input.message.slice(0, 500),
      input.details ? JSON.stringify(input.details).slice(0, 2000) : null
    ).run();
  } catch {
    // Non-fatal
  }
}

export interface BotScheduleRow {
  bot_key: string;
  display_name: string;
  runner_platform: string;
  enabled: number;
  cadence_seconds: number;
  threshold_trigger: number;
  status: "idle" | "running" | "paused" | "error";
  lease_owner: string | null;
  lease_expires_at: string | null;
  last_started_at: string | null;
  last_finished_at: string | null;
  next_run_at: string | null;
  last_result: string | null;
  last_error: string | null;
  run_count: number;
  consecutive_failures: number;
  updated_at: string;
}

export function computeNextRunAtIso(
  runnerPlatform: string,
  cadenceSeconds: number,
  referenceNowMs: number = Date.now()
): string {
  const safeCadence = Math.max(60, Math.min(86400, Math.round(cadenceSeconds || 900)));
  if (runnerPlatform === "github_actions" && safeCadence <= 3600 && 3600 % safeCadence === 0) {
    const stepMs = safeCadence * 1000;
    const nextSlot = Math.floor(referenceNowMs / stepMs) * stepMs + stepMs;
    return new Date(nextSlot).toISOString();
  }
  return new Date(referenceNowMs + safeCadence * 1000).toISOString();
}

export async function readAutomationPauseState(env: Partial<Env>): Promise<AutomationPauseState> {
  const nowIso = new Date().toISOString();
  if (!env.DB) {
    return {
      drive_collector_enabled: false,
      ai_curator_enabled: false,
      master_paused: true,
      updated_at: nowIso,
      source: "env",
    };
  }
  await ensureDriveAutomationTables(env.DB);
  const res = await env.DB.prepare("SELECT bot_key, enabled FROM bot_schedules")
    .all<{ bot_key: string; enabled: number }>()
    .catch(() => ({ results: [] as Array<{ bot_key: string; enabled: number }> }));

  let driveEnabled = false;
  let aiEnabled = false;
  for (const r of res.results || []) {
    if (r.bot_key === "drive_collector") driveEnabled = Number(r.enabled) !== 0;
    if (r.bot_key === "ai_curator") aiEnabled = Number(r.enabled) !== 0;
  }

  return {
    drive_collector_enabled: driveEnabled,
    ai_curator_enabled: aiEnabled,
    master_paused: !driveEnabled && !aiEnabled,
    updated_at: nowIso,
    source: res.results?.some(r => r.bot_key === "drive_collector") &&
      res.results.some(r => r.bot_key === "ai_curator") ? "d1" : "env",
  };
}

function sameFlags(a: Partial<AutomationPauseState> | null, b: AutomationPauseState) {
  return a?.drive_collector_enabled === b.drive_collector_enabled && a.ai_curator_enabled === b.ai_curator_enabled;
}

export async function syncAutomationPauseCache(env: Partial<Env>, previous?: AutomationPauseState) {
  const state = await readAutomationPauseState(env);
  const kv = env.ANALYTICS_KV;
  if (!kv || !env.DB || state.source !== "d1") return state;

  // Compare committed flags, not timestamps. Never suppress a rapid reversal
  // because an eventually consistent KV read still shows the older value.
  if (previous?.source === "d1" && sameFlags(previous, state)) {
    const cached = await kv.get<AutomationPauseState>(AUTOMATION_PAUSE_KV_KEY, "json").catch(() => null);
    if (sameFlags(cached, state)) return state;
  }
  try {
    if (await allowBotCacheWrite(env.DB)) {
      await kv.put(AUTOMATION_PAUSE_KV_KEY, JSON.stringify(state), { expirationTtl: 3600 });
      return state;
    }
  } catch {
    console.warn("bot_cache_publish_failed");
  }
  // A failed or over-budget toggle must not strand an older pause key.
  if (previous) await kv.delete(AUTOMATION_PAUSE_KV_KEY).catch(() => undefined);
  return state;
}

export async function getAutomationPauseState(env: Partial<Env>): Promise<AutomationPauseState> {
  const nowIso = new Date().toISOString();
  if (env?.UNPAUSE_AUTOMATION_FOR_TEST === "true") {
    return {
      drive_collector_enabled: true,
      ai_curator_enabled: true,
      master_paused: false,
      updated_at: nowIso,
      source: "env",
    };
  }
  if (isAutomationsPaused(env)) {
    return {
      drive_collector_enabled: false,
      ai_curator_enabled: false,
      master_paused: true,
      updated_at: nowIso,
      source: "env",
    };
  }

  if (env?.ANALYTICS_KV) {
    try {
      const cached = (await env.ANALYTICS_KV.get(AUTOMATION_PAUSE_KV_KEY, "json")) as Partial<AutomationPauseState> | null;
      if (
        cached &&
        typeof cached.drive_collector_enabled === "boolean" &&
        typeof cached.ai_curator_enabled === "boolean"
      ) {
        return {
          drive_collector_enabled: cached.drive_collector_enabled,
          ai_curator_enabled: cached.ai_curator_enabled,
          master_paused: !cached.drive_collector_enabled && !cached.ai_curator_enabled,
          updated_at: cached.updated_at || nowIso,
          source: "kv",
        };
      }
    } catch {
      // Avoid writing on every ping during a KV read outage.
      return readAutomationPauseState(env);
    }
  }

  return syncAutomationPauseCache(env);
}

/**
 * Strictly non-overlapping lease acquisition per bot.
 * If another job currently holds an active non-expired lease (or bot is paused), refuses immediately (`acquired: false`).
 */
export async function tryAcquireBotLease(
  db: D1Database,
  botKey: "drive_collector" | "ai_curator" | string,
  owner: string,
  ttlSeconds: number = 120,
  force: boolean = false,
  allowWhenPaused: boolean = false
): Promise<{ acquired: boolean; paused?: boolean; activeOwner?: string | null; leaseExpiresAt?: string | null }> {
  await ensureDriveAutomationTables(db);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresIso = new Date(now + Math.max(15, ttlSeconds) * 1000).toISOString();

  const res = await db
    .prepare(
      `UPDATE bot_schedules
       SET status = 'running',
           lease_owner = ?,
           lease_expires_at = ?,
           last_started_at = ?,
           updated_at = ?
       WHERE bot_key = ?
         AND (? = 1 OR enabled = 1)
         AND (? = 1 OR lease_owner IS NULL OR lease_expires_at IS NULL OR lease_expires_at < ?)`
    )
    .bind(owner, expiresIso, nowIso, nowIso, botKey, force || allowWhenPaused ? 1 : 0, force ? 1 : 0, nowIso)
    .run();

  if (Number(res.meta?.changes || 0) === 1) {
    return { acquired: true };
  }

  const current = await db
    .prepare("SELECT enabled, lease_owner, lease_expires_at FROM bot_schedules WHERE bot_key = ?")
    .bind(botKey)
    .first<{ enabled: number; lease_owner: string | null; lease_expires_at: string | null }>()
    .catch(() => null);

  return {
    acquired: false,
    paused: current ? Number(current.enabled) === 0 : false,
    activeOwner: current?.lease_owner ?? null,
    leaseExpiresAt: current?.lease_expires_at ?? null,
  };
}

export async function releaseBotLease(
  db: D1Database,
  botKey: "drive_collector" | "ai_curator" | string,
  owner: string | null,
  outcome: {
    status: "idle" | "error" | "paused";
    resultText?: string | null;
    errorText?: string | null;
    cadenceSecondsOverride?: number;
    incrementRunCount?: boolean;
  }
): Promise<void> {
  await ensureDriveAutomationTables(db);
  const row = await db
    .prepare("SELECT cadence_seconds, enabled, runner_platform FROM bot_schedules WHERE bot_key = ?")
    .bind(botKey)
    .first<{ cadence_seconds: number; enabled: number; runner_platform: string }>()
    .catch(() => null);

  const cadence = Math.max(60, Math.min(86400, outcome.cadenceSecondsOverride ?? Number(row?.cadence_seconds || 900)));
  const runnerPlatform = row?.runner_platform || (botKey === "ai_curator" ? "github_actions" : "apps_script");
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const enabled = row ? Number(row.enabled) !== 0 : true;
  const effectiveStatus = !enabled ? "paused" : outcome.status;
  const nextRunIso = enabled ? computeNextRunAtIso(runnerPlatform, cadence, now) : null;
  const isFailure = outcome.status === "error";
  const ownerClause = owner ? "AND (lease_owner = ? OR lease_owner IS NULL)" : "";
  const bindings: unknown[] = [
    effectiveStatus,
    nowIso,
    nextRunIso,
    outcome.resultText ? outcome.resultText.slice(0, 300) : null,
    outcome.errorText ? outcome.errorText.slice(0, 300) : null,
    outcome.incrementRunCount === false ? 0 : 1,
    isFailure ? 1 : 0,
    isFailure ? 1 : 0,
    nowIso,
    botKey,
  ];
  if (owner) bindings.push(owner);

  await db
    .prepare(
      `UPDATE bot_schedules
       SET status = ?,
           lease_owner = NULL,
           lease_expires_at = NULL,
           last_finished_at = ?,
           next_run_at = ?,
           last_result = COALESCE(?, last_result),
           last_error = ?,
           run_count = run_count + ?,
           consecutive_failures = CASE WHEN ? = 1 THEN consecutive_failures + 1 WHEN ? = 0 THEN 0 ELSE consecutive_failures END,
           updated_at = ?
       WHERE bot_key = ? ${ownerClause}`
    )
    .bind(...bindings)
    .run()
    .catch(() => undefined);
}

export async function configureBotSchedule(
  db: D1Database,
  botKey: string,
  patch: {
    enabled?: boolean;
    cadence_seconds?: number;
    threshold_trigger?: number;
    runner_platform?: string;
    reset_next_run?: boolean;
  }
): Promise<BotScheduleRow | null> {
  await ensureDriveAutomationTables(db);
  const current = await db
    .prepare("SELECT * FROM bot_schedules WHERE bot_key = ?")
    .bind(botKey)
    .first<BotScheduleRow>()
    .catch(() => null);
  if (!current) return null;

  const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : current.enabled;
  const nextCadence =
    patch.cadence_seconds !== undefined
      ? Math.max(60, Math.min(86400, Math.round(Number(patch.cadence_seconds))))
      : current.cadence_seconds;
  const nextThreshold =
    patch.threshold_trigger !== undefined
      ? Math.max(0, Math.min(5000, Math.round(Number(patch.threshold_trigger))))
      : current.threshold_trigger;
  const nextPlatform = patch.runner_platform || current.runner_platform;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const nextRunIso =
    nextEnabled === 0
      ? null
      : patch.reset_next_run || !current.next_run_at
      ? computeNextRunAtIso(nextPlatform, nextCadence, now)
      : current.next_run_at;
  const nextStatus = nextEnabled === 0 ? "paused" : current.status === "paused" ? "idle" : current.status;
  const clearLeaseSql = nextEnabled === 0 ? ", lease_owner = NULL, lease_expires_at = NULL" : "";

  await db
    .prepare(
      `UPDATE bot_schedules
       SET enabled = ?, cadence_seconds = ?, threshold_trigger = ?, runner_platform = ?,
           status = ?, next_run_at = ?, updated_at = ? ${clearLeaseSql}
       WHERE bot_key = ?`
    )
    .bind(nextEnabled, nextCadence, nextThreshold, nextPlatform, nextStatus, nextRunIso, nowIso, botKey)
    .run();

  if (botKey === "drive_collector" && patch.enabled !== undefined) {
    await db
      .prepare("UPDATE drive_ingestion_config SET enabled = ?, updated_at = ? WHERE id = 'default'")
      .bind(nextEnabled, nowIso)
      .run()
      .catch(() => undefined);
  }

  return db.prepare("SELECT * FROM bot_schedules WHERE bot_key = ?").bind(botKey).first<BotScheduleRow>();
}

export async function setAllBotsEnabled(db: D1Database, enabled: boolean): Promise<BotScheduleRow[]> {
  await ensureDriveAutomationTables(db);
  const rows = await db
    .prepare("SELECT bot_key, cadence_seconds, runner_platform FROM bot_schedules ORDER BY bot_key ASC")
    .all<{ bot_key: string; cadence_seconds: number; runner_platform: string }>()
    .catch(() => ({ results: [] as Array<{ bot_key: string; cadence_seconds: number; runner_platform: string }> }));

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const enabledInt = enabled ? 1 : 0;

  const stmts: D1PreparedStatement[] = [];
  for (const r of rows.results || []) {
    const nextRun = enabled
      ? computeNextRunAtIso(r.runner_platform, Number(r.cadence_seconds || 900), now)
      : null;
    stmts.push(
      db
        .prepare(
          `UPDATE bot_schedules
           SET enabled = ?,
               status = ?,
               next_run_at = ?,
               lease_owner = NULL,
               lease_expires_at = NULL,
               updated_at = ?
           WHERE bot_key = ?`
        )
        .bind(enabledInt, enabled ? "idle" : "paused", nextRun, nowIso, r.bot_key)
    );
  }
  stmts.push(
    db
      .prepare("UPDATE drive_ingestion_config SET enabled = ?, updated_at = ? WHERE id = 'default'")
      .bind(enabledInt, nowIso)
  );
  if (stmts.length > 0) {
    await db.batch(stmts).catch(() => undefined);
  }
  return getBotSchedulesStatus(db);
}

export async function getBotSchedulesStatus(db: D1Database): Promise<BotScheduleRow[]> {
  await ensureDriveAutomationTables(db);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  // Cleanly expire orphaned leases so UI doesn't display permanent "running" after crash
  await db
    .prepare(
      `UPDATE bot_schedules
       SET status = CASE WHEN enabled = 0 THEN 'paused' ELSE 'idle' END,
           lease_owner = NULL,
           lease_expires_at = NULL,
           updated_at = ?
       WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?`
    )
    .bind(nowIso, nowIso)
    .run()
    .catch(() => undefined);

  const res = await db
    .prepare("SELECT * FROM bot_schedules ORDER BY bot_key ASC")
    .all<BotScheduleRow>()
    .catch(() => ({ results: [] as BotScheduleRow[] }));

  const rows = res.results || [];
  // Ensure active schedules always have an accurate future next_run_at
  for (const b of rows) {
    if (Number(b.enabled) === 1 && !b.next_run_at) {
      const nextIso = computeNextRunAtIso(b.runner_platform, Number(b.cadence_seconds || 900), nowMs);
      b.next_run_at = nextIso;
      await db
        .prepare("UPDATE bot_schedules SET next_run_at = ?, updated_at = ? WHERE bot_key = ?")
        .bind(nextIso, nowIso, b.bot_key)
        .run()
        .catch(() => undefined);
    }
  }

  return rows;
}
