/**
 * GET / POST /api/admin/ingestion/drive-cron
 *
 * Trigger endpoint for the 6-bot Autonomous Google Drive -> R2 -> Draft -> AI Judge -> Archive pipeline.
 * Bounded per pulse to respect Cloudflare Free Tier CPU and subrequest limits.
 */

import type { PagesFunction } from "../../../_shared/pages";
import { json, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import { getAutomationPauseState, isAutomationsPaused } from "../../../_shared/driveConfig";
import { runAutonomousDrivePulse } from "../../../_shared/gdrivePipeline";

const isAuthorizedTrigger = async (request: Request, env: Env): Promise<boolean> => {
  const url = new URL(request.url);
  const authHeader = request.headers.get("Authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const adminHeader = request.headers.get("X-Admin-Token") || "";
  const cronHeader = request.headers.get("X-Cron-Key") || url.searchParams.get("token") || "";

  const validSecrets = [env.ADMIN_API_TOKEN, env.DRIVE_WORKER_TOKEN].filter(
    (v): v is string => Boolean(v && v.trim())
  );

  if (validSecrets.some((s) => bearer === s || adminHeader === s || cronHeader === s)) {
    return true;
  }

  if (validSecrets.length === 0) return false;
  const session = await validateSession(request, env);
  return Boolean(session && session.role === "superadmin");
};

const handleTrigger = async (request: Request, env: Env) => {
  if (!(await isAuthorizedTrigger(request, env))) {
    return json({ error: "Unauthorized trigger." }, { status: 401 });
  }
  if (isAutomationsPaused(env)) {
    return json(
      {
        success: false,
        status: "paused",
        paused: true,
        skipped_reason: "paused_by_env",
        error: "All automations are hard-paused at edge env until re-enabled.",
      },
      { status: 423 }
    );
  }

  const url = new URL(request.url);
  let body: {
    trigger?: "cron" | "manual_admin" | "auto_runner";
    mode?: "full" | "ingest_only" | "ai_only";
    max_files?: number;
    max_ai?: number;
    force?: boolean;
    lock_owner?: string;
  } = {};

  if (request.method === "POST") {
    try {
      body = (await request.json()) as typeof body;
    } catch {
      body = {};
    }
  }

  const mode = body.mode || (url.searchParams.get("mode") as typeof body.mode) || "full";
  const maxFilesRaw = body.max_files ?? parseInt(url.searchParams.get("max_files") || "4", 10);
  const maxAiRaw = body.max_ai ?? parseInt(url.searchParams.get("max_ai") || "2", 10);
  const trigger =
    body.trigger ||
    (url.searchParams.get("source") === "cron" ? "cron" : request.method === "GET" ? "cron" : "manual_admin");
  const force = Boolean(body.force ?? url.searchParams.get("force") === "true");

  // Enforce persisted per-bot pause state on scheduled/external runs BEFORE D1 work (0 D1 reads when KV paused)
  if (trigger !== "manual_admin") {
    const pauseState = await getAutomationPauseState(env);
    const botPaused =
      mode === "ai_only"
        ? !pauseState.ai_curator_enabled
        : mode === "ingest_only"
        ? !pauseState.drive_collector_enabled
        : pauseState.master_paused || (!pauseState.drive_collector_enabled && !pauseState.ai_curator_enabled);

    if (botPaused) {
      return json(
        {
          success: false,
          status: "paused",
          paused: true,
          skipped_reason: "paused_by_admin",
          error: `${mode === "ai_only" ? "AI Curator" : "Drive Automation"} is paused in Admin Control.`,
        },
        { status: 423 }
      );
    }
  }

  const result = await runAutonomousDrivePulse(env, {
    trigger,
    mode: mode === "ingest_only" || mode === "ai_only" ? mode : "full",
    maxFiles: Number.isFinite(maxFilesRaw) ? maxFilesRaw : 4,
    maxAi: Number.isFinite(maxAiRaw) ? maxAiRaw : 2,
    force,
    lockOwner: body.lock_owner,
  });

  const httpStatus =
    result.status === "auth_error"
      ? 500
      : result.status === "drive_error"
      ? 502
      : 200;

  return json(result, { status: httpStatus });
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => handleTrigger(request, env);
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => handleTrigger(request, env);
