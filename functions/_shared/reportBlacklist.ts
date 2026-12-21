/** Only use the typed blacklist contract after checking the bound database.
 * Older installations may not have migration 035 yet. Never guess that "id"
 * represents a meme: it is the integer primary key of the ban itself.
 */
const verified = new WeakSet<D1Database>();

export async function hasReportBlacklist(db: D1Database): Promise<boolean> {
  if (verified.has(db)) return true;
  const { results } = await db.prepare("PRAGMA table_info(content_blacklist)").all<{ name: string }>();
  const columns = new Set(results.map((row) => row.name));
  if (!["type", "value", "reason", "banned_at"].every((key) => columns.has(key))) return false;
  verified.add(db);
  return true;
}

export function blacklistStatements(db: D1Database, memeId: string, hash: string | null, reportId: string) {
  const entries = [["meme_id", memeId]];
  if (hash) entries.push(["content_hash", hash]);
  return entries.map(([type, value]) =>
    db
      .prepare(
        `
    INSERT INTO content_blacklist (type, value, reason, banned_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(value) DO NOTHING
  `
      )
      .bind(type, value, `User report #${reportId}`, Date.now())
  );
}
