import type { Env } from "./d1r2";
import { getBotSchedulesStatus, type BotScheduleRow } from "./driveConfig";
import { getActiveRollingBatchSummary } from "./rollingBatch";

export const formatBotScheduleRow = (b: BotScheduleRow) => ({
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

export async function buildBotStatus(env: Env, draftsAwaitingAi: number, checkOnly = false, paused?: boolean) {
  const [bots, rollingBatch] = await Promise.all([
    getBotSchedulesStatus(env.DB),
    checkOnly ? Promise.resolve(null) : getActiveRollingBatchSummary(env.DB),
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

  const masterPaused = paused ?? (!aiEnabled && !Number(driveBot?.enabled));
  return {
    success: true,
    paused: masterPaused,
    drive_collector_enabled: driveBot ? Number(driveBot.enabled) !== 0 : false,
    ai_curator_enabled: aiEnabled,
    pause_reason: masterPaused ? "Paused by Admin (click Resume to re-activate bots)." : undefined,
    server_now_utc: new Date().toISOString(),
    bots: bots.map(formatBotScheduleRow),
    rolling_batch: rollingBatch,
    drafts_awaiting_ai: draftsAwaitingAi,
    ai_threshold: threshold,
    should_trigger_ai: aiEnabled && !aiBusy && threshold > 0 && draftsAwaitingAi >= threshold,
  };
}
