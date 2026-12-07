import type { Env } from "./d1r2";
import { decryptApiKey, encryptApiKey } from "./crypto";
import { getDriveServiceAccountInfo } from "./googleDriveAuth";

export type DuplicateAction = "move_to_skipped" | "leave_in_folder";

export interface DriveIngestionConfigRow {
  id: string;
  folder_id: string | null;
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

export async function ensureDriveAutomationTables(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS drive_ingestion_config (
        id                        TEXT PRIMARY KEY DEFAULT 'default',
        folder_id                 TEXT,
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
  ]).catch(() => undefined);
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
 * Parses an explicit shortcode from a Drive filename while avoiding false positives
 * on common English words like "images", "meme", or "download".
 */
export function extractStructuredShortcode(filename: string): string | null {
  const base = (filename || "").replace(/\.[^.]+$/, "").trim();
  if (!base) return null;

  // 1. Explicit bracketed token: e.g. [ABCD1234]_cat.png or cat_[mc_91k2].jpg
  const bracketMatch = base.match(/\[([a-zA-Z0-9_-]{4,24})\]/);
  if (bracketMatch?.[1]) return bracketMatch[1];

  // 2. Explicit meme prefix: e.g. meme-abc123def or mc_8a7b9c
  const prefixMatch = base.match(/(?:^|[_\-\s])((?:meme|mc)[_-][a-zA-Z0-9]{4,20})(?:$|[_\-\s])/i);
  if (prefixMatch?.[1]) return prefixMatch[1];

  // 3. Standalone alphanumeric ID token containing at least one digit (4-20 chars)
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

    // Keep table compact on Free Tier (prune read/oldest entries > 200)
    await env.DB.prepare(`
      DELETE FROM admin_notifications
      WHERE id NOT IN (SELECT id FROM admin_notifications ORDER BY created_at DESC LIMIT 200)
    `).run().catch(() => undefined);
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
