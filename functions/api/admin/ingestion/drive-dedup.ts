/**
 * POST /api/admin/ingestion/drive-dedup
 *
 * Read-safe duplicate & uploaded-reference audit across Google Drive + D1 corpus.
 * Supports:
 * - offline_reference_check: validate an uploaded .txt filename list directly against D1 (zero Drive API calls)
 * - dry_run: scan configured Drive folder(s) & classify duplicates / new / uncertain without modifying Drive or DB
 * - move_confirmed: move ONLY strictly confirmed already-uploaded files into targetFolderName (e.g. already_uploaded)
 * - hash_check_uncertain: bounded byte SHA-256 check on up to 10 uncertain Drive files
 */

import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import { auditReferenceFilenameList } from "../../../_shared/driveDedup";
import {
  hashCheckUncertainDriveFiles,
  runDriveDuplicateAudit,
} from "../../../_shared/gdrivePipeline";

async function authorize(request: Request, env: Env): Promise<boolean> {
  const adminErr = requireAdmin(request, env);
  if (!adminErr) return true;
  const user = await validateSession(request, env);
  return Boolean(user && user.role === "superadmin");
}

function parseReferenceInput(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s || "").trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await authorize(request, env))) {
    return json({ error: "Admin or SuperAdmin authorization required." }, { status: 401 });
  }

  let body: {
    action?: "offline_reference_check" | "dry_run" | "move_confirmed" | "hash_check_uncertain";
    reference_filenames?: string[] | string;
    target_folder_name?: string;
    max_moves?: number;
    drive_file_ids?: string[];
    max_checks?: number;
  } = {};

  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const action = body.action || "dry_run";
  const referenceFilenames = parseReferenceInput(body.reference_filenames);

  if (action === "offline_reference_check") {
    if (referenceFilenames.length === 0) {
      return json({ error: "Paste or upload at least one filename to check." }, { status: 400 });
    }
    const result = await auditReferenceFilenameList(env.DB, referenceFilenames);
    return json({ success: true, action, ...result });
  }

  if (action === "hash_check_uncertain") {
    try {
      const res = await hashCheckUncertainDriveFiles(env, {
        driveFileIds: body.drive_file_ids || [],
        maxChecks: body.max_checks,
      });
      return json({ action, ...res }, { status: res.success ? 200 : 400 });
    } catch (err) {
      return json(
        {
          success: false,
          action,
          error: err instanceof Error ? err.message : "Hash verification failed.",
        },
        { status: 400 }
      );
    }
  }

  const executeMove = action === "move_confirmed";
  const result = await runDriveDuplicateAudit(env, {
    referenceFilenames,
    executeMove,
    targetFolderName: body.target_folder_name || "already_uploaded",
    maxMoves: body.max_moves,
  });

  return json(
    { action, ...result },
    { status: result.ok ? 200 : result.error_code === "drive_api_disabled" || result.error_code === "permission_denied" ? 403 : 400 }
  );
};
