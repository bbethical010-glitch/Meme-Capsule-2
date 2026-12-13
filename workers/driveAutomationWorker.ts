/**
 * Autonomous Google Drive & AI Review Cron Worker.
 *
 * Keeps running 24/7 even when Admin/Curator tabs are closed.
 * Bounded to safe Cloudflare Free Tier micro-pulses per tick and respects
 * the D1 `enabled` and `cadence_minutes` configuration saved via Admin UI.
 */

import type { Env } from "../functions/_shared/d1r2";
import { getAutomationPauseState, isAutomationsPaused, loadDriveConfig } from "../functions/_shared/driveConfig";
import { runAutonomousDrivePulse } from "../functions/_shared/gdrivePipeline";

async function runScheduledCycle(env: Env) {
  if (isAutomationsPaused(env)) {
    return { skipped: true, paused: true, reason: "paused_by_owner" };
  }

  const pauseState = await getAutomationPauseState(env);
  if (!pauseState.drive_collector_enabled && !pauseState.ai_curator_enabled) {
    return { skipped: true, paused: true, reason: "paused_in_admin" };
  }

  // Only execute Cloudflare Cron Worker when explicitly enabled or assigned in bot_schedules,
  // preventing overlap with external Apps Script (15m) + GitHub Actions (30m) runners.
  const schedules = await env.DB.prepare("SELECT bot_key, enabled, runner_platform FROM bot_schedules")
    .all<{ bot_key: string; enabled: number; runner_platform: string }>()
    .catch(() => ({ results: [] as Array<{ bot_key: string; enabled: number; runner_platform: string }> }));

  const driveRow = schedules.results?.find((r) => r.bot_key === "drive_collector");
  const aiRow = schedules.results?.find((r) => r.bot_key === "ai_curator");
  const cfExplicit = env.ENABLE_CF_DRIVE_CRON === "true";

  const allowDrive =
    (driveRow ? Number(driveRow.enabled) === 1 && (cfExplicit || driveRow.runner_platform === "cloudflare_worker") : false);
  const allowAi =
    (aiRow ? Number(aiRow.enabled) === 1 && (cfExplicit || aiRow.runner_platform === "cloudflare_worker") : false);

  if (!allowDrive && !allowAi) {
    return { skipped: true, reason: "delegated_to_apps_script_and_github_actions" };
  }

  const config = await loadDriveConfig(env);
  if (allowDrive && !config.enabled) {
    return { skipped: true, reason: "paused" };
  }

  const mode = allowDrive && allowAi ? "full" : allowDrive ? "ingest_only" : "ai_only";
  const pulse = await runAutonomousDrivePulse(env, {
    trigger: "cron",
    mode,
    maxFiles: 4,
    maxAi: 2,
  });

  return pulse;
}

export default {
  async scheduled(_controller: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledCycle(env).catch((err) => console.error("Drive automation cron error:", err)));
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    const auth = request.headers.get("Authorization") || "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const workerToken = request.headers.get("X-Drive-Worker-Token") || "";
    const valid = [env.DRIVE_WORKER_TOKEN, env.ADMIN_API_TOKEN].filter((t): t is string => Boolean(t));

    if (!valid.some((t) => bearer === t || workerToken === t)) {
      return new Response("Unauthorized", { status: 401 });
    }
    const pauseState = await getAutomationPauseState(env);
    if (pauseState.master_paused || !pauseState.drive_collector_enabled) {
      return new Response(
        JSON.stringify({ success: false, paused: true, status: "paused", reason: "paused_by_owner" }),
        { status: 423, headers: { "Content-Type": "application/json" } }
      );
    }

    const result = await runAutonomousDrivePulse(env, {
      trigger: "cron",
      mode: "ingest_only",
      maxFiles: 4,
      maxAi: 0,
    });

    return new Response(JSON.stringify(result, null, 2), {
      status: result.success ? 200 : 500,
      headers: { "Content-Type": "application/json" },
    });
  },
};
