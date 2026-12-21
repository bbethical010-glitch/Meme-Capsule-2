// Positive checks only. A deployment can finish migration 036 while this isolate is warm.
function schemaCheck(table: string, required: string[]) {
  const verified = new WeakSet<D1Database>();
  return async (db: D1Database) => {
    if (verified.has(db)) return true;
    const { results } = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
    if (!results.length) return false;
    const columns = new Set(results.map((row) => row.name));
    if (!required.every((name) => columns.has(name))) throw new Error(`Incompatible ${table} schema`);
    verified.add(db);
    return true;
  };
}

export const hasHolds = schemaCheck("moderation_holds", ["id", "meme_id", "report_id", "created_at"]);
// The original report table predates migration 035 on some installations.
export const hasReportMetadata = schemaCheck("meme_reports", [
  "meme_url", "meme_title", "author", "source", "details", "device_id", "moderator_notes"
]);
const hasActions = schemaCheck("moderation_actions", [
  "id",
  "report_id",
  "meme_id",
  "action",
  "actor",
  "previous_status",
  "next_status",
  "note",
  "created_at"
]);
const hasJobs = schemaCheck("moderation_jobs", [
  "purge_id",
  "report_id",
  "object_version",
  "public_url",
  "status",
  "attempts",
  "next_attempt_at",
  "last_error",
  "updated_at"
]);

export async function moderationReady(db: D1Database) {
  return (await hasHolds(db)) && (await hasActions(db)) && (await hasJobs(db));
}

// KV can lag behind a committed decision. Scope cached responses to the latest
// delivery-changing decision in D1, including on warm hits. Uses idx_actions_delivery.
export async function deliveryRevision(db: D1Database) {
  if (!(await hasHolds(db))) return null;
  if (!(await hasActions(db))) throw new Error("Incomplete moderation migration");
  const latest = await db
    .prepare(
      `
    SELECT id FROM moderation_actions
    WHERE action IN ('quarantine','restore','mark_nsfw','archive_meme','blacklist_meme')
    ORDER BY id DESC LIMIT 1
  `
    )
    .first<{ id: number }>();
  return latest?.id ?? 0;
}
