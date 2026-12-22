/**
 * API client for Curator Superadmin Command Center.
 */
import type { CorpusSummaryResponse } from "../../types/corpus";

export type SuperSummaryResponse = CorpusSummaryResponse;

const getAuthHeaders = () => {
  const token = typeof window !== "undefined"
    ? window.sessionStorage.getItem("curator_token")
      || window.sessionStorage.getItem("meme-capsule:admin-api-token")
      || window.sessionStorage.getItem("admin_token")
    : null;
  return {
    "Content-Type": "application/json",
    ...(token ? {
      Authorization: token.startsWith("Bearer ") ? token : `Bearer ${token}`,
      "X-Admin-Token": token.replace(/^Bearer\s+/i, "").trim()
    } : {})
  };
};

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed with ${res.status}`);
  }
  return data as T;
}

export interface HumanJudgeSlot {
  username: "judge1" | "judge2" | "judge3";
  user_id: string;
  display_name: string;
}

export interface SuperMemeItem {
  id: string;
  title: string;
  image_url: string;
  corpus_status?: string;
  excluded_at?: string | null;
  purge_at?: string | null;
  exclusion_reason?: string | null;
  consensus_status: string;
  judges_count: number;
  human_votes_count?: number;
  human_tallies?: {
    total: number;
    keep: number;
    excluded: number;
    duplicate: number;
    is_two_zero_keep: boolean;
    is_two_zero_exclude: boolean;
    is_two_zero_duplicate: boolean;
    is_tie_split: boolean;
  };
  judges: {
    user_id: string;
    username?: "judge1" | "judge2" | "judge3" | null;
    user_name: string;
    corpus_status: "keep" | "excluded" | "duplicate";
    duplicate_of?: string | null;
    topics: string[];
    tone?: string | null;
    humour_mechanisms: string[];
    curator_note?: string | null;
    reviewed_at: string;
  }[];
  ai_judge?: {
    corpus_status: "keep" | "excluded" | "duplicate" | null;
    topics: string[];
    tone: string | null;
    humour_mechanisms: string[];
    confidence: number | null;
    reasoning: string | null;
    model: string | null;
    updated_at: string | null;
    error: string | null;
  } | null;
  final_decision?: {
    corpus_status: "keep" | "excluded" | "duplicate";
    duplicate_of?: string | null;
    topics: string[];
    tone?: string | null;
    humour_mechanisms: string[];
    curator_note?: string | null;
    resolved_at?: string;
  } | null;
}

export async function fetchSuperSummary(fresh: boolean = false): Promise<SuperSummaryResponse> {
  const endpoint = fresh ? "/api/curate/super/summary?fresh=1" : "/api/curate/super/summary";
  const res = await fetch(endpoint, {
    headers: getAuthHeaders(),
    cache: "no-store"
  });
  return handleResponse(res);
}

export async function fetchSuperMemes(
  filter: string = "all",
  page: number = 1,
  perPage: number = 20,
  search: string = "",
  sort: string = "",
  fresh = false
): Promise<{
  page: number;
  per_page: number;
  total: number;
  total_pages: number;
  human_judges_roster?: HumanJudgeSlot[];
  memes: SuperMemeItem[];
}> {
  const query = new URLSearchParams({
    filter,
    page: String(page),
    per_page: String(perPage),
    ...(search ? { search } : {}),
    ...(fresh ? { fresh: "1" } : {}),
    ...(sort ? { sort } : {})
  });

  const res = await fetch(`/api/curate/super/memes?${query.toString()}`, {
    headers: getAuthHeaders(),
    cache: "no-store"
  });
  return handleResponse(res);
}

export async function bulkResolveSuper(
  mode: "majority_keep" | "complete_backlog",
  limit: number = 50
): Promise<{
  success: boolean;
  mode: "majority_keep" | "complete_backlog";
  message: string;
  resolved: number;
  processed: number;
  total_candidates: number;
  remaining: number;
  has_more: boolean;
  errors?: string[];
}> {
  const res = await fetch("/api/curate/super/bulk-resolve", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ mode, limit })
  });
  return handleResponse(res);
}

export async function resolveSuperMeme(payload: {
  meme_id: string;
  corpus_status: "keep" | "excluded" | "duplicate";
  duplicate_of?: string | null;
  topics?: string[];
  tone?: string | null;
  humour_mechanisms?: string[];
  curator_note?: string | null;
}): Promise<{ success: boolean; message: string; meme: unknown }> {
  const res = await fetch("/api/curate/super/resolve", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(payload)
  });
  return handleResponse(res);
}

export async function editSuperJudgeVote(payload: {
  meme_id: string;
  judge_id: string;
  new_vote: "keep" | "excluded" | "duplicate";
  duplicate_of?: string | null;
}): Promise<{
  success: boolean;
  action: "edit_vote";
  meme_id: string;
  judge_id: string;
  new_vote: string;
  consensus: { settled: boolean; outcome: string; split?: string };
}> {
  const res = await fetch("/api/curate/super/resolve", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ action: "edit_vote", ...payload })
  });
  return handleResponse(res);
}

export function getSuperExportUrl(filter: string = "all", format: "csv" | "json" = "csv"): string {
  const token = sessionStorage.getItem("curator_token") || "";
  const params = new URLSearchParams({
    filter,
    format,
    ...(token ? { token } : {})
  });
  return `/api/curate/super/export?${params.toString()}`;
}
