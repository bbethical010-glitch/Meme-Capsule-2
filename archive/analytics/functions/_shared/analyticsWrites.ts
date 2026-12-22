import type { RankedMeme } from "./analyticsFormulas";

// SQL identifiers come only from this list. Use the same order for binding,
// updating, and comparing, including scores which can decay between runs.
const metrics = [
  "view_count", "unique_viewer_count", "like_count", "unlike_count", "net_like_count",
  "share_count", "download_count", "skip_count", "long_view_count", "re_fetch_count",
  "avg_time_on_meme_ms", "max_time_on_meme_ms", "engagement_score", "virality_score",
  "retention_score", "skip_rate", "like_rate", "share_rate", "download_rate",
  "overall_rank", "like_rank", "share_rank", "virality_rank", "retention_rank",
  "engagement_rank", "trending_score", "trending_rank", "first_seen_at", "last_seen_at",
] as const satisfies readonly (keyof RankedMeme)[];

const columns = [...metrics, "last_aggregated_at"] as const;
const rankingSql = `
  INSERT INTO meme_analytics (meme_id, ${columns.join(", ")})
  SELECT json_extract(value, '$[0]'), ${columns.map((_, i) => `json_extract(value, '$[${i + 1}]')`).join(", ")}
  FROM json_each(?) WHERE 1
  ON CONFLICT(meme_id) DO UPDATE SET
    ${columns.map(key => `${key} = excluded.${key}`).join(", ")}
  WHERE (${metrics.join(", ")}) IS NOT (${metrics.map(key => `excluded.${key}`).join(", ")})
`;

// Bound JSON keeps each statement small. Publish all pages and the completion
// marker together in one D1 batch so a failed ranking pass leaves no partial ranks.
export function rankingStatements(db: D1Database, rows: RankedMeme[]) {
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    const page = rows.slice(i, i + 100).map(row => [row.meme_id, ...columns.map(key => row[key])]);
    statements.push(db.prepare(rankingSql).bind(JSON.stringify(page)));
  }
  return statements;
}

// last_aggregation_run carries the run time as its value. Other rows keep
// the timestamp of their last material change.
export function statStatement(db: D1Database, key: string, value: number, now: number) {
  return db.prepare(`
    INSERT INTO app_global_stats (stat_key, stat_value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(stat_key) DO UPDATE SET stat_value = excluded.stat_value, updated_at = excluded.updated_at
    WHERE app_global_stats.stat_value IS NOT excluded.stat_value
  `).bind(key, value, now);
}
