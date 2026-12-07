/**
 * GET / PUT / POST /api/admin/ingestion/drive-config
 *
 * Manages Google Drive automation settings, folder ID extraction, optional encrypted
 * Service Account override, ledger overview stats, and live folder connection tests.
 */

import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import {
  ensureDriveAutomationTables,
  loadDriveConfig,
  saveDriveConfig,
  type DuplicateAction,
} from "../../../_shared/driveConfig";
import { testDriveFolderConnection } from "../../../_shared/gdrivePipeline";

async function authorize(request: Request, env: Env) {
  const adminErr = requireAdmin(request, env);
  if (!adminErr) return true;
  const user = await validateSession(request, env);
  return Boolean(user && user.role === "superadmin");
}

function serializeSafeConfig(cfg: Awaited<ReturnType<typeof loadDriveConfig>>) {
  return {
    folder_id: cfg.folderId,
    extra_folder_ids: cfg.extraFolderIds,
    scan_subfolders: cfg.scanSubfolders,
    folder_id_source: cfg.folderIdSource,
    uploaded_folder_name: cfg.uploadedFolderName,
    skipped_folder_name: cfg.skippedFolderName,
    duplicate_action: cfg.duplicateAction,
    enabled: cfg.enabled,
    cadence_minutes: cfg.cadenceMinutes,
    ai_auto_review: cfg.aiAutoReview,
    ai_fallback_enabled: cfg.aiFallbackEnabled,
    service_account_configured: cfg.serviceAccountSource !== "none",
    service_account_email: cfg.serviceAccountEmail,
    service_account_source: cfg.serviceAccountSource,
    last_run_at: cfg.lastRunAt,
    last_run_status: cfg.lastRunStatus,
    last_run_summary: cfg.lastRunSummary,
    updated_at: cfg.updatedAt,
  };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await authorize(request, env))) {
    return json({ error: "Admin or SuperAdmin authorization required." }, { status: 401 });
  }

  await ensureDriveAutomationTables(env.DB);
  const cfg = await loadDriveConfig(env);

  const [ledgerStatsRes, recentFilesRes, draftsPendingRes, unreadNotifsRes] = await Promise.all([
    env.DB.prepare(`
      SELECT
        SUM(CASE WHEN status = 'relocated' THEN 1 ELSE 0 END) AS relocated,
        SUM(CASE WHEN status = 'uploaded' THEN 1 ELSE 0 END) AS awaiting_move,
        SUM(CASE WHEN status = 'duplicate' THEN 1 ELSE 0 END) AS duplicate,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
        SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS error,
        COUNT(*) AS total
      FROM drive_file_ledger
    `).first<Record<string, number>>().catch(() => null),
    env.DB.prepare(`
      SELECT drive_file_id, file_name, shortcode, status, meme_id, relocated_folder, error_message, attempts, updated_at
      FROM drive_file_ledger
      ORDER BY updated_at DESC
      LIMIT 25
    `).all<Record<string, unknown>>().catch(() => ({ results: [] })),
    env.DB.prepare(`
      SELECT COUNT(DISTINCT m.id) AS cnt
      FROM memes m
      LEFT JOIN ingestion_jobs ij ON m.id = ij.meme_id
      LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
      LEFT JOIN ingestion_ai_evaluations aie ON ij.job_id = aie.job_id AND aie.judge_key = 'judge4'
      WHERE m.corpus_status = 'draft'
        AND m.content_hash IS NOT NULL
        AND fr.meme_id IS NULL
        AND (ij.job_id IS NULL OR ij.upload_state = 'uploaded')
        AND (ij.duplicate_of_job_id IS NULL OR ij.duplicate_of_job_id LIKE 'replace:%')
        AND (aie.id IS NULL OR aie.state IN ('pending', 'retry_wait'))
    `).first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    env.DB.prepare(`
      SELECT COUNT(*) AS cnt FROM admin_notifications WHERE read_at IS NULL
    `).first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
  ]);

  return json({
    success: true,
    config: serializeSafeConfig(cfg),
    ledger_stats: {
      total: Number(ledgerStatsRes?.total || 0),
      relocated: Number(ledgerStatsRes?.relocated || 0),
      awaiting_move: Number(ledgerStatsRes?.awaiting_move || 0),
      duplicate: Number(ledgerStatsRes?.duplicate || 0),
      rejected: Number(ledgerStatsRes?.rejected || 0),
      error: Number(ledgerStatsRes?.error || 0),
    },
    pending_drafts_for_ai: Number(draftsPendingRes?.cnt || 0),
    unread_notifications: Number(unreadNotifsRes?.cnt || 0),
    recent_files: recentFilesRes.results || [],
  });
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await authorize(request, env))) {
    return json({ error: "Admin or SuperAdmin authorization required." }, { status: 401 });
  }

  let body: {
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
  };
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const saved = await saveDriveConfig(env, body);
    return json({
      success: true,
      config: serializeSafeConfig(saved),
    });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Failed to save Drive config." }, { status: 400 });
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await authorize(request, env))) {
    return json({ error: "Admin or SuperAdmin authorization required." }, { status: 401 });
  }

  let body: {
    action?: string;
    folder_id?: string;
    extra_folder_ids?: string[] | string;
    service_account_json?: string;
  } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  if (body.action === "test_connection") {
    const result = await testDriveFolderConnection(
      env,
      body.folder_id,
      body.service_account_json,
      body.extra_folder_ids
    );
    return json({ success: result.ok, ...result }, { status: result.ok ? 200 : 400 });
  }

  if (body.action === "retry_ledger_errors") {
    await ensureDriveAutomationTables(env.DB);
    const res = await env.DB.prepare(`
      UPDATE drive_file_ledger
      SET attempts = 0, error_message = NULL, updated_at = ?
      WHERE status = 'error'
    `).bind(new Date().toISOString()).run();
    return json({ success: true, reset_count: Number(res.meta?.changes || 0) });
  }

  return json({ error: "Unsupported action." }, { status: 400 });
};
