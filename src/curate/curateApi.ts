/**
 * API client for Curation & Multi-Dimensional Categorization.
 */

import type {
  CurateMemeItem,
  CurationStatsResponse,
  CorpusStatus
} from "./curateTypes";

const getAuthHeaders = () => {
  const token = sessionStorage.getItem("curator_token");
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
};

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed with ${res.status}`);
  }
  return data as T;
}

export async function fetchNextMeme(
  filter: string = "unreviewed",
  currentId?: string,
  direction: "next" | "prev" = "next",
  includeStats: boolean = false,
  limit?: number,
  batchId?: string,
  excludeIds?: string[]
): Promise<{
  meme: CurateMemeItem | null;
  memes?: CurateMemeItem[];
  stats: {
    total: number;
    reviewed: number;
    remaining: number;
    current_index: number;
    unverified_drafts?: number;
    failed?: number;
    pool_total?: number;
    lifetime_reviewed?: number;
    mode?: "ai" | "human";
  } | null;
}> {
  const query = new URLSearchParams();
  if (filter) query.set("filter", filter);
  if (batchId) query.set("batch_id", batchId);
  if (currentId) query.set("current_id", currentId);
  if (direction) query.set("direction", direction);
  if (includeStats) query.set("include_stats", "true");
  if (limit && limit > 1) query.set("limit", String(limit));
  if (excludeIds && excludeIds.length > 0) {
    query.set("exclude_ids", excludeIds.slice(0, 50).join(","));
  }

  const res = await fetch(`/api/curate/next?${query.toString()}`, {
    headers: getAuthHeaders(),
    cache: "no-store"
  });
  return handleResponse(res);
}

export interface CurateBatchItem {
  id: string;
  name?: string;
  status: string;
  created_at: string;
  total_items: number;
  total_bytes: number;
  valid_drafts: number;
  eligible_memes?: number;
  ai_remaining?: number;
  ai_failed?: number;
  archive_pool?: number;
  failed_uploads: number;
  judge4: { completed: number; remaining: number; failed?: number };
  user_progress?: {
    reviewed: number;
    remaining: number;
    pool_total?: number;
    percent_complete: number;
    final_resolved: number;
  };
  both_completed: number;
  percent_complete: number;
}

export async function fetchCurateBatches(): Promise<{ batches: CurateBatchItem[] }> {
  const res = await fetch("/api/curate/batches", {
    headers: getAuthHeaders(),
    cache: "no-store"
  });
  return handleResponse(res);
}

export interface CurationFailureItem {
  meme_id: string;
  job_id: string | null;
  batch_id: string | null;
  batch_name: string | null;
  title: string;
  image_url: string;
  category: "ai_evaluation" | "intake_duplicate" | "intake_upload_failed" | "intake_unverified";
  error_code: string | null;
  reason: string;
  duplicate_of_job_id: string | null;
  model: string | null;
  can_retry_ai: boolean;
  updated_at: string | null;
}

export async function fetchCurationFailures(
  filter: string = "draft",
  batchId?: string
): Promise<{ total: number; failures: CurationFailureItem[] }> {
  const query = new URLSearchParams();
  if (filter) query.set("filter", filter);
  if (batchId) query.set("batch_id", batchId);
  const res = await fetch(`/api/curate/failures?${query.toString()}`, {
    headers: getAuthHeaders(),
    cache: "no-store"
  });
  return handleResponse(res);
}

export async function recoverAiFailure(payload: {
  action: "retry_ai" | "retry_all_ai";
  meme_id?: string;
  job_id?: string | null;
  batch_id?: string;
}): Promise<{ success: boolean; retried: number }> {
  const res = await fetch("/api/curate/failures", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload)
  });
  return handleResponse(res);
}

export async function saveAdvisoryEvaluation(payload: {
  meme_id: string;
  status?: "succeeded" | "failed";
  error_code?: string | null;
  error_message?: string | null;
  corpus_status?: CorpusStatus;
  duplicate_of?: string | null;
  topics?: string[];
  tone?: string | null;
  humour_mechanisms?: string[];
  curator_note?: string | null;
  confidence?: number;
  model?: string;
  latency_ms?: number;
  judge_key?: "judge4";
}): Promise<{ success: boolean; meme_id: string; judge_key: string; all_ai_completed: boolean; state?: string }> {
  const res = await fetch("/api/curate/advisory-save", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload)
  });
  return handleResponse(res);
}

export async function saveCuration(payload: {
  meme_id: string;
  corpus_status: CorpusStatus;
  duplicate_of?: string | null;
  topics?: string[];
  tone?: string | null;
  humour_mechanisms?: string[];
  curator_note?: string | null;
  user_id?: string;
  user_name?: string;
}): Promise<{ success: boolean; meme_id: string }> {
  const res = await fetch("/api/curate/save", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload)
  });
  return handleResponse(res);
}

export async function setMemeNsfw(
  memeId: string,
  isNsfw: boolean
): Promise<{ success: boolean; meme_id: string; is_nsfw: boolean | number; nsfw_flagged_by?: string | null }> {
  const res = await fetch("/api/curate/save", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ meme_id: memeId, moderation_only: true, is_nsfw: isNsfw })
  });
  return handleResponse(res);
}

export const updateMemeNsfw = setMemeNsfw;

export async function approveCuration(payload: {
  meme_id: string;
  corpus_status: CorpusStatus;
  duplicate_of?: string | null;
  topics?: string[];
  tone?: string | null;
  humour_mechanisms?: string[];
  curator_note?: string | null;
  user_id?: string;
  user_name?: string;
  adopted_from?: "judge4" | "consensus" | "manual";
}): Promise<{ success: boolean; meme_id: string; is_final: boolean }> {
  const res = await fetch("/api/curate/approve", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload)
  });
  return handleResponse(res);
}

export async function forceRemoveMeme(memeId: string): Promise<{ success: boolean; meme_id: string; message: string }> {
  const res = await fetch("/api/curate/force-remove", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ meme_id: memeId })
  });
  return handleResponse(res);
}

export async function fetchCurationStats(): Promise<CurationStatsResponse> {
  const res = await fetch("/api/curate/stats", {
    headers: getAuthHeaders(),
    cache: "no-store"
  });
  return handleResponse(res);
}

export function getExportUrl(format: "json" | "csv"): string {
  return `/api/curate/export?format=${format}`;
}

export async function downloadCurationExport(format: "json" | "csv"): Promise<void> {
  const res = await fetch(getExportUrl(format), {
    headers: getAuthHeaders(),
    cache: "no-store"
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Export failed (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `meme_capsule_curated.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function fetchCurationList(
  page: number = 1,
  perPage: number = 24,
  filter: string = "all"
): Promise<{
  page: number;
  per_page: number;
  total: number;
  total_pages: number;
  memes: CurateMemeItem[];
}> {
  const query = new URLSearchParams({
    page: String(page),
    per_page: String(perPage),
    filter
  });

  const res = await fetch(`/api/curate/list?${query.toString()}`, {
    headers: getAuthHeaders(),
    cache: "no-store"
  });
  return handleResponse(res);
}
