/**
 * Curation Maintenance Worker
 *
 * Runs hourly on cron trigger (0 * * * *) or via token-protected manual POST.
 * 1. Purges expired excluded memes (purge_at <= now, max 100 per run).
 * 2. Settles archive memes that have 3 votes (heals race conditions).
 * 3. Prunes audit logs older than 180 days.
 * 4. Records runs in corpus_maintenance_runs.
 */

import { purgeMeme, applyConsensus } from "../functions/_shared/corpus";
import { recoverModerationJobs } from "../functions/_shared/moderationCleanup";
import type { Env } from "../functions/_shared/d1r2";

interface MaintenanceEnv extends Env {
  CURATION_WORKER_TOKEN?: string;
}

export async function runMaintenance(env: MaintenanceEnv): Promise<{
  purged_expired: number;
  settled_archive: number;
  settled_stale_2_0_keep: number;
  pruned_logs: number;
  moderation_cleanup: Awaited<ReturnType<typeof recoverModerationJobs>>;
  errors: string[];
}> {
  const startedAt = new Date().toISOString();
  let purgedExpired = 0;
  let settledArchive = 0;
  let settledStaleTwoZeroKeep = 0;
  let prunedLogs = 0;
  const errors: string[] = [];

  // 1. Purge expired excluded memes
  try {
    const expiredRes = await env.DB.prepare(`
      SELECT id FROM memes
      WHERE corpus_status = 'excluded'
        AND purge_at IS NOT NULL
        AND purge_at <= datetime('now')
      LIMIT 100
    `).all<{ id: string }>();

    for (const row of expiredRes.results || []) {
      try {
        await purgeMeme(env, row.id, {
          actor: "curation_maintenance_worker",
          reason: "7_day_expiry",
          detail: "Automated purge after 7-day exclusion grace period elapsed"
        });
        purgedExpired++;
      } catch (err: any) {
        errors.push(`Purge failed for ${row.id}: ${err.message || String(err)}`);
      }
    }
  } catch (err: any) {
    errors.push(`Failed querying expired memes: ${err.message || String(err)}`);
  }

  // Resolve real designated human judge IDs once
  let designatedJudgeIds: string[] = ["user-judge1", "user-judge2", "user-judge3"];
  try {
    const { results: judgeUsers } = await env.DB.prepare(
      "SELECT id FROM cat_users WHERE username IN ('judge1', 'judge2', 'judge3')"
    ).all<{ id: string }>();
    designatedJudgeIds = Array.from(
      new Set([...(judgeUsers || []).map((u) => u.id), "user-judge1", "user-judge2", "user-judge3"])
    );
  } catch {}
  const judgePh = designatedJudgeIds.map(() => "?").join(", ");

  // 2. Settle archive memes with 3 designated human votes
  try {
    const settleRes = await env.DB.prepare(`
      SELECT m.id
      FROM memes m
      JOIN (
        SELECT c.meme_id, COUNT(DISTINCT c.user_id) as v_cnt
        FROM meme_curation c
        WHERE c.user_id IN (${judgePh})
          AND c.corpus_status IN ('keep', 'excluded', 'duplicate')
        GROUP BY c.meme_id
        HAVING v_cnt >= 3
      ) v ON m.id = v.meme_id
      WHERE m.corpus_status = 'archive'
      LIMIT 50
    `).bind(...designatedJudgeIds).all<{ id: string }>();

    for (const row of settleRes.results || []) {
      try {
        const res = await applyConsensus(env, row.id, { actor: "curation_maintenance_worker" });
        if (res.settled) settledArchive++;
      } catch (err: any) {
        errors.push(`Settle failed for ${row.id}: ${err.message || String(err)}`);
      }
    }
  } catch (err: any) {
    errors.push(`Failed querying unfinalized archive memes: ${err.message || String(err)}`);
  }

  // 2b. Settle mathematically decided 2:0 Keep archive memes whose 2nd vote is >= 7 days old
  // Never auto-resolves 0:2 Exclude (3:0 Purge vs 2:1 Soft Exclude) or 1:1 tie splits.
  try {
    const staleKeepRes = await env.DB.prepare(`
      SELECT m.id
      FROM memes m
      JOIN (
        SELECT
          c.meme_id,
          COUNT(DISTINCT c.user_id) AS v_cnt,
          COUNT(DISTINCT CASE WHEN c.corpus_status = 'keep' THEN c.user_id END) AS keep_cnt,
          MAX(COALESCE(c.updated_at, c.reviewed_at)) AS last_vote_at
        FROM meme_curation c
        WHERE c.user_id IN (${judgePh})
          AND c.corpus_status IN ('keep', 'excluded', 'duplicate')
        GROUP BY c.meme_id
        HAVING v_cnt = 2
          AND keep_cnt = 2
          AND last_vote_at IS NOT NULL
          AND last_vote_at <= datetime('now', '-7 days')
      ) v ON m.id = v.meme_id
      WHERE m.corpus_status = 'archive'
      LIMIT 50
    `).bind(...designatedJudgeIds).all<{ id: string }>();

    for (const row of staleKeepRes.results || []) {
      try {
        const res = await applyConsensus(env, row.id, {
          allowTwoZeroKeep: true,
          actor: "curation_maintenance_worker"
        });
        if (res.settled) settledStaleTwoZeroKeep++;
      } catch (err: any) {
        errors.push(`Stale 2:0 Keep settle failed for ${row.id}: ${err.message || String(err)}`);
      }
    }
  } catch (err: any) {
    errors.push(`Failed querying stale 2:0 Keep memes: ${err.message || String(err)}`);
  }

  let moderationCleanup = { attempted: 0, completed: 0, blocked: 0 };
  try {
    moderationCleanup = await recoverModerationJobs(env);
  } catch {
    errors.push("Failed processing moderation cleanup jobs");
  }

  // 3. Prune audit logs older than 180 days
  try {
    const pruneState = await env.DB.prepare(`
      DELETE FROM meme_state_log WHERE at < datetime('now', '-180 days')
    `).run();
    const prunePurge = await env.DB.prepare(`
      DELETE FROM meme_purge_log WHERE purged_at < datetime('now', '-180 days')
        AND NOT (actor = 'moderation_report' AND r2_deleted = 0 AND length(COALESCE(storage_path, '')) > 0)
    `).run();
    prunedLogs = (pruneState.meta?.changes || 0) + (prunePurge.meta?.changes || 0);
  } catch (err: any) {
    errors.push(`Failed pruning old logs: ${err.message || String(err)}`);
  }

  const finishedAt = new Date().toISOString();
  const ok = errors.length === 0 ? 1 : 0;
  const summaryJson = JSON.stringify({
    purged_expired: purgedExpired,
    settled_archive: settledArchive,
    settled_stale_2_0_keep: settledStaleTwoZeroKeep,
    pruned_logs: prunedLogs,
    moderation_cleanup: moderationCleanup,
    errors
  });

  // 4. Record run in corpus_maintenance_runs
  try {
    await env.DB.prepare(`
      INSERT INTO corpus_maintenance_runs (kind, started_at, finished_at, ok, summary_json)
      VALUES ('scheduled_hourly', ?, ?, ?, ?)
    `).bind(startedAt, finishedAt, ok, summaryJson).run();
  } catch (err: any) {
    console.error("Failed recording corpus_maintenance_runs:", err);
  }

  return {
    purged_expired: purgedExpired,
    settled_archive: settledArchive,
    settled_stale_2_0_keep: settledStaleTwoZeroKeep,
    pruned_logs: prunedLogs,
    moderation_cleanup: moderationCleanup,
    errors
  };
}

export default {
  async scheduled(event: ScheduledEvent, env: MaintenanceEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runMaintenance(env));
  },

  async fetch(request: Request, env: MaintenanceEnv): Promise<Response> {
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    const auth = request.headers.get("Authorization");
    const token = env.CURATION_WORKER_TOKEN || env.ADMIN_API_TOKEN;
    if (!token || auth !== `Bearer ${token}`) {
      return new Response("Unauthorized", { status: 401 });
    }

    const summary = await runMaintenance(env);
    return new Response(JSON.stringify(summary, null, 2), {
      status: summary.errors.length ? 500 : 200,
      headers: { "Content-Type": "application/json" }
    });
  }
};
