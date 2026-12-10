/**
 * Autonomous Google Drive & AI Review Cron Worker.
 *
 * Keeps running 24/7 even when Admin/Curator tabs are closed.
 * Bounded to safe Cloudflare Free Tier micro-pulses per tick and respects
 * the D1 `enabled` and `cadence_minutes` configuration saved via Admin UI.
 */

import type { Env } from "../functions/_shared/d1r2";
import { isAutomationsPaused, loadDriveConfig } from "../functions/_shared/driveConfig";
import { runAutonomousDrivePulse } from "../functions/_shared/gdrivePipeline";

async function runScheduledCycle(env: Env) {
  if (isAutomationsPaused(env)) {
    return { skipped: true, paused: true, reason: "paused_by_owner" };
  }
  const config = await loadDriveConfig(env);
  if (!config.enabled) {
    return { skipped: true, reason: "paused" };
  }

  if (config.lastRunAt) {
    const elapsedMinutes = (Date.now() - Date.parse(config.lastRunAt)) / 60_000;
    // Allow follow-up continuation if previous run explicitly noted more items or cadence elapsed
    const hasPending = Boolean(
      config.lastRunSummary &&
      (Number(config.lastRunSummary.remaining_in_folder || 0) > 0 ||
        Number(config.lastRunSummary.remaining_drafts_for_ai || 0) > 0)
    );
    if (!hasPending && Number.isFinite(elapsedMinutes) && elapsedMinutes < config.cadenceMinutes) {
      return { skipped: true, reason: "cadence_not_elapsed", elapsedMinutes };
    }
  }

  const pulse = await runAutonomousDrivePulse(env, {
    trigger: "cron",
    mode: "full",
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
    if (isAutomationsPaused(env)) {
      return new Response(
        JSON.stringify({ success: false, paused: true, status: "paused", reason: "paused_by_owner" }),
        { status: 423, headers: { "Content-Type": "application/json" } }
      );
    }

    const result = await runAutonomousDrivePulse(env, {
      trigger: "cron",
      mode: "full",
      maxFiles: 4,
      maxAi: 2,
    });

    return new Response(JSON.stringify(result, null, 2), {
      status: result.success ? 200 : 500,
      headers: { "Content-Type": "application/json" },
    });
  },
};
