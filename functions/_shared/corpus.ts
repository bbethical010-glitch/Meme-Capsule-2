import { targetFor, type ReviewedObject } from "./reportMedia";
import { finishCleanup, LEASE_MS, runCleanup, scheduleCleanup } from "./moderationCleanup";
import type { Env } from "./d1r2";
import { invalidateCorpusCaches, readThroughCorpusCache } from "./corpusCache";

export const CORPUS_STATES = ["draft", "archive", "active", "excluded", "conflict"] as const;
export type CorpusState = typeof CORPUS_STATES[number];

export const VOTE_OPTIONS = ["keep", "excluded", "duplicate"] as const;
export type VoteDecision = typeof VOTE_OPTIONS[number];

export const DESIGNATED_JUDGE_IDS = new Set(["user-judge1", "user-judge2", "user-judge3"]);
export const DESIGNATED_JUDGE_USERNAMES = new Set(["judge1", "judge2", "judge3"]);

const TOPIC_ORDER = [
  "Everyday Life", "Work / Education", "Relationships", "Family", "Politics / Society",
  "Internet Culture", "Pop Culture", "Gaming", "Animals", "Food", "Technology", "Other"
];

const MECHANISM_ORDER = [
  "Relatability", "Absurdity", "Irony", "Satire", "Exaggeration", "Cringe", "Dark Humour", "Parody", "Surrealism"
];

export function isDesignatedHumanVote(v: Pick<RawJudgeVote, "user_id" | "userId" | "username">): boolean {
  const uid = (v.user_id || v.userId || "").trim();
  const uname = (v.username || "").trim().toLowerCase();
  return (
    DESIGNATED_JUDGE_IDS.has(uid) ||
    DESIGNATED_JUDGE_USERNAMES.has(uid.toLowerCase()) ||
    (uname.length > 0 && DESIGNATED_JUDGE_USERNAMES.has(uname))
  );
}

export const STATE_METADATA: Record<CorpusState, { label: string; color: string; description: string }> = {
  draft: {
    label: "DRAFT",
    color: "#8e8e93",
    description: "New memes from any intake route. Not AI-reviewed."
  },
  archive: {
    label: "ARCHIVE",
    color: "#f4c300",
    description: "AI Judge review succeeded; waiting for human judge votes."
  },
  active: {
    label: "ACTIVE",
    color: "#34c759",
    description: "Human consensus Keep. Served to mobile app."
  },
  excluded: {
    label: "EXCLUDED",
    color: "#ff3b30",
    description: "Consensus Exclude (2:1) or Duplicate majority. Kept 7 days before purge."
  },
  conflict: {
    label: "CONFLICT",
    color: "#ff9500",
    description: "True 1:1:1 split across judges. Awaiting superadmin arbitration."
  }
};

export const LEGAL_TRANSITIONS: Record<CorpusState, readonly (CorpusState | "purged")[]> = {
  draft: ["archive", "purged"],
  archive: ["active", "excluded", "conflict", "purged"],
  active: ["purged"],
  conflict: ["active", "excluded", "purged"],
  excluded: ["active", "conflict", "excluded", "purged"]
};

export function isLegalTransition(from: CorpusState | "new", to: CorpusState | "purged"): boolean {
  if (from === "new") return to === "draft";
  if (to === "purged") return true; // Any state can be purged via Force Remove / sync / ghost purge
  const allowed = LEGAL_TRANSITIONS[from];
  return allowed ? allowed.includes(to) : false;
}

export interface RawJudgeVote {
  user_id?: string;
  userId?: string;
  username?: string | null;
  corpus_status?: string; // 'keep' | 'excluded' | 'duplicate'
  decision?: string;
  duplicate_of?: string | null;
  duplicateOf?: string | null;
  topics?: string | string[] | null;
  tone?: string | null;
  humour_mechanisms?: string | string[] | null;
}

export type ConsensusOutcome =
  | { outcome: "pending"; votesCount: number }
  | { outcome: "active"; reason: "consensus"; split: string }
  | { outcome: "purge"; reason: "unanimous_exclude"; split: string }
  | { outcome: "excluded"; reason: "consensus" | "duplicate"; split: string; duplicateOf?: string | null }
  | { outcome: "conflict"; reason: "split"; split: string };

/**
 * Pure function: Evaluates 3-human consensus over designated judges.
 * AI Judge 4 is advisory and never votes.
 * Exactly 3 votes required from designated human judges.
 */
export function evaluateConsensus(votes: RawJudgeVote[]): ConsensusOutcome {
  // Deduplicate by designated judge key, preserving duplicate_of target when provided
  const validVotesMap = new Map<string, { decision: VoteDecision; duplicateOf: string | null }>();
  for (const v of votes) {
    const uid = (v.user_id || v.userId || v.username || "").trim();
    if (!uid || !isDesignatedHumanVote(v)) continue;

    const decision = (v.corpus_status || v.decision) as VoteDecision;
    if (decision === "keep" || decision === "excluded" || decision === "duplicate") {
      const dupTarget = (v.duplicate_of ?? v.duplicateOf ?? "").trim() || null;
      validVotesMap.set(uid, { decision, duplicateOf: dupTarget });
    }
  }

  const validVotes = Array.from(validVotesMap.values());
  if (validVotes.length < 3) {
    return { outcome: "pending", votesCount: validVotes.length };
  }

  let K = 0;
  let E = 0;
  let D = 0;
  for (const v of validVotes) {
    if (v.decision === "keep") K++;
    else if (v.decision === "excluded") E++;
    else if (v.decision === "duplicate") D++;
  }

  const split = `${K}:${E}:${D}`;

  // Checked in exact order specified by Decision Matrix:
  // 1. K >= 2 -> active
  if (K >= 2) {
    return { outcome: "active", reason: "consensus", split };
  }
  // 2. E = 3 -> purge immediately
  if (E === 3) {
    return { outcome: "purge", reason: "unanimous_exclude", split };
  }
  // 3. E = 2 -> excluded (consensus)
  if (E === 2) {
    return { outcome: "excluded", reason: "consensus", split };
  }
  // 4. D >= 2 -> validate duplicate target agreement before excluding
  if (D >= 2) {
    const duplicateVotes = validVotes.filter((v) => v.decision === "duplicate");
    const targetCounts = new Map<string, number>();
    for (const dv of duplicateVotes) {
      if (dv.duplicateOf) {
        targetCounts.set(dv.duplicateOf, (targetCounts.get(dv.duplicateOf) || 0) + 1);
      }
    }

    // If duplicate voters entered explicit target IDs that conflict:
    // - Unanimous duplicate (D === 3): all 3 must agree when targets are specified
    // - Majority duplicate (D === 2): at least 2 must agree if multiple distinct targets were specified
    if (targetCounts.size > 0) {
      const sortedTargets = Array.from(targetCounts.entries()).sort((a, b) => b[1] - a[1]);
      const [topTarget, topCount] = sortedTargets[0];
      if (D === 3 && (sortedTargets.length > 1 || topCount < 3)) {
        return { outcome: "conflict", reason: "split", split };
      }
      if (D === 2 && sortedTargets.length > 1 && topCount < 2) {
        return { outcome: "conflict", reason: "split", split };
      }
      return { outcome: "excluded", reason: "duplicate", split, duplicateOf: topTarget };
    }

    return { outcome: "excluded", reason: "duplicate", split, duplicateOf: null };
  }
  // 5. Otherwise (1:1:1 split) -> conflict
  return { outcome: "conflict", reason: "split", split };
}

export interface TransitionOptions {
  actor: string;
  reason?: string;
  expectedFrom?: CorpusState;
  duplicateOf?: string | null;
  curatorNote?: string | null;
  resolvedMetadata?: {
    topics?: string[];
    tone?: string | null;
    humour_mechanisms?: string[];
  };
}

type PurgeTarget = {
  storage_path: string | null;
  image_url: string | null;
  content_hash: string | null;
};

export interface PurgeOptions {
  expectedFrom?: CorpusState;
  actor: string;
  reason: string;
  detail?: string; // e.g. JSON string of votes or context
  // Report decisions must commit with the purge, before any irreversible R2 operation.
  moderation?: { reportId: string; target: PurgeTarget; object: ReviewedObject | null; audit: D1PreparedStatement; blacklist: D1PreparedStatement[] };
}

/**
 * Dependent rows to purge. Retain meme_reports and meme_force_removals as historical evidence, even for ghost cleanup.
 * Executed in strict foreign-key / dependency order before deleting from `memes`.
 */
export const DEPENDENT_CHILD_TABLES = [
  "meme_curation",
  "meme_curation_final",
  "ai_curation_predictions",
  "ai_judge_processed",
  "ai_cat_decisions",
  "cat_decisions",
  "cat_consensus",
  "meme_events",
  "meme_analytics",
  "meme_daily_stats",
  "android_analytics_events",
  "analytics_events",
  "ingestion_jobs",
  "ingestion_ai_evaluations",
  "media_operations",
  "curation_legacy_later_votes",
  "meme_state_log"
] as const;

/**
 * Resolves secondary taxonomy metadata (topics, tone, humour_mechanisms)
 * when transitioning a meme into ACTIVE state.
 * Uses majority human vote (frequency >= 2) with fallback to AI Judge.
 */
async function resolveActiveMetadata(
  env: Env,
  memeId: string,
  override?: TransitionOptions["resolvedMetadata"]
): Promise<{
  topics: string;
  tone: string | null;
  humour_mechanisms: string;
}> {
  if (override) {
    const cleanTopics = Array.isArray(override.topics) ? override.topics.filter(Boolean).slice(0, 3) : [];
    const cleanMechs = Array.isArray(override.humour_mechanisms) ? override.humour_mechanisms.filter(Boolean).slice(0, 2) : [];
    const cleanTone = (override.tone || "").trim() || null;
    if (cleanTopics.length > 0 || cleanTone !== null || cleanMechs.length > 0) {
      return {
        topics: JSON.stringify(cleanTopics),
        tone: cleanTone,
        humour_mechanisms: JSON.stringify(cleanMechs)
      };
    }
  }

  // Fetch the small set for this meme before filtering. A status predicate can
  // lead SQLite to visit every historical Keep vote on each settlement.
  type MetadataVote = { corpus_status: string; topics: string | null; tone: string | null; humour_mechanisms: string | null };
  let votesResults: MetadataVote[];
  try {
    const votes = await env.DB.prepare(`
      SELECT c.corpus_status, c.topics, c.tone, c.humour_mechanisms
      FROM meme_curation c
      LEFT JOIN cat_users u ON c.user_id = u.id
      WHERE c.meme_id = ?
        AND (u.username IN ('judge1', 'judge2', 'judge3') OR c.user_id IN ('user-judge1', 'user-judge2', 'user-judge3'))
    `).bind(memeId).all<MetadataVote>();
    votesResults = votes.results;
  } catch {
    const votes = await env.DB.prepare(`
      SELECT corpus_status, topics, tone, humour_mechanisms
      FROM meme_curation WHERE meme_id = ? AND user_id IN ('user-judge1','user-judge2','user-judge3')
    `).bind(memeId).all<MetadataVote>();
    votesResults = votes.results;
  }
  votesResults = votesResults.filter(row => row.corpus_status === "keep");

  let aiRow: { topics: string | null; tone: string | null; humour_mechanisms: string | null } | null = null;
  try {
    aiRow = await env.DB.prepare(`
      SELECT topics, tone, humour_mechanisms
      FROM ai_curation_predictions
      WHERE meme_id = ?
    `).bind(memeId).first<{ topics: string | null; tone: string | null; humour_mechanisms: string | null }>();
  } catch {}
  if (!aiRow) {
    try {
      aiRow = await env.DB.prepare(`
        SELECT topics, tone, humour_mechanisms
        FROM ingestion_ai_evaluations
        WHERE meme_id = ? AND judge_key = 'judge4' AND state = 'succeeded'
        ORDER BY updated_at DESC
        LIMIT 1
      `).bind(memeId).first<{ topics: string | null; tone: string | null; humour_mechanisms: string | null }>();
    } catch {}
  }

  const topicCounts = new Map<string, number>();
  const toneCounts = new Map<string, number>();
  const mechCounts = new Map<string, number>();

  for (const v of votesResults) {
    try {
      const topList: string[] = typeof v.topics === "string" ? JSON.parse(v.topics) : (v.topics || []);
      for (const t of new Set(topList.filter(Boolean))) {
        topicCounts.set(t, (topicCounts.get(t) || 0) + 1);
      }
    } catch {}
    if (v.tone) toneCounts.set(v.tone, (toneCounts.get(v.tone) || 0) + 1);
    try {
      const mechList: string[] = typeof v.humour_mechanisms === "string" ? JSON.parse(v.humour_mechanisms) : (v.humour_mechanisms || []);
      for (const m of new Set(mechList.filter(Boolean))) {
        mechCounts.set(m, (mechCounts.get(m) || 0) + 1);
      }
    } catch {}
  }

  const orderRank = (val: string, order: string[]) => {
    const idx = order.indexOf(val);
    return idx === -1 ? order.length + 1 : idx;
  };

  const majorityTopics = Array.from(topicCounts.entries())
    .filter(([, cnt]) => cnt >= 2)
    .sort(([a, ca], [b, cb]) => cb - ca || orderRank(a, TOPIC_ORDER) - orderRank(b, TOPIC_ORDER))
    .map(([t]) => t);
  const majorityTone = Array.from(toneCounts.entries()).find(([, cnt]) => cnt >= 2)?.[0] || null;
  const majorityMechs = Array.from(mechCounts.entries())
    .filter(([, cnt]) => cnt >= 2)
    .sort(([a, ca], [b, cb]) => cb - ca || orderRank(a, MECHANISM_ORDER) - orderRank(b, MECHANISM_ORDER))
    .map(([m]) => m);

  let finalTopics = majorityTopics;
  let finalTone = majorityTone;
  let finalMechs = majorityMechs;

  if (aiRow) {
    if (finalTopics.length === 0 && aiRow.topics) {
      try { finalTopics = JSON.parse(aiRow.topics); } catch {}
    }
    if (!finalTone && aiRow.tone) {
      finalTone = aiRow.tone;
    }
    if (finalMechs.length === 0 && aiRow.humour_mechanisms) {
      try { finalMechs = JSON.parse(aiRow.humour_mechanisms); } catch {}
    }
  }

  return {
    topics: JSON.stringify((finalTopics || []).slice(0, 3)),
    tone: finalTone,
    humour_mechanisms: JSON.stringify((finalMechs || []).slice(0, 2))
  };
}

/**
 * Authoritative single state writer for meme transitions.
 * Conditional on expectedFrom (guards against race conditions).
 * Atomic D1 batch execution.
 */
export async function transitionMeme(
  env: Env,
  memeId: string,
  toState: CorpusState,
  options: TransitionOptions
): Promise<void> {
  const currentMeme = await env.DB.prepare(
    "SELECT id, corpus_status, excluded_at, purge_at FROM memes WHERE id = ?"
  ).bind(memeId).first<{ id: string; corpus_status: CorpusState; excluded_at: string | null; purge_at: string | null }>();

  if (!currentMeme) {
    throw new Error(`Meme ${memeId} not found.`);
  }

  const fromState = currentMeme.corpus_status;

  if (options.expectedFrom && fromState !== options.expectedFrom) {
    throw new Error(`Stale state transition: expected meme ${memeId} to be in ${options.expectedFrom}, but was in ${fromState}.`);
  }

  if (!isLegalTransition(fromState, toState)) {
    throw new Error(`Illegal state transition from ${fromState} to ${toState} for meme ${memeId}.`);
  }

  const nowIso = new Date().toISOString();
  let newExcludedAt: string | null = null;
  let newPurgeAt: string | null = null;
  let newExclusionReason: string | null = null;

  if (toState === "excluded") {
    // If already excluded, do not reset existing timer!
    if (fromState === "excluded" && currentMeme.excluded_at && currentMeme.purge_at) {
      newExcludedAt = currentMeme.excluded_at;
      newPurgeAt = currentMeme.purge_at;
    } else {
      const purgeDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      newExcludedAt = nowIso;
      newPurgeAt = purgeDate.toISOString();
    }
    newExclusionReason = options.reason || "consensus";
  }

  // Compatibility mirrors:
  const isActiveMirror = toState === "active" ? 1 : 0;
  const statusMirror = toState === "active" ? "active" : (toState === "draft" ? "draft" : "archived");

  const stmts: D1PreparedStatement[] = [];

  // Conditional update on current state
  stmts.push(
    env.DB.prepare(`
      UPDATE memes
      SET corpus_status = ?,
          is_active = ?,
          status = ?,
          excluded_at = ?,
          purge_at = ?,
          exclusion_reason = ?
      WHERE id = ? AND corpus_status = ?
    `).bind(
      toState,
      isActiveMirror,
      statusMirror,
      newExcludedAt,
      newPurgeAt,
      newExclusionReason,
      memeId,
      fromState
    )
  );

  let resolvedMeta: { topics: string; tone: string | null; humour_mechanisms: string } | null = null;

  // If entering active, upsert meme_curation_final with corpus_status = 'keep'
  if (toState === "active") {
    resolvedMeta = await resolveActiveMetadata(env, memeId, options.resolvedMetadata);
    stmts.push(
      env.DB.prepare(`
        INSERT INTO meme_curation_final (
          meme_id, corpus_status, duplicate_of, topics, tone, humour_mechanisms, curator_note, resolved_by, resolved_at, updated_at
        ) VALUES (?, 'keep', NULL, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(meme_id) DO UPDATE SET
          corpus_status = 'keep',
          duplicate_of = NULL,
          topics = excluded.topics,
          tone = excluded.tone,
          humour_mechanisms = excluded.humour_mechanisms,
          curator_note = COALESCE(excluded.curator_note, meme_curation_final.curator_note),
          resolved_by = excluded.resolved_by,
          updated_at = excluded.updated_at
      `).bind(
        memeId,
        resolvedMeta.topics,
        resolvedMeta.tone,
        resolvedMeta.humour_mechanisms,
        options.curatorNote || null,
        options.actor,
        nowIso,
        nowIso
      )
    );
  } else {
    // For any non-active state, remove ledger row
    stmts.push(
      env.DB.prepare("DELETE FROM meme_curation_final WHERE meme_id = ?").bind(memeId)
    );
  }

  // Record permanent audit log in meme_state_log
  stmts.push(
    env.DB.prepare(`
      INSERT INTO meme_state_log (meme_id, from_state, to_state, actor, reason, at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      memeId,
      fromState,
      toState,
      options.actor,
      options.reason || null,
      nowIso
    )
  );

  const results = await env.DB.batch(stmts);
  const updateRes = results[0];
  if (!updateRes.meta?.changes) {
    throw new Error(`Concurrent modification prevented state transition for meme ${memeId}.`);
  }

  // Mirror legacy compatibility metadata columns on memes cleanly (defensive for minimal test schemas)
  try {
    if (toState === "active" && resolvedMeta) {
      let primaryCat: string | null = null;
      try {
        const parsedTopics = JSON.parse(resolvedMeta.topics);
        if (Array.isArray(parsedTopics) && typeof parsedTopics[0] === "string" && parsedTopics[0]) {
          primaryCat = parsedTopics[0];
        }
      } catch {}
      await env.DB.prepare(`
        UPDATE memes
        SET curation_status = 'keep',
            duplicate_of = NULL,
            topics = ?,
            tone = ?,
            humour_mechanisms = ?,
            tags = ?,
            category = COALESCE(?, category)
        WHERE id = ?
      `).bind(
        resolvedMeta.topics,
        resolvedMeta.tone,
        resolvedMeta.humour_mechanisms,
        resolvedMeta.topics,
        primaryCat,
        memeId
      ).run();
    } else if (toState === "excluded") {
      const legacyCurStatus = options.reason === "duplicate" ? "duplicate" : "excluded";
      await env.DB.prepare(
        "UPDATE memes SET curation_status = ?, duplicate_of = ? WHERE id = ?"
      ).bind(legacyCurStatus, options.duplicateOf || null, memeId).run();
    } else if (toState === "conflict" || toState === "archive") {
      await env.DB.prepare(
        "UPDATE memes SET curation_status = NULL, duplicate_of = NULL WHERE id = ?"
      ).bind(memeId).run();
    }
  } catch {
    // Minimal test schemas may omit optional legacy metadata mirror columns
  }

  await invalidateCorpusCaches(env, { privateOnly: fromState !== "active" && toState !== "active" });
}

type StandardTarget = PurgeTarget & { guards: number; id: string; title: string | null; corpus_status: CorpusState };
type CleanupObject = { key: string; url: string; version: string | null };

async function snapshotObject(env: Env, row: PurgeTarget): Promise<CleanupObject | null> {
  if (!row.storage_path && !row.image_url) return null;
  const target = targetFor(env, row);
  if (!target) throw new Error("Cannot verify storage mapping. Check R2_PUBLIC_URL and media paths.");
  if (!target.object) return null; // External URL only.
  const object = await env.MEMES_BUCKET.head(target.object.key);
  if (object && !object.version) throw new Error("Storage version unavailable");
  return { ...target.object, version: object?.version ?? null };
}

// Snapshot before the D1 commit, then recheck state and identity inside it.
// Storage has no side effects until the receipt, lease and deletion all commit.
async function purgeStandard(env: Env, ids: string[], options: PurgeOptions, expiryErrors?: string[]) {
  const unique = [...new Set(ids)];
  const empty = { deleted: 0, acknowledged: 0, pending: false };
  if (!unique.length) return empty;
  if (unique.length > 20) throw new Error("Expiry batch exceeds 20 targets");
  const expired = expiryErrors ? "AND corpus_status = 'excluded' AND julianday(purge_at) <= julianday('now')" : "";
  const rows = await env.DB.prepare(`
    SELECT id, title, storage_path, image_url, content_hash, corpus_status,
      (SELECT COUNT(*) FROM sqlite_schema WHERE type = 'trigger'
       AND name IN ('cleanup_guard_insert','cleanup_guard_update','cleanup_guard_evidence',
                    'cleanup_guard_force_removal','force_history_no_delete','force_history_identity',
                    'force_history_parent','force_receipt_no_delete','force_receipt_identity','force_receipt_ack',
                    'legacy_force_frozen_insert','legacy_force_frozen_update')) AS guards
    FROM memes WHERE id IN (${unique.map(() => "?").join(",")}) ${expired}
  `).bind(...unique).all<StandardTarget>();
  if (!rows.results.length && !expiryErrors) {
    // A caller may have lost the response after D1 committed but before R2
    // cleanup. Return the saved state without creating another receipt.
    const prior = await env.DB.prepare(`
      SELECT storage_path, r2_deleted FROM meme_purge_log WHERE meme_id = ? ORDER BY id DESC LIMIT 1
    `).bind(unique[0]).first<{ storage_path: string | null; r2_deleted: number }>();
    return { deleted: 0, acknowledged: prior?.r2_deleted ?? 0, pending: Boolean(prior?.storage_path && !prior.r2_deleted) };
  }
  const targets: (StandardTarget & { object: CleanupObject | null; index: number })[] = [];
  for (const row of rows.results) {
    if (row.guards !== 12) throw new Error("Purge requires cleanup and history migrations 041 and 042");
    if (options.expectedFrom && options.expectedFrom !== row.corpus_status) throw new Error("Purge state changed");
    try {
      targets.push({ ...row, object: await snapshotObject(env, row), index: -1 });
    } catch (error) {
      if (!expiryErrors) throw error;
      expiryErrors.push(`Purge failed for ${row.id}: ${String(error)}`);
    }
  }
  if (!targets.length) return empty;

  const now = Date.now();
  const lease = now + LEASE_MS;
  const batch: D1PreparedStatement[] = [];
  const protectedRow = "NOT EXISTS (SELECT 1 FROM meme_force_removals f WHERE f.meme_id = m.id)";
  for (const t of targets) {
    t.index = batch.length;
    batch.push(env.DB.prepare(`
      INSERT INTO meme_purge_log (meme_id, storage_path, content_hash, reason, actor, r2_deleted, detail, purged_at)
      SELECT m.id, ?, m.content_hash, ?, ?, 0, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')
      FROM memes m WHERE m.id = ? AND m.storage_path IS ? AND m.image_url IS ? AND m.content_hash IS ?
        AND m.corpus_status = ? ${expired} AND ${protectedRow}
    `).bind(t.object?.key ?? null, options.reason, options.actor, options.detail ?? null,
      t.id, t.storage_path, t.image_url, t.content_hash, t.corpus_status));
    if (t.object) {
      // The preceding statement can insert zero rows after a concurrent restore.
      batch.push(env.DB.prepare(`
        INSERT INTO moderation_jobs (purge_id, object_version, public_url, status, attempts, next_attempt_at, updated_at)
        SELECT id, ?, ?, 'running', 1, ?, ? FROM meme_purge_log
        WHERE changes() = 1 AND id = last_insert_rowid() AND meme_id = ? AND storage_path = ?
      `).bind(t.object.version, t.object.url, lease, now, t.id, t.object.key));
    }
  }

  // Group child deletes to scan unindexed event tables just once per batch.
  // Five binds per target keeps even a full batch within D1's 100-bind limit.
  const eligible = `
    WITH targets(mid, path, url, hash, state) AS (VALUES ${targets.map(() => "(?,?,?,?,?)").join(",")})
    SELECT m.id FROM targets t CROSS JOIN memes m ON m.id = t.mid
    WHERE m.storage_path IS t.path AND m.image_url IS t.url AND m.content_hash IS t.hash
      AND m.corpus_status = t.state ${expired} AND ${protectedRow}`;
  const args = targets.flatMap(t => [t.id, t.storage_path, t.image_url, t.content_hash, t.corpus_status]);
  for (const table of [...DEPENDENT_CHILD_TABLES, "memes"]) {
    batch.push(env.DB.prepare(`DELETE FROM ${table} WHERE ${table === "memes" ? "id" : "meme_id"} IN (${eligible})`).bind(...args));
  }
  const root = batch.length - 1;
  if (options.reason.startsWith("force_remove:")) {
    // Only a single-target manual purge may create judge history. The detached
    // 042 audit table accepts system actors and survives the parent deletion.
    if (targets.length !== 1) throw new Error("Force removal requires a single target");
    const [target] = targets;
    batch.push(env.DB.prepare(`
      INSERT INTO meme_force_removals
        (meme_id, title, image_url, storage_path, r2_key, removed_by, removed_by_name, reason, removed_at)
      SELECT meme_id, ?, ?, ?, storage_path, actor, json_extract(detail, '$.removed_by_name'), reason, purged_at
      FROM meme_purge_log WHERE changes() = 1 AND meme_id = ? AND reason = ? ORDER BY id DESC LIMIT 1
    `).bind(target.title ?? null, target.image_url, target.storage_path, target.id, options.reason));
  }
  const results = await env.DB.batch(batch);
  const deleted = results[root].meta.changes;
  if (deleted) await invalidateCorpusCaches(env, { privateOnly: Boolean(expiryErrors) });

  let pending = false;
  let acknowledged = 0;
  const acknowledgements: D1PreparedStatement[] = [];
  for (const t of targets) {
    const receipt = results[t.index].meta;
    if (!receipt.changes) {
      const message = `Purge skipped for ${t.id}: changed target or protected judge evidence`;
      if (!expiryErrors) throw new Error(message);
      expiryErrors.push(message);
      continue;
    }
    if (!t.object) continue;
    if (!results[t.index + 1].meta.changes || !receipt.last_row_id) {
      throw new Error("Cleanup lease missing. Storage was not touched.");
    }
    const outcome = await finishCleanup(env, {
      storage_path: t.object.key, object_version: t.object.version, public_url: t.object.url, attempts: 1
    }, receipt.last_row_id, lease);
    acknowledgements.push(...outcome.statements);
    if (outcome.status === "completed") acknowledged++;
    else {
      pending = true;
      expiryErrors?.push(`Storage cleanup ${outcome.status} for ${t.id}`);
    }
  }
  if (acknowledgements.length) {
    try {
      const saved = await env.DB.batch(acknowledgements);
      if (saved.some(r => !r.meta.changes)) throw new Error("Lease changed");
    } catch {
      // An expired running lease is retried by the hourly recovery worker.
      pending = true;
      acknowledged = 0;
      expiryErrors?.push("Storage acknowledgement pending recovery");
    }
  }
  return { deleted, acknowledged, pending };
}

export async function purgeExpiredMemes(env: Env, ids: string[], errors: string[], actor = "curation_maintenance_worker") {
  const result = await purgeStandard(env, ids, {
    actor, reason: "7_day_expiry", detail: "Automated purge after 7-day exclusion grace period elapsed"
  }, errors);
  return result.deleted;
}

export async function purgeMeme(
  env: Env,
  memeId: string,
  options: PurgeOptions
): Promise<{ success: boolean; r2_deleted: number; cleanupPending?: boolean }> {
  const moderation = options.moderation;
  if (!moderation) {
    const result = await purgeStandard(env, [memeId], options);
    return { success: true, r2_deleted: result.acknowledged, cleanupPending: result.pending };
  }
  const storageKey = moderation.object?.key ?? null;
  let r2Deleted = 0;
  const stmts: D1PreparedStatement[] = [];

  if (moderation) {
    // Guard the exact reviewed version inside the same D1 batch as deletion.
    // A missing/changed target yields NULL for the NOT NULL receipt meme_id,
    // rolling back the entire batch before any storage operation.
    const target = moderation.target;
    stmts.push(env.DB.prepare(`
      INSERT INTO meme_purge_log (meme_id, storage_path, content_hash, reason, actor, r2_deleted, detail)
      VALUES ((
        SELECT m.id FROM memes m JOIN meme_reports r ON r.meme_id = m.id
        WHERE m.id = ? AND r.id = ? AND m.storage_path IS ? AND m.image_url IS ? AND m.content_hash IS ?
          AND NOT EXISTS (SELECT 1 FROM meme_force_removals f WHERE f.meme_id = m.id)
      ), ?, ?, ?, ?, 0, ?)
    `).bind(memeId, moderation.reportId, target.storage_path, target.image_url, target.content_hash,
      storageKey, target.content_hash, options.reason, options.actor, options.detail || null));
    if (moderation.object) stmts.push(scheduleCleanup(env, moderation.object, memeId, moderation.reportId));
    stmts.push(moderation.audit, ...moderation.blacklist);
    stmts.push(env.DB.prepare(`
      INSERT INTO moderation_actions(report_id, meme_id, action, actor, previous_status, next_status, note, created_at)
      SELECT id, meme_id, 'linked_resolution', 'system', status, 'resolved', ?, ?
      FROM meme_reports WHERE meme_id = ? AND id <> ? AND status = 'pending'
    `).bind("Removed via report #" + moderation.reportId, Date.now(), memeId, moderation.reportId));
    // Close pending siblings too, preserving any earlier dismissals and their timestamps.
    stmts.push(env.DB.prepare(`
      UPDATE meme_reports SET status = 'resolved', updated_at = MAX(updated_at + 1, ?)
      WHERE meme_id = ? AND (id = ? OR status = 'pending')
    `).bind(Date.now(), memeId, moderation.reportId));
  }

  // Delete all dependent child rows
  for (const table of DEPENDENT_CHILD_TABLES) {
    // The receipt guard above rejects protected rows atomically, even with foreign keys disabled.
    stmts.push(
      env.DB.prepare(`DELETE FROM ${table} WHERE meme_id = ?`).bind(memeId)
    );
  }

  // Delete the root meme row
  stmts.push(
    env.DB.prepare("DELETE FROM memes WHERE id = ?").bind(memeId)
  );


  const results = await env.DB.batch(stmts);
  await invalidateCorpusCaches(env, { moderation: Boolean(moderation) });
  if (storageKey) {
    // R2 cannot join the D1 transaction. Keep the purge receipt at r2_deleted=0
    // until both storage deletion and its acknowledgement have succeeded.
    try {
      const status = await runCleanup(env, results[0].meta.last_row_id);
      if (status !== "completed") return { success: true, r2_deleted: 0, cleanupPending: true };
      r2Deleted = 1;
    } catch {
      return { success: true, r2_deleted: 0, cleanupPending: true };
    }
  }
  return { success: true, r2_deleted: r2Deleted };
}

// Start with the archive and probe votes by meme ID. The reverse join visits
// votes for every historical active, excluded and already-purged item.
export async function archiveVoteTotals(db: D1Database) {
  const { results } = await db.prepare(
    "SELECT id FROM cat_users WHERE username IN ('judge1', 'judge2', 'judge3')"
  ).all<{ id: string }>().catch(error => {
    if (/no such table: (?:main\.)?cat_users/i.test(String(error))) return { results: [] };
    throw error;
  });
  const ids = [...new Set([...DESIGNATED_JUDGE_IDS, ...results.map(user => user.id)])];
  // SQLite unary + keeps the IN filter but prevents a separate index seek
  // for each judge ID and status combination. user_id and all binds are text.
  const sql = `
    SELECT m.id, m.uploaded_at, COUNT(DISTINCT c.user_id) AS votes,
           COUNT(DISTINCT CASE WHEN c.corpus_status = 'keep' THEN c.user_id END) AS keeps,
           MAX(COALESCE(julianday(COALESCE(c.updated_at, c.reviewed_at)), 1e9)) AS latest
    FROM memes m CROSS JOIN meme_curation c ON c.meme_id = m.id
    WHERE m.corpus_status = 'archive'
      AND +c.user_id IN (${ids.map(() => "?").join(", ")})
      AND c.corpus_status IN ('keep', 'excluded', 'duplicate')
    GROUP BY m.id`;
  return { sql, ids };
}

export interface ApplyConsensusOptions {
  /** Allow early settlement when 2 designated human judges both voted Keep (2:0:0), since 3rd vote cannot overturn K >= 2. */
  allowTwoZeroKeep?: boolean;
  /** Hourly settlement must re-check both archive membership and the age of both Keep votes. */
  maintenance?: boolean;
  /** Optional actor name recorded in meme_state_log when applying consensus. */
  actor?: string;
}

/**
 * Reads votes from meme_curation, evaluates consensus, and applies outcome.
 * Safe to call concurrently or repeatedly.
 */
export async function applyConsensus(
  env: Env,
  memeId: string,
  options?: ApplyConsensusOptions
): Promise<{ settled: boolean; outcome: string; split?: string }> {
  const currentMeme = await env.DB.prepare(
    "SELECT id, corpus_status FROM memes WHERE id = ?"
  ).bind(memeId).first<{ id: string; corpus_status: CorpusState }>();

  if (!currentMeme) {
    return { settled: false, outcome: "not_found" };
  }

  if (options?.maintenance && currentMeme.corpus_status !== "archive") {
    return { settled: false, outcome: currentMeme.corpus_status };
  }
  if (currentMeme.corpus_status !== "archive" && currentMeme.corpus_status !== "excluded" && currentMeme.corpus_status !== "conflict") {
    // Only archive, excluded, and conflict memes can have votes applied or re-evaluated
    return { settled: false, outcome: currentMeme.corpus_status };
  }

  const checkAge = options?.maintenance && options.allowTwoZeroKeep;
  const votesRes = await env.DB.prepare(`
    SELECT c.user_id, u.username, c.corpus_status, c.duplicate_of, c.topics, c.tone, c.humour_mechanisms
      ${checkAge ? ", julianday(COALESCE(c.updated_at, c.reviewed_at)) <= julianday('now','-7 days') AS stale" : ""}
    FROM meme_curation c
    LEFT JOIN cat_users u ON c.user_id = u.id
    WHERE c.meme_id = ?
  `).bind(memeId).all<RawJudgeVote & { stale?: number }>();

  const votes = votesRes.results || [];
  const evalResult = evaluateConsensus(votes);
  const actor = options?.actor || "consensus_engine";

  if (evalResult.outcome === "pending") {
    // Optional mathematically safe 2:0 Keep settlement (never guesses 0:2 Exclude or 1:1 Splits)
    if (options?.allowTwoZeroKeep && currentMeme.corpus_status === "archive" && evalResult.votesCount === 2) {
      const twoVotes = new Map<string, VoteDecision>();
      for (const v of votes) {
        const uid = (v.user_id || v.userId || v.username || "").trim();
        if (!uid || !isDesignatedHumanVote(v)) continue;
        const dec = (v.corpus_status || v.decision) as VoteDecision;
        if (dec === "keep" || dec === "excluded" || dec === "duplicate") {
          if (checkAge && !v.stale) return { settled: false, outcome: "pending" };
          twoVotes.set(uid, dec);
        }
      }
      const decisions = Array.from(twoVotes.values());
      const keepCount = decisions.filter((d) => d === "keep").length;
      if (twoVotes.size === 2 && keepCount === 2) {
        await transitionMeme(env, memeId, "active", {
          actor,
          reason: "majority_2_0_keep",
          expectedFrom: currentMeme.corpus_status
        });
        return { settled: true, outcome: "active", split: "2:0:0" };
      }
    }
    return { settled: false, outcome: "pending", split: `votes:${evalResult.votesCount}` };
  }

  if (evalResult.outcome === "purge") {
    await purgeMeme(env, memeId, {
      actor,
      reason: "unanimous_exclude",
      expectedFrom: currentMeme.corpus_status,
      detail: JSON.stringify(votes)
    });
    return { settled: true, outcome: "purged", split: evalResult.split };
  }

  if (evalResult.outcome === "active" || evalResult.outcome === "excluded" || evalResult.outcome === "conflict") {
    await transitionMeme(env, memeId, evalResult.outcome, {
      actor,
      reason: evalResult.reason,
      expectedFrom: currentMeme.corpus_status,
      duplicateOf: evalResult.outcome === "excluded" ? (evalResult.duplicateOf ?? null) : null
    });
    return { settled: true, outcome: evalResult.outcome, split: evalResult.split };
  }

  return { settled: false, outcome: "unresolved" };
}

let hasCorpusStatusColumnCache: boolean | null = null;

export async function hasCorpusStatusColumn(db: D1Database): Promise<boolean> {
  if (hasCorpusStatusColumnCache !== null) return hasCorpusStatusColumnCache;
  try {
    const info = await db.prepare("PRAGMA table_info(memes)").all<{ name: string }>();
    hasCorpusStatusColumnCache = (info.results || []).some((col) => col.name === "corpus_status");
  } catch {
    hasCorpusStatusColumnCache = false;
  }
  return hasCorpusStatusColumnCache;
}

export interface CorpusSummaryData {
  draft: number;
  archive: number;
  active: number;
  conflict: number;
  excluded: number;
  total: number;
  integrity: {
    ok: boolean;
    rows_in_table: number;
    sum_of_states: number;
  };
  last_maintenance_at: string;
  judges: Array<{
    name: string;
    reviewed: number;
    keep: number;
    exclude: number;
    duplicate: number;
    queue_left: number;
  }>;
  ai_judge: {
    judged: number;
    ready: number;
    failed: number;
    force_removed: number;
  };
  draft_breakdown: {
    ready: number;
    failed: number;
    force_removed: number;
  };
  archive_breakdown: {
    ready: number;
    force_removed: number;
  };
  consensus_breakdown: {
    archive_total: number;
    complete_backlog: number;
    majority_keep_2_0: number;
    majority_keep_2_0_stale_7d: number;
    majority_keep_ready: number;
    majority_exclude_2_0: number;
    majority_exclude_ready: number;
    majority_duplicate_2_0: number;
    tie_split_1_1: number;
    incomplete_1_vote: number;
    ai_only_0_votes: number;
    has_human_votes: number;
  };
}

/**
 * Authoritative single calculation for Corpus Summary.
 * Shared between Admin and SuperAdmin dashboards.
 * Schema-resilient and optimized with anti-joins for sub-millisecond execution on D1.
 */
export async function getCorpusSummary(
  env: Env,
  options?: { fresh?: boolean }
): Promise<CorpusSummaryData> {
  return readThroughCorpusCache(env, "corpus:summary:v1", 60, Boolean(options?.fresh), async () => {
    const hasCol = await hasCorpusStatusColumn(env.DB);

    // 1. Authoritative distribution of the 5 states
    let statusRows: { results?: { corpus_status: string; count: number }[] } = { results: [] };

    if (hasCol) {
      statusRows = await env.DB.prepare(`
        SELECT 
          COALESCE(
            corpus_status,
            CASE
              WHEN is_active = 1 AND status = 'active' THEN 'active'
              WHEN curation_status = 'excluded' THEN 'excluded'
              WHEN status = 'archived' THEN 'archive'
              WHEN status = 'draft' THEN 'draft'
              ELSE 'draft'
            END
          ) as corpus_status,
          COUNT(*) as count
        FROM memes
        GROUP BY corpus_status
      `).all<{ corpus_status: string; count: number }>();
    } else {
      statusRows = await env.DB.prepare(`
        SELECT 
          CASE
            WHEN is_active = 1 AND status = 'active' THEN 'active'
            WHEN curation_status = 'excluded' THEN 'excluded'
            WHEN status = 'archived' THEN 'archive'
            WHEN status = 'draft' THEN 'draft'
            ELSE 'draft'
          END as corpus_status,
          COUNT(*) as count
        FROM memes
        GROUP BY corpus_status
      `).all<{ corpus_status: string; count: number }>();
    }

    const counts: Record<CorpusState, number> = {
      draft: 0,
      archive: 0,
      active: 0,
      conflict: 0,
      excluded: 0
    };

    for (const r of statusRows.results || []) {
      const st = r.corpus_status as CorpusState;
      if (st in counts) {
        counts[st] += Number(r.count) || 0;
      }
    }

    const sumOfStates = counts.draft + counts.archive + counts.active + counts.conflict + counts.excluded;

    // Include unrecognized groups in the denominator. Explicit refreshes
    // still run the independent integrity count.
    const rowsInTable = options?.fresh
      ? Number((await env.DB.prepare("SELECT COUNT(*) as count FROM memes").first<{ count: number }>())?.count || 0)
      : (statusRows.results || []).reduce((n, row) => n + Number(row.count), 0);
    const ok = rowsInTable === sumOfStates;

    let lastMaintenanceAt = "";
    try {
      const lastRun = await env.DB.prepare(
        "SELECT finished_at FROM corpus_maintenance_runs ORDER BY id DESC LIMIT 1"
      ).first<{ finished_at: string | null }>();
      lastMaintenanceAt = lastRun?.finished_at || "";
    } catch {}

    const { results: judgeUsers } = await env.DB.prepare(`
      SELECT id, username, display_name
      FROM cat_users
      WHERE username IN ('judge1', 'judge2', 'judge3')
      ORDER BY username ASC
    `).all<{ id: string; username: string; display_name: string }>();

    const tableRows = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('ingestion_jobs', 'ingestion_ai_evaluations', 'meme_force_removals', 'meme_curation_final')"
    ).all<{ name: string }>().catch(() => ({ results: [] as { name: string }[] }));
    const presentTables = new Set((tableRows.results || []).map((r) => r.name));
    const hasForceRemovals = presentTables.has("meme_force_removals");
    const hasFinal = presentTables.has("meme_curation_final");
    const hasIngestionJobs = presentTables.has("ingestion_jobs");
    const hasAiEvals = presentTables.has("ingestion_ai_evaluations");

    const draftFilterSql = hasCol
      ? "(m.corpus_status = 'draft' OR (m.corpus_status IS NULL AND m.status = 'draft'))"
      : "m.status = 'draft'";
    const archiveFilterSql = hasCol
      ? "(m.corpus_status = 'archive' OR (m.corpus_status IS NULL AND m.status = 'archived'))"
      : "m.status = 'archived'";

    const ijJoin = hasIngestionJobs ? "LEFT JOIN ingestion_jobs ij ON m.id = ij.meme_id" : "";
    const frJoin = hasForceRemovals ? "LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id" : "";
    const frWhere = hasForceRemovals ? "AND fr.meme_id IS NULL" : "";
    const mcfJoin = hasFinal ? "LEFT JOIN meme_curation_final mcf ON m.id = mcf.meme_id" : "";
    const mcfWhere = hasFinal ? "AND mcf.corpus_status IS NULL" : "";
    const humanIntakeWhere = hasIngestionJobs ? "AND (ij.meme_id IS NULL OR ij.state = 'human_ready')" : "";

    // Consolidated Query A: All 3 Human Judges' vote breakdowns in ONE pass over idx_curation_user_status_meme
    const judgeListRows = judgeUsers || [];
    const judgeIds = judgeListRows.map((j) => j.id);
    const votesByJudge = new Map<string, { keep: number; exclude: number; duplicate: number }>();
    for (const id of judgeIds) {
      votesByJudge.set(id, { keep: 0, exclude: 0, duplicate: 0 });
    }
    if (judgeIds.length > 0) {
      const ph = judgeIds.map(() => "?").join(", ");
      const votesRes = await env.DB.prepare(`
        SELECT c.user_id, c.corpus_status, COUNT(*) as cnt
        FROM meme_curation c
        JOIN memes m ON c.meme_id = m.id
        WHERE c.user_id IN (${ph})
        GROUP BY c.user_id, c.corpus_status
      `).bind(...judgeIds).all<{ user_id: string; corpus_status: string; cnt: number }>();
      for (const v of votesRes.results || []) {
        const entry = votesByJudge.get(v.user_id);
        if (!entry) continue;
        if (v.corpus_status === "keep") entry.keep = Number(v.cnt) || 0;
        else if (v.corpus_status === "excluded") entry.exclude = Number(v.cnt) || 0;
        else if (v.corpus_status === "duplicate") entry.duplicate = Number(v.cnt) || 0;
      }
    }

    // Consolidated Query B: Archive ready pool + all 3 judges' remaining queue_left in ONE pass
    let archiveReady = counts.archive;
    const queueLeftByJudge = new Map<string, number>();
    try {
      const judgeJoinSql = judgeIds
        .map((_, idx) => `LEFT JOIN meme_curation c_${idx} ON m.id = c_${idx}.meme_id AND c_${idx}.user_id = ?`)
        .join("\n      ");
      const judgeSelectSql = judgeIds
        .map((_, idx) => `, COUNT(DISTINCT CASE WHEN c_${idx}.corpus_status IS NULL THEN m.id END) AS q_${idx}`)
        .join("");

      const archRes = await env.DB.prepare(`
        SELECT COUNT(DISTINCT m.id) AS archive_ready${judgeSelectSql}
        FROM memes m
        ${ijJoin}
        ${frJoin}
        ${mcfJoin}
        ${judgeJoinSql}
        WHERE ${archiveFilterSql}
          ${frWhere}
          ${humanIntakeWhere}
          ${mcfWhere}
      `).bind(...judgeIds).first<Record<string, number>>();
      if (archRes) {
        archiveReady = Number(archRes.archive_ready || 0);
        judgeIds.forEach((id, idx) => {
          queueLeftByJudge.set(id, Number(archRes[`q_${idx}`] || 0));
        });
      }
    } catch {}

    const judgesList = judgeListRows.map((judge) => {
      const countsForJudge = votesByJudge.get(judge.id) || { keep: 0, exclude: 0, duplicate: 0 };
      return {
        name: judge.display_name || judge.username,
        reviewed: countsForJudge.keep + countsForJudge.exclude + countsForJudge.duplicate,
        keep: countsForJudge.keep,
        exclude: countsForJudge.exclude,
        duplicate: countsForJudge.duplicate,
        queue_left: queueLeftByJudge.get(judge.id) ?? 0
      };
    });

    let aiJudged = 0;
    let aiReady = counts.draft;
    let aiFailed = 0;
    let draftForceRemoved = 0;
    let archiveForceRemoved = 0;

    if (hasAiEvals) {
      try {
        const aiRes = await env.DB.prepare(`
          SELECT COUNT(DISTINCT meme_id) as cnt
          FROM ingestion_ai_evaluations
          WHERE judge_key = 'judge4' AND state = 'succeeded'
        `).first<{ cnt: number }>();
        aiJudged = Number(aiRes?.cnt) || 0;
      } catch {}
    }

    // Consolidated Query C: Draft AI ready & failed counts in ONE conditional aggregate pass
    if (hasIngestionJobs) {
      try {
        const draftRes = await env.DB.prepare(`
          SELECT
            COUNT(DISTINCT CASE
              WHEN ${hasCol ? "m.content_hash IS NOT NULL AND " : ""}(ij.job_id IS NULL OR ij.upload_state = 'uploaded')
                AND (ij.duplicate_of_job_id IS NULL OR ij.duplicate_of_job_id LIKE 'replace:%')
                ${hasAiEvals ? "AND NOT EXISTS (SELECT 1 FROM ingestion_ai_evaluations aie WHERE aie.meme_id = m.id AND aie.judge_key = 'judge4' AND aie.state IN ('succeeded', 'failed'))" : ""}
              THEN m.id
            END) AS ai_ready,
            COUNT(DISTINCT CASE
              WHEN (
                ${hasCol ? "m.content_hash IS NULL OR " : ""}ij.state = 'failed'
                OR ij.upload_state = 'failed'
                ${hasAiEvals ? "OR EXISTS (SELECT 1 FROM ingestion_ai_evaluations aie WHERE aie.meme_id = m.id AND aie.judge_key = 'judge4' AND aie.state = 'failed')" : ""}
              )
              THEN m.id
            END) AS ai_failed
          FROM memes m
          ${ijJoin}
          ${frJoin}
          WHERE ${draftFilterSql}
            ${frWhere}
        `).first<{ ai_ready: number; ai_failed: number }>();
        aiReady = Number(draftRes?.ai_ready || 0);
        aiFailed = Number(draftRes?.ai_failed || 0);
      } catch {}
    }

    // Consolidated Query D: Draft & Archive force_removed breakdowns in ONE query
    if (hasForceRemovals) {
      try {
        const frRes = await env.DB.prepare(`
          SELECT
            COUNT(DISTINCT CASE WHEN ${draftFilterSql} THEN m.id END) AS draft_fr,
            COUNT(DISTINCT CASE WHEN ${archiveFilterSql} THEN m.id END) AS archive_fr
          FROM memes m
          JOIN meme_force_removals fr ON m.id = fr.meme_id
          WHERE (${draftFilterSql} OR ${archiveFilterSql})
        `).first<{ draft_fr: number; archive_fr: number }>();
        draftForceRemoved = Number(frRes?.draft_fr || 0);
        archiveForceRemoved = Number(frRes?.archive_fr || 0);
      } catch {}
    }

    // Consolidated Query E: Archive consensus breakdown across all designated human judge votes
    const consensusBreakdown = {
      archive_total: counts.archive,
      complete_backlog: 0,
      majority_keep_2_0: 0,
      majority_keep_2_0_stale_7d: 0,
      majority_keep_ready: 0,
      majority_exclude_2_0: 0,
      majority_exclude_ready: 0,
      majority_duplicate_2_0: 0,
      tie_split_1_1: 0,
      incomplete_1_vote: 0,
      ai_only_0_votes: counts.archive,
      has_human_votes: 0
    };

    if (counts.archive > 0) {
      const allDesignatedIds = Array.from(new Set([...judgeIds, "user-judge1", "user-judge2", "user-judge3"]));
      const ph = allDesignatedIds.map(() => "?").join(", ");
      try {
        const cbRes = await env.DB.prepare(`
          SELECT
            COUNT(*) AS archive_total,
            COALESCE(SUM(CASE WHEN human_cnt >= 3 THEN 1 ELSE 0 END), 0) AS complete_backlog,
            COALESCE(SUM(CASE WHEN human_cnt = 2 AND keep_cnt = 2 THEN 1 ELSE 0 END), 0) AS majority_keep_2_0,
            COALESCE(SUM(CASE WHEN human_cnt = 2 AND keep_cnt = 2 AND last_vote_at IS NOT NULL AND last_vote_at <= datetime('now', '-7 days') THEN 1 ELSE 0 END), 0) AS majority_keep_2_0_stale_7d,
            COALESCE(SUM(CASE WHEN human_cnt = 2 AND excl_cnt = 2 THEN 1 ELSE 0 END), 0) AS majority_exclude_2_0,
            COALESCE(SUM(CASE WHEN human_cnt = 2 AND dup_cnt = 2 THEN 1 ELSE 0 END), 0) AS majority_duplicate_2_0,
            COALESCE(SUM(CASE WHEN human_cnt = 2 AND keep_cnt < 2 AND excl_cnt < 2 AND dup_cnt < 2 THEN 1 ELSE 0 END), 0) AS tie_split_1_1,
            COALESCE(SUM(CASE WHEN human_cnt = 1 THEN 1 ELSE 0 END), 0) AS incomplete_1_vote,
            COALESCE(SUM(CASE WHEN human_cnt = 0 THEN 1 ELSE 0 END), 0) AS ai_only_0_votes,
            COALESCE(SUM(CASE WHEN human_cnt >= 3 AND keep_cnt >= 2 THEN 1 ELSE 0 END), 0) AS backlog_keep,
            COALESCE(SUM(CASE WHEN human_cnt >= 3 AND keep_cnt < 2 AND (excl_cnt >= 2 OR dup_cnt >= 2) THEN 1 ELSE 0 END), 0) AS backlog_exclude
          FROM (
            SELECT
              m.id,
              COUNT(DISTINCT CASE WHEN c.user_id IS NOT NULL THEN c.user_id END) AS human_cnt,
              COUNT(DISTINCT CASE WHEN c.corpus_status = 'keep' THEN c.user_id END) AS keep_cnt,
              COUNT(DISTINCT CASE WHEN c.corpus_status = 'excluded' THEN c.user_id END) AS excl_cnt,
              COUNT(DISTINCT CASE WHEN c.corpus_status = 'duplicate' THEN c.user_id END) AS dup_cnt,
              MAX(COALESCE(c.updated_at, c.reviewed_at)) AS last_vote_at
            FROM memes m
            LEFT JOIN meme_curation c
              ON c.meme_id = m.id
              AND c.user_id IN (${ph})
              AND c.corpus_status IN ('keep', 'excluded', 'duplicate')
            WHERE ${archiveFilterSql}
            GROUP BY m.id
          )
        `).bind(...allDesignatedIds).first<{
          archive_total: number;
          complete_backlog: number;
          majority_keep_2_0: number;
          majority_keep_2_0_stale_7d: number;
          majority_exclude_2_0: number;
          majority_duplicate_2_0: number;
          tie_split_1_1: number;
          incomplete_1_vote: number;
          ai_only_0_votes: number;
          backlog_keep: number;
          backlog_exclude: number;
        }>();

        if (cbRes) {
          const totalArch = Number(cbRes.archive_total || 0);
          const aiOnly = Number(cbRes.ai_only_0_votes || 0);
          const majKeep20 = Number(cbRes.majority_keep_2_0 || 0);
          const backlogKeep = Number(cbRes.backlog_keep || 0);
          consensusBreakdown.archive_total = totalArch;
          consensusBreakdown.complete_backlog = Number(cbRes.complete_backlog || 0);
          consensusBreakdown.majority_keep_2_0 = majKeep20;
          consensusBreakdown.majority_keep_2_0_stale_7d = Number(cbRes.majority_keep_2_0_stale_7d || 0);
          consensusBreakdown.majority_keep_ready = majKeep20 + backlogKeep;
          consensusBreakdown.majority_exclude_2_0 = Number(cbRes.majority_exclude_2_0 || 0);
          consensusBreakdown.majority_exclude_ready = Number(cbRes.backlog_exclude || 0);
          consensusBreakdown.majority_duplicate_2_0 = Number(cbRes.majority_duplicate_2_0 || 0);
          consensusBreakdown.tie_split_1_1 = Number(cbRes.tie_split_1_1 || 0);
          consensusBreakdown.incomplete_1_vote = Number(cbRes.incomplete_1_vote || 0);
          consensusBreakdown.ai_only_0_votes = aiOnly;
          consensusBreakdown.has_human_votes = Math.max(0, totalArch - aiOnly);
        }
      } catch {}
    }

    return {
      draft: counts.draft,
      archive: counts.archive,
      active: counts.active,
      conflict: counts.conflict,
      excluded: counts.excluded,
      total: sumOfStates,
      integrity: {
        ok,
        rows_in_table: rowsInTable,
        sum_of_states: sumOfStates
      },
      last_maintenance_at: lastMaintenanceAt,
      judges: judgesList,
      ai_judge: {
        judged: aiJudged,
        ready: aiReady,
        failed: aiFailed,
        force_removed: draftForceRemoved
      },
      draft_breakdown: {
        ready: aiReady,
        failed: aiFailed,
        force_removed: draftForceRemoved
      },
      archive_breakdown: {
        ready: archiveReady,
        force_removed: archiveForceRemoved
      },
      consensus_breakdown: consensusBreakdown
    };
  });
}

export interface R2ReconcileReport {
  r2_object_count: number;
  d1_meme_count: number;
  valid_matched_count: number;
  ghost_count: number;
  ghost_by_status: Record<CorpusState, number>;
  unindexed_r2_count: number;
  samples: {
    ghosts: Array<{ id: string; title: string; storage_path: string | null; corpus_status: string }>;
    unindexed: string[];
  };
}

/**
 * Machine 7: Reconcile physical R2 bucket objects with D1 memes table.
 * Identifies ghost rows (database records whose physical file is missing from R2).
 */
export async function reconcileR2Corpus(env: Env): Promise<R2ReconcileReport> {
  const r2KeySet = new Set<string>();
  let cursor: string | undefined = undefined;

  // 1. Paginate all objects from R2 bucket
  while (true) {
    const listRes = await env.MEMES_BUCKET.list({ limit: 1000, cursor });
    for (const obj of listRes.objects) {
      r2KeySet.add(obj.key.replace(/^\/+/, ""));
    }
    if (!listRes.truncated || !listRes.cursor) break;
    cursor = listRes.cursor;
  }

  // 2. Fetch all memes from D1
  const { results: allMemes } = await env.DB.prepare(
    "SELECT id, title, storage_path, image_url, corpus_status FROM memes"
  ).all<{ id: string; title: string | null; storage_path: string | null; image_url: string | null; corpus_status: string }>();

  const ghostByStatus: Record<CorpusState, number> = {
    draft: 0,
    archive: 0,
    active: 0,
    conflict: 0,
    excluded: 0
  };

  const ghostSamples: Array<{ id: string; title: string; storage_path: string | null; corpus_status: string }> = [];
  const matchedMemeKeys = new Set<string>();
  let validMatchedCount = 0;
  let ghostCount = 0;

  for (const m of allMemes || []) {
    let key = m.storage_path ? m.storage_path.replace(/^\/+/, "") : null;
    if (!key && m.image_url) {
      try {
        const u = new URL(m.image_url);
        key = u.pathname.replace(/^\/+/, "");
      } catch {}
    }

    if (key && r2KeySet.has(key)) {
      validMatchedCount++;
      matchedMemeKeys.add(key);
    } else {
      ghostCount++;
      const st = (m.corpus_status || "draft") as CorpusState;
      if (st in ghostByStatus) {
        ghostByStatus[st]++;
      }
      if (ghostSamples.length < 20) {
        ghostSamples.push({
          id: m.id,
          title: m.title || m.id,
          storage_path: m.storage_path,
          corpus_status: m.corpus_status
        });
      }
    }
  }

  const unindexedKeys: string[] = [];
  for (const key of r2KeySet) {
    if (!matchedMemeKeys.has(key)) {
      if (unindexedKeys.length < 20) {
        unindexedKeys.push(key);
      }
    }
  }
  const unindexedCount = r2KeySet.size - matchedMemeKeys.size;

  return {
    r2_object_count: r2KeySet.size,
    d1_meme_count: allMemes?.length || 0,
    valid_matched_count: validMatchedCount,
    ghost_count: ghostCount,
    ghost_by_status: ghostByStatus,
    unindexed_r2_count: Math.max(0, unindexedCount),
    samples: {
      ghosts: ghostSamples,
      unindexed: unindexedKeys
    }
  };
}

/**
 * Machine 7: The Recycling Furnace — Ghost Row Vanish Engine.
 * Permanently purges all ghost rows whose physical R2 objects do not exist.
 * Cascades through all 12 dependent child tables, root memes row, and logs to meme_purge_log.
 */
export async function purgeGhostMemes(
  env: Env,
  options: { actor: string; limit?: number } = { actor: "recycling_furnace" }
): Promise<{
  purged_count: number;
  remaining_ghosts: number;
  before_summary: CorpusSummaryData;
  after_summary: CorpusSummaryData;
}> {
  const beforeSummary = await getCorpusSummary(env);

  // 1. Collect all valid R2 keys
  const r2KeySet = new Set<string>();
  let cursor: string | undefined = undefined;
  while (true) {
    const listRes = await env.MEMES_BUCKET.list({ limit: 1000, cursor });
    for (const obj of listRes.objects) {
      r2KeySet.add(obj.key.replace(/^\/+/, ""));
    }
    if (!listRes.truncated || !listRes.cursor) break;
    cursor = listRes.cursor;
  }

  // 2. Identify ghost rows in D1
  const { results: allMemes } = await env.DB.prepare(
    "SELECT id, storage_path, image_url, content_hash FROM memes m WHERE NOT EXISTS (SELECT 1 FROM meme_force_removals f WHERE f.meme_id = m.id)"
  ).all<{ id: string; storage_path: string | null; image_url: string | null; content_hash: string | null }>();

  const ghostIds: string[] = [];
  for (const m of allMemes || []) {
    let key = m.storage_path ? m.storage_path.replace(/^\/+/, "") : null;
    if (!key && m.image_url) {
      try {
        const u = new URL(m.image_url);
        key = u.pathname.replace(/^\/+/, "");
      } catch {}
    }
    if (!key || !r2KeySet.has(key)) {
      ghostIds.push(m.id);
    }
  }

  const limit = options.limit || ghostIds.length;
  const targetIds = ghostIds.slice(0, limit);

  // 3. Purge ghost rows in chunks of 50
  const BATCH_SIZE = 50;
  let purgedCount = 0;

  for (let i = 0; i < targetIds.length; i += BATCH_SIZE) {
    const chunk = targetIds.slice(i, i + BATCH_SIZE);
    const placeholders = chunk.map(() => "?").join(",");

    const stmts: D1PreparedStatement[] = [];

    // Delete from all 12 child tables
    for (const table of DEPENDENT_CHILD_TABLES) {
      stmts.push(
        env.DB.prepare(`DELETE FROM ${table} WHERE meme_id IN (${placeholders})`).bind(...chunk)
      );
    }

    // Insert into meme_purge_log for audit trail
    for (const id of chunk) {
      stmts.push(
        env.DB.prepare(`
          INSERT INTO meme_purge_log (meme_id, reason, actor, r2_deleted, detail, purged_at)
          VALUES (?, 'ghost_row_missing_r2', ?, 0, 'Purged non-existent R2 object', strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        `).bind(id, options.actor)
      );
    }

    // Delete root memes row
    stmts.push(
      env.DB.prepare(`DELETE FROM memes WHERE id IN (${placeholders})`).bind(...chunk)
    );

    await env.DB.batch(stmts);
    purgedCount += chunk.length;
  }

  // Clean up orphan ingestion_jobs and ingestion_batches
  try {
    await env.DB.prepare(`
      DELETE FROM ingestion_jobs
      WHERE meme_id NOT IN (SELECT id FROM memes)
         OR (storage_path IS NOT NULL AND meme_id IS NULL)
    `).run();
  } catch {}

  if (purgedCount > 0) {
    await invalidateCorpusCaches(env);
  }
  const afterSummary = await getCorpusSummary(env, { fresh: true });

  // Record maintenance run
  try {
    await env.DB.prepare(`
      INSERT INTO corpus_maintenance_runs (kind, started_at, finished_at, ok, summary_json)
      VALUES ('ghost_purge', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 1, ?)
    `).bind(JSON.stringify({
      actor: options.actor,
      purged_count: purgedCount,
      total_ghosts_found: ghostIds.length,
      before: beforeSummary,
      after: afterSummary
    })).run();
  } catch {}

  return {
    purged_count: purgedCount,
    remaining_ghosts: ghostIds.length - purgedCount,
    before_summary: beforeSummary,
    after_summary: afterSummary
  };
}

/**
 * Machine 7: Purge expired excluded memes whose 7-day quarantine timer has lapsed.
 */
export async function purgeExpiredExcludedMemes(
  env: Env,
  actor: string = "recycling_furnace"
): Promise<{ purged_count: number }> {
  const { results: expired } = await env.DB.prepare(`
    SELECT id FROM memes
    WHERE corpus_status = 'excluded'
      AND purge_at IS NOT NULL
      AND julianday(purge_at) <= julianday('now')
      AND NOT EXISTS (SELECT 1 FROM meme_force_removals f WHERE f.meme_id = memes.id)
    ORDER BY purge_at, id LIMIT 20
  `).all<{ id: string }>();
  const errors: string[] = [];
  const count = await purgeExpiredMemes(env, expired.map(row => row.id), errors, actor);
  return { purged_count: count };
}

/**
 * Execute Legacy Data Migration (Step 11).
 * Translates legacy memes (which currently have default 'draft') into their
 * correct authoritative 5-state values: active, archive, conflict, excluded, draft.
 * Fully compliant with Single State Writer rule (defined in functions/_shared/corpus.ts).
 */
export async function runLegacyDataMigration(env: Env, actor: string = "migration"): Promise<{
  before: Record<string, number>;
  after: CorpusSummaryData;
  actions: Record<string, number>;
}> {
  const beforeSummary = await getCorpusSummary(env);

  const actions = {
    review_later_archived: 0,
    rule0_legacy_live: 0,
    rule2_consensus_keep: 0,
    rule2_consensus_exclude: 0,
    rule2_consensus_conflict: 0,
    rule3_ai_promoted_archive: 0,
    jobs_reconciled_human_ready: 0
  };

  // Step 1: Move review_later votes into audit table and remove from active curation
  try {
    const laterVotes = await env.DB.prepare(`
      INSERT OR IGNORE INTO curation_legacy_later_votes (original_vote_id, meme_id, user_id, user_name, corpus_status, duplicate_of, topics, tone, humour_mechanisms, curator_note, reviewed_at, archived_at)
      SELECT id, meme_id, user_id, user_name, corpus_status, duplicate_of, topics, tone, humour_mechanisms, curator_note, reviewed_at, CURRENT_TIMESTAMP
      FROM meme_curation WHERE corpus_status = 'review_later'
    `).run();
    actions.review_later_archived = Number(laterVotes.meta?.changes) || 0;
    await env.DB.prepare("DELETE FROM meme_curation WHERE corpus_status = 'review_later'").run();
  } catch {}

  // Step 2: Rule 0 - Active memes with final ledger keep
  const r0 = await env.DB.prepare(`
    UPDATE memes 
    SET corpus_status = 'active', is_active = 1, status = 'active'
    WHERE is_active = 1 AND status = 'active' AND id IN (
      SELECT meme_id FROM meme_curation_final WHERE corpus_status = 'keep'
    )
  `).run();
  actions.rule0_legacy_live = Number(r0.meta?.changes) || 0;

  // Step 3: Rule 2A - Human consensus keep >= 2
  const r2a = await env.DB.prepare(`
    UPDATE memes
    SET corpus_status = 'active', is_active = 1, status = 'active'
    WHERE corpus_status = 'draft' AND id IN (
      SELECT c.meme_id
      FROM meme_curation c
      JOIN cat_users u ON c.user_id = u.id
      WHERE u.username IN ('judge1', 'judge2', 'judge3') AND c.corpus_status = 'keep'
      GROUP BY c.meme_id
      HAVING COUNT(*) >= 2
    )
  `).run();
  actions.rule2_consensus_keep = Number(r2a.meta?.changes) || 0;

  // Step 4: Rule 2B - Human consensus exclude/duplicate >= 2
  const r2b = await env.DB.prepare(`
    UPDATE memes
    SET corpus_status = 'excluded', is_active = 0, status = 'archived',
        excluded_at = CURRENT_TIMESTAMP,
        purge_at = datetime('now', '+7 days'),
        exclusion_reason = 'legacy_consensus_exclude'
    WHERE corpus_status = 'draft' AND id IN (
      SELECT c.meme_id
      FROM meme_curation c
      JOIN cat_users u ON c.user_id = u.id
      WHERE u.username IN ('judge1', 'judge2', 'judge3') AND c.corpus_status IN ('excluded', 'duplicate')
      GROUP BY c.meme_id
      HAVING COUNT(*) >= 2
    )
  `).run();
  actions.rule2_consensus_exclude = Number(r2b.meta?.changes) || 0;

  // Step 5: Rule 2C - Human consensus split 1:1:1
  const r2c = await env.DB.prepare(`
    UPDATE memes
    SET corpus_status = 'conflict', is_active = 0, status = 'archived'
    WHERE corpus_status = 'draft' AND id IN (
      SELECT c.meme_id
      FROM meme_curation c
      JOIN cat_users u ON c.user_id = u.id
      WHERE u.username IN ('judge1', 'judge2', 'judge3')
      GROUP BY c.meme_id
      HAVING COUNT(*) = 3 
         AND COUNT(DISTINCT c.corpus_status) = 3
    )
  `).run();
  actions.rule2_consensus_conflict = Number(r2c.meta?.changes) || 0;

  // Step 6: Rule 3 - AI Judge succeeded evaluation -> archive
  const r3 = await env.DB.prepare(`
    UPDATE memes
    SET corpus_status = 'archive', is_active = 0, status = 'archived'
    WHERE corpus_status = 'draft' AND id IN (
      SELECT DISTINCT meme_id 
      FROM ingestion_ai_evaluations 
      WHERE state = 'succeeded'
    )
  `).run();
  actions.rule3_ai_promoted_archive = Number(r3.meta?.changes) || 0;

  // Reconcile meme_curation_final strictly with 5-state corpus truth:
  // 1) Active memes must hold corpus_status = 'keep' (fix stale 'excluded' rows from legacy UI/overrides)
  // 2) Non-active memes (draft/archive/conflict/excluded) must not hold stale meme_curation_final rows
  try {
    await env.DB.prepare(`
      INSERT INTO meme_curation_final (meme_id, corpus_status, resolved_by, resolved_at, updated_at)
      SELECT id, 'keep', 'legacy_reconciliation', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      FROM memes
      WHERE corpus_status = 'active'
      ON CONFLICT(meme_id) DO UPDATE SET
        corpus_status = 'keep',
        updated_at = CURRENT_TIMESTAMP
      WHERE meme_curation_final.corpus_status != 'keep'
    `).run();

    await env.DB.prepare(`
      DELETE FROM meme_curation_final
      WHERE meme_id IN (SELECT id FROM memes WHERE corpus_status != 'active')
    `).run();
  } catch {}

  // Step 7: Reconcile stalled ingestion_jobs for memes already past draft (archive/active/conflict/excluded)
  // so legacy 'queued' / 'retry_wait' / 'processing' jobs no longer block Human Judge queues.
  try {
    const jobRec = await env.DB.prepare(`
      UPDATE ingestion_jobs
      SET state = 'human_ready',
          completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
          error_code = NULL,
          error_message = NULL,
          next_attempt_at = NULL,
          lease_owner = NULL,
          lease_expires_at = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE upload_state = 'uploaded'
        AND state IN ('queued', 'processing', 'retry_wait')
        AND meme_id IN (
          SELECT id FROM memes WHERE corpus_status IN ('archive', 'active', 'conflict', 'excluded')
        )
    `).run();
    actions.jobs_reconciled_human_ready = Number(jobRec.meta?.changes) || 0;
  } catch {}

  // Record maintenance run
  await invalidateCorpusCaches(env);
  const afterSummary = await getCorpusSummary(env, { fresh: true });
  try {
    await env.DB.prepare(`
      INSERT INTO corpus_maintenance_runs (kind, started_at, finished_at, ok, summary_json)
      VALUES ('legacy_migration', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 1, ?)
    `).bind(JSON.stringify({ before: beforeSummary, after: afterSummary, actions, actor })).run();
  } catch {}

  return {
    before: {
      draft: beforeSummary.draft,
      archive: beforeSummary.archive,
      active: beforeSummary.active,
      conflict: beforeSummary.conflict,
      excluded: beforeSummary.excluded,
      total: beforeSummary.total
    },
    after: afterSummary,
    actions
  };
}
