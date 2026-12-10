/**
 * GET / POST /api/admin/ingestion/bot-status
 *
 * Manages per-bot non-overlapping lease locks, Apps Script / GitHub Actions heartbeats,
 * live server-aligned schedule countdowns (`next_run_at`), rolling 1,000-meme batch fill
 * progress, and early manual sealing.
 */

import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import {
  configureBotSchedule,
  ensureDriveAutomationTables,
  getBotSchedulesStatus,
  isAutomationsPaused,
  releaseBotLease,
  tryAcquireBotLease,
} from "../../../_shared/driveConfig";
import {
  getActiveRollingBatchSummary,
  getDraftsAwaitingAiCount,
  sealRollingBatch,
} from "../../../_shared/rollingBatch";

async function authorizeBotStatus(request: Request, env: Env): Promise<boolean> {
  const adminErr = requireAdmin(request, env);
  if (!adminErr) return true;

  const authHeader = request.headers.get("Authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const bridgeHeader = request.headers.get("X-Bridge-Token") || "";
  const cronHeader = request.headers.get("X-Cron-Key") || "";
  const secrets = [env.APPS_SCRIPT_BRIDGE_TOKEN, env.DRIVE_WORKER_TOKEN, env.ADMIN_API_TOKEN].filter(
    (v): v is string => Boolean(v && v.trim())
  );
  if (secrets.some((s) => bearer === s || bridgeHeader === s || cronHeader === s)) {
    return true;
  }

  const session = await validateSession(request, env);
  return Boolean(session && session.role === "superadmin");
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await authorizeBotStatus(request, env))) {
    return json({ error: "Unauthorized bot status request." }, { status: 401 });
  }

  // Zero-D1 hard pause guard: stops pollers/scripts immediately without consuming D1 row reads.
  if (isAutomationsPaused(env)) {
    const nowIso = new Date().toISOString();
    return json({
      success: true,
      paused: true,
      pause_reason: "Temporarily paused by owner until explicitly re-enabled.",
      server_now_utc: nowIso,
      bots: [
        {
          bot_key: "drive_collector",
          display_name: "Bot 1: Google Drive Collector",
          runner_platform: "apps_script",
          enabled: false,
          cadence_seconds: 900,
          threshold_trigger: 0,
          status: "paused",
          lease_owner: null,
          lease_expires_at: null,
          last_started_at: null,
          last_finished_at: null,
          next_run_at: null,
          last_result: "Paused globally by owner",
          last_error: null,
          run_count: 0,
          consecutive_failures: 0,
        },
        {
          bot_key: "ai_curator",
          display_name: "Bot 2: Autonomous AI Judge",
          runner_platform: "github_actions",
          enabled: false,
          cadence_seconds: 1800,
          threshold_trigger: 100,
          status: "paused",
          lease_owner: null,
          lease_expires_at: null,
          last_started_at: null,
          last_finished_at: null,
          next_run_at: null,
          last_result: "Paused globally by owner",
          last_error: null,
          run_count: 0,
          consecutive_failures: 0,
        },
      ],
      rolling_batch: null,
      drafts_awaiting_ai: 0,
      ai_threshold: 100,
      should_trigger_ai: false,
    });
  }

  await ensureDriveAutomationTables(env.DB);
  const url = new URL(request.url);
  const checkOnly = url.searchParams.get("check_only") === "1";

  const [bots, rollingBatch, draftsAwaitingAi] = await Promise.all([
    getBotSchedulesStatus(env.DB),
    checkOnly ? Promise.resolve(null) : getActiveRollingBatchSummary(env.DB),
    getDraftsAwaitingAiCount(env),
  ]);

  const aiBot = bots.find((b) => b.bot_key === "ai_curator");
  const threshold = Number(aiBot?.threshold_trigger ?? 100);

  return json({
    success: true,
    server_now_utc: new Date().toISOString(),
    bots: bots.map((b) => ({
      bot_key: b.bot_key,
      display_name: b.display_name,
      runner_platform: b.runner_platform,
      enabled: Number(b.enabled) !== 0,
      cadence_seconds: Number(b.cadence_seconds || 900),
      threshold_trigger: Number(b.threshold_trigger || 0),
      status: b.status,
      lease_owner: b.lease_owner,
      lease_expires_at: b.lease_expires_at,
      last_started_at: b.last_started_at,
      last_finished_at: b.last_finished_at,
      next_run_at: b.next_run_at,
      last_result: b.last_result,
      last_error: b.last_error,
      run_count: Number(b.run_count || 0),
      consecutive_failures: Number(b.consecutive_failures || 0),
    })),
    rolling_batch: rollingBatch,
    drafts_awaiting_ai: draftsAwaitingAi,
    ai_threshold: threshold,
    should_trigger_ai: threshold > 0 && draftsAwaitingAi >= threshold,
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await authorizeBotStatus(request, env))) {
    return json({ error: "Unauthorized bot control request." }, { status: 401 });
  }

  if (isAutomationsPaused(env)) {
    let rawBody: { action?: string; phase?: string } = {};
    try {
      rawBody = (await request.json()) as { action?: string; phase?: string };
    } catch {
      rawBody = {};
    }
    if (rawBody.action === "heartbeat" && (rawBody.phase === "finished" || rawBody.phase === "error")) {
      return json({ success: true, paused: true, server_now_utc: new Date().toISOString() });
    }
    return json(
      {
        success: false,
        paused: true,
        acquired: false,
        busy: true,
        status: "paused",
        error: "All automations are temporarily paused by the owner. Re-enable only when explicitly requested.",
      },
      { status: 423 }
    );
  }

  await ensureDriveAutomationTables(env.DB);

  let body: {
    action?: "acquire_lease" | "heartbeat" | "configure" | "seal_batch" | "dispatch_github";
    bot_key?: string;
    owner?: string;
    ttl_seconds?: number;
    force?: boolean;
    phase?: "started" | "finished" | "error";
    status?: "idle" | "error" | "paused";
    result_text?: string | null;
    error_text?: string | null;
    cadence_seconds?: number;
    threshold_trigger?: number;
    enabled?: boolean;
    runner_platform?: string;
    reset_next_run?: boolean;
    increment_run_count?: boolean;
    batch_id?: string;
    mode?: "ai_only" | "watchdog_only";
  } = {};

  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const botKey = (body.bot_key || "drive_collector").trim();

  if (body.action === "acquire_lease") {
    const owner = (body.owner || `${botKey}-${crypto.randomUUID().slice(0, 8)}`).trim();
    const res = await tryAcquireBotLease(
      env.DB,
      botKey,
      owner,
      body.ttl_seconds ?? 360,
      Boolean(body.force)
    );
    return json(
      {
        success: res.acquired,
        acquired: res.acquired,
        busy: !res.acquired,
        owner,
        active_owner: res.activeOwner ?? null,
        lease_expires_at: res.leaseExpiresAt ?? null,
      },
      { status: res.acquired ? 200 : 409 }
    );
  }

  if (body.action === "heartbeat") {
    if (body.phase === "started") {
      const owner = (body.owner || `${botKey}-run`).trim();
      const res = await tryAcquireBotLease(env.DB, botKey, owner, body.ttl_seconds ?? 360, Boolean(body.force));
      return json(
        { success: res.acquired, acquired: res.acquired, busy: !res.acquired, owner },
        { status: res.acquired ? 200 : 409 }
      );
    }

    await releaseBotLease(env.DB, botKey, body.owner || null, {
      status: body.status || (body.phase === "error" ? "error" : "idle"),
      resultText: body.result_text ?? null,
      errorText: body.error_text ?? null,
      cadenceSecondsOverride: body.cadence_seconds,
      incrementRunCount: body.increment_run_count,
    });
    const bots = await getBotSchedulesStatus(env.DB);
    return json({ success: true, server_now_utc: new Date().toISOString(), bots });
  }

  if (body.action === "configure") {
    const updated = await configureBotSchedule(env.DB, botKey, {
      enabled: body.enabled,
      cadence_seconds: body.cadence_seconds,
      threshold_trigger: body.threshold_trigger,
      runner_platform: body.runner_platform,
      reset_next_run: body.reset_next_run,
    });
    if (!updated) {
      return json({ error: `Unknown bot_key "${botKey}".` }, { status: 404 });
    }
    return json({ success: true, bot: updated, server_now_utc: new Date().toISOString() });
  }

  if (body.action === "seal_batch") {
    const batchId = (body.batch_id || "").trim();
    if (!batchId) return json({ error: "batch_id is required." }, { status: 400 });
    const sealed = await sealRollingBatch(env.DB, batchId);
    const nextSummary = await getActiveRollingBatchSummary(env.DB);
    return json({ success: true, sealed, rolling_batch: nextSummary });
  }

  if (body.action === "dispatch_github") {
    const token = (env.GITHUB_DISPATCH_TOKEN || "").trim();
    const repo = (env.GITHUB_REPO || "").trim();
    if (!token || !repo) {
      return json(
        {
          success: false,
          configured: false,
          error:
            "GITHUB_DISPATCH_TOKEN / GITHUB_REPO are not set in Cloudflare Pages env vars. You can still run workflows directly from your GitHub Actions tab or let the scheduled timer run.",
        },
        { status: 400 }
      );
    }

    const ghRes = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/autonomous-curator.yml/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "MemeCapsule-ControlPanel",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: "main",
          inputs: { mode: body.mode || "ai_only", max_pulses: "20" },
        }),
      }
    );

    if (!ghRes.ok) {
      const txt = await ghRes.text().catch(() => "");
      return json({ success: false, error: `GitHub API returned HTTP ${ghRes.status}: ${txt.slice(0, 180)}` }, { status: 502 });
    }

    return json({ success: true, dispatched: true });
  }

  return json({ error: "Unsupported bot-status action." }, { status: 400 });
};
