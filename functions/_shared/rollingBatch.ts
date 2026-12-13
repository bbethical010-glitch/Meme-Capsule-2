import type { Env } from "./d1r2";

export const ROLLING_BATCH_MAX_ITEMS = 1000;

const ensuredRollingDbs = new WeakSet<D1Database>();

export interface RollingBatchSlotResult {
  batchId: string;
  batchLabel: string;
  slotNumber: number;
  maxItems: number;
  sealed: boolean;
}

export interface RollingBatchSummary {
  batch_id: string;
  label: string;
  total_items: number;
  max_items: number;
  remaining_slots: number;
  sealed: boolean;
  uploaded_items: number;
  curated_purged_items: number;
  ready_items: number;
  failed_items: number;
  status: string;
  created_at: string;
  updated_at?: string | null;
}

/**
 * Ensures rolling batch columns exist once per Worker isolate / DB instance.
 */
export async function ensureRollingBatchSchema(db: D1Database): Promise<void> {
  if (ensuredRollingDbs.has(db)) return;
  try {
    const info = await db
      .prepare("PRAGMA table_info(ingestion_batches)")
      .all<{ name: string }>()
      .catch(() => ({ results: [] as Array<{ name: string }> }));
    const cols = new Set((info.results || []).map((r) => r.name));
    if (cols.size === 0) return;

    const missingDefs: Array<[string, string]> = [
      ["batch_kind", "TEXT NOT NULL DEFAULT 'standard'"],
      ["max_items", "INTEGER NOT NULL DEFAULT 1000"],
      ["batch_sealed", "INTEGER NOT NULL DEFAULT 0"],
    ];
    for (const [col, def] of missingDefs) {
      if (!cols.has(col)) {
        await db.prepare(`ALTER TABLE ingestion_batches ADD COLUMN ${col} ${def}`).run().catch(() => undefined);
      }
    }
    await db
      .prepare(
        "CREATE INDEX IF NOT EXISTS idx_ingestion_batches_rolling_open ON ingestion_batches(batch_kind, batch_sealed, created_at, id)"
      )
      .run()
      .catch(() => undefined);
    ensuredRollingDbs.add(db);
  } catch {
    // Non-fatal in minimal test fixtures
  }
}

/**
 * Atomically claims the next free slot (1..1000) in the oldest open rolling_drive batch.
 * Never overflows 1,000 items even under parallel requests, and never opens a new batch
 * while an existing rolling_drive batch still has remaining slots.
 */
export async function claimRollingBatchSlot(
  db: D1Database,
  actorId: string = "bot-drive",
  byteSize: number = 0
): Promise<RollingBatchSlotResult> {
  await ensureRollingBatchSchema(db);
  const safeBytes = Math.max(0, Math.floor(Number(byteSize) || 0));

  for (let attempt = 0; attempt < 5; attempt++) {
    const now = new Date().toISOString();
    const openBatch = await db
      .prepare(
        `SELECT id, actor_name, total_items, max_items, batch_sealed
         FROM ingestion_batches
         WHERE batch_kind = 'rolling_drive'
           AND batch_sealed = 0
           AND total_items < max_items
         ORDER BY created_at ASC, id ASC
         LIMIT 1`
      )
      .first<{
        id: string;
        actor_name: string | null;
        total_items: number;
        max_items: number;
        batch_sealed: number;
      }>()
      .catch(() => null);

    if (openBatch) {
      const claimRes = await db
        .prepare(
          `UPDATE ingestion_batches
           SET total_items = total_items + 1,
               total_bytes = total_bytes + ?,
               batch_sealed = CASE WHEN total_items + 1 >= max_items THEN 1 ELSE 0 END,
               status = CASE WHEN status IN ('queued', 'complete') THEN 'processing' ELSE status END,
               completed_at = NULL,
               updated_at = ?
           WHERE id = ?
             AND batch_sealed = 0
             AND total_items < max_items`
        )
        .bind(safeBytes, now, openBatch.id)
        .run();

      if (Number(claimRes.meta?.changes || 0) === 1) {
        const updated = await db
          .prepare("SELECT actor_name, total_items, max_items, batch_sealed FROM ingestion_batches WHERE id = ?")
          .bind(openBatch.id)
          .first<{ actor_name: string | null; total_items: number; max_items: number; batch_sealed: number }>();

        const slotNumber = Number(updated?.total_items ?? openBatch.total_items + 1);
        const maxItems = Number(updated?.max_items ?? openBatch.max_items ?? ROLLING_BATCH_MAX_ITEMS);
        const sealed = Number(updated?.batch_sealed ?? 0) === 1 || slotNumber >= maxItems;

        return {
          batchId: openBatch.id,
          batchLabel: updated?.actor_name || openBatch.actor_name || openBatch.id,
          slotNumber,
          maxItems,
          sealed,
        };
      }
      // Race on slot #1000 or concurrent seal — retry loop to pick/create next open batch
      continue;
    }

    // No open rolling batch exists -> create the next numbered 1,000-slot batch starting at slot 1
    const countRow = await db
      .prepare("SELECT COUNT(*) AS cnt FROM ingestion_batches WHERE batch_kind = 'rolling_drive'")
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 }));
    const seq = Number(countRow?.cnt || 0) + 1;
    const batchId = `batch-drive-${String(seq).padStart(3, "0")}-${crypto.randomUUID().slice(0, 6)}`;
    const batchLabel = `Drive Batch #${seq}`;

    const insertRes = await db
      .prepare(
        `INSERT OR IGNORE INTO ingestion_batches (
           id, idempotency_key, actor_id, actor_name, source,
           batch_kind, max_items, batch_sealed,
           status, total_items, total_bytes, ready_items, failed_items, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'google_drive', 'rolling_drive', ?, 0, 'queued', 1, ?, 0, 0, ?, ?)`
      )
      .bind(batchId, `rolling-${batchId}`, actorId, batchLabel, ROLLING_BATCH_MAX_ITEMS, safeBytes, now, now)
      .run()
      .catch(() => null);

    if (insertRes && Number(insertRes.meta?.changes || 0) === 1) {
      return {
        batchId,
        batchLabel,
        slotNumber: 1,
        maxItems: ROLLING_BATCH_MAX_ITEMS,
        sealed: false,
      };
    }
  }

  throw new Error("Unable to allocate a rolling ingestion batch slot cleanly after retries.");
}

/**
 * Releases a claimed rolling batch slot if intake later rejected or rolled back before writing meme.
 */
export async function releaseRollingBatchSlot(
  db: D1Database,
  batchId: string,
  byteSize: number = 0
): Promise<void> {
  await ensureRollingBatchSchema(db);
  const safeBytes = Math.max(0, Math.floor(Number(byteSize) || 0));
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE ingestion_batches
       SET total_items = CASE WHEN total_items > 0 THEN total_items - 1 ELSE 0 END,
           total_bytes = CASE WHEN total_bytes >= ? THEN total_bytes - ? ELSE 0 END,
           batch_sealed = CASE WHEN (CASE WHEN total_items > 0 THEN total_items - 1 ELSE 0 END) < max_items THEN 0 ELSE batch_sealed END,
           updated_at = ?
       WHERE id = ? AND batch_kind = 'rolling_drive'`
    )
    .bind(safeBytes, safeBytes, now, batchId)
    .run()
    .catch(() => undefined);
}

/**
 * Returns the currently open rolling batch (or latest rolling batch if none is open).
 */
export async function getActiveRollingBatchSummary(db: D1Database): Promise<RollingBatchSummary | null> {
  await ensureRollingBatchSchema(db);
  const row = await db
    .prepare(
      `SELECT
         b.id, b.actor_name, b.total_items, b.max_items, b.batch_sealed,
         b.ready_items, b.failed_items, b.status, b.created_at, b.updated_at,
         COUNT(CASE WHEN j.upload_state = 'uploaded' THEN 1 END) AS live_uploaded_items,
         COUNT(CASE WHEN j.upload_state = 'failed' AND COALESCE(j.reject_reason, '') != 'mime_mismatch' THEN 1 END) AS real_failed_items
       FROM ingestion_batches b
       LEFT JOIN ingestion_jobs j ON b.id = j.batch_id
       WHERE b.batch_kind = 'rolling_drive'
       GROUP BY b.id
       ORDER BY b.batch_sealed ASC, b.created_at DESC
       LIMIT 1`
    )
    .first<{
      id: string;
      actor_name: string | null;
      total_items: number;
      max_items: number;
      batch_sealed: number;
      ready_items: number;
      failed_items: number;
      status: string;
      created_at: string;
      updated_at: string | null;
      live_uploaded_items: number;
      real_failed_items: number;
    }>()
    .catch(() => null);

  if (!row) return null;
  const maxItems = Number(row.max_items || ROLLING_BATCH_MAX_ITEMS);
  const totalItems = Number(row.total_items || 0);
  const liveUploaded = Number(row.live_uploaded_items || 0);
  const purgedAfterUpload = Math.max(0, totalItems - liveUploaded);
  const sealed = Number(row.batch_sealed || 0) === 1 || totalItems >= maxItems;

  return {
    batch_id: row.id,
    label: row.actor_name || row.id,
    total_items: totalItems,
    max_items: maxItems,
    remaining_slots: sealed ? 0 : Math.max(0, maxItems - totalItems),
    sealed,
    uploaded_items: liveUploaded,
    curated_purged_items: purgedAfterUpload,
    ready_items: Number(row.ready_items || 0),
    failed_items: Number(row.real_failed_items || 0),
    status: !sealed && liveUploaded > 0 ? "processing" : row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Explicitly seals an open rolling batch when Admin invokes "Seal Batch Early".
 */
export async function sealRollingBatch(db: D1Database, batchId: string): Promise<boolean> {
  await ensureRollingBatchSchema(db);
  const now = new Date().toISOString();
  const res = await db
    .prepare(
      `UPDATE ingestion_batches
       SET batch_sealed = 1,
           updated_at = ?
       WHERE id = ? AND batch_kind = 'rolling_drive' AND batch_sealed = 0`
    )
    .bind(now, batchId)
    .run();
  return Number(res.meta?.changes || 0) > 0;
}

export async function getDraftsAwaitingAiCount(env: Env): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(DISTINCT m.id) AS cnt
     FROM memes m
     LEFT JOIN ingestion_jobs ij ON m.id = ij.meme_id
     LEFT JOIN meme_force_removals fr ON m.id = fr.meme_id
     LEFT JOIN ingestion_ai_evaluations aie ON ij.job_id = aie.job_id AND aie.judge_key = 'judge4'
     WHERE m.corpus_status = 'draft'
       AND m.content_hash IS NOT NULL
       AND fr.meme_id IS NULL
       AND (ij.job_id IS NULL OR ij.upload_state = 'uploaded')
       AND (ij.duplicate_of_job_id IS NULL OR ij.duplicate_of_job_id LIKE 'replace:%')
       AND (aie.id IS NULL OR aie.state IN ('pending', 'retry_wait'))`
  )
    .first<{ cnt: number }>()
    .catch(() => null);
  return Number(row?.cnt || 0);
}
