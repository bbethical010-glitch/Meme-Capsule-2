import { verifiedObjectUrl, type ReviewedObject } from "./reportMedia";
import type { Env } from "./d1r2";
import { moderationReady } from "./moderationSchema";

const MAX_ATTEMPTS = 5;
export const LEASE_MS = 5 * 60_000;

type Job = {
  attempts: number;
  storage_path: string;
  object_version: string | null;
  public_url: string | null;
};

// Preserve the reviewed version across the D1 commit and every retry. Reading a
// newer version here could authorize deletion of a replacement.
export function scheduleCleanup(env: Env, object: ReviewedObject, memeId: string, reportId: string) {
  const { key, version, url } = object;
  return env.DB.prepare(
    `
    INSERT INTO moderation_jobs (purge_id, report_id, object_version, public_url, updated_at)
    VALUES ((SELECT id FROM meme_purge_log WHERE meme_id = ? AND actor = 'moderation_report'
      AND storage_path = ? AND r2_deleted = 0 ORDER BY id DESC LIMIT 1), ?, ?, ?, ?)
  `
  ).bind(memeId, key, reportId, version, url, Date.now());
}

async function hasLiveReference(db: D1Database, job: Job) {
  // Cover both storage-backed rows and URL-only references to the same asset.
  // Each range is an indexed prefix search for URLs with a query or fragment.
  // In SQLite binary order, "@" immediately follows "?" and "$" follows "#".
  const raw = job.public_url;
  const encoded = raw ? new URL(raw).href : null;
  return db
    .prepare(
      `
    SELECT 1 FROM memes WHERE storage_path IS NOT NULL AND ltrim(storage_path, '/') = ?
    UNION ALL
    SELECT 1 FROM memes WHERE image_url IS NOT NULL AND (
      image_url IN (?, ?) OR (image_url >= ? AND image_url < ?) OR (image_url >= ? AND image_url < ?)
      OR (image_url >= ? AND image_url < ?) OR (image_url >= ? AND image_url < ?)
    ) LIMIT 1
  `
    )
    .bind(
      job.storage_path,
      raw,
      encoded,
      raw && raw + "?",
      raw && raw + "@",
      encoded && encoded + "?",
      encoded && encoded + "@",
      raw && raw + "#",
      raw && raw + "$",
      encoded && encoded + "#",
      encoded && encoded + "$"
    )
    .first();
}

// Callers must verify migration 036 before entering. A single conditional write
// arbitrates between the request, hourly worker and manual retries.
export async function runCleanup(env: Env, purgeId: number, manual = false) {
  const db = env.DB;
  const now = Date.now();
  const lease = now + LEASE_MS;
  const claim = db
    .prepare(
      `
    UPDATE moderation_jobs SET status = 'running', attempts = attempts + 1, next_attempt_at = ?, updated_at = ?
    WHERE purge_id = ? AND (
      (status IN ('pending','running') AND next_attempt_at <= ?)
      OR (? = 1 AND status IN ('pending','blocked'))
    )
  `
    )
    .bind(lease, now, purgeId, now, Number(manual));
  const result = manual
    ? (
        await db.batch([
          claim,
          db
            .prepare(
              `
      INSERT INTO moderation_actions(report_id, meme_id, action, actor, created_at)
      SELECT j.report_id, p.meme_id, 'retry_cleanup', 'admin_api_token', ?
      FROM moderation_jobs j JOIN meme_purge_log p ON p.id = j.purge_id
      WHERE j.purge_id = ? AND j.report_id IS NOT NULL AND changes() = 1
    `
            )
            .bind(now, purgeId)
        ])
      )[0]
    : await claim.run();
  if (!result.meta.changes) return "unavailable";

  const job = await db
    .prepare(
      `
    SELECT j.attempts, j.object_version, j.public_url, p.storage_path
    FROM moderation_jobs j JOIN meme_purge_log p ON p.id = j.purge_id
    WHERE j.purge_id = ? AND j.status = 'running' AND j.next_attempt_at = ?
      AND (p.actor = 'moderation_report' OR j.report_id IS NULL) AND p.r2_deleted = 0
  `
    )
    .bind(purgeId, lease)
    .first<Job>();
  if (!job) return "unavailable";

  const outcome = await finishCleanup(env, job, purgeId, lease);
  if (!outcome.statements.length) return "unavailable";
  try {
    const results = await db.batch(outcome.statements);
    return results.every(r => r.meta.changes) ? outcome.status : "unavailable";
  } catch {
    const failure = cleanupFailure(db, job, purgeId, lease, "Acknowledgement failed");
    await failure.statements[0].run();
    return failure.status;
  }
}

function cleanupFailure(db: D1Database, job: Job, purgeId: number, lease: number, error: string, review = false) {
  const status = review || job.attempts >= MAX_ATTEMPTS ? "blocked" : "pending";
  const next = Date.now() + 3600_000 * 2 ** Math.min(job.attempts - 1, 4);
  return { status, statements: [db.prepare(`
    UPDATE moderation_jobs SET status = ?, last_error = ?, next_attempt_at = ?, updated_at = ?
    WHERE purge_id = ? AND status = 'running' AND attempts = ? AND next_attempt_at = ?
  `).bind(status, error, next, Date.now(), purgeId, job.attempts, lease)] };
}

// A caller may combine acknowledgements for several independently leased jobs.
// A crash or a failed acknowledgement leaves the lease recoverable by the cron.
export async function finishCleanup(env: Env, job: Job, purgeId: number, lease: number) {
  const db = env.DB;
  const fail = (error: string, review = false) => cleanupFailure(db, job, purgeId, lease, error, review);
  try {
    const mapped = job.public_url && verifiedObjectUrl(env, job.storage_path) === job.public_url;
    const object = await env.MEMES_BUCKET.head(job.storage_path);
    if (object) {
      if (!job.object_version || object.version !== job.object_version) {
        return fail("Object version changed or unverified", true);
      }
      if (!mapped) return fail("Public storage URL missing or changed", true);
      if (await hasLiveReference(db, job)) return fail("Storage key is in use", true);
      if (Date.now() >= lease) return { status: "unavailable", statements: [] };
      await env.MEMES_BUCKET.delete(job.storage_path);
    }
    return { status: "completed", statements: [
      db.prepare(`
        UPDATE moderation_jobs SET status = 'completed', last_error = NULL, updated_at = ?
        WHERE purge_id = ? AND status = 'running' AND attempts = ? AND next_attempt_at = ?
      `).bind(Date.now(), purgeId, job.attempts, lease),
      db.prepare("UPDATE meme_purge_log SET r2_deleted = 1 WHERE id = ? AND changes() = 1").bind(purgeId)
    ] };
  } catch {
    return fail("Storage or acknowledgement failed");
  }
}

export async function recoverModerationJobs(env: Env) {
  const summary = { attempted: 0, completed: 0, blocked: 0 };
  if (!(await moderationReady(env.DB))) return summary;
  const { results } = await env.DB.prepare(
    `
    SELECT purge_id FROM moderation_jobs
    WHERE status IN ('pending','running') AND next_attempt_at <= ?
    ORDER BY next_attempt_at LIMIT 3
  `
  )
    .bind(Date.now())
    .all<{ purge_id: number }>();
  for (const { purge_id } of results) {
    const status = await runCleanup(env, purge_id);
    if (status !== "unavailable") summary.attempted++;
    if (status === "completed") summary.completed++;
    if (status === "blocked") summary.blocked++;
  }
  return summary;
}
