import { withCorpusInvalidationBatch } from "./corpusCache";
import type { Env } from "./d1r2";
import { getGoogleDriveAuth } from "./googleDriveAuth";
import { boundError, hasIngestionSchema, refreshBatchStatus, sanitizeFileName } from "./ingestion";
import { ALLOWED_MEDIA, computeSha256, detectMediaMime, intakeMeme, isExtensionSupported } from "./intake";
import { runBatchAiReviewPulse } from "./aiVisionEvaluator";
import {
  createAdminNotification,
  ensureDriveAutomationTables,
  extractDriveFolderIds,
  extractStructuredShortcode,
  getAutomationPauseState,
  loadDriveConfig,
  releaseBotLease,
  tryAcquireBotLease,
  writePipelineLog,
  type ResolvedDriveConfig,
} from "./driveConfig";
import {
  buildReferenceLookup,
  classifyDriveCandidate,
  loadCorpusLookupIndex,
  loadTargetedCorpusLookupIndex,
  type DuplicateMatchDecision,
} from "./driveDedup";
import { claimRollingBatchSlot, releaseRollingBatchSlot } from "./rollingBatch";

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  md5Checksum?: string;
  createdTime?: string;
  parentFolderId?: string;
  parentFolderName?: string;
}

export interface DriveErrorInfo {
  error_code: "drive_api_disabled" | "permission_denied" | "not_found" | "drive_error";
  message: string;
  enable_api_url?: string;
  project_id?: string;
}

export interface FolderScanReport {
  folder_id: string;
  folder_name?: string;
  ok: boolean;
  can_edit: boolean;
  pending_images: number;
  uploaded_subfolder_exists: boolean;
  error?: string;
  error_code?: DriveErrorInfo["error_code"];
  enable_api_url?: string;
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

export function formatDriveApiError(
  status: number,
  rawBody: string,
  email: string | null
): DriveErrorInfo {
  let apiMessage = rawBody || "";
  let enableUrl: string | undefined;
  let projectId: string | undefined;

  try {
    const parsed = JSON.parse(rawBody) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
        details?: Array<{ reason?: string; metadata?: Record<string, string>; links?: Array<{ url?: string }> }>;
      };
    };
    if (parsed?.error?.message) {
      apiMessage = parsed.error.message;
    }
    const detailLink = parsed?.error?.details?.find((d) => d.links?.length)?.links?.[0]?.url;
    if (detailLink) enableUrl = detailLink;
    const consumer = parsed?.error?.details?.find((d) => d.metadata?.consumer || d.metadata?.containerInfo);
    projectId = consumer?.metadata?.containerInfo || consumer?.metadata?.consumer?.replace(/^projects\//, "");
  } catch {
    // Plain text fallback
  }

  const urlMatch = apiMessage.match(/https:\/\/console\.(?:developers\.)?google\.com\/[^\s"']+/i);
  if (!enableUrl && urlMatch?.[0]) {
    enableUrl = urlMatch[0];
  }
  if (!projectId) {
    const pidMatch = apiMessage.match(/project\s+(\d{6,})/i);
    if (pidMatch?.[1]) projectId = pidMatch[1];
  }

  const isApiDisabled =
    /has not been used in project|API has not been used|SERVICE_DISABLED|accessNotConfigured/i.test(rawBody) ||
    Boolean(enableUrl);

  if (isApiDisabled) {
    const cleanUrl =
      enableUrl ||
      `https://console.developers.google.com/apis/api/drive.googleapis.com/overview${projectId ? `?project=${projectId}` : ""}`;
    const projectLabel = projectId ? `Google Cloud project ${projectId}` : "your Google Cloud project";
    return {
      error_code: "drive_api_disabled",
      enable_api_url: cleanUrl,
      project_id: projectId,
      message: `Google Drive API is turned off in ${projectLabel}. Open the Enable Drive API link, click Enable, wait ~30 seconds, and click Test Folder Access again (no folder sharing change needed for this step).`,
    };
  }

  if (status === 404) {
    return {
      error_code: "not_found",
      message: `Folder not found (404). Make sure the Folder ID is right and shared with "${email || "service account"}" as Editor.`,
    };
  }

  if (status === 401 || status === 403) {
    return {
      error_code: "permission_denied",
      message: `Folder permission denied (${status}). Make sure this Drive folder is shared with "${email || "service account"}" as Editor.`,
    };
  }

  return {
    error_code: "drive_error",
    message: `Google Drive returned HTTP ${status}: ${apiMessage.slice(0, 220)}`,
  };
}

function isReservedSystemSubfolder(name: string, cfg: ResolvedDriveConfig): boolean {
  const norm = (name || "").trim().toLowerCase();
  if (!norm) return true;
  if (norm.startsWith("_") || norm.startsWith("already_uploaded")) return true;
  const reserved = new Set([
    cfg.uploadedFolderName.trim().toLowerCase(),
    cfg.skippedFolderName.trim().toLowerCase(),
    "_uploaded_memes",
    "_duplicates_skipped",
    "already_uploaded",
  ]);
  return reserved.has(norm);
}

async function ensureSubfolder(
  rootFolderId: string,
  subfolderName: string,
  cachedId: string | null,
  accessToken: string,
  cacheColumn: "uploaded_folder_id" | "skipped_folder_id" | null,
  env: Env
): Promise<string | null> {
  if (cachedId) {
    const checkRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cachedId)}?fields=id,name,trashed&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    ).catch(() => null);
    if (checkRes?.ok) {
      const meta = (await checkRes.json().catch(() => ({}))) as { id?: string; name?: string; trashed?: boolean };
      if (meta.id && !meta.trashed && (!meta.name || meta.name.trim().toLowerCase() === subfolderName.trim().toLowerCase())) {
        return meta.id;
      }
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
      if (cacheColumn) {
        await env.DB.prepare(
          `UPDATE drive_ingestion_config SET ${cacheColumn} = ?, updated_at = ? WHERE id = 'default'`
        ).bind(foundId, new Date().toISOString()).run().catch(() => undefined);
      }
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
      if (cacheColumn) {
        await env.DB.prepare(
          `UPDATE drive_ingestion_config SET ${cacheColumn} = ?, updated_at = ? WHERE id = 'default'`
        ).bind(created.id, new Date().toISOString()).run().catch(() => undefined);
      }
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

async function scanDriveSourceFolders(
  cfg: ResolvedDriveConfig,
  accessToken: string,
  email: string | null,
  options: {
    primaryFolderId?: string;
    extraFolderIds?: string[];
    maxPagesPerFolder?: number;
    pageSize?: number;
    includeChildSubfolders?: boolean;
  } = {}
): Promise<{
  files: DriveFileSummary[];
  folderReports: FolderScanReport[];
  firstError: DriveErrorInfo | null;
}> {
  const primaryId = (options.primaryFolderId ?? cfg.folderId ?? "").trim();
  const explicitExtras = options.extraFolderIds ?? cfg.extraFolderIds ?? [];
  const queue: string[] = [];
  const queuedSet = new Set<string>();
  const enqueueFolder = (fid: string) => {
    const clean = fid.trim();
    if (!clean || queuedSet.has(clean)) return;
    queuedSet.add(clean);
    queue.push(clean);
  };

  if (primaryId) enqueueFolder(primaryId);
  for (const eid of explicitExtras) enqueueFolder(eid);

  const files: DriveFileSummary[] = [];
  const seenFileIds = new Set<string>();
  const folderReports: FolderScanReport[] = [];
  let firstError: DriveErrorInfo | null = null;
  const maxPages = Math.max(1, Math.min(20, options.maxPagesPerFolder ?? 8));
  const pageSize = Math.max(10, Math.min(200, options.pageSize ?? 200));
  const discoverChildren = options.includeChildSubfolders ?? cfg.scanSubfolders;

  for (let idx = 0; idx < queue.length; idx++) {
    const folderId = queue[idx];
    const folderRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,name,capabilities(canAddChildren,canListChildren)&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!folderRes.ok) {
      const txt = await folderRes.text().catch(() => "");
      const errInfo = formatDriveApiError(folderRes.status, txt, email);
      if (!firstError) firstError = errInfo;
      folderReports.push({
        folder_id: folderId,
        ok: false,
        can_edit: false,
        pending_images: 0,
        uploaded_subfolder_exists: false,
        error: errInfo.message,
        error_code: errInfo.error_code,
        enable_api_url: errInfo.enable_api_url,
      });
      continue;
    }

    const folderMeta = (await folderRes.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      capabilities?: { canAddChildren?: boolean };
    };
    const canEdit = folderMeta.capabilities?.canAddChildren !== false;

    let uploadedExists = false;
    if (folderId === primaryId) {
      const subFoldersQuery = encodeURIComponent(
        `'${folderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
      );
      const subRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${subFoldersQuery}&pageSize=50&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (subRes.ok) {
        const subData = (await subRes.json().catch(() => ({}))) as {
          files?: Array<{ id: string; name: string }>;
        };
        for (const sf of subData.files || []) {
          const sfNorm = (sf.name || "").trim().toLowerCase();
          if (
            sfNorm === cfg.uploadedFolderName.trim().toLowerCase() ||
            sfNorm === "already_uploaded" ||
            sfNorm === "_uploaded_memes"
          ) {
            uploadedExists = true;
          }
          if (discoverChildren && !isReservedSystemSubfolder(sf.name, cfg)) {
            enqueueFolder(sf.id);
          }
        }
      }
    }

    let folderImageCount = 0;
    let pageToken: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const listQuery = encodeURIComponent(
        `'${folderId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`
      );
      const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
      const listRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${listQuery}&orderBy=createdTime asc&pageSize=${pageSize}&fields=nextPageToken,files(id,name,mimeType,size,md5Checksum,createdTime)&supportsAllDrives=true&includeItemsFromAllDrives=true${tokenParam}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!listRes.ok) {
        const errTxt = await listRes.text().catch(() => "");
        const errInfo = formatDriveApiError(listRes.status, errTxt, email);
        if (!firstError) firstError = errInfo;
        folderReports.push({
          folder_id: folderId,
          folder_name: folderMeta.name,
          ok: false,
          can_edit: canEdit,
          pending_images: folderImageCount,
          uploaded_subfolder_exists: uploadedExists,
          error: errInfo.message,
          error_code: errInfo.error_code,
          enable_api_url: errInfo.enable_api_url,
        });
        break;
      }

      const listData = (await listRes.json().catch(() => ({}))) as {
        nextPageToken?: string;
        files?: DriveFileSummary[];
      };
      const pageFiles = (listData.files || []).filter(
        (f) => !f.mimeType || f.mimeType.startsWith("image/")
      );
      for (const f of pageFiles) {
        if (!f.mimeType?.startsWith("image/")) continue;
        folderImageCount++;
        if (seenFileIds.has(f.id)) continue;
        seenFileIds.add(f.id);
        files.push({
          ...f,
          parentFolderId: folderId,
          parentFolderName: folderMeta.name || folderId,
        });
      }

      if (!listData.nextPageToken) break;
      pageToken = listData.nextPageToken;
    }

    folderReports.push({
      folder_id: folderId,
      folder_name: folderMeta.name,
      ok: canEdit,
      can_edit: canEdit,
      pending_images: folderImageCount,
      uploaded_subfolder_exists: uploadedExists,
      error: canEdit
        ? undefined
        : `Service account "${email || "service account"}" only has Viewer access here. Grant Editor access so files can move safely after processing.`,
      error_code: canEdit ? undefined : "permission_denied",
    });
  }

  return { files, folderReports, firstError };
}

export async function testDriveFolderConnection(
  env: Env,
  folderIdOverride?: string,
  serviceAccountOverride?: string,
  extraFolderIdsOverride?: string[] | string
): Promise<{
  ok: boolean;
  folder_id: string;
  folder_name?: string;
  service_account_email: string | null;
  pending_images: number;
  sample_files: string[];
  uploaded_subfolder_exists: boolean;
  scanned_folders_count: number;
  folder_reports: FolderScanReport[];
  error?: string;
  error_code?: DriveErrorInfo["error_code"] | "auth_error" | "no_folder";
  enable_api_url?: string;
}> {
  const cfg = await loadDriveConfig(env);
  const targetFolderId = (folderIdOverride || cfg.folderId || "").trim();
  const extraIds =
    extraFolderIdsOverride !== undefined
      ? extractDriveFolderIds(extraFolderIdsOverride, targetFolderId)
      : cfg.extraFolderIds;
  const saRaw = serviceAccountOverride || cfg.decryptedServiceAccount;

  if (!targetFolderId && extraIds.length === 0) {
    return {
      ok: false,
      folder_id: "",
      service_account_email: cfg.serviceAccountEmail,
      pending_images: 0,
      sample_files: [],
      uploaded_subfolder_exists: false,
      scanned_folders_count: 0,
      folder_reports: [],
      error: "No Google Drive Folder ID is set.",
      error_code: "no_folder",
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
      folder_id: targetFolderId || extraIds[0] || "",
      service_account_email: email,
      pending_images: 0,
      sample_files: [],
      uploaded_subfolder_exists: false,
      scanned_folders_count: 0,
      folder_reports: [],
      error: boundError(err, "Google Drive authentication failed."),
      error_code: "auth_error",
    };
  }

  const scan = await scanDriveSourceFolders(cfg, accessToken, email, {
    primaryFolderId: targetFolderId || extraIds[0],
    extraFolderIds: targetFolderId ? extraIds : extraIds.slice(1),
    maxPagesPerFolder: 2,
    pageSize: 100,
  });

  const primaryReport = scan.folderReports[0];
  const failedReport = scan.folderReports.find((r) => !r.ok);
  const allOk = scan.folderReports.length > 0 && !failedReport;

  return {
    ok: allOk,
    folder_id: targetFolderId || extraIds[0] || "",
    folder_name: primaryReport?.folder_name,
    service_account_email: email,
    pending_images: scan.files.length,
    sample_files: scan.files.slice(0, 8).map((f) => f.name),
    uploaded_subfolder_exists: Boolean(primaryReport?.uploaded_subfolder_exists),
    scanned_folders_count: scan.folderReports.length,
    folder_reports: scan.folderReports,
    error: failedReport?.error || scan.firstError?.message,
    error_code: failedReport?.error_code || scan.firstError?.error_code,
    enable_api_url: failedReport?.enable_api_url || scan.firstError?.enable_api_url,
  };
}

type DrivePulseOptions = {
  trigger?: "cron" | "manual_admin" | "auto_runner";
  mode?: "full" | "ingest_only" | "ai_only";
  maxFiles?: number;
  maxAi?: number;
  force?: boolean;
  lockOwner?: string;
};

/**
 * Multi-Bot Autonomous Pipeline Orchestrator (Cloudflare Free-Tier Bounded Micro-Pulses):
 * Bot 1 (driveWatcherBot) -> Bot 2 (dedupSecurityBot) -> Bot 3 (storageBatchPackerBot)
 * -> Bot 4 (driveRelocatorBot) -> Bot 5 (autoAiReviewerBot) -> Bot 6 (watchdogNotifierBot)
 */
export function runAutonomousDrivePulse(env: Env, options: DrivePulseOptions = {}): Promise<DrivePulseResult> {
  return withCorpusInvalidationBatch(env, scoped => executePulse(scoped, options));
}

async function executePulse(env: Env, options: DrivePulseOptions): Promise<DrivePulseResult> {
  const logs: DrivePulseStepLog[] = [];
  const stepLog = (bot: string, message: string, severity: "info" | "warning" | "error" = "info") => {
    logs.push({ timestamp: new Date().toISOString(), bot, severity, message });
  };

  const trigger = options.trigger || "manual_admin";
  const mode = options.mode || "full";
  const maxFiles = Math.max(1, Math.min(8, options.maxFiles ?? 4));
  const maxAi = Math.max(1, Math.min(5, options.maxAi ?? 2));

  const pauseState = await getAutomationPauseState(env);
  if (pauseState.source === "env" && pauseState.master_paused) {
    stepLog("watchdogNotifierBot", "All automations are temporarily paused by owner until explicitly re-enabled.");
    return {
      success: false,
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
      message: "All automations are temporarily paused by the owner.",
      logs,
    };
  }

  if (trigger !== "manual_admin") {
    const blockedByPause =
      mode === "ai_only"
        ? !pauseState.ai_curator_enabled
        : mode === "ingest_only"
        ? !pauseState.drive_collector_enabled
        : pauseState.master_paused || (!pauseState.drive_collector_enabled && !pauseState.ai_curator_enabled);

    if (blockedByPause) {
      stepLog("watchdogNotifierBot", `${mode === "ai_only" ? "AI Judge" : "Drive Collector"} is paused in Admin Control.`);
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
        message: `${mode === "ai_only" ? "Autonomous AI Judge" : "Google Drive Collector"} is paused in Admin Control.`,
        logs,
      };
    }
  }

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

  if (trigger !== "manual_admin" && mode !== "ai_only" && (!config.enabled || !pauseState.drive_collector_enabled)) {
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

  // Acquire exclusive distributed lease per active bot phase
  const leaseOwner = `pulse-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();
  const leaseExpires = new Date(Date.now() + LEASE_TTL_MS).toISOString();

  if (mode !== "ai_only") {
    const collectorLease = await tryAcquireBotLease(
      env.DB,
      "drive_collector",
      leaseOwner,
      Math.ceil(LEASE_TTL_MS / 1000),
      Boolean(options.force),
      trigger === "manual_admin"
    );
    const lockRes = await env.DB.prepare(`
      UPDATE drive_ingestion_config
      SET lease_owner = ?, lease_expires_at = ?, updated_at = ?
      WHERE id = 'default'
        AND (lease_owner IS NULL OR lease_expires_at IS NULL OR lease_expires_at < ? OR ? = 1)
    `).bind(leaseOwner, leaseExpires, nowIso, nowIso, options.force ? 1 : 0).run();

    if (!collectorLease.acquired || Number(lockRes.meta?.changes || 0) === 0) {
      if (collectorLease.acquired) {
        await releaseBotLease(env.DB, "drive_collector", leaseOwner, {
          status: "idle",
          incrementRunCount: false,
        });
      }
      stepLog("watchdogNotifierBot", "Another Drive collector job is currently running; skipping to prevent overlap.", "warning");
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
        message: "Another Drive collector job is already running (overlap prevented).",
        logs,
      };
    }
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
      if (!config.folderId && config.extraFolderIds.length === 0) {
        finalStatus = "unconfigured";
        finalMessage = "Google Drive Folder ID is not set yet. Paste it in Admin -> Add Memes -> Google Drive Automation.";
        stepLog("driveWatcherBot", finalMessage, "warning");
      } else {
        let accessToken = "";
        let authEmail = config.serviceAccountEmail || "";
        try {
          const auth = await getGoogleDriveAuth(env, config.decryptedServiceAccount);
          accessToken = auth.accessToken;
          authEmail = auth.email;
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

        // Bot 1: Scan root folder + extra subfolder IDs + optional child subfolders
        const primaryRoot = (config.folderId || config.extraFolderIds[0] || "").trim();
        const scanResult = await scanDriveSourceFolders(config, accessToken, authEmail, {
          primaryFolderId: primaryRoot,
          extraFolderIds: config.folderId ? config.extraFolderIds : config.extraFolderIds.slice(1),
          maxPagesPerFolder: 4,
          pageSize: 200,
        });

        if (scanResult.files.length === 0 && scanResult.firstError) {
          finalStatus = "drive_error";
          finalMessage = scanResult.firstError.message;
          stepLog("driveWatcherBot", finalMessage, "error");
          await writePipelineLog(env, {
            severity: "error",
            actor: "driveWatcherBot",
            message: finalMessage,
          });
          await createAdminNotification(env, {
            severity: "error",
            category: "drive_api",
            title: scanResult.firstError.error_code === "drive_api_disabled"
              ? "Google Drive API Not Enabled"
              : "Google Drive Folder Scan Failed",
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

        const allCandidates = scanResult.files;
        discoveredCount = allCandidates.length;
        stepLog(
          "driveWatcherBot",
          `Found ${discoveredCount} image file(s) across ${scanResult.folderReports.length} Drive folder(s).`
        );

        if (allCandidates.length > 0) {
          const uploadedFolderId = await ensureSubfolder(
            primaryRoot,
            config.uploadedFolderName,
            config.uploadedFolderId,
            accessToken,
            "uploaded_folder_id",
            env
          );
          const skippedFolderId =
            config.duplicateAction === "move_to_skipped"
              ? await ensureSubfolder(
                  primaryRoot,
                  config.skippedFolderName,
                  config.skippedFolderId,
                  accessToken,
                  "skipped_folder_id",
                  env
                )
              : null;

          // Targeted ledger check only for currently discovered Drive IDs (avoids scanning historical relocated rows)
          const ledgerMeta = new Map<string, { drive_file_id: string; status: string; attempts: number }>();
          for (let i = 0; i < allCandidates.length; i += 40) {
            const chunk = allCandidates.slice(i, i + 40).map((f) => f.id);
            const ph = chunk.map(() => "?").join(",");
            const res = await env.DB.prepare(
              `SELECT drive_file_id, status, attempts FROM drive_file_ledger WHERE drive_file_id IN (${ph})`
            ).bind(...chunk).all<{ drive_file_id: string; status: string; attempts: number }>().catch(() => ({ results: [] as any[] }));
            for (const row of res.results || []) {
              ledgerMeta.set(row.drive_file_id, row);
            }
          }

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

          // Targeted indexed corpus lookup (~99% fewer D1 row reads than full-table scan)
          const corpusIndex = await loadTargetedCorpusLookupIndex(
            env.DB,
            slice.map((f) => ({
              driveFileId: f.id,
              fileName: f.name,
              md5Checksum: f.md5Checksum,
            }))
          );

          const touchedBatchIds = new Set<string>();

          for (let fileIdx = 0; fileIdx < slice.length; fileIdx++) {
            const file = slice[fileIdx];
            if (fileIdx > 0 && trigger !== "manual_admin") {
              const midPauseCheck = await env.DB.prepare(
                "SELECT enabled FROM bot_schedules WHERE bot_key = 'drive_collector'"
              )
                .first<{ enabled: number }>()
                .catch(() => null);
              if (midPauseCheck && Number(midPauseCheck.enabled) === 0) {
                stepLog(
                  "watchdogNotifierBot",
                  "Drive Collector paused mid-run by Admin; stopping cleanly between files.",
                  "warning"
                );
                remainingInFolder = Math.max(0, actionableCandidates.length - fileIdx);
                break;
              }
            }
            const sourceFolderId = file.parentFolderId || primaryRoot;
            const shortcode = extractStructuredShortcode(file.name);
            const ledgerNow = new Date().toISOString();

            // Bot 2 (Level 1): Ledger, Drive ID & multi-signal DB check before downloading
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
              if (uploadedFolderId && (await moveDriveFile(file.id, sourceFolderId, uploadedFolderId, accessToken))) {
                relocatedCount++;
                await env.DB.prepare(
                  "UPDATE drive_file_ledger SET status = 'relocated', relocated_folder = ?, updated_at = ? WHERE drive_file_id = ?"
                ).bind(config.uploadedFolderName, ledgerNow, file.id).run();
                stepLog("driveRelocatorBot", `Recovered relocation of ${file.name} into '${config.uploadedFolderName}'.`);
              }
              continue;
            }

            if (ledgerRow?.status === "duplicate" || ledgerRow?.status === "rejected") {
              if (skippedFolderId && (await moveDriveFile(file.id, sourceFolderId, skippedFolderId, accessToken))) {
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
              const moved = uploadedFolderId
                ? await moveDriveFile(file.id, sourceFolderId, uploadedFolderId, accessToken)
                : false;
              if (moved) relocatedCount++;
              await env.DB.prepare(`
                INSERT INTO drive_file_ledger (
                  drive_file_id, folder_id, file_name, shortcode, md5_checksum, status, meme_id, job_id, relocated_folder, match_confidence, match_reason, matched_meme_id, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 'idempotency_key', ?, ?)
                ON CONFLICT(drive_file_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
              `).bind(
                file.id,
                sourceFolderId,
                file.name,
                shortcode,
                file.md5Checksum || null,
                moved ? "relocated" : "uploaded",
                existingJobByKey.meme_id,
                existingJobByKey.job_id,
                moved ? config.uploadedFolderName : null,
                existingJobByKey.meme_id,
                ledgerNow
              ).run();
              skippedDuplicates++;
              stepLog("dedupSecurityBot", `${file.name} already registered earlier; cleaned up Drive location.`);
              continue;
            }

            // Strict confirmed duplicate check against D1 corpus & Drive ledger (never auto-skips ambiguous timestamps)
            const preDecision = classifyDriveCandidate(
              {
                fileName: file.name,
                mimeType: file.mimeType,
                md5Checksum: file.md5Checksum,
                driveFileId: file.id,
              },
              corpusIndex
            );

            if (preDecision.category === "confirmed_duplicate") {
              skippedDuplicates++;
              let moved = false;
              if (skippedFolderId) {
                moved = await moveDriveFile(file.id, sourceFolderId, skippedFolderId, accessToken);
              }
              await env.DB.prepare(`
                INSERT INTO drive_file_ledger (
                  drive_file_id, folder_id, file_name, shortcode, md5_checksum, status, error_message, relocated_folder, match_confidence, match_reason, matched_meme_id, updated_at
                ) VALUES (?, ?, ?, ?, ?, 'duplicate', ?, ?, 'confirmed', ?, ?, ?)
                ON CONFLICT(drive_file_id) DO UPDATE SET
                  status = 'duplicate',
                  error_message = excluded.error_message,
                  relocated_folder = COALESCE(excluded.relocated_folder, drive_file_ledger.relocated_folder),
                  match_confidence = excluded.match_confidence,
                  match_reason = excluded.match_reason,
                  matched_meme_id = excluded.matched_meme_id,
                  updated_at = excluded.updated_at
              `).bind(
                file.id,
                sourceFolderId,
                file.name,
                shortcode,
                file.md5Checksum || null,
                preDecision.reasonText,
                moved ? config.skippedFolderName : null,
                preDecision.reasonCode,
                preDecision.matchedMemeId,
                ledgerNow
              ).run();
              stepLog("dedupSecurityBot", `Skipped confirmed duplicate (zero download): ${file.name} — ${preDecision.reasonText}`, "warning");
              continue;
            }

            if (shortcode) {
              stepLog("dedupSecurityBot", `Shortcode [${shortcode}] on ${file.name} appears new by name; verifying byte fingerprint...`);
            }

            // Stream bytes & run Bot 2 Level 2 + Bot 3 R2 + intakeMeme + Bot 4 Relocate
            let tempR2Path: string | null = null;
            let claimedBatchId: string | null = null;
            let claimedBytes = 0;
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

              // Normalize R2 storage path extension to match sniffed bytes (e.g. WebP saved under .jpg)
              // while keeping original safe filename for display and shortcode provenance.
              const cleanBase = sanitizeFileName(file.name);
              const lowerName = file.name.toLowerCase();
              const extMatch = lowerName.match(/\.[a-z0-9]{2,5}$/);
              const declaredExt = extMatch ? extMatch[0] : "";
              const declaredExtMime = declaredExt ? ALLOWED_MEDIA[declaredExt] || null : null;
              const isCompatibleExt =
                !declaredExt ||
                declaredExtMime === sniffedMime ||
                ((declaredExt === ".heic" || declaredExt === ".heif") && sniffedMime === "image/heic");

              if (!isCompatibleExt && declaredExtMime && !declaredExtMime.startsWith("image/")) {
                throw new Error(`Unsupported file extension (${declaredExt}) for image bytes (${sniffedMime}).`);
              }

              const r2Ext = MIME_BY_EXT[sniffedMime] || ".jpg";
              const originalSafeName = isExtensionSupported(cleanBase)
                ? cleanBase
                : `${cleanBase}${r2Ext}`;
              const r2SafeFilename = isCompatibleExt && isExtensionSupported(cleanBase)
                ? cleanBase
                : `${cleanBase.replace(/\.[a-z0-9]{2,5}$/i, "") || "meme"}${r2Ext}`;

              // Claim slot in open rolling batch (up to 1,000 items across hours/days)
              const slot = await claimRollingBatchSlot(env.DB, "bot-drive", bytes.byteLength);
              const activeBatchId = slot.batchId;
              claimedBatchId = activeBatchId;
              claimedBytes = bytes.byteLength;
              batchId = activeBatchId;
              touchedBatchIds.add(activeBatchId);
              tempR2Path = `ingestion/${activeBatchId}/${sha256.slice(0, 16)}-${crypto.randomUUID()}-${r2SafeFilename}`;

              const putObj = await env.MEMES_BUCKET.put(tempR2Path, bytes, {
                httpMetadata: { contentType: sniffedMime },
              });
              if (putObj === null || (putObj && typeof putObj.size === "number" && putObj.size !== bytes.byteLength)) {
                throw new Error(`R2 upload integrity mismatch for ${tempR2Path}`);
              }

              const titleBase = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "Drive Meme";
              const titleWithCode = shortcode && !titleBase.includes(shortcode)
                ? `[${shortcode}] ${titleBase}`
                : titleBase;

              const intake = await intakeMeme(env, {
                storagePath: tempR2Path,
                source: "google_drive",
                batchId: activeBatchId,
                originalFilename: originalSafeName,
                title: titleWithCode.slice(0, 140),
                clientHash: sha256,
                preverifiedBytes: bytes,
                actor: "drive-automation-bot",
                idempotencyKey: `gdrive-${file.id}`,
                initialJobState: "queued",
                inputMethod: "google-drive",
                createPendingAiEval: true,
                rejectPreviouslyPurged: true,
              });

              if (!intake.ok) {
                await releaseRollingBatchSlot(env.DB, activeBatchId, bytes.byteLength);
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
                  movedToSkipped = await moveDriveFile(file.id, sourceFolderId, skippedFolderId, accessToken);
                }

                await env.DB.prepare(`
                  INSERT INTO drive_file_ledger (
                    drive_file_id, folder_id, file_name, shortcode, md5_checksum, sha256, byte_size, mime_type,
                    status, error_message, relocated_folder, batch_id, match_confidence, match_reason, matched_meme_id, updated_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT(drive_file_id) DO UPDATE SET
                    sha256 = excluded.sha256, status = excluded.status, error_message = excluded.error_message,
                    relocated_folder = excluded.relocated_folder,
                    match_confidence = excluded.match_confidence, match_reason = excluded.match_reason,
                    matched_meme_id = excluded.matched_meme_id, updated_at = excluded.updated_at
                `).bind(
                  file.id,
                  sourceFolderId,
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
                  isDup ? "confirmed" : "none",
                  intake.rejectReason || "rejected",
                  intake.matchedMemeId || null,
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

              stepLog(
                "storageBatchPackerBot",
                `Saved ${file.name}${shortcode ? ` [${shortcode}]` : ""} -> R2 & D1 Draft (${intake.memeId}).`
              );

              // Bot 4: Relocate to _Uploaded_Memes strictly AFTER R2 + D1 Draft confirmation
              let relocated = false;
              if (uploadedFolderId) {
                relocated = await moveDriveFile(file.id, sourceFolderId, uploadedFolderId, accessToken);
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
                  status, meme_id, job_id, batch_id, relocated_folder, match_confidence, match_reason, matched_meme_id, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none', 'ingested_new', ?, ?)
                ON CONFLICT(drive_file_id) DO UPDATE SET
                  sha256 = excluded.sha256,
                  status = excluded.status,
                  meme_id = excluded.meme_id,
                  job_id = excluded.job_id,
                  batch_id = excluded.batch_id,
                  relocated_folder = excluded.relocated_folder,
                  match_confidence = excluded.match_confidence,
                  match_reason = excluded.match_reason,
                  matched_meme_id = excluded.matched_meme_id,
                  error_message = NULL,
                  updated_at = excluded.updated_at
              `).bind(
                file.id,
                sourceFolderId,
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
                intake.memeId || null,
                new Date().toISOString()
              ).run();
            } catch (fileErr) {
              errorCount++;
              if (claimedBatchId && !didCreateMeme) {
                await releaseRollingBatchSlot(env.DB, claimedBatchId, claimedBytes);
              }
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
                sourceFolderId,
                file.name,
                shortcode,
                file.md5Checksum || null,
                errMsg.slice(0, 300),
                new Date().toISOString()
              ).run().catch(() => undefined);
            }
          }

          for (const touchedId of touchedBatchIds) {
            await refreshBatchStatus(env.DB, touchedId).catch(() => undefined);
          }
        }
      }
    }

    // ---------------------------------------------------------------
    // PART B: Autonomous AI Judge Bot (Draft -> Archive)
    // Strictly decoupled from scheduled Drive Collector crons so Bot 1 never triggers Bot 2 unexpectedly.
    // ---------------------------------------------------------------
    const allowAutoAiHere =
      mode === "ai_only" ||
      (mode === "full" && trigger !== "cron" && config.aiAutoReview);
    const aiEnabledForTrigger = trigger === "manual_admin" || pauseState.ai_curator_enabled;
    if (mode !== "ingest_only" && allowAutoAiHere && aiEnabledForTrigger) {
      const aiRes = await runBatchAiReviewPulse(env, {
        maxItems: maxAi,
        aiFallbackEnabled: config.aiFallbackEnabled,
        actor: "ai-judge",
        force: options.force,
        lockOwner: options.lockOwner,
        allowWhenPaused: trigger === "manual_admin",
      });
      if (aiRes.busy && mode === "ai_only") {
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
          message: "Another AI Judge run is already active (overlap prevented).",
          logs,
        };
      }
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
    if (mode !== "ai_only") {
      await releaseBotLease(env.DB, "drive_collector", leaseOwner, {
        status: errorCount > 0 ? "error" : "idle",
        resultText: finalMessage,
        errorText: errorCount > 0 ? finalMessage : null,
      });
      await env.DB.prepare(`
        UPDATE drive_ingestion_config
        SET lease_owner = NULL, lease_expires_at = NULL
        WHERE id = 'default' AND lease_owner = ?
      `).bind(leaseOwner).run().catch(() => undefined);
    }
  }
}

export interface DriveAuditItem {
  drive_file_id: string;
  file_name: string;
  parent_folder_id: string;
  parent_folder_name?: string;
  category: DuplicateMatchDecision["category"];
  confidence: DuplicateMatchDecision["confidence"];
  reason_code: string;
  reason: string;
  matched_meme_id: string | null;
  in_reference_list: boolean;
  moved_to_folder?: string | null;
}

export interface DriveAuditResult {
  success: boolean;
  ok: boolean;
  execute_move: boolean;
  target_folder_name: string;
  scanned_folders_count: number;
  folder_reports: FolderScanReport[];
  detected_in_drive: number;
  confirmed_duplicates_count: number;
  genuinely_new_count: number;
  uncertain_manual_review_count: number;
  invalid_count: number;
  moved_count: number;
  remaining_to_move: number;
  has_more_moves: boolean;
  confirmed_duplicates: DriveAuditItem[];
  uncertain_manual_review: DriveAuditItem[];
  genuinely_new_samples: DriveAuditItem[];
  uncertain_file_ids: string[];
  error?: string;
  error_code?: DriveErrorInfo["error_code"] | "auth_error" | "no_folder";
  enable_api_url?: string;
}

/**
 * Safely compares live Google Drive folder contents against D1 (memes, ingestion_jobs,
 * meme_purge_log, drive_file_ledger) and an optional .txt filename reference list.
 * Never alters existing memes, R2 objects, or curation votes, and moves ONLY confirmed duplicates
 * when executeMove === true.
 */
export async function runDriveDuplicateAudit(
  env: Env,
  options: {
    referenceFilenames?: string[];
    executeMove?: boolean;
    targetFolderName?: string;
    maxMoves?: number;
  } = {}
): Promise<DriveAuditResult> {
  await ensureDriveAutomationTables(env.DB);
  const cfg = await loadDriveConfig(env);
  const targetFolderName = (options.targetFolderName || "already_uploaded").trim().slice(0, 80) || "already_uploaded";
  const executeMove = Boolean(options.executeMove);
  const maxMoves = Math.max(1, Math.min(35, options.maxMoves ?? 25));

  const primaryRoot = (cfg.folderId || cfg.extraFolderIds[0] || "").trim();
  if (!primaryRoot) {
    return {
      success: false,
      ok: false,
      execute_move: executeMove,
      target_folder_name: targetFolderName,
      scanned_folders_count: 0,
      folder_reports: [],
      detected_in_drive: 0,
      confirmed_duplicates_count: 0,
      genuinely_new_count: 0,
      uncertain_manual_review_count: 0,
      invalid_count: 0,
      moved_count: 0,
      remaining_to_move: 0,
      has_more_moves: false,
      confirmed_duplicates: [],
      uncertain_manual_review: [],
      genuinely_new_samples: [],
      uncertain_file_ids: [],
      error: "No Google Drive Folder ID is configured.",
      error_code: "no_folder",
    };
  }

  let accessToken = "";
  let email = cfg.serviceAccountEmail;
  try {
    const auth = await getGoogleDriveAuth(env, cfg.decryptedServiceAccount);
    accessToken = auth.accessToken;
    email = auth.email;
  } catch (err) {
    return {
      success: false,
      ok: false,
      execute_move: executeMove,
      target_folder_name: targetFolderName,
      scanned_folders_count: 0,
      folder_reports: [],
      detected_in_drive: 0,
      confirmed_duplicates_count: 0,
      genuinely_new_count: 0,
      uncertain_manual_review_count: 0,
      invalid_count: 0,
      moved_count: 0,
      remaining_to_move: 0,
      has_more_moves: false,
      confirmed_duplicates: [],
      uncertain_manual_review: [],
      genuinely_new_samples: [],
      uncertain_file_ids: [],
      error: boundError(err, "Google Drive authentication failed."),
      error_code: "auth_error",
    };
  }

  const scan = await scanDriveSourceFolders(cfg, accessToken, email, {
    primaryFolderId: primaryRoot,
    extraFolderIds: cfg.folderId ? cfg.extraFolderIds : cfg.extraFolderIds.slice(1),
    maxPagesPerFolder: 10,
    pageSize: 200,
  });

  if (scan.files.length === 0 && scan.firstError) {
    return {
      success: false,
      ok: false,
      execute_move: executeMove,
      target_folder_name: targetFolderName,
      scanned_folders_count: scan.folderReports.length,
      folder_reports: scan.folderReports,
      detected_in_drive: 0,
      confirmed_duplicates_count: 0,
      genuinely_new_count: 0,
      uncertain_manual_review_count: 0,
      invalid_count: 0,
      moved_count: 0,
      remaining_to_move: 0,
      has_more_moves: false,
      confirmed_duplicates: [],
      uncertain_manual_review: [],
      genuinely_new_samples: [],
      uncertain_file_ids: [],
      error: scan.firstError.message,
      error_code: scan.firstError.error_code,
      enable_api_url: scan.firstError.enable_api_url,
    };
  }

  const corpusIndex = await loadCorpusLookupIndex(env.DB);
  const refLookup = options.referenceFilenames?.length
    ? buildReferenceLookup(options.referenceFilenames)
    : undefined;

  const confirmed: DriveAuditItem[] = [];
  const uncertain: DriveAuditItem[] = [];
  const genuinelyNew: DriveAuditItem[] = [];
  let invalidCount = 0;

  for (const file of scan.files) {
    const decision = classifyDriveCandidate(
      {
        fileName: file.name,
        mimeType: file.mimeType,
        md5Checksum: file.md5Checksum,
        driveFileId: file.id,
      },
      corpusIndex,
      refLookup
    );

    const item: DriveAuditItem = {
      drive_file_id: file.id,
      file_name: file.name,
      parent_folder_id: file.parentFolderId || primaryRoot,
      parent_folder_name: file.parentFolderName,
      category: decision.category,
      confidence: decision.confidence,
      reason_code: decision.reasonCode,
      reason: decision.reasonText,
      matched_meme_id: decision.matchedMemeId,
      in_reference_list: decision.inReferenceList,
    };

    if (decision.category === "confirmed_duplicate") confirmed.push(item);
    else if (decision.category === "uncertain_manual_review") uncertain.push(item);
    else if (decision.category === "genuinely_new") genuinelyNew.push(item);
    else invalidCount++;
  }

  let movedCount = 0;
  let remainingToMove = confirmed.length;

  if (executeMove && confirmed.length > 0) {
    const destFolderId = await ensureSubfolder(
      primaryRoot,
      targetFolderName,
      null,
      accessToken,
      null,
      env
    );

    if (!destFolderId) {
      return {
        success: false,
        ok: false,
        execute_move: true,
        target_folder_name: targetFolderName,
        scanned_folders_count: scan.folderReports.length,
        folder_reports: scan.folderReports,
        detected_in_drive: scan.files.length,
        confirmed_duplicates_count: confirmed.length,
        genuinely_new_count: genuinelyNew.length,
        uncertain_manual_review_count: uncertain.length,
        invalid_count: invalidCount,
        moved_count: 0,
        remaining_to_move: confirmed.length,
        has_more_moves: true,
        confirmed_duplicates: confirmed.slice(0, 100),
        uncertain_manual_review: uncertain.slice(0, 100),
        genuinely_new_samples: genuinelyNew.slice(0, 60),
        uncertain_file_ids: uncertain.map((u) => u.drive_file_id),
        error: `Could not locate or create target folder "${targetFolderName}" inside parent Drive folder (Editor access needed).`,
        error_code: "permission_denied",
      };
    }

    const toMove = confirmed.slice(0, maxMoves);
    for (const item of toMove) {
      const okMove = await moveDriveFile(item.drive_file_id, item.parent_folder_id, destFolderId, accessToken);
      if (okMove) {
        movedCount++;
        item.moved_to_folder = targetFolderName;
        await env.DB.prepare(`
          INSERT INTO drive_file_ledger (
            drive_file_id, folder_id, file_name, shortcode, status, relocated_folder,
            match_confidence, match_reason, matched_meme_id, error_message, updated_at
          ) VALUES (?, ?, ?, ?, 'duplicate', ?, 'confirmed', ?, ?, ?, ?)
          ON CONFLICT(drive_file_id) DO UPDATE SET
            status = 'duplicate',
            relocated_folder = excluded.relocated_folder,
            match_confidence = excluded.match_confidence,
            match_reason = excluded.match_reason,
            matched_meme_id = excluded.matched_meme_id,
            error_message = excluded.error_message,
            updated_at = excluded.updated_at
        `).bind(
          item.drive_file_id,
          item.parent_folder_id,
          item.file_name,
          extractStructuredShortcode(item.file_name),
          targetFolderName,
          item.reason_code,
          item.matched_meme_id,
          item.reason,
          new Date().toISOString()
        ).run().catch(() => undefined);
      }
    }
    remainingToMove = Math.max(0, confirmed.length - movedCount);
  }

  return {
    success: true,
    ok: true,
    execute_move: executeMove,
    target_folder_name: targetFolderName,
    scanned_folders_count: scan.folderReports.length,
    folder_reports: scan.folderReports,
    detected_in_drive: scan.files.length,
    confirmed_duplicates_count: confirmed.length,
    genuinely_new_count: genuinelyNew.length,
    uncertain_manual_review_count: uncertain.length,
    invalid_count: invalidCount,
    moved_count: movedCount,
    remaining_to_move: remainingToMove,
    has_more_moves: executeMove && remainingToMove > 0,
    confirmed_duplicates: confirmed.slice(0, 120),
    uncertain_manual_review: uncertain.slice(0, 120),
    genuinely_new_samples: genuinelyNew.slice(0, 80),
    uncertain_file_ids: uncertain.map((u) => u.drive_file_id).slice(0, 200),
  };
}

/**
 * Bounded byte SHA-256 verification for uncertain Drive files (read-only against R2 & memes).
 * Caches computed SHA-256 into drive_file_ledger so subsequent dry-runs automatically promote
 * legacy hash matches to confirmed_duplicate without ever writing to memes or R2.
 */
export async function hashCheckUncertainDriveFiles(
  env: Env,
  options: { driveFileIds: string[]; maxChecks?: number }
): Promise<{
  success: boolean;
  checked: number;
  newly_confirmed: number;
  results: Array<{
    drive_file_id: string;
    file_name: string;
    sha256: string | null;
    confirmed_duplicate: boolean;
    matched_meme_id: string | null;
    reason: string;
  }>;
  error?: string;
}> {
  await ensureDriveAutomationTables(env.DB);
  const cfg = await loadDriveConfig(env);
  const ids = (options.driveFileIds || []).map((s) => String(s || "").trim()).filter(Boolean);
  const limit = Math.max(1, Math.min(10, options.maxChecks ?? 8));
  const slice = ids.slice(0, limit);
  if (slice.length === 0) {
    return { success: true, checked: 0, newly_confirmed: 0, results: [] };
  }

  const auth = await getGoogleDriveAuth(env, cfg.decryptedServiceAccount);
  const corpusIndex = await loadCorpusLookupIndex(env.DB);
  const results: Array<{
    drive_file_id: string;
    file_name: string;
    sha256: string | null;
    confirmed_duplicate: boolean;
    matched_meme_id: string | null;
    reason: string;
  }> = [];
  let newlyConfirmed = 0;

  for (const fileId of slice) {
    try {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,md5Checksum,parents&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${auth.accessToken}` } }
      );
      if (!metaRes.ok) {
        results.push({
          drive_file_id: fileId,
          file_name: fileId,
          sha256: null,
          confirmed_duplicate: false,
          matched_meme_id: null,
          reason: `Metadata check failed (HTTP ${metaRes.status})`,
        });
        continue;
      }
      const meta = (await metaRes.json()) as { id: string; name: string; md5Checksum?: string; parents?: string[] };
      const dlRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${auth.accessToken}` } }
      );
      if (!dlRes.ok) {
        results.push({
          drive_file_id: fileId,
          file_name: meta.name,
          sha256: null,
          confirmed_duplicate: false,
          matched_meme_id: null,
          reason: `Download failed (HTTP ${dlRes.status})`,
        });
        continue;
      }
      const bytes = new Uint8Array(await dlRes.arrayBuffer());
      const sha256 = await computeSha256(bytes);
      const decision = classifyDriveCandidate(
        {
          fileName: meta.name,
          md5Checksum: meta.md5Checksum,
          sha256,
          driveFileId: meta.id,
        },
        corpusIndex
      );

      const isConfirmed = decision.category === "confirmed_duplicate";
      if (isConfirmed) newlyConfirmed++;

      await env.DB.prepare(`
        INSERT INTO drive_file_ledger (
          drive_file_id, folder_id, file_name, shortcode, md5_checksum, sha256,
          status, match_confidence, match_reason, matched_meme_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(drive_file_id) DO UPDATE SET
          sha256 = excluded.sha256,
          match_confidence = excluded.match_confidence,
          match_reason = excluded.match_reason,
          matched_meme_id = excluded.matched_meme_id,
          updated_at = excluded.updated_at
      `).bind(
        meta.id,
        meta.parents?.[0] || cfg.folderId || "unknown",
        meta.name,
        extractStructuredShortcode(meta.name),
        meta.md5Checksum || null,
        sha256,
        isConfirmed ? "duplicate" : "discovered",
        decision.confidence,
        decision.reasonCode,
        decision.matchedMemeId,
        new Date().toISOString()
      ).run().catch(() => undefined);

      results.push({
        drive_file_id: meta.id,
        file_name: meta.name,
        sha256,
        confirmed_duplicate: isConfirmed,
        matched_meme_id: decision.matchedMemeId,
        reason: decision.reasonText,
      });
    } catch (err) {
      results.push({
        drive_file_id: fileId,
        file_name: fileId,
        sha256: null,
        confirmed_duplicate: false,
        matched_meme_id: null,
        reason: boundError(err, "Hash check failed"),
      });
    }
  }

  return {
    success: true,
    checked: results.length,
    newly_confirmed: newlyConfirmed,
    results,
  };
}
