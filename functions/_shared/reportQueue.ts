import { canonicalUrl } from "./reportMedia";
import { json, type Env } from "./d1r2";
import { DUPLICATE_WINDOW, reportReasons } from "./reportIngestion";

type Media = { storage_path: string | null; image_url: string | null };
type QueueRow = Media & {
  id: number;
  created_at: number;
  hold_id: number | null;
  first_at?: number;
  report_count?: number;
  device_count?: number;
  breakdown?: string;
};

function reasonCounts(breakdown: string) {
  const counts = new Map<string, number>();
  for (const [raw, count] of JSON.parse(breakdown) as [string, number][]) {
    const key = reportReasons.get(raw.trim().toLowerCase()) ?? raw;
    counts.set(key, (counts.get(key) ?? 0) + count);
  }
  return [...counts]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

// Shared by the review queue and the atomic audit guard. A hold on any report
// for the same meme preserves the evidence until that hold has been released.
export const redactionEligible = `r.status IN ('resolved','dismissed')
  AND r.created_at <= ? AND r.updated_at <= ?
  AND NOT (r.device_id = '' AND r.meme_url = '')
  AND NOT EXISTS (SELECT 1 FROM moderation_holds held WHERE held.meme_id = r.meme_id)`;

const invalid = () => json({ error: "Invalid report filters or cursor." }, { status: 400 });

export async function reportQueue(env: Env, search: URLSearchParams, ready: boolean, deviceHash: string | null) {
  const view = search.get("view") || "";
  const grouped = view === "cases";
  const held = view === "quarantine";
  const privacy = view === "privacy";
  const now = Date.now();
  const status = search.get("status") || "";
  const query = search.get("q")?.trim() || "";
  const reason = search.get("reason")?.trim().toLowerCase() || "";
  const sort = search.get("sort") || (grouped ? "priority" : "newest");
  const anchor = search.get("case_id");
  const size = Number(search.get("limit") || "100");
  const limit = Number.isFinite(size) ? Math.min(Math.max(Math.floor(size), 1), 250) : 100;
  if (
    !["", "reports", "cases", "quarantine", "privacy"].includes(view) ||
    (deviceHash !== null && (!privacy || !/^[a-f0-9]{64}$/i.test(deviceHash))) ||
    query.length > 150 ||
    !["", "pending", "resolved", "dismissed"].includes(status) ||
    !["oldest", "newest", ...(grouped ? ["priority"] : [])].includes(sort) ||
    (reason && !reportReasons.has(reason))
  )
    return invalid();

  const where: string[] = [];
  const values: (string | number)[] = [];
  if (anchor !== null) {
    if (grouped || held || privacy || !/^[1-9]\d*$/.test(anchor) || !Number.isSafeInteger(Number(anchor))) return invalid();
    const target = await env.DB.prepare("SELECT meme_id FROM meme_reports WHERE id = ?")
      .bind(anchor)
      .first<{ meme_id: string | null }>();
    if (!target) return json({ error: "Case no longer exists." }, { status: 404 });
    where.push(target.meme_id ? "r.meme_id = ?" : "r.id = ?");
    values.push(target.meme_id || anchor);
  }

  // A cursor captures the highest report ID at refresh. Later arrivals cannot
  // shift an already-seen case across a page boundary, even with equal dates.
  const before = search.get("before");
  const mode = (grouped ? "cases-" : privacy ? "privacy-" : "reports-") + sort;
  let position: number[] = [];
  let snapshot = 0;
  if (held) {
    where.push("h.report_id = r.id");
    if (before !== null && (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))) return invalid();
  } else if (before !== null) {
    const [key, ...parts] = before.split(":");
    if (
      key !== mode ||
      parts.length !== (sort === "priority" ? 5 : 3) ||
      parts.some((v) => !/^[-]?\d+$/.test(v) || !Number.isSafeInteger(Number(v)))
    )
      return invalid();
    [snapshot, ...position] = parts.map(Number);
    if (snapshot < 1 || position.at(-1)! < 1 || position.at(-1)! > snapshot) return invalid();
  } else {
    snapshot =
      (await env.DB.prepare("SELECT MAX(id) AS id FROM meme_reports").first<{ id: number | null }>())?.id ?? 0;
  }
  if (!held) {
    where.push("r.id <= ?");
    values.push(snapshot);
  }
  if (privacy) {
    if (!ready) return json({ error: "Verify moderation schema before redaction." }, { status: 503 });
    if (deviceHash) {
      where.push("r.device_id = ?");
      values.push(deviceHash.toLowerCase());
    }
    where.push(redactionEligible);
    values.push(now - DUPLICATE_WINDOW, now - DUPLICATE_WINDOW);
  }
  if (reason) {
    const aliases = [...reportReasons]
      .filter(([, label]) => label === reportReasons.get(reason))
      .map(([name]) => name);
    where.push(`lower(trim(r.reason)) IN (${aliases.map(() => "?").join(",")})`);
    values.push(...aliases);
  }
  if (query) {
    const columns = [
      "m.image_url",
      "m.storage_path",
      "m.title",
      "r.meme_id",
      "r.author",
      "r.reason",
      "r.details",
      "r.source"
    ];
    // Never put identifiers in a URL or support partial device-ID searches.
    const tests = columns.map((column) => `instr(lower(${column}),lower(?)) > 0`);
    values.push(...columns.map(() => query));
    if (/^#?\d+$/.test(query)) {
      tests.push("r.id = ?");
      values.push(query.replace(/^#/, ""));
    }
    where.push("(" + tests.join(" OR ") + ")");
  }
  const mediaJoin = "LEFT JOIN memes m ON m.id = r.meme_id";
  const holdJoin = ready ? "LEFT JOIN moderation_holds h ON h.meme_id = r.meme_id" : "";
  const joins = (query ? mediaJoin : "") + (held ? " " + holdJoin : "");
  const predicate = () => (where.length ? "WHERE " + where.join(" AND ") : "");
  // Status chips cover the entire search, independent of the selected chip or page.
  let counts: Record<string, number> | undefined;
  let backlog: { oldest_pending_at: number | null; pending_over_24h: number; pending_over_7d: number } | undefined;
  if (search.get("summary") === "1") {
    const totals = await env.DB.prepare(
      `SELECT r.status, COUNT(*) AS n, MIN(r.created_at) AS oldest,
              SUM(r.created_at <= ?) AS over_day, SUM(r.created_at <= ?) AS over_week
       FROM meme_reports r ${joins} ${predicate()} GROUP BY r.status`
    )
      .bind(now - 86400000, now - 7 * 86400000, ...values)
      .all<{ status: string; n: number; oldest: number; over_day: number; over_week: number }>();
    const pending = totals.results.find((row) => row.status === "pending");
    backlog = {
      oldest_pending_at: pending?.oldest ?? null,
      pending_over_24h: pending?.over_day ?? 0,
      pending_over_7d: pending?.over_week ?? 0
    };
    counts = { total: 0, pending: 0, resolved: 0, dismissed: 0 };
    for (const { status, n } of totals.results) {
      counts.total += n;
      if (["pending", "resolved", "dismissed"].includes(status)) counts[status] = n;
    }
  }
  if (status) {
    where.push("r.status = ?");
    values.push(status);
  }

  const ascending = sort === "oldest";
  const direction = ascending ? "ASC" : "DESC";
  const op = ascending ? ">" : "<";
  const fields = `m.title AS meme_title, m.storage_path, m.image_url, m.media_type, ${ready ? "h.id" : "NULL"} AS hold_id`;
  let sql: string;
  if (grouped) {
    // The type prefix keeps missing targets independent even when IDs look numeric.
    // Group before cutting the page, then compute reason counts for those cases.
    const columns =
      sort === "priority"
        ? ["device_count", "report_count", "created_at", "id"]
        : [ascending ? "first_at" : "created_at", "id"];
    const order = columns.map((col) => col + " " + direction).join(", ");
    const seek = position.length ? `WHERE (${columns.join(",")}) ${op} (${position.map(() => "?").join(",")})` : "";
    sql = `
      WITH matched AS NOT MATERIALIZED (
        SELECT r.id,r.meme_id,r.device_id,r.reason,r.status,r.created_at,
               COALESCE('m:' || NULLIF(r.meme_id,''),'r:' || r.id) AS case_key
        FROM meme_reports r ${joins} ${predicate()}
      ), grouped AS (
        SELECT case_key, meme_id, MAX(id) AS id, MAX(created_at) AS created_at, MIN(created_at) AS first_at,
               COUNT(*) AS report_count, COUNT(DISTINCT NULLIF(device_id,'')) AS device_count,
               SUM(status = 'pending') AS pending_count
        FROM matched GROUP BY case_key
      ), page AS (
        SELECT * FROM grouped ${seek} ORDER BY ${order} LIMIT ?
      )
      SELECT r.id,r.meme_id,r.created_at,r.first_at,r.report_count,r.device_count,r.pending_count,
        CASE WHEN NULLIF(r.meme_id,'') IS NULL THEN
          (SELECT json_array(json_array(reason,1)) FROM meme_reports WHERE id = r.id)
        ELSE (
          SELECT json_group_array(json_array(reason,n)) FROM (
            SELECT x.reason,COUNT(*) AS n FROM matched x WHERE x.meme_id = r.meme_id GROUP BY x.reason
          )
        ) END AS breakdown, ${fields}
      FROM page r
      ${mediaJoin} ${holdJoin}
      ORDER BY ${columns.map((col) => "r." + col + " " + direction).join(", ")}
    `;
    values.push(...position);
  } else {
    if (held && before) {
      where.push("h.id < ?");
      values.push(Number(before));
    } else if (position.length) {
      where.push(`(r.created_at,r.id) ${op} (?,?)`);
      values.push(...position);
    }
    sql = `
      SELECT r.id,r.meme_id,r.author,r.source,r.reason,r.details,r.status,r.created_at,r.updated_at,
             (r.device_id = '' AND r.meme_url = '') AS redacted,
             ${view || anchor ? "CASE WHEN length(r.device_id)>8 THEN substr(r.device_id,-8) END AS device_suffix" : "r.device_id"}, ${fields}
      FROM meme_reports r ${mediaJoin} ${holdJoin}
      ${predicate()}
      ORDER BY ${held ? "h.id DESC" : "r.created_at " + direction + ", r.id " + direction} LIMIT ?
    `;
  }
  const { results } = await env.DB.prepare(sql)
    .bind(...values, limit + 1)
    .all<QueueRow>();
  const rows = results.slice(0, limit);
  const last = rows.at(-1);
  let next_cursor: string | number | null = null;
  if (last && results.length > limit) {
    const rank = sort === "priority" ? [last.device_count, last.report_count] : [];
    next_cursor = held
      ? last.hold_id
      : [mode, snapshot, ...rank, grouped && ascending ? last.first_at : last.created_at, last.id].join(":");
  }
  const items = rows.map(({ storage_path, image_url, breakdown, ...row }) => ({
    ...row,
    meme_url: canonicalUrl(env, { storage_path, image_url }),
    ...(breakdown ? { reasons: reasonCounts(breakdown) } : {})
  }));
  return json(
    { [grouped ? "cases" : "reports"]: items, next_cursor, counts, backlog, read_only: !ready },
    { headers: { "Cache-Control": "no-store" } }
  );
}
