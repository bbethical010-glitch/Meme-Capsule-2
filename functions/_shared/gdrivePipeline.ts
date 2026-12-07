import type { Env } from "./d1r2";
import { getGoogleDriveAuth } from "./googleDriveAuth";
import { boundError, hasIngestionSchema, refreshBatchStatus, sanitizeFileName } from "./ingestion";
import { computeSha256, detectMediaMime, intakeMeme, isExtensionSupported } from "./intake";
import { runBatchAiReviewPulse } from "./aiVisionEvaluator";
import {
  createAdminNotification,
  ensureDriveAutomationTables,
  extractStructuredShortcode,
  loadDriveConfig,
  writePipelineLog,
  type ResolvedDriveConfig,
} from "./driveConfig";

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  md5Checksum?: string;
  createdTime?: string;
}

export interface DrivePulseStepLog {
  timestamp: string;
  bot: string;
  severity: "info" | "warning" | "error";
  message: string;
}

export interface DrivePulseResult {
  success: boolean;
  status: "completed" | "unconfigured" | "disabled" | "busy" | "auth_error" | "drive_error";
  batch_id: string | null;
  discovered_in_folder: number;
  ingested_count: number;
  relocated_count: number;
  skipped_duplicates: number;
  rejected_count: number;
  error_count: number;
  ai_reviewed_succeeded: number;
  ai_retry_scheduled: number;
  ai_failed: number;
  remaining_in_folder: number;
  remaining_drafts_for_ai: number;
  has_more: boolean;
  message: string;
  logs: DrivePulseStepLog[];
}

const MIME_BY_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/bmp": ".bmp",
  "image/heic": ".heic",
};

const LEASE_TTL_MS = 90_000;

async function ensureSubfolder(
  rootFolderId: string,
  subfolderName: string,
  cachedId: string | null,
  accessToken: string,
  cacheColumn: "uploaded_folder_id" | "skipped_folder_id",
  env: Env
): Promise<string | null> {
  if (cachedId) {
    const checkRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cachedId)}?fields=id,name,trashed&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    ).catch(() => null);
    if (checkRes?.ok) {
      const meta = (await checkRes.json().catch(() => ({}))) as { id?: string; trashed?: boolean };
      if (meta.id && !meta.trashed) return meta.id;
    }
  }

  const query = encodeURIComponent(
    `'${rootFolderId}' in parents and name = '${subfolderName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (listRes.ok) {
    const data = (await listRes.json().catch(() => ({}))) as { files?: Array<{ id: string }> };
    if (data.files && data.files.length > 0) {
      const foundId = data.files[0].id;
      await env.DB.prepare(
        `UPDATE drive_ingestion_config SET ${cacheColumn} = ?, updated_at = ? WHERE id = 'default'`
      ).bind(foundId, new Date().toISOString()).run().catch(() => undefined);
      return foundId;
    }
  }

  const createRes = await fetch("https://www.googleapis.com/drive/v3/files?supportsAllDrives=true", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: subfolderName,
      mimeType: "application/vnd.google-apps.folder",
      parents: [rootFolderId],
    }),
  });
  if (createRes.ok) {
    const created = (await createRes.json().catch(() => ({}))) as { id?: string };
    if (created.id) {
      await env.DB.prepare(
        `UPDATE drive_ingestion_config SET ${cacheColumn} = ?, updated_at = ? WHERE id = 'default'`
      ).bind(created.id, new Date().toISOString()).run().catch(() => undefined);
      return created.id;
    }
  }

  return null;
}

async function moveDriveFile(
  fileId: string,
  fromFolderId: string,
  toFolderId: string,
  accessToken: string
): Promise<boolean> {
  try {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?addParents=${encodeURIComponent(toFolderId)}&removeParents=${encodeURIComponent(fromFolderId)}&supportsAllDrives=true`;
    const res = await fetch(url, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function testDriveFolderConnection(
  env: Env,
  folderIdOverride?: string,
  serviceAccountOverride?: string
): Promise<{
  ok: boolean;
  folder_id: string;
  folder_name?: string;
  service_account_email: string | null;
  pending_images: number;
  sample_files: string[];
  uploaded_subfolder_exists: boolean;
  error?: string;
}> {
  const cfg = await loadDriveConfig(env);
  const targetFolderId = (folderIdOverride || cfg.folderId || "").trim();
  const saRaw = serviceAccountOverride || cfg.decryptedServiceAccount;

  if (!targetFolderId) {
    return {
      ok: false,
      folder_id: "",
      service_account_email: cfg.serviceAccountEmail,
      pending_images: 0,
      sample_files: [],
      uploaded_subfolder_exists: false,
      error: "No Google Drive Folder ID is set.",
    };
  }

  let accessToken = "";
  let email = cfg.serviceAccountEmail;
  try {
    const auth = await getGoogleDriveAuth(env, saRaw);
    accessToken = auth.accessToken;
    email = auth.email;
  } catch (err) {
    return {
      ok: false,
      folder_id: targetFolderId,
      service_account_email: email,
      pending_images: 0,
      sample_files: [],
      uploaded_subfolder_exists: false,
      error: boundError(err, "Google Drive authentication failed."),
    };
  }

  const folderRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(targetFolderId)}?fields=id,name,capabilities(canAddChildren,canListChildren)&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!folderRes.ok) {
    const txt = await folderRes.text().catch(() => "");
    return {
      ok: false,
      folder_id: targetFolderId,
      service_account_email: email,
      pending_images: 0,
      sample_files: [],
      uploaded_subfolder_exists: false,
      error: `Cannot access folder (${folderRes.status}). Make sure the folder is shared with "${email}" as Editor. ${txt.slice(0, 180)}`,
    };
  }
  const folderMeta = (await folderRes.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    capabilities?: { canAddChildren?: boolean };
  };

  const listQuery = encodeURIComponent(
    `'${targetFolderId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`
  );
  const subQuery = encodeURIComponent(
    `'${targetFolderId}' in parents and name = '${cfg.uploadedFolderName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );

  const [filesRes, subRes] = await Promise.all([
    fetch(
      `https://www.googleapis.com/drive/v3/files?q=${listQuery}&pageSize=50&fields=files(id,name,mimeType)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    ),
    fetch(
      `https://www.googleapis.com/drive/v3/files?q=${subQuery}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    ),
  ]);

  const filesData = (await filesRes.json().catch(() => ({}))) as { files?: DriveFileSummary[] };
  const subData = (await subRes.json().catch(() => ({}))) as { files?: Array<{ id: string }> };
  const pendingImages = (filesData.files || []).filter((f) => f.mimeType?.startsWith("image/"));

  if (folderMeta.capabilities?.canAddChildren === false) {
    return {
      ok: false,
      folder_id: targetFolderId,
      folder_name: folderMeta.name,
      service_account_email: email,
      pending_images: pendingImages.length,
      sample_files: pendingImages.slice(0, 5).map((f) => f.name),
      uploaded_subfolder_exists: Boolean(subData.files?.length),
      error: `Service account "${email}" only has Viewer access. Please grant Editor access so Bot 4 can move files into _Uploaded_Memes.`,
    };
  }

  return {
    ok: true,
    folder_id: targetFolderId,
    folder_name: folderMeta.name,
    service_account_email: email,
    pending_images: pendingImages.length,
    sample_files: pendingImages.slice(0, 5).map((f) => f.name),
    uploaded_subfolder_exists: Boolean(subData.files?.length),
  };
}

/**
 * Multi-Bot Autonomous Pipeline Orchestrator (Cloudflare Free-Tier Bounded Micro-Pulses):
 * Bot 1 (driveWatcherBot) -> Bot 2 (dedupSecurityBot) -> Bot 3 (storageBatchPackerBot)
 * -> Bot 4 (driveRelocatorBot) -> Bot 5 (autoAiReviewerBot) -> Bot 6 (watchdogNotifierBot)
 */
export async function runAutonomousDrivePulse(
  env: Env,
  options: {
    trigger?: "cron" | "manual_admin" | "auto_runner";
    mode?: "full" | "ingest_only" | "ai_only";
    maxFiles?: number;
    maxAi?: number;
    force?: boolean;
  } = {}
): Promise<DrivePulseResult> {
  const logs: DrivePulseStepLog[] = [];
  const stepLog = (bot: string, message: string, severity: "info" | "warning" | "error" = "info") => {
    logs.push({ timestamp: new Date().toISOString(), bot, severity, message });
  };

  const trigger = options.trigger || "manual_admin";
  const mode = options.mode || "full";
  const maxFiles = Math.max(1, Math.min(8, options.maxFiles ?? 4));
  const maxAi = Math.max(1, Math.min(5, options.maxAi ?? 2));

  if (!(await hasIngestionSchema(env.DB))) {
    stepLog("watchdogNotifierBot", "Durable ingestion schema (migration 025) is not applied.", "error");
    return {
      success: false,
      status: "unconfigured",
      batch_id: null,
      discovered_in_folder: 0,
      ingested_count: 0,
      relocated_count: 0,
      skipped_duplicates: 0,
      rejected_count: 0,
      error_count: 1,
      ai_reviewed_succeeded: 0,
      ai_retry_scheduled: 0,
      ai_failed: 0,
      remaining_in_folder: 0,
      remaining_drafts_for_ai: 0,
      has_more: false,
      message: "Migration 025 is required before running autonomous Drive ingestion.",
      logs,
    };
  }

  await ensureDriveAutomationTables(env.DB);
  const config: ResolvedDriveConfig = await loadDriveConfig(env);

  if (trigger === "cron" && !config.enabled) {
    stepLog("watchdogNotifierBot", "Scheduled Drive automation is currently paused in Admin settings.");
    return {
      success: true,
      status: "disabled",
      batch_id: null,
      discovered_in_folder: 0,
      ingested_count: 0,
      relocated_count: 0,
      skipped_duplicates: 0,
      rejected_count: 0,
      error_count: 0,
      ai_reviewed_succeeded: 0,
      ai_retry_scheduled: 0,
      ai_failed: 0,
      remaining_in_folder: 0,
      remaining_drafts_for_ai: 0,
      has_more: false,
      message: "Autonomous Drive automation is paused.",
      logs,
    };
  }

  // Acquire exclusive distributed lease (Watchdog anti-overlap lock)
  const leaseOwner = `pulse-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();
  const leaseExpires = new Date(Date.now() + LEASE_TTL_MS).toISOString();
  const lockRes = await env.DB.prepare(`
    UPDATE drive_ingestion_config
    SET lease_owner = ?, lease_expires_at = ?, updated_at = ?
    WHERE id = 'default'
      AND (lease_owner IS NULL OR lease_expires_at IS NULL OR lease_expires_at < ? OR ? = 1)
  `).bind(leaseOwner, leaseExpires, nowIso, nowIso, options.force ? 1 : 0).run();

  if (Number(lockRes.meta?.changes || 0) === 0) {
    stepLog("watchdogNotifierBot", "Another Drive automation pulse is already active.", "warning");
    return {
      success: true,
      status: "busy",
      batch_id: null,
      discovered_in_folder: 0,
      ingested_count: 0,
      relocated_count: 0,
      skipped_duplicates: 0,
      rejected_count: 0,
      error_count: 0,
      ai_reviewed_succeeded: 0,
      ai_retry_scheduled: 0,
      ai_failed: 0,
      remaining_in_folder: 0,
      remaining_drafts_for_ai: 0,
      has_more: false,
      message: "Another automation pulse is already running.",
      logs,
    };
  }

  let batchId: string | null = null;
  let discoveredCount = 0;
  let ingestedCount = 0;
  let relocatedCount = 0;
  let skippedDuplicates = 0;
  let rejectedCount = 0;
  let errorCount = 0;
  let remainingInFolder = 0;
  let aiSucceeded = 0;
  let aiRetryScheduled = 0;
  let aiFailed = 0;
  let remainingDraftsForAi = 0;
  let finalStatus: DrivePulseResult["status"] = "completed";
  let finalMessage = "Pulse complete.";

  try {
    // ---------------------------------------------------------------
    // PART A: Drive Discovery, Deduplication, Storage & Relocation
    // ---------------------------------------------------------------
    if (mode !== "ai_only") {
      if (!config.folderId) {
        finalStatus = "unconfigured";
        finalMessage = "Google Drive Folder ID is not set yet. Paste it in Admin -> Add Memes -> Google Drive Automation.";
        stepLog("driveWatcherBot", finalMessage, "warning");
      } else {
        let accessToken = "";
        try {
          const auth = await getGoogleDriveAuth(env, config.decryptedServiceAccount);
          accessToken = auth.accessToken;
          stepLog("driveWatcherBot", `Connected to Google Drive as ${auth.email}.`);
        } catch (authErr) {
          finalStatus = "auth_error";
          finalMessage = boundError(authErr, "Google Drive Service Account authentication failed.");
          stepLog("driveWatcherBot", finalMessage, "error");
          await writePipelineLog(env, {
            severity: "fatal",
            actor: "driveWatcherBot",
            message: finalMessage,
          });
          await createAdminNotification(env, {
            severity: "fatal",
            category: "drive_auth",
            title: "Google Drive Connection Failed",
            message: finalMessage,
          });
          return {
            success: false,
            status: "auth_error",
            batch_id: null,
            discovered_in_folder: 0,
            ingested_count: 0,
            relocated_count: 0,
            skipped_duplicates: 0,
            rejected_count: 0,
            error_count: 1,
            ai_reviewed_succeeded: 0,
            ai_retry_scheduled: 0,
            ai_failed: 0,
            remaining_in_folder: 0,
            remaining_drafts_for_ai: 0,
            has_more: false,
            message: finalMessage,
            logs,
          };
        }

        // Bot 1: List top-level image files in configured folder
        const listQuery = encodeURIComponent(
          `'${config.folderId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`
        );
        const listRes = await fetch(
          `https://www.googleapis.com/drive/v3/files?q=${listQuery}&orderBy=createdTime asc&pageSize=50&fields=files(id,name,mimeType,size,md5Checksum,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );

        if (!listRes.ok) {
          const errTxt = await listRes.text().catch(() => "");
          finalStatus = "drive_error";
          finalMessage = `Google Drive list failed (${listRes.status}): ${errTxt.slice(0, 220)}`;
          stepLog("driveWatcherBot", finalMessage, "error");
          await writePipelineLog(env, {
            severity: "error",
            actor: "driveWatcherBot",
            statusCode: listRes.status,
            message: finalMessage,
          });
          await createAdminNotification(env, {
            severity: "error",
            category: "drive_api",
            title: "Google Drive Folder Scan Failed",
            message: finalMessage,
          });
          return {
            success: false,
            status: "drive_error",
            batch_id: null,
            discovered_in_folder: 0,
            ingested_count: 0,
            relocated_count: 0,
            skipped_duplicates: 0,
            rejected_count: 0,
            error_count: 1,
            ai_reviewed_succeeded: 0,
            ai_retry_scheduled: 0,
            ai_failed: 0,
            remaining_in_folder: 0,
            remaining_drafts_for_ai: 0,
            has_more: false,
            message: finalMessage,
            logs,
          };
        }

        const listData = (await listRes.json().catch(() => ({}))) as { files?: DriveFileSummary[] };
        const allCandidates = (listData.files || []).filter(
          (f) => f.mimeType && f.mimeType.startsWith("image/")
        );
        discoveredCount = allCandidates.length;
        stepLog("driveWatcherBot", `Found ${discoveredCount} top-level image file(s) waiting in Drive.`);

        if (allCandidates.length > 0) {
          const uploadedFolderId = await ensureSubfolder(
            config.folderId,
            config.uploadedFolderName,
            config.uploadedFolderId,
            accessToken,
            "uploaded_folder_id",
            env
          );
          const skippedFolderId =
            config.duplicateAction === "move_to_skipped"
              ? await ensureSubfolder(
                  config.folderId,
                  config.skippedFolderName,
                  config.skippedFolderId,
                  accessToken,
                  "skipped_folder_id",
                  env
                )
              : null;

          // Filter out repeatedly failing files (>=3 attempts) unless force=true so fresh uploads are never starved
          const existingLedgerRes = await env.DB.prepare(
            "SELECT drive_file_id, status, attempts FROM drive_file_ledger WHERE folder_id = ?"
          ).bind(config.folderId).all<{ drive_file_id: string; status: string; attempts: number }>().catch(() => ({ results: [] as any[] }));
          const ledgerMeta = new Map((existingLedgerRes.results || []).map((r) => [r.drive_file_id, r]));

          const actionableCandidates = allCandidates.filter((f) => {
            const meta = ledgerMeta.get(f.id);
            if (!meta) return true;
            if (meta.status === "relocated") return false;
            if (!options.force && meta.status === "error" && Number(meta.attempts || 0) >= 3) return false;
            return true;
          });

          // Process bounded slice to respect Cloudflare Free Tier CPU & subrequests
          const slice = actionableCandidates.slice(0, maxFiles);
          remainingInFolder = Math.max(0, actionableCandidates.length - slice.length);

          // Bot 3: Reuse/create one crisp batch for this Drive pulse when files need intake
          const pulseTag = nowIso.slice(0, 16).replace(/[:T]/g, "-");
          const batchLabel = `Drive Auto · ${nowIso.slice(5, 16).replace("T", " ")} UTC`;

          const ensureDriveBatch = async (): Promise<string> => {
            if (batchId) return batchId;
            batchId = `batch-gdrive-${pulseTag}-${crypto.randomUUID().slice(0, 6)}`;
            await env.DB.prepare(`
              INSERT OR IGNORE INTO ingestion_batches (
                id, idempotency_key, actor_id, actor_name, source, status, total_items, total_bytes, created_at, updated_at
              ) VALUES (?, ?, 'bot-drive', ?, 'google_drive', 'processing', 0, 0, ?, ?)
            `).bind(
              batchId,
              `gdrive-${batchId}`,
              batchLabel,
              nowIso,
              nowIso
            ).run();
            return batchId;
          };

          let batchBytes = 0;

          for (const file of slice) {
            const shortcode = extractStructuredShortcode(file.name);
            const ledgerNow = new Date().toISOString();

            // Bot 2 (Level 1): Ledger, Drive ID & MD5 check before downloading
            const ledgerRow = await env.DB.prepare(
              "SELECT drive_file_id, status, meme_id, job_id, error_message FROM drive_file_ledger WHERE drive_file_id = ?"
            ).bind(file.id).first<{
              drive_file_id: string;
              status: string;
              meme_id: string | null;
              job_id: string | null;
              error_message: string | null;
            }>().catch(() => null);

            if (ledgerRow?.status === "uploaded") {
              // Recovery path: already uploaded to R2 + D1 Draft, just move in Drive
              if (uploadedFolderId && (await moveDriveFile(file.id, config.folderId, uploadedFolderId, accessToken))) {
                relocatedCount++;
                await env.DB.prepare(
                  "UPDATE drive_file_ledger SET status = 'relocated', relocated_folder = ?, updated_at = ? WHERE drive_file_id = ?"
                ).bind(config.uploadedFolderName, ledgerNow, file.id).run();
                stepLog("driveRelocatorBot", `Recovered relocation of ${file.name} into '${config.uploadedFolderName}'.`);
              }
              continue;
            }

            if (ledgerRow?.status === "duplicate" || ledgerRow?.status === "rejected") {
              if (skippedFolderId && (await moveDriveFile(file.id, config.folderId, skippedFolderId, accessToken))) {
                await env.DB.prepare(
                  "UPDATE drive_file_ledger SET relocated_folder = ?, updated_at = ? WHERE drive_file_id = ?"
                ).bind(config.skippedFolderName, ledgerNow, file.id).run();
              }
              skippedDuplicates++;
              continue;
            }

            const existingJobByKey = await env.DB.prepare(
              "SELECT job_id, meme_id FROM ingestion_jobs WHERE idempotency_key = ? AND upload_state = 'uploaded' LIMIT 1"
            ).bind(`gdrive-${file.id}`).first<{ job_id: string; meme_id: string }>().catch(() => null);

            if (existingJobByKey) {
              if (uploadedFolderId && (await moveDriveFile(file.id, config.folderId, uploadedFolderId, accessToken))) {
                relocatedCount++;
              }
              await env.DB.prepare(`
                INSERT INTO drive_file_ledger (
                  drive_file_id, folder_id, file_name, shortcode, md5_checksum, status, meme_id, job_id, relocated_folder, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(drive_file_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
              `).bind(
                file.id,
                config.folderId,
                file.name,
                shortcode,
                file.md5Checksum || null,
                uploadedFolderId ? "relocated" : "uploaded",
                existingJobByKey.meme_id,
                existingJobByKey.job_id,
                uploadedFolderId ? config.uploadedFolderName : null,
                ledgerNow
              ).run();
              skippedDuplicates++;
              stepLog("dedupSecurityBot", `${file.name} already registered earlier; cleaned up Drive location.`);
              continue;
            }

            // MD5 zero-egress pre-check against Drive ledger
            if (file.md5Checksum) {
              const md5Dup = await env.DB.prepare(
                "SELECT drive_file_id, meme_id FROM drive_file_ledger WHERE md5_checksum = ? AND status IN ('uploaded', 'relocated') LIMIT 1"
              ).bind(file.md5Checksum).first<{ drive_file_id: string; meme_id: string | null }>().catch(() => null);

              if (md5Dup) {
                skippedDuplicates++;
                const dupMsg = `Exact Drive MD5 match (${shortcode ? `[${shortcode}] ` : ""}matches ${md5Dup.meme_id || md5Dup.drive_file_id})`;
                await env.DB.prepare(`
                  INSERT INTO drive_file_ledger (
                    drive_file_id, folder_id, file_name, shortcode, md5_checksum, status, error_message, relocated_folder, updated_at
                  ) VALUES (?, ?, ?, ?, ?, 'duplicate', ?, ?, ?)
                  ON CONFLICT(drive_file_id) DO UPDATE SET status = 'duplicate', error_message = excluded.error_message, updated_at = excluded.updated_at
                `).bind(
                  file.id,
                  config.folderId,
                  file.name,
                  shortcode,
                  file.md5Checksum,
                  dupMsg,
                  skippedFolderId ? config.skippedFolderName : null,
                  ledgerNow
                ).run();
                if (skippedFolderId) {
                  await moveDriveFile(file.id, config.folderId, skippedFolderId, accessToken);
                }
                stepLog("dedupSecurityBot", `Skipped duplicate (zero download): ${file.name} — ${dupMsg}.`, "warning");
                continue;
              }
            }

            if (shortcode) {
              stepLog("dedupSecurityBot", `Shortcode detected [${shortcode}] on ${file.name}; confirming byte fingerprint...`);
            }

            // Stream bytes & run Bot 2 Level 2 + Bot 3 R2 + intakeMeme + Bot 4 Relocate
            let tempR2Path: string | null = null;
            let didCreateMeme = false;
            try {
              const dlRes = await fetch(
                `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
                { headers: { Authorization: `Bearer ${accessToken}` } }
              );
              if (!dlRes.ok) {
                throw new Error(`Google Drive download failed (HTTP ${dlRes.status})`);
              }

              const bytes = new Uint8Array(await dlRes.arrayBuffer());
              if (bytes.byteLength === 0) throw new Error("Empty file (0 bytes).");

              const sniffedMime = detectMediaMime(bytes);
              if (!sniffedMime || !sniffedMime.startsWith("image/")) {
                throw new Error(`Unsupported or corrupted file signature (${sniffedMime || "unknown"}).`);
              }

              const sha256 = await computeSha256(bytes);

              // Ensure storage path has valid supported extension matching sniffed bytes
              const cleanBase = sanitizeFileName(file.name);
              const safeFilename = isExtensionSupported(cleanBase)
                ? cleanBase
                : `${cleanBase}${MIME_BY_EXT[sniffedMime] || ".jpg"}`;

              const activeBatchId = await ensureDriveBatch();
              tempR2Path = `ingestion/${activeBatchId}/${sha256.slice(0, 16)}-${safeFilename}`;

              await env.MEMES_BUCKET.put(tempR2Path, bytes, {
                httpMetadata: { contentType: sniffedMime },
              });

              const titleBase = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "Drive Meme";
              const titleWithCode = shortcode && !titleBase.includes(shortcode)
                ? `[${shortcode}] ${titleBase}`
                : titleBase;

              const intake = await intakeMeme(env, {
                storagePath: tempR2Path,
                source: "google_drive",
                batchId: activeBatchId,
                originalFilename: safeFilename,
                title: titleWithCode.slice(0, 140),
                clientHash: sha256,
                actor: "drive-automation-bot",
                idempotencyKey: `gdrive-${file.id}`,
                initialJobState: "queued",
                inputMethod: "google-drive",
                createPendingAiEval: true,
                rejectPreviouslyPurged: true,
              });

              if (!intake.ok) {
                await env.MEMES_BUCKET.delete(tempR2Path).catch(() => undefined);
                const isDup =
                  intake.rejectReason === "duplicate" ||
                  intake.rejectReason === "previously_purged";
                const dupStatus = isDup ? "duplicate" : "rejected";
                const reasonText =
                  intake.rejectReason === "previously_purged"
                    ? "Matched a meme previously purged by moderators."
                    : intake.rejectReason === "duplicate"
                    ? `Exact image duplicate (matches meme ${intake.matchedMemeId || "existing"}).`
                    : `Rejected (${intake.rejectReason || "invalid"}).`;

                if (isDup) skippedDuplicates++;
                else rejectedCount++;

                let movedToSkipped = false;
                if (skippedFolderId) {
                  movedToSkipped = await moveDriveFile(file.id, config.folderId, skippedFolderId, accessToken);
                }

                await env.DB.prepare(`
                  INSERT INTO drive_file_ledger (
                    drive_file_id, folder_id, file_name, shortcode, md5_checksum, sha256, byte_size, mime_type,
                    status, error_message, relocated_folder, batch_id, updated_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT(drive_file_id) DO UPDATE SET
                    sha256 = excluded.sha256, status = excluded.status, error_message = excluded.error_message,
                    relocated_folder = excluded.relocated_folder, updated_at = excluded.updated_at
                `).bind(
                  file.id,
                  config.folderId,
                  file.name,
                  shortcode,
                  file.md5Checksum || null,
                  sha256,
                  bytes.byteLength,
                  sniffedMime,
                  dupStatus,
                  reasonText,
                  movedToSkipped ? config.skippedFolderName : null,
                  activeBatchId,
                  new Date().toISOString()
                ).run();

                stepLog(
                  "dedupSecurityBot",
                  `${file.name}: ${reasonText}${movedToSkipped ? ` Moved to ${config.skippedFolderName}.` : ""}`,
                  "warning"
                );
                continue;
              }

              didCreateMeme = true;
              ingestedCount++;
              batchBytes += bytes.byteLength;

              stepLog(
                "storageBatchPackerBot",
                `Saved ${file.name}${shortcode ? ` [${shortcode}]` : ""} -> R2 & D1 Draft (${intake.memeId}).`
              );

              // Bot 4: Relocate to _Uploaded_Memes strictly AFTER R2 + D1 Draft confirmation
              let relocated = false;
              if (uploadedFolderId) {
                relocated = await moveDriveFile(file.id, config.folderId, uploadedFolderId, accessToken);
                if (relocated) {
                  relocatedCount++;
                  stepLog("driveRelocatorBot", `Moved ${file.name} -> '${config.uploadedFolderName}'.`);
                } else {
                  stepLog("driveRelocatorBot", `Saved ${file.name} safely, but Drive move failed (will retry move next pulse).`, "warning");
                }
              }

              await env.DB.prepare(`
                INSERT INTO drive_file_ledger (
                  drive_file_id, folder_id, file_name, shortcode, md5_checksum, sha256, byte_size, mime_type,
                  status, meme_id, job_id, batch_id, relocated_folder, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(drive_file_id) DO UPDATE SET
                  sha256 = excluded.sha256,
                  status = excluded.status,
                  meme_id = excluded.meme_id,
                  job_id = excluded.job_id,
                  batch_id = excluded.batch_id,
                  relocated_folder = excluded.relocated_folder,
                  error_message = NULL,
                  updated_at = excluded.updated_at
              `).bind(
                file.id,
                config.folderId,
                file.name,
                shortcode,
                file.md5Checksum || null,
                sha256,
                bytes.byteLength,
                sniffedMime,
                relocated ? "relocated" : "uploaded",
                intake.memeId || null,
                intake.jobId || null,
                activeBatchId,
                relocated ? config.uploadedFolderName : null,
                new Date().toISOString()
              ).run();
            } catch (fileErr) {
              errorCount++;
              if (tempR2Path && !didCreateMeme) {
                await env.MEMES_BUCKET.delete(tempR2Path).catch(() => undefined);
              }
              const errMsg = boundError(fileErr, "Unexpected Drive processing failure");
              stepLog("driveRelocatorBot", `${file.name} failed (${errMsg}) — kept safely in Drive for retry.`, "error");

              await env.DB.prepare(`
                INSERT INTO drive_file_ledger (
                  drive_file_id, folder_id, file_name, shortcode, md5_checksum, status, error_message, attempts, updated_at
                ) VALUES (?, ?, ?, ?, ?, 'error', ?, 1, ?)
                ON CONFLICT(drive_file_id) DO UPDATE SET
                  status = 'error',
                  error_message = excluded.error_message,
                  attempts = drive_file_ledger.attempts + 1,
                  updated_at = excluded.updated_at
              `).bind(
                file.id,
                config.folderId,
                file.name,
                shortcode,
                file.md5Checksum || null,
                errMsg.slice(0, 300),
                new Date().toISOString()
              ).run().catch(() => undefined);
            }
          }

          if (batchId) {
            await env.DB.prepare(`
              UPDATE ingestion_batches
              SET total_items = ?, total_bytes = ?, updated_at = ?
              WHERE id = ?
            `).bind(ingestedCount, batchBytes, new Date().toISOString(), batchId).run();
            await refreshBatchStatus(env.DB, batchId).catch(() => undefined);
          }
        }
      }
    }

    // ---------------------------------------------------------------
    // PART B: Autonomous AI Judge Bot (Draft -> Archive)
    // ---------------------------------------------------------------
    if (mode !== "ingest_only" && (config.aiAutoReview || mode === "ai_only")) {
      const aiRes = await runBatchAiReviewPulse(env, {
        maxItems: maxAi,
        aiFallbackEnabled: config.aiFallbackEnabled,
        actor: "ai-judge",
      });
      aiSucceeded = aiRes.succeeded;
      aiRetryScheduled = aiRes.retry_scheduled;
      aiFailed = aiRes.failed;
      remainingDraftsForAi = aiRes.remaining_ready;

      if (aiRes.picked > 0) {
        stepLog(
          "autoAiReviewerBot",
          `AI Review: ${aiSucceeded} promoted to Archive, ${aiRetryScheduled} retry-queued, ${aiFailed} failed (${aiRes.used_models.join(", ") || "preset"}).`
        );
      }
    }

    // ---------------------------------------------------------------
    // PART C: Telemetry & Admin Alerts (Bot 6: Watchdog & Notifier)
    // ---------------------------------------------------------------
    const hasMore = remainingInFolder > 0 || remainingDraftsForAi > 0;
    const parts: string[] = [];
    if (ingestedCount > 0) parts.push(`${ingestedCount} new uploaded (${relocatedCount} moved to ${config.uploadedFolderName})`);
    if (skippedDuplicates > 0) parts.push(`${skippedDuplicates} duplicate(s) skipped`);
    if (rejectedCount > 0) parts.push(`${rejectedCount} invalid file(s) rejected`);
    if (aiSucceeded > 0) parts.push(`${aiSucceeded} promoted to Archive for Human Judges`);
    if (aiFailed > 0) parts.push(`${aiFailed} AI review error(s)`);
    if (errorCount > 0) parts.push(`${errorCount} Drive transfer error(s)`);
    if (finalStatus !== "unconfigured" || parts.length > 0) {
      finalMessage =
        parts.length > 0
          ? parts.join(" · ")
          : remainingInFolder === 0 && remainingDraftsForAi === 0
          ? "Folder & AI Draft queue are all caught up."
          : "Pulse finished.";
    }

    const didMeaningfulWork =
      ingestedCount > 0 ||
      skippedDuplicates > 0 ||
      rejectedCount > 0 ||
      errorCount > 0 ||
      aiSucceeded > 0 ||
      aiFailed > 0;

    if (didMeaningfulWork) {
      const logSeverity = errorCount > 0 || aiFailed > 0 ? "warning" : "info";
      await writePipelineLog(env, {
        workflow: "gdrive_ingestion",
        severity: logSeverity,
        actor: trigger === "cron" ? "cron_worker" : "drive_bot_team",
        batchId,
        message: finalMessage,
        details: {
          trigger,
          mode,
          discovered_in_folder: discoveredCount,
          ingested_count: ingestedCount,
          relocated_count: relocatedCount,
          skipped_duplicates: skippedDuplicates,
          rejected_count: rejectedCount,
          error_count: errorCount,
          ai_reviewed_succeeded: aiSucceeded,
          ai_retry_scheduled: aiRetryScheduled,
          ai_failed: aiFailed,
          remaining_in_folder: remainingInFolder,
          remaining_drafts_for_ai: remainingDraftsForAi,
        },
      });
    }

    if (aiSucceeded > 0 || ingestedCount > 0) {
      await createAdminNotification(env, {
        severity: aiFailed > 0 || errorCount > 0 ? "warning" : "success",
        category: "pipeline_batch",
        title: aiSucceeded > 0
          ? `${aiSucceeded} New Meme${aiSucceeded === 1 ? "" : "s"} Ready in Archive`
          : `${ingestedCount} Drive Meme${ingestedCount === 1 ? "" : "s"} Uploaded`,
        message: finalMessage,
        batchId,
      });
    } else if (errorCount > 0 || aiFailed > 0) {
      await createAdminNotification(env, {
        severity: "error",
        category: "pipeline_error",
        title: "Drive / AI Automation Attention Needed",
        message: finalMessage,
        batchId,
      });
    }

    const summarySnapshot = {
      batch_id: batchId,
      discovered_in_folder: discoveredCount,
      ingested_count: ingestedCount,
      relocated_count: relocatedCount,
      skipped_duplicates: skippedDuplicates,
      rejected_count: rejectedCount,
      error_count: errorCount,
      ai_reviewed_succeeded: aiSucceeded,
      ai_retry_scheduled: aiRetryScheduled,
      ai_failed: aiFailed,
      remaining_in_folder: remainingInFolder,
      remaining_drafts_for_ai: remainingDraftsForAi,
      message: finalMessage,
    };

    await env.DB.prepare(`
      UPDATE drive_ingestion_config
      SET last_run_at = ?, last_run_status = ?, last_run_summary = ?, updated_at = ?
      WHERE id = 'default'
    `).bind(
      new Date().toISOString(),
      errorCount > 0 || aiFailed > 0 ? "partial" : finalStatus,
      JSON.stringify(summarySnapshot),
      new Date().toISOString()
    ).run().catch(() => undefined);

    return {
      success: errorCount === 0,
      status: finalStatus,
      ...summarySnapshot,
      has_more: hasMore,
      logs,
    };
  } finally {
    await env.DB.prepare(`
      UPDATE drive_ingestion_config
      SET lease_owner = NULL, lease_expires_at = NULL
      WHERE id = 'default' AND lease_owner = ?
    `).bind(leaseOwner).run().catch(() => undefined);
  }
}
