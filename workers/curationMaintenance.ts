/**
 * Curation Maintenance Worker
 *
 * Runs hourly on cron trigger (0 * * * *) or via token-protected manual POST.
 * 1. Purges expired excluded memes (purge_at <= now, bounded by the shared D1 budget).
 * 2. Settles archive memes that have 3 votes (heals race conditions).
 * 3. Prunes audit logs older than 180 days.
 * 4. Records runs in corpus_maintenance_runs.
 */

import { withCorpusInvalidationBatch } from "../functions/_shared/corpusCache";
import { purgeExpiredMemes, applyConsensus, archiveVoteTotals } from "../functions/_shared/corpus";
import { recoverModerationJobs } from "../functions/_shared/moderationCleanup";
import type { Env } from "../functions/_shared/d1r2";

interface MaintenanceEnv extends Env {
  CURATION_WORKER_TOKEN?: string;
}

export function runMaintenance(env: MaintenanceEnv) {
  return withCorpusInvalidationBatch(env, executeMaintenance);
}

async function executeMaintenance(env: MaintenanceEnv): Promise<{
  deferred: number;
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

  // Reserve 3 discovery calls, 3 schema checks + queue lookup, up to
  // 5 calls per cleanup job (including failed acknowledgements), 2 prunes
  // and the final run record. Each D1 batch counts as one call.
  const budget = 50 - 3 - 4 - 3 * 5 - 3;
  const expiredIds: string[] = [];
  const complete: string[] = [];
  const stale: string[] = [];
  try {
    const expired = await env.DB.prepare(`
      SELECT id FROM memes
      WHERE corpus_status = 'excluded' AND purge_at IS NOT NULL
        AND purge_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')
        AND julianday(purge_at) <= julianday('now')
        AND NOT EXISTS (SELECT 1 FROM meme_force_removals f WHERE f.meme_id = memes.id)
      ORDER BY purge_at, id LIMIT 100
    `).all<{ id: string }>();
    expiredIds.push(...expired.results.map(row => row.id));
  } catch (err) {
    errors.push(`Failed querying expired memes: ${String(err)}`);
  }

  try {
    const { sql, ids } = await archiveVoteTotals(env.DB);
    const { results } = await env.DB.prepare(`
      WITH totals AS MATERIALIZED (${sql})
      SELECT * FROM (SELECT id, 0 AS stale FROM totals WHERE votes >= 3 ORDER BY latest, id LIMIT 50)
      UNION ALL
      SELECT * FROM (SELECT id, 1 AS stale FROM totals
        WHERE votes = 2 AND keeps = 2 AND latest <= julianday('now', '-7 days')
        ORDER BY latest, id LIMIT 50)
    `).bind(...ids).all<{ id: string; stale: number }>();
    for (const row of results) (row.stale ? stale : complete).push(row.id);
  } catch (err) {
    errors.push(`Failed querying archive candidates: ${String(err)}`);
  }

  // Each settlement takes at most nine calls, including legacy fallbacks.
  // Reserve a slot for each class when both have work. Committed state
  // changes remove successes from the next hourly run's candidate set.
  const candidates = complete.slice(0, stale.length ? 1 : 2).map(id => ({ id, early: false }));
  candidates.push(...stale.slice(0, 2 - candidates.length).map(id => ({ id, early: true })));
  const expiryLimit = Math.min(20, budget - 9 * candidates.length - 3); // snapshot, commit, per-object ownership and grouped ack
  const expiryBatch = expiredIds.slice(0, expiryLimit);
  const deferred = expiredIds.length - expiryBatch.length + complete.length + stale.length - candidates.length;
  try {
    purgedExpired = await purgeExpiredMemes(env, expiryBatch, errors);
  } catch (error) {
    errors.push(`Expiry batch failed: ${String(error)}`);
  }
  for (const { id, early } of candidates) {
    try {
      const result = await applyConsensus(env, id, {
        actor: "curation_maintenance_worker", maintenance: true, allowTwoZeroKeep: early
      });
      if (result.settled) {
        if (early) settledStaleTwoZeroKeep++;
        else settledArchive++;
      }
    } catch (err) {
      errors.push(`Settlement failed for ${id}: ${String(err)}`);
    }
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
        AND reason NOT LIKE 'force_remove:%'
        AND NOT EXISTS (SELECT 1 FROM moderation_jobs j WHERE j.purge_id = meme_purge_log.id AND j.status <> 'completed')
        AND NOT (actor = 'moderation_report' AND r2_deleted = 0 AND length(COALESCE(storage_path, '')) > 0)
    `).run();
    prunedLogs = (pruneState.meta?.changes || 0) + (prunePurge.meta?.changes || 0);
  } catch (err: any) {
    errors.push(`Failed pruning old logs: ${err.message || String(err)}`);
  }

  const finishedAt = new Date().toISOString();
  const ok = errors.length === 0 ? 1 : 0;
  const summaryJson = JSON.stringify({
    deferred,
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
    deferred,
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
