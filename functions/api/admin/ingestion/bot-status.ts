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
  getAutomationPauseState,
  getBotSchedulesStatus,
  releaseBotLease,
  setAllBotsEnabled,
  syncAutomationPauseCache,
  tryAcquireBotLease,
  writePipelineLog,
  type BotScheduleRow,
} from "../../../_shared/driveConfig";
import { refreshBatchStatus } from "../../../_shared/ingestion";
import {
  getActiveRollingBatchSummary,
  getDraftsAwaitingAiCount,
  sealRollingBatch,
} from "../../../_shared/rollingBatch";

const formatBotScheduleRow = (b: BotScheduleRow) => ({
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
});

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

  const url = new URL(request.url);
  const checkOnly = url.searchParams.get("check_only") === "1";
  const requestedBotKey = (url.searchParams.get("bot_key") || "").trim();

  // Fast KV check for external pollers (check_only=1): consumes ZERO D1 row reads when paused!
  if (checkOnly) {
    const pauseState = await getAutomationPauseState(env);
    const requestedPaused =
      requestedBotKey === "drive_collector"
        ? !pauseState.drive_collector_enabled
        : requestedBotKey === "ai_curator"
        ? !pauseState.ai_curator_enabled
        : pauseState.master_paused;

    if (requestedPaused) {
      const nowIso = new Date().toISOString();
      return json({
        success: true,
        paused: true,
        drive_collector_enabled: pauseState.drive_collector_enabled,
        ai_curator_enabled: pauseState.ai_curator_enabled,
        pause_reason: "Paused via Admin control panel (0 D1 reads consumed).",
        server_now_utc: nowIso,
        bots: [
          {
            bot_key: "drive_collector",
            display_name: "Bot 1: Google Drive Collector",
            runner_platform: "apps_script",
            enabled: pauseState.drive_collector_enabled,
            cadence_seconds: 900,
            threshold_trigger: 0,
            status: pauseState.drive_collector_enabled ? "idle" : "paused",
            lease_owner: null,
            lease_expires_at: null,
            last_started_at: null,
            last_finished_at: null,
            next_run_at: null,
            last_result: pauseState.drive_collector_enabled ? null : "Paused by admin",
            last_error: null,
            run_count: 0,
            consecutive_failures: 0,
          },
          {
            bot_key: "ai_curator",
            display_name: "Bot 2: Autonomous AI Judge",
            runner_platform: "github_actions",
            enabled: pauseState.ai_curator_enabled,
            cadence_seconds: 1800,
            threshold_trigger: 100,
            status: pauseState.ai_curator_enabled ? "idle" : "paused",
            lease_owner: null,
            lease_expires_at: null,
            last_started_at: null,
            last_finished_at: null,
            next_run_at: null,
            last_result: pauseState.ai_curator_enabled ? null : "Paused by admin",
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
  }

  await ensureDriveAutomationTables(env.DB);
  const pauseState = await syncAutomationPauseCache(env);

  const [bots, rollingBatch, draftsAwaitingAi] = await Promise.all([
    getBotSchedulesStatus(env.DB),
    checkOnly ? Promise.resolve(null) : getActiveRollingBatchSummary(env.DB),
    getDraftsAwaitingAiCount(env),
  ]);

  const aiBot = bots.find((b) => b.bot_key === "ai_curator");
  const driveBot = bots.find((b) => b.bot_key === "drive_collector");
  const threshold = Number(aiBot?.threshold_trigger ?? 100);
  const aiEnabled = aiBot ? Number(aiBot.enabled) !== 0 : false;
  const aiBusy = Boolean(
    aiBot &&
      aiBot.status === "running" &&
      aiBot.lease_expires_at &&
      Date.parse(aiBot.lease_expires_at) > Date.now()
  );

  return json({
    success: true,
    paused: pauseState.master_paused,
    drive_collector_enabled: driveBot ? Number(driveBot.enabled) !== 0 : false,
    ai_curator_enabled: aiEnabled,
    pause_reason: pauseState.master_paused ? "Paused by Admin (click Resume to re-activate bots)." : undefined,
    server_now_utc: new Date().toISOString(),
    bots: bots.map(formatBotScheduleRow),
    rolling_batch: rollingBatch,
    drafts_awaiting_ai: draftsAwaitingAi,
    ai_threshold: threshold,
    should_trigger_ai: aiEnabled && !aiBusy && threshold > 0 && draftsAwaitingAi >= threshold,
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await authorizeBotStatus(request, env))) {
    return json({ error: "Unauthorized bot control request." }, { status: 401 });
  }

  let body: {
    action?: "acquire_lease" | "heartbeat" | "configure" | "pause_all" | "resume_all" | "seal_batch" | "dispatch_github";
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

  // Admin Control Actions (`configure`, `pause_all`, `resume_all`, `seal_batch`) ALWAYS work even while paused!
  if (body.action === "pause_all" || body.action === "resume_all") {
    const enableAll = body.action === "resume_all";
    const bots = await setAllBotsEnabled(env.DB, enableAll);
    const pauseState = await syncAutomationPauseCache(env);
    await writePipelineLog(env, {
      workflow: "gdrive_ingestion",
      severity: "info",
      actor: "admin_control",
      message: enableAll ? "Resumed all autonomous pipeline bots." : "Paused all autonomous pipeline bots.",
    });
    return json({
      success: true,
      paused: pauseState.master_paused,
      bots: bots.map(formatBotScheduleRow),
      server_now_utc: new Date().toISOString(),
    });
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
    const pauseState = await syncAutomationPauseCache(env);
    await writePipelineLog(env, {
      workflow: botKey === "ai_curator" ? "ai_curation" : "gdrive_ingestion",
      severity: "info",
      actor: "admin_control",
      message: `Updated ${botKey} (${updated.enabled ? "ARMED" : "PAUSED"}, cadence=${updated.cadence_seconds}s, threshold=${updated.threshold_trigger}).`,
    });
    return json({
      success: true,
      bot: formatBotScheduleRow(updated),
      paused: pauseState.master_paused,
      server_now_utc: new Date().toISOString(),
    });
  }

  if (body.action === "seal_batch") {
    await ensureDriveAutomationTables(env.DB);
    const batchId = (body.batch_id || "").trim();
    if (!batchId) return json({ error: "batch_id is required." }, { status: 400 });
    const sealed = await sealRollingBatch(env.DB, batchId);
    if (sealed) {
      await refreshBatchStatus(env.DB, batchId).catch(() => undefined);
    }
    const nextSummary = await getActiveRollingBatchSummary(env.DB);
    return json({ success: true, sealed, rolling_batch: nextSummary });
  }

  // Runtime Execution Actions (`acquire_lease`, `dispatch_github`, `heartbeat:started`) respect persisted Pause State!
  const pauseState = await getAutomationPauseState(env);
  const targetKey = body.action === "dispatch_github" ? "ai_curator" : botKey;
  const targetDisabled =
    targetKey === "drive_collector"
      ? !pauseState.drive_collector_enabled
      : targetKey === "ai_curator"
      ? !pauseState.ai_curator_enabled
      : pauseState.master_paused;

  if (
    targetDisabled &&
    (body.action === "acquire_lease" ||
      body.action === "dispatch_github" ||
      (body.action === "heartbeat" && body.phase === "started"))
  ) {
    return json(
      {
        success: false,
        paused: true,
        acquired: false,
        busy: true,
        status: "paused",
        error: `${targetKey} is currently paused in Admin Control. Click Resume to activate.`,
      },
      { status: 423 }
    );
  }

  await ensureDriveAutomationTables(env.DB);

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
        paused: Boolean(res.paused),
        owner,
        active_owner: res.activeOwner ?? null,
        lease_expires_at: res.leaseExpiresAt ?? null,
      },
      { status: res.paused ? 423 : res.acquired ? 200 : 409 }
    );
  }

  if (body.action === "heartbeat") {
    if (body.phase === "started") {
      const owner = (body.owner || `${botKey}-run`).trim();
      const res = await tryAcquireBotLease(env.DB, botKey, owner, body.ttl_seconds ?? 360, Boolean(body.force));
      return json(
        { success: res.acquired, acquired: res.acquired, busy: !res.acquired, paused: Boolean(res.paused), owner },
        { status: res.paused ? 423 : res.acquired ? 200 : 409 }
      );
    }

    await releaseBotLease(env.DB, botKey, body.owner || null, {
      status: body.status || (body.phase === "error" ? "error" : "idle"),
      resultText: body.result_text ?? null,
      errorText: body.error_text ?? null,
      cadenceSecondsOverride: body.cadence_seconds,
      incrementRunCount: body.increment_run_count,
    });
    if (body.batch_id) {
      await refreshBatchStatus(env.DB, body.batch_id).catch(() => undefined);
    }
    const bots = await getBotSchedulesStatus(env.DB);
    return json({ success: true, server_now_utc: new Date().toISOString(), bots });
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
