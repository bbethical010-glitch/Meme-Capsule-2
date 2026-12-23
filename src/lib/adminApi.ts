import type { AdminMeme } from "./adminCollection";

type AdminMemeResponse = {
  meme: AdminMeme;
};

type AdminMemesResponse = {
  memes: AdminMeme[];
};

type AdminUploadResponse = {
  url: string;
  storage_path: string;
  source_link: string;
  media_type: AdminMeme["media_type"];
};

export type IngestionEvaluation = {
  judge_key: "judge4" | "judge5";
  provider_key: string | null;
  model: string | null;
  state: string;
  attempt_count: number;
  decision: string | null;
  topics: string[];
  tone: string | null;
  humour_mechanisms: string[];
  confidence: number | null;
  reasoning: string | null;
  error_code: string | null;
  error_message: string | null;
  finished_at: string | null;
};

export type IngestionItemStatus = {
  job_id: string;
  idempotency_key: string;
  batch_id: string;
  meme_id: string;
  original_filename: string;
  title: string;
  content_hash: string;
  byte_size: number;
  mime_type: string;
  upload_state: string;
  state: string;
  storage_path: string | null;
  url: string;
  duplicate_warning: string | null;
  error_code: string | null;
  error_message: string | null;
  attempt_count: number;
  completed_at: string | null;
  evaluations: IngestionEvaluation[];
};

export type IngestionBatchStatus = {
  batch: {
    id: string;
    idempotency_key: string;
    actor_id: string;
    actor_name: string | null;
    status: string;
    total_items: number;
    total_bytes: number;
    uploaded_items?: number;
    upload_failed_items?: number;
    ready_items: number;
    failed_items: number;
    ai_failed_items?: number;
    created_at: string;
    updated_at: string;
    completed_at: string | null;
  };
  storage_usage?: {
    total_bytes: number;
    total_files: number;
  };
  items: IngestionItemStatus[];
};

const authHeaders = (adminToken: string) => ({
  Authorization: `Bearer ${adminToken}`,
  "X-Admin-Token": adminToken
});

const parseJsonResponse = async <T>(response: Response): Promise<T> => {
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };

  if (!response.ok) {
    throw new Error(payload.error || `Request failed with ${response.status}`);
  }

  return payload as T;
};

export const listBackendMemes = async (adminToken: string) => {
  const response = await fetch("/api/admin/memes", {
    headers: authHeaders(adminToken),
    cache: "no-store"
  });
  const payload = await parseJsonResponse<AdminMemesResponse>(response);
  return payload.memes;
};

export const saveBackendMeme = async (
  adminToken: string,
  meme: AdminMeme,
  originalId?: string | null
) => {
  const response = await fetch("/api/admin/memes", {
    method: originalId ? "PATCH" : "POST",
    headers: {
      ...authHeaders(adminToken),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ meme, originalId })
  });
  const payload = await parseJsonResponse<AdminMemeResponse>(response);
  return payload.meme;
};

export const archiveBackendMeme = async (adminToken: string, id: string) => {
  const response = await fetch("/api/admin/memes", {
    method: "DELETE",
    headers: {
      ...authHeaders(adminToken),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ id })
  });
  const payload = await parseJsonResponse<AdminMemeResponse>(response);
  return payload.meme;
};

export const uploadBackendMemeFile = async (adminToken: string, file: File) => {
  const body = new FormData();
  body.append("file", file);

  const response = await fetch("/api/admin/upload", {
    method: "POST",
    headers: authHeaders(adminToken),
    body
  });
  return parseJsonResponse<AdminUploadResponse>(response);
};

export type SyncR2Response = {
  success: boolean;
  dry_run?: boolean;
  phase?: "r2" | "verify_drafts";
  next_phase?: "r2" | "verify_drafts" | "done";
  added: number;
  rejected: number;
  rejected_by_reason?: Record<string, number>;
  skipped: number;
  deleted?: number;
  drafts_verified?: number;
  drafts_failed?: number;
  unverified_drafts_remaining?: number;
  remaining_in_chunk?: number;
  has_more: boolean;
  next_cursor: string | null;
  next_start_after?: string | null;
  duration_ms?: number;
  total_r2_objects?: number;
};

export const syncR2ToD1 = async (
  adminToken: string,
  options: {
    cursor?: string | null;
    start_after?: string | null;
    dry_run?: boolean;
    phase?: "r2" | "verify_drafts";
  } = {}
) => {
  const response = await fetch("/api/admin/sync-r2", {
    method: "POST",
    headers: {
      ...authHeaders(adminToken),
      "Content-Type": "application/json"
    },
    body: JSON.stringify(options),
    cache: "no-store"
  });
  return parseJsonResponse<SyncR2Response>(response);
};

export const hardDeleteBackendMemes = async (adminToken: string, ids: string[]) => {
  const response = await fetch("/api/admin/memes/hard-delete", {
    method: "POST",
    headers: {
      ...authHeaders(adminToken),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ ids })
  });
  const payload = await parseJsonResponse<{ success: boolean; deletedCount: number; message: string }>(response);
  return payload;
};

const ingestionHeaders = (adminToken: string, contentType?: string) => ({
  ...authHeaders(adminToken),
  ...(contentType ? { "Content-Type": contentType } : {})
});

export const createIngestionBatch = async (
  adminToken: string,
  payload: {
    idempotency_key: string;
    items: Array<{
      idempotency_key: string;
      meme_id: string;
      original_filename: string;
      title: string;
      content_hash: string;
      byte_size: number;
      mime_type: string;
      media_type: "image";
    }>;
  }
) => {
  const response = await fetch("/api/admin/ingestion/batches", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify(payload),
    cache: "no-store"
  });
  return parseJsonResponse<IngestionBatchStatus>(response);
};

export const getIngestionBatch = async (adminToken: string, batchId: string) => {
  const response = await fetch(`/api/admin/ingestion/batches?id=${encodeURIComponent(batchId)}`, {
    headers: ingestionHeaders(adminToken),
    cache: "no-store"
  });
  return parseJsonResponse<IngestionBatchStatus>(response);
};

export type UploadReceipt = {
  success: boolean;
  job_id: string;
  meme_id: string;
  upload_state: string;
  storage_path?: string;
  url?: string;
};

export const refreshIngestionBatch = async (adminToken: string, batchId: string) => {
  const response = await fetch("/api/admin/ingestion/batches", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify({ action: "refresh_status", batch_id: batchId }),
    cache: "no-store"
  });
  return parseJsonResponse<IngestionBatchStatus>(response);
};

export const uploadIngestionItem = (
  adminToken: string,
  batchId: string,
  jobId: string,
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<UploadReceipt & { recoverable?: boolean; storage_path?: string }> => {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/ingestion/upload");
    const headers = ingestionHeaders(adminToken);
    for (const [key, val] of Object.entries(headers)) {
      xhr.setRequestHeader(key, val);
    }
    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onProgress(e.loaded, e.total);
        }
      };
    }
    xhr.onload = () => {
      try {
        const payload = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(payload);
        } else {
          reject(new Error(payload.error || `Upload failed with HTTP ${xhr.status}`));
        }
      } catch {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({} as any);
        } else {
          reject(new Error(`Upload failed with HTTP ${xhr.status}`));
        }
      }
    };
    xhr.onerror = () => reject(new Error("Network error during file upload."));
    xhr.ontimeout = () => reject(new Error("Timeout during file upload."));

    const body = new FormData();
    body.append("batch_id", batchId);
    body.append("job_id", jobId);
    body.append("file", file, file.name);
    xhr.send(body);
  });
};

export const processIngestionItem = async (adminToken: string, jobId: string) => {
  const response = await fetch("/api/admin/ingestion/process", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify({ job_id: jobId }),
    cache: "no-store"
  });
  return parseJsonResponse<IngestionBatchStatus & { busy?: boolean }>(response);
};

export const retryIngestionItems = async (adminToken: string, jobIds: string[]) => {
  const response = await fetch("/api/admin/ingestion/retry", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify({ job_ids: jobIds }),
    cache: "no-store"
  });
  return parseJsonResponse<{ success: boolean; reset_jobs: number; batches: IngestionBatchStatus[] }>(response);
};

export type DuplicateConflictInfo = {
  content_hash: string;
  existing_job_id: string;
  existing_meme_id: string;
  existing_title: string;
  existing_filename: string;
  existing_size: number;
  existing_mime_type: string;
  existing_status: string;
  existing_url: string;
  match_reason: string;
};

export type IngestionBatchSummary = {
  id: string;
  idempotency_key: string;
  actor_id?: string;
  actor_name: string;
  source?: string | null;
  source_category?: "google_drive" | "r2_sync" | "admin_portal" | "legacy";
  source_label?: string;
  display_name?: string;
  batch_kind?: string;
  max_items?: number;
  batch_sealed?: boolean;
  is_open_rolling?: boolean;
  status: "queued" | "open" | "processing" | "partial" | "complete" | "failed" | "cancelled";
  raw_status?: string;
  total_items: number;
  uploaded_items: number;
  upload_failed_items: number;
  curated_purged_items?: number;
  ignored_mime_mismatch_items?: number;
  total_bytes: number;
  uploaded_bytes: number;
  created_at: string;
  updated_at?: string | null;
  completed_at: string | null;
};

export const checkIngestionDuplicates = async (adminToken: string, hashes: string[]) => {
  const response = await fetch("/api/admin/ingestion/batches", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify({ action: "check_duplicates", hashes }),
    cache: "no-store"
  });
  return parseJsonResponse<{ conflicts: DuplicateConflictInfo[] }>(response);
};

export const listIngestionBatches = async (adminToken: string, limit = 20, offset = 0) => {
  const response = await fetch(`/api/admin/ingestion/batches?limit=${limit}&offset=${offset}`, {
    headers: ingestionHeaders(adminToken),
    cache: "no-store"
  });
  return parseJsonResponse<{ batches: IngestionBatchSummary[] }>(response);
};

export const deleteIngestionBatch = async (adminToken: string, batchId: string) => {
  const response = await fetch(`/api/admin/ingestion/batches?id=${encodeURIComponent(batchId)}`, {
    method: "DELETE",
    headers: ingestionHeaders(adminToken),
    cache: "no-store"
  });
  return parseJsonResponse<{ success: boolean; deleted_batch_id: string; purged_jobs_count: number }>(response);
};

export type VaultViewMode =
  | "extra-large-grid"
  | "medium-grid"
  | "compact-grid"
  | "list"
  | "detailed-list";

export type VaultQuery = {
  batch_id?: string;
  page?: number;
  per_page?: number;
  q?: string;
  status?: "all" | "active" | "draft" | "archive" | "archived" | "conflict" | "excluded";
  curation_status?: "all" | "keep" | "excluded" | "conflict" | "unreviewed";
  nsfw?: "all" | "safe" | "nsfw";
  sort_by?: "uploaded_at" | "title" | "id" | "likes_count";
  sort_dir?: "asc" | "desc";
  stats?: boolean;
};

export type VaultStats = {
  total: number;
  live_corpus?: number;
  purged?: number;
  active: number;
  drafts: number;
  archived: number;
  excluded: number;
  nsfw: number;
};

export type VaultResponse = {
  memes: AdminMeme[];
  pagination: {
    page: number;
    per_page: number;
    total_count: number;
    total_pages: number;
  };
  stats?: VaultStats;
  config?: {
    hasR2PublicUrl?: boolean;
    hasDatabase?: boolean;
  };
};

export const fetchVaultMemes = async (adminToken: string, query?: VaultQuery): Promise<VaultResponse> => {
  const params = new URLSearchParams();
  if (query) {
    if (query.batch_id) params.set("batch_id", query.batch_id);
    if (query.page) params.set("page", String(query.page));
    if (query.per_page) params.set("per_page", String(query.per_page));
    if (query.q) params.set("q", query.q);
    if (query.status && query.status !== "all") params.set("status", query.status);
    if (query.curation_status && query.curation_status !== "all") params.set("curation_status", query.curation_status);
    if (query.nsfw && query.nsfw !== "all") params.set("nsfw", query.nsfw);
    if (query.sort_by) params.set("sort_by", query.sort_by);
    if (query.sort_dir) params.set("sort_dir", query.sort_dir);
    if (query.stats !== undefined) params.set("stats", query.stats ? "1" : "0");
  }

  const queryString = params.toString();
  const url = `/api/admin/memes${queryString ? `?${queryString}` : ""}`;
  const response = await fetch(url, {
    headers: authHeaders(adminToken),
    cache: "no-store"
  });
  return parseJsonResponse<VaultResponse>(response);
};

export interface DriveAutomationConfigData {
  folder_id: string;
  extra_folder_ids: string[];
  scan_subfolders: boolean;
  folder_id_source: "db" | "env" | "none";
  uploaded_folder_name: string;
  skipped_folder_name: string;
  duplicate_action: "move_to_skipped" | "leave_in_folder";
  enabled: boolean;
  cadence_minutes: number;
  ai_auto_review: boolean;
  ai_fallback_enabled: boolean;
  service_account_configured: boolean;
  service_account_email: string | null;
  service_account_source: "custom_db" | "drive_secret" | "firebase_secret" | "none";
  last_run_at: string | null;
  last_run_status: string | null;
  last_run_summary: Record<string, unknown> | null;
  updated_at: string | null;
}

export interface DriveConfigOverviewResponse {
  bot_status?: BotStatusOverviewResponse;
  success: boolean;
  config: DriveAutomationConfigData;
  ledger_stats: {
    total: number;
    relocated: number;
    awaiting_move: number;
    duplicate: number;
    rejected: number;
    error: number;
  };
  pending_drafts_for_ai: number;
  unread_notifications: number;
  recent_files: Array<{
    drive_file_id: string;
    file_name: string;
    shortcode: string | null;
    status: string;
    meme_id: string | null;
    relocated_folder: string | null;
    error_message: string | null;
    attempts: number;
    updated_at: string;
  }>;
}

export interface DrivePulseResponse {
  success: boolean;
  status: string;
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
  logs: Array<{
    timestamp: string;
    bot: string;
    severity: "info" | "warning" | "error";
    message: string;
  }>;
}

export interface AdminNotificationItem {
  id: string;
  created_at: string;
  read_at: string | null;
  severity: "success" | "info" | "warning" | "error" | "fatal";
  category: string;
  title: string;
  message: string;
  batch_id: string | null;
  details_json: string | null;
}

export const getDriveAutomationOverview = async (adminToken: string, signal?: AbortSignal) => {
  const response = await fetch("/api/admin/ingestion/drive-config?include_bots=1", {
    signal,
    headers: ingestionHeaders(adminToken),
    cache: "no-store"
  });
  return parseJsonResponse<DriveConfigOverviewResponse>(response);
};

export const saveDriveAutomationConfig = async (
  adminToken: string,
  payload: Partial<{
    folder_id: string | null;
    extra_folder_ids: string[] | string | null;
    scan_subfolders: boolean;
    uploaded_folder_name: string;
    skipped_folder_name: string;
    duplicate_action: "move_to_skipped" | "leave_in_folder";
    enabled: boolean;
    cadence_minutes: number;
    ai_auto_review: boolean;
    ai_fallback_enabled: boolean;
    service_account_json: string | null;
    clear_service_account: boolean;
  }>
) => {
  const response = await fetch("/api/admin/ingestion/drive-config", {
    method: "PUT",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify(payload),
    cache: "no-store"
  });
  return parseJsonResponse<{ success: boolean; config: DriveAutomationConfigData }>(response);
};

export interface DriveFolderScanReport {
  folder_id: string;
  folder_name?: string;
  ok: boolean;
  can_edit: boolean;
  pending_images: number;
  uploaded_subfolder_exists: boolean;
  error?: string;
  error_code?: string;
  enable_api_url?: string;
}

export const testDriveFolderConnectionApi = async (
  adminToken: string,
  payload: { folder_id?: string; extra_folder_ids?: string[] | string; service_account_json?: string } = {}
) => {
  const response = await fetch("/api/admin/ingestion/drive-config", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify({ action: "test_connection", ...payload }),
    cache: "no-store"
  });
  return response.json() as Promise<{
    ok: boolean;
    folder_id: string;
    folder_name?: string;
    service_account_email: string | null;
    pending_images: number;
    sample_files: string[];
    uploaded_subfolder_exists: boolean;
    scanned_folders_count?: number;
    folder_reports?: DriveFolderScanReport[];
    error?: string;
    error_code?: string;
    enable_api_url?: string;
  }>;
};

export interface DriveAuditItemData {
  drive_file_id: string;
  file_name: string;
  parent_folder_id: string;
  parent_folder_name?: string;
  category: "confirmed_duplicate" | "uncertain_manual_review" | "genuinely_new" | "invalid_or_error";
  confidence: "confirmed" | "uncertain" | "none";
  reason_code: string;
  reason: string;
  matched_meme_id: string | null;
  in_reference_list: boolean;
  moved_to_folder?: string | null;
}

export interface DriveAuditResponse {
  success: boolean;
  ok?: boolean;
  action?: string;
  execute_move?: boolean;
  target_folder_name?: string;
  scanned_folders_count?: number;
  folder_reports?: DriveFolderScanReport[];
  detected_in_drive?: number;
  confirmed_duplicates_count?: number;
  genuinely_new_count?: number;
  uncertain_manual_review_count?: number;
  invalid_count?: number;
  moved_count?: number;
  remaining_to_move?: number;
  has_more_moves?: boolean;
  confirmed_duplicates?: DriveAuditItemData[];
  uncertain_manual_review?: DriveAuditItemData[];
  genuinely_new_samples?: DriveAuditItemData[];
  uncertain_file_ids?: string[];
  // Offline reference audit fields
  total_lines?: number;
  confirmed_in_db?: number;
  not_found_in_db?: number;
  uncertain_samples?: Array<{ file_name: string; category: string; reason_code: string; reason: string; matched_meme_id: string | null }>;
  not_found_samples?: Array<{ file_name: string; category: string; reason_code: string; reason: string; matched_meme_id: string | null }>;
  confirmed_samples?: Array<{ file_name: string; category: string; reason_code: string; reason: string; matched_meme_id: string | null }>;
  // Bounded hash check fields
  checked?: number;
  newly_confirmed?: number;
  results?: Array<{
    drive_file_id: string;
    file_name: string;
    sha256: string | null;
    confirmed_duplicate: boolean;
    matched_meme_id: string | null;
    reason: string;
  }>;
  error?: string;
  error_code?: string;
  enable_api_url?: string;
}

export const runDriveDedupAuditApi = async (
  adminToken: string,
  payload: {
    action: "offline_reference_check" | "dry_run" | "move_confirmed" | "hash_check_uncertain";
    reference_filenames?: string[] | string;
    target_folder_name?: string;
    max_moves?: number;
    drive_file_ids?: string[];
    max_checks?: number;
  }
) => {
  const response = await fetch("/api/admin/ingestion/drive-dedup", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify(payload),
    cache: "no-store"
  });
  return response.json() as Promise<DriveAuditResponse>;
};

export const retryDriveErrorsApi = async (adminToken: string) => {
  const response = await fetch("/api/admin/ingestion/drive-config", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify({ action: "retry_ledger_errors" }),
    cache: "no-store"
  });
  return parseJsonResponse<{ success: boolean; reset_count: number }>(response);
};

export const runDriveAutomationPulseApi = async (
  adminToken: string,
  options: {
    mode?: "full" | "ingest_only" | "ai_only";
    max_files?: number;
    max_ai?: number;
    force?: boolean;
  } = {}
) => {
  const response = await fetch("/api/admin/ingestion/drive-cron", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify({ trigger: "manual_admin", ...options }),
    cache: "no-store"
  });
  return response.json() as Promise<DrivePulseResponse>;
};

export const fetchDriveNotificationsApi = async (adminToken: string, limit = 30) => {
  const response = await fetch(`/api/admin/ingestion/drive-notifications?limit=${limit}`, {
    headers: ingestionHeaders(adminToken),
    cache: "no-store"
  });
  return parseJsonResponse<{
    success: boolean;
    notifications: AdminNotificationItem[];
    unread_count: number;
    total: number;
  }>(response);
};

export const actOnDriveNotificationApi = async (
  adminToken: string,
  payload: { action: "mark_read" | "mark_all_read" | "clear_read"; id?: string }
) => {
  const response = await fetch("/api/admin/ingestion/drive-notifications", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify(payload),
    cache: "no-store"
  });
  return parseJsonResponse<{ success: boolean }>(response);
};

export interface BotScheduleStatusItem {
  bot_key: string;
  display_name: string;
  runner_platform: string;
  enabled: boolean;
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
}

export interface RollingBatchStatusData {
  batch_id: string;
  label: string;
  total_items: number;
  max_items: number;
  remaining_slots: number;
  sealed: boolean;
  uploaded_items?: number;
  curated_purged_items?: number;
  ready_items: number;
  failed_items: number;
  status: string;
  created_at: string;
  updated_at?: string | null;
}

export interface BotStatusOverviewResponse {
  success: boolean;
  paused?: boolean;
  pause_reason?: string;
  paused_bots_count?: number;
  automation_source?: string;
  server_now_utc: string;
  bots: BotScheduleStatusItem[];
  rolling_batch: RollingBatchStatusData | null;
  drafts_awaiting_ai: number;
  ai_threshold: number;
  should_trigger_ai: boolean;
}

export const getBotStatusApi = async (adminToken: string) => {
  const response = await fetch("/api/admin/ingestion/bot-status", {
    headers: ingestionHeaders(adminToken),
    cache: "no-store"
  });
  return parseJsonResponse<BotStatusOverviewResponse>(response);
};

export interface AdminAndroidAppConfig {
  minVersionCode: number;
  latestVersionCode: number;
  latestVersionName: string;
  forceUpdate: boolean;
  title: string;
  message: string;
  storeUrl: string;
}

export interface AdminPlaySyncSettings {
  packageName: string;
  autoSyncEnabled: boolean;
  autoEnforceMinVersion: boolean;
  autoNotifyEnabled: boolean;
  bufferHours: number;
  notifyTitle: string;
  notifyBody: string;
}

export interface AdminPlaySyncState {
  pendingVersionCode: number | null;
  pendingVersionName: string | null;
  pendingObservedAt: string | null;
  playTrackStatus: string | null;
  playUserFraction: number | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  lastNotifiedVersionCode: number | null;
  lastNotifiedAt: string | null;
}

export interface AdminAppConfigResponse {
  android: AdminAndroidAppConfig;
  playSync: AdminPlaySyncSettings;
  playState: AdminPlaySyncState;
  updated_at: string | null;
  source: "d1" | "default";
}

export interface PlayConsoleSyncResponse {
  success: boolean;
  action: string;
  dryRun: boolean;
  playRelease: {
    versionCode: number;
    versionName: string;
    status: string;
    userFraction: number | null;
  } | null;
  buffer: {
    requiredHours: number;
    elapsedHours: number;
    remainingHours: number;
    readyAt: string | null;
  } | null;
  notification: {
    attempted: number;
    sent: number;
    stalePruned: number;
    skippedReason?: string;
  } | null;
  config: AdminAppConfigResponse;
}

export const getAdminAppConfigApi = async (adminToken: string) => {
  const response = await fetch("/api/admin/app-config", {
    headers: authHeaders(adminToken),
    cache: "no-store"
  });
  return parseJsonResponse<AdminAppConfigResponse>(response);
};

export const saveAdminAppConfigApi = async (
  adminToken: string,
  android: AdminAndroidAppConfig,
  playSync?: AdminPlaySyncSettings
) => {
  const response = await fetch("/api/admin/app-config", {
    method: "PUT",
    headers: {
      ...authHeaders(adminToken),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ android, playSync }),
    cache: "no-store"
  });
  return parseJsonResponse<AdminAppConfigResponse & { success: boolean }>(response);
};

export const syncPlayConsoleNowApi = async (
  adminToken: string,
  options: { dryRun?: boolean; force?: boolean } = {}
) => {
  const response = await fetch("/api/admin/app-config/sync-play", {
    method: "POST",
    headers: {
      ...authHeaders(adminToken),
      "Content-Type": "application/json"
    },
    body: JSON.stringify(options),
    cache: "no-store"
  });
  return parseJsonResponse<PlayConsoleSyncResponse>(response);
};

export const postBotControlApi = async (
  adminToken: string,
  payload: {
    action: "configure" | "pause_all" | "resume_all" | "seal_batch" | "dispatch_github";
    bot_key?: string;
    enabled?: boolean;
    cadence_seconds?: number;
    threshold_trigger?: number;
    reset_next_run?: boolean;
    batch_id?: string;
    mode?: "ai_only" | "watchdog_only";
  }
) => {
  const response = await fetch("/api/admin/ingestion/bot-status", {
    method: "POST",
    headers: ingestionHeaders(adminToken, "application/json"),
    body: JSON.stringify(payload),
    cache: "no-store"
  });
  return response.json() as Promise<{
    success: boolean;
    error?: string;
    paused?: boolean;
    configured?: boolean;
    bot?: BotScheduleStatusItem;
    bots?: BotScheduleStatusItem[];
    rolling_batch?: RollingBatchStatusData | null;
  }>;
};
