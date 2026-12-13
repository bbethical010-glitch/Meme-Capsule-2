import type { Env } from "./d1r2";

export const INGESTION_MAX_ITEMS = 1000;
export const INGESTION_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const INGESTION_MAX_BATCH_BYTES = 2000 * 1024 * 1024;
export const INGESTION_MAX_AI_ATTEMPTS = 3;
export const INGESTION_LEASE_MS = 90_000;

const ID_PATTERN = /^[a-z0-9][a-z0-9-_]{2,80}$/i;
const HASH_PATTERN = /^[a-f0-9]{64}$/i;
const SUPPORTED_IMAGE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
  "image/bmp"
]);

export type BatchSourceCategory = "google_drive" | "r2_sync" | "admin_portal" | "legacy";

export type IngestionBatchRow = {
  id: string;
  idempotency_key: string;
  actor_id: string;
  actor_name: string | null;
  source?: string | null;
  batch_kind?: string | null;
  max_items?: number | null;
  batch_sealed?: number | null;
  status: string;
  raw_status?: string;
  total_items: number;
  total_bytes: number;
  ready_items: number;
  failed_items: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  uploaded_items?: number;
  upload_failed_items?: number;
  ai_failed_items?: number;
  curated_purged_items?: number;
  ignored_mime_mismatch_items?: number;
  source_category?: BatchSourceCategory;
  source_label?: string;
  display_name?: string;
  is_open_rolling?: boolean;
};

export type IngestionJobRow = {
  job_id: string;
  idempotency_key: string;
  batch_id: string;
  meme_id: string;
  original_filename: string;
  title: string;
  content_hash: string;
  byte_size: number;
  mime_type: string;
  media_type: string;
  duplicate_of_job_id: string | null;
  upload_state: string;
  state: string;
  storage_path: string | null;
  reject_reason?: string | null;
  error_code: string | null;
  error_message: string | null;
  attempt_count: number;
  lease_owner: string | null;
  lease_expires_at: string | null;
  next_attempt_at: string | null;
  last_attempt_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type IngestionEvaluationRow = {
  id: string;
  job_id: string;
  meme_id: string;
  judge_key: "judge4" | "judge5";
  provider_key: string | null;
  model: string | null;
  state: string;
  attempt_count: number;
  decision: string | null;
  topics: string;
  tone: string | null;
  humour_mechanisms: string;
  confidence: number | null;
  reasoning: string | null;
  result_json: string | null;
  error_code: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  next_attempt_at: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  created_at: string;
  updated_at: string;
};

export type IngestionBatchStatus = {
  batch: IngestionBatchRow;
  storage_usage?: {
    total_bytes: number;
    total_files: number;
  };
  items: Array<{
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
    evaluations: Array<{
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
    }>;
  }>;
};

let ingestionSchemaAvailable: boolean | null = null;

export const isValidId = (value: string) => ID_PATTERN.test(value);
export const isValidHash = (value: string) => HASH_PATTERN.test(value);

export const sanitizeFileName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120) || "meme-image";

export const normalizeTitle = (title: string, filename: string) =>
  (title || filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Untitled meme")
    .trim()
    .slice(0, 160);

export const isSupportedImageType = (mimeType: string) => SUPPORTED_IMAGE_TYPES.has(mimeType.toLowerCase());

export const detectImageMime = (bytes: Uint8Array): string | null => {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 6) {
    const header = new TextDecoder().decode(bytes.slice(0, 6));
    if (header === "GIF87a" || header === "GIF89a") return "image/gif";
  }
  if (bytes.length >= 12) {
    const riff = new TextDecoder().decode(bytes.slice(0, 4));
    const webp = new TextDecoder().decode(bytes.slice(8, 12));
    if (riff === "RIFF" && webp === "WEBP") return "image/webp";
  }
  if (bytes.length >= 12) {
    const boxType = new TextDecoder().decode(bytes.slice(4, 8));
    if (boxType === "ftyp") {
      const brandHeader = new TextDecoder().decode(bytes.slice(8, Math.min(bytes.length, 32))).toLowerCase();
      if (brandHeader.includes("avif") || brandHeader.includes("avis")) return "image/avif";
      if (
        brandHeader.includes("heic") ||
        brandHeader.includes("heix") ||
        brandHeader.includes("hevc") ||
        brandHeader.includes("hevx") ||
        brandHeader.includes("mif1") ||
        brandHeader.includes("msf1")
      ) {
        return "image/heic";
      }
    }
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  return null;
};

export const sha256Hex = async (bytes: ArrayBuffer | Uint8Array) => {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", view as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
};

export const boundError = (message: unknown, fallback = "Ingestion operation failed.") => {
  const value = message instanceof Error ? message.message : String(message || fallback);
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500) || fallback;
};

export const toPublicUrl = (env: Env, storagePath: string | null) => {
  if (!storagePath) return "";
  const base = (env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
  return base ? `${base}/${storagePath.replace(/^\/+/, "")}` : "";
};

export const hasIngestionSchema = async (db: D1Database) => {
  if (ingestionSchemaAvailable === true) return true;
  try {
    const result = await db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('ingestion_batches', 'ingestion_jobs', 'ingestion_ai_evaluations')"
    ).all<{ name: string }>();
    ingestionSchemaAvailable = new Set((result.results || []).map((row) => row.name)).size === 3;
  } catch {
    ingestionSchemaAvailable = false;
  }
  if (!ingestionSchemaAvailable) return false;
  return ingestionSchemaAvailable;
};

export const getIngestionJobState = async (db: D1Database, memeId: string) => {
  if (!(await hasIngestionSchema(db))) return null;
  const row = await db.prepare("SELECT state FROM ingestion_jobs WHERE meme_id = ?")
    .bind(memeId)
    .first<{ state: string }>();
  return row?.state || null;
};

export interface BatchPresentationInput {
  id: string;
  source?: string | null;
  batch_kind?: string | null;
  actor_id?: string | null;
  actor_name?: string | null;
  status: string;
  max_items?: number | null;
  batch_sealed?: number | null;
  total_items: number;
  uploaded_items: number;
  real_upload_failed_items: number;
  all_upload_failed_items: number;
  busy_items?: number;
}

export interface BatchPresentationMeta {
  source_category: BatchSourceCategory;
  source_label: string;
  display_name: string;
  is_rolling_drive: boolean;
  max_items: number;
  batch_sealed: boolean;
  is_open_rolling: boolean;
  effective_status: string;
  curated_purged_items: number;
  ignored_mime_mismatch_items: number;
}

/**
 * Computes consistent source category, human-friendly label, rolling capacity,
 * and effective status (distinguishing curated-purged memes and open rolling slots from real failures).
 */
export function buildBatchPresentation(input: BatchPresentationInput): BatchPresentationMeta {
  const actorId = (input.actor_id || "").toLowerCase();
  const idLower = input.id.toLowerCase();
  const src = (input.source || "").toLowerCase();

  const isRollingDrive =
    input.batch_kind === "rolling_drive" ||
    idLower.startsWith("batch-drive-") ||
    actorId === "bot-drive" ||
    src === "google_drive";

  const maxItems = Math.max(1, Number(input.max_items || INGESTION_MAX_ITEMS));
  const batchSealed = Number(input.batch_sealed || 0) === 1;
  const totalItems = Number(input.total_items || 0);
  const uploadedItems = Number(input.uploaded_items || 0);
  const realFailed = Number(input.real_upload_failed_items || 0);
  const allFailed = Number(input.all_upload_failed_items || 0);
  const busy = Number(input.busy_items || 0);

  const isOpenRolling = isRollingDrive && !batchSealed && totalItems < maxItems;
  const ignoredMimeMismatch = isRollingDrive ? Math.max(0, allFailed - realFailed) : 0;
  const curatedPurged = isRollingDrive
    ? Math.max(0, totalItems - uploadedItems - realFailed - busy)
    : 0;

  let sourceCategory: BatchSourceCategory = "admin_portal";
  let sourceLabel = "Admin Portal Upload";
  let displayName = "";

  if (isRollingDrive) {
    sourceCategory = "google_drive";
    sourceLabel = "Google Drive Bot";
    const match = input.id.match(/^batch-drive-(\d+)/i);
    const batchNum = match ? Number(match[1]) : null;
    displayName = batchNum
      ? `Google Drive Batch #${batchNum} (${isOpenRolling ? "Rolling" : "Sealed"})`
      : input.actor_name || "Google Drive Rolling Batch";
  } else if (
    src === "r2_sync" ||
    idLower.startsWith("batch-r2sync-") ||
    idLower.startsWith("r2-sync-") ||
    actorId.includes("r2sync")
  ) {
    sourceCategory = "r2_sync";
    sourceLabel = "Wrangler / R2 Sync";
    const suffix = input.id.replace(/^(batch-r2sync-|r2-sync-verification-|r2-sync-)/i, "").trim();
    displayName = idLower.includes("verification")
      ? `R2 Sync Verification (${suffix || "check"})`
      : `Wrangler / R2 Sync (${suffix || input.id.slice(0, 12)})`;
  } else if (src === "legacy" || idLower.startsWith("legacy-")) {
    sourceCategory = "legacy";
    sourceLabel = "Legacy Corpus";
    displayName =
      input.actor_name && input.actor_name !== "Admin"
        ? input.actor_name
        : "Legacy Corpus Backfill";
  } else {
    displayName =
      idLower === "intake-verification"
        ? "Intake Verification Test"
        : input.actor_name && input.actor_name !== "Admin"
        ? input.actor_name
        : `Admin Portal Upload (${input.id.slice(0, 10)})`;
  }

  let effectiveStatus = input.status;
  if (isOpenRolling) {
    effectiveStatus = realFailed > 0 ? "partial" : uploadedItems > 0 || busy > 0 ? "open" : "queued";
  } else if (isRollingDrive && realFailed === 0 && uploadedItems + curatedPurged >= totalItems && totalItems > 0) {
    effectiveStatus = "complete";
  }

  return {
    source_category: sourceCategory,
    source_label: sourceLabel,
    display_name: displayName,
    is_rolling_drive: isRollingDrive,
    max_items: maxItems,
    batch_sealed: batchSealed,
    is_open_rolling: isOpenRolling,
    effective_status: effectiveStatus,
    curated_purged_items: curatedPurged,
    ignored_mime_mismatch_items: ignoredMimeMismatch,
  };
}

export const getBatchStatus = async (
  env: Env,
  batchId: string,
  options?: { includeEvaluations?: boolean }
): Promise<IngestionBatchStatus | null> => {
  const batch = await env.DB.prepare("SELECT * FROM ingestion_batches WHERE id = ?")
    .bind(batchId)
    .first<IngestionBatchRow>();
  if (!batch) return null;

  const jobsResult = await env.DB.prepare(
    "SELECT * FROM ingestion_jobs WHERE batch_id = ? ORDER BY created_at ASC, job_id ASC"
  ).bind(batchId).all<IngestionJobRow>();
  const jobs = jobsResult.results || [];
  const evaluations = new Map<string, IngestionEvaluationRow[]>();

  if (options?.includeEvaluations && jobs.length > 0) {
    const evaluationResult = await env.DB.prepare(`
      SELECT e.*
      FROM ingestion_ai_evaluations e
      JOIN ingestion_jobs j ON e.job_id = j.job_id
      WHERE j.batch_id = ?
      ORDER BY e.judge_key ASC
    `).bind(batchId).all<IngestionEvaluationRow>();
    for (const evaluation of evaluationResult.results || []) {
      const existing = evaluations.get(evaluation.job_id) || [];
      existing.push(evaluation);
      evaluations.set(evaluation.job_id, existing);
    }
  }

  const uploadedJobs = jobs.filter((j) => j.upload_state === "uploaded");
  const uploadedCount = uploadedJobs.length;
  const uploadFailedCount = jobs.filter((j) => j.upload_state === "failed").length;
  const realUploadFailedCount = jobs.filter(
    (j) => j.upload_state === "failed" && j.reject_reason !== "mime_mismatch"
  ).length;
  const busyItems = jobs.filter((j) => j.upload_state === "uploading" || j.state === "processing").length;
  const pres = buildBatchPresentation({
    id: batch.id,
    source: batch.source,
    batch_kind: batch.batch_kind,
    actor_id: batch.actor_id,
    actor_name: batch.actor_name,
    status: batch.status,
    max_items: batch.max_items,
    batch_sealed: batch.batch_sealed,
    total_items: Number(batch.total_items) || jobs.length,
    uploaded_items: uploadedCount,
    real_upload_failed_items: realUploadFailedCount,
    all_upload_failed_items: uploadFailedCount,
    busy_items: busyItems,
  });
  const aiFailedCount = jobs.filter(
    (j) => j.state === "failed" && (!pres.is_rolling_drive || j.reject_reason !== "mime_mismatch")
  ).length;
  const totalUploadedBytes = uploadedJobs.reduce((sum, j) => sum + (Number(j.byte_size) || 0), 0);

  const storageUsage = {
    total_files: uploadedCount,
    total_bytes: totalUploadedBytes
  };

  return {
    batch: {
      ...batch,
      status: pres.effective_status,
      raw_status: batch.status,
      batch_kind: pres.is_rolling_drive ? "rolling_drive" : batch.batch_kind || "standard",
      max_items: pres.max_items,
      batch_sealed: pres.batch_sealed ? 1 : 0,
      uploaded_items: uploadedCount,
      upload_failed_items: pres.is_rolling_drive ? realUploadFailedCount : uploadFailedCount,
      ai_failed_items: aiFailedCount,
      curated_purged_items: pres.curated_purged_items,
      ignored_mime_mismatch_items: pres.ignored_mime_mismatch_items,
      source_category: pres.source_category,
      source_label: pres.source_label,
      display_name: pres.display_name,
      is_open_rolling: pres.is_open_rolling,
    },
    storage_usage: storageUsage,
    items: jobs.map((job) => ({
      job_id: job.job_id,
      idempotency_key: job.idempotency_key,
      batch_id: job.batch_id,
      meme_id: job.meme_id,
      original_filename: job.original_filename,
      title: job.title,
      content_hash: job.content_hash,
      byte_size: job.byte_size,
      mime_type: job.mime_type,
      upload_state: job.upload_state,
      state: job.state,
      storage_path: job.storage_path,
      url: toPublicUrl(env, job.storage_path),
      duplicate_warning: job.duplicate_of_job_id,
      error_code: job.error_code,
      error_message: job.error_message,
      attempt_count: job.attempt_count,
      completed_at: job.completed_at,
      evaluations: (evaluations.get(job.job_id) || []).map((evaluation) => ({
        judge_key: evaluation.judge_key,
        provider_key: evaluation.provider_key,
        model: evaluation.model,
        state: evaluation.state,
        attempt_count: evaluation.attempt_count,
        decision: evaluation.decision,
        topics: parseStringArray(evaluation.topics),
        tone: evaluation.tone,
        humour_mechanisms: parseStringArray(evaluation.humour_mechanisms),
        confidence: evaluation.confidence,
        reasoning: evaluation.reasoning,
        error_code: evaluation.error_code,
        error_message: evaluation.error_message,
        finished_at: evaluation.finished_at
      }))
    }))
  };
};

export const parseStringArray = (value: string | null | undefined): string[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
};

export const refreshBatchStatus = async (db: D1Database, batchId: string) => {
  const counts = await db.prepare(`
    SELECT
      COUNT(*) AS total_items,
      SUM(CASE WHEN upload_state = 'uploaded' THEN 1 ELSE 0 END) AS uploaded_items,
      SUM(CASE WHEN upload_state = 'failed' AND COALESCE(reject_reason, '') != 'mime_mismatch' THEN 1 ELSE 0 END) AS upload_failed_items,
      SUM(CASE WHEN upload_state = 'failed' THEN 1 ELSE 0 END) AS all_failed_uploads,
      SUM(CASE WHEN duplicate_of_job_id IS NOT NULL AND duplicate_of_job_id NOT LIKE 'replace:%' AND upload_state = 'pending' THEN 1 ELSE 0 END) AS skipped_items,
      SUM(CASE WHEN state = 'human_ready' THEN 1 ELSE 0 END) AS ready_items,
      SUM(CASE WHEN state = 'failed' AND COALESCE(reject_reason, '') != 'mime_mismatch' THEN 1 ELSE 0 END) AS ai_failed_items,
      SUM(CASE WHEN upload_state = 'uploading' OR state = 'processing' THEN 1 ELSE 0 END) AS busy_items
    FROM ingestion_jobs
    WHERE batch_id = ?
  `).bind(batchId).first<{
    total_items: number;
    uploaded_items: number;
    upload_failed_items: number;
    all_failed_uploads: number;
    skipped_items: number;
    ready_items: number;
    ai_failed_items: number;
    busy_items: number;
  }>();

  const total = Number(counts?.total_items || 0);
  const uploaded = Number(counts?.uploaded_items || 0);
  const uploadFailed = Number(counts?.upload_failed_items || 0);
  const skipped = Number(counts?.skipped_items || 0);
  const ready = Number(counts?.ready_items || 0);
  const aiFailed = Number(counts?.ai_failed_items || 0);
  const busy = Number(counts?.busy_items || 0);

  const rollingMeta = await db
    .prepare("SELECT batch_kind, batch_sealed, max_items, total_items FROM ingestion_batches WHERE id = ?")
    .bind(batchId)
    .first<{ batch_kind?: string; batch_sealed?: number; max_items?: number; total_items?: number }>()
    .catch(() => null);
  const isRolling = rollingMeta?.batch_kind === "rolling_drive";
  const isOpenRollingBatch =
    isRolling &&
    Number(rollingMeta?.batch_sealed || 0) === 0 &&
    Number(rollingMeta?.total_items || 0) < Number(rollingMeta?.max_items || 1000);

  // Decoupled batch status calculation:
  // Open rolling batches remain 'processing' (open & filling) until sealed at 1,000 items or by Admin.
  const effectiveFailed = isRolling ? uploadFailed : Number(counts?.all_failed_uploads || uploadFailed);
  const isAllUploaded = !isOpenRollingBatch && total > 0 && (uploaded + skipped + (isRolling ? Number(counts?.all_failed_uploads || 0) - uploadFailed : 0)) >= total && effectiveFailed === 0;
  const isPartiallyUploaded = uploaded > 0 && (uploaded + skipped + effectiveFailed) >= total;

  const status = isOpenRollingBatch
    ? uploaded > 0 || busy > 0
      ? "processing"
      : effectiveFailed > 0
      ? "failed"
      : "queued"
    : isAllUploaded
    ? "complete"
    : busy > 0
    ? "processing"
    : effectiveFailed === total && total > 0
    ? "failed"
    : effectiveFailed > 0 || isPartiallyUploaded
    ? "partial"
    : uploaded > 0
    ? "processing"
    : "queued";
  const now = new Date().toISOString();

  await db.prepare(`
    UPDATE ingestion_batches
    SET status = ?, ready_items = ?, failed_items = ?, updated_at = ?, completed_at = ?
    WHERE id = ?
  `).bind(status, ready, effectiveFailed, now, status === "complete" ? now : null, batchId).run();

  return {
    status,
    total_items: total,
    uploaded_items: uploaded,
    upload_failed_items: effectiveFailed,
    skipped_items: skipped,
    ready_items: ready,
    failed_items: effectiveFailed,
    ai_failed_items: aiFailed
  };
};
