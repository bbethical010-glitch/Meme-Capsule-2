import type { Env } from "./d1r2";
import {
  capacity,
  copyError,
  dayOf,
  IST,
  parseCopy,
  scheduleError,
  type Copy,
  type Schedule,
} from "../../src/lib/notificationRules";
import { check, list, RoomError, settings } from "./notificationStore";

interface LegacyFileRow {
  id: string;
  file_name: string;
  storage_path: string;
  entry_count: number;
}

interface LegacyScheduleRow {
  id: string;
  name: string | null;
  message_id: string;
  collection_id: string | null;
  content_file_id: string | null;
  time_local: string;
  timezone: string;
  days_of_week: string;
  target: string;
  topic: string | null;
  is_enabled: number;
  starts: string | null;
  ends: string | null;
  repeats: number | null;
  archived: number | null;
}

interface LegacyRotationRow {
  schedule_id: string;
  content_file_id: string;
  order_json: string;
  cursor: number;
  cycle: number;
  last_entry_index: number | null;
}

interface ExistingCollectionRow {
  id: string;
  name: string;
  source_file: string | null;
  manual: number;
  archived: number;
}

interface ExistingMessageRow {
  id: string;
  collection_id: string | null;
  title: string;
  body: string;
  source_index: number | null;
}

export interface ReconcileOptions {
  dryRun?: boolean;
  forceResetCorruptRotation?: boolean;
}

export interface ReconcileReport {
  dryRun: boolean;
  alreadyMigrated: boolean;
  filesProcessed: number;
  collectionsCreated: number;
  messagesImported: number;
  messagesReused: number;
  schedulesUpdated: number;
  rotationsPreserved: number;
  rotationsReset: number;
  disabledConflicts: Array<{ schedule_id: string; time_local: string; reason: string }>;
  corruptRotations: Array<{ schedule_id: string; content_file_id: string; reason: string }>;
}

function parseLegacyOrder(value: string, size: number): number[] | null {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length !== size) return null;
    const nums = parsed.map((n) => Number(n));
    if (nums.some((n) => !Number.isInteger(n) || n < 0 || n >= size)) return null;
    if (new Set(nums).size !== size) return null;
    return nums;
  } catch {
    return null;
  }
}

function uniqueCollectionName(desired: string, takenLower: Set<string>, fallbackId: string): string {
  const base = desired.replace(/\.[^.]+$/, "").trim().slice(0, 54) || `Legacy ${fallbackId.slice(0, 8)}`;
  if (!takenLower.has(base.toLowerCase())) {
    takenLower.add(base.toLowerCase());
    return base;
  }
  const suffixed = `${base.slice(0, 52)} (${fallbackId.slice(0, 6)})`;
  takenLower.add(suffixed.toLowerCase());
  return suffixed;
}

/**
 * Reconciles legacy R2 notification content files, schedules, and rotation state
 * into Control Room D1 tables without deleting legacy records or auto-enabling sends.
 */
export async function reconcileLegacyNotifications(
  env: Env,
  revision: number,
  options: ReconcileOptions = {}
): Promise<ReconcileReport> {
  const db = env.DB;
  const state = await settings(db);
  const dryRun = Boolean(options.dryRun);

  if (state.migrated) {
    return {
      dryRun,
      alreadyMigrated: true,
      filesProcessed: 0,
      collectionsCreated: 0,
      messagesImported: 0,
      messagesReused: 0,
      schedulesUpdated: 0,
      rotationsPreserved: 0,
      rotationsReset: 0,
      disabledConflicts: [],
      corruptRotations: [],
    };
  }

  if (!dryRun) {
    check(Number.isSafeInteger(revision) && state.revision === revision, "Refresh before reconciling.", 409);
  }

  const [files, legacySchedules, legacyRotations, existingCollections, existingMessages] = await Promise.all([
    list<LegacyFileRow>(db.prepare("SELECT id, file_name, storage_path, entry_count FROM notification_content_files ORDER BY created_at, id")),
    list<LegacyScheduleRow>(db.prepare("SELECT * FROM notification_schedules WHERE COALESCE(archived, 0) = 0 ORDER BY time_local, id")),
    list<LegacyRotationRow>(db.prepare("SELECT * FROM notification_content_rotation_state")).catch(() => [] as LegacyRotationRow[]),
    list<ExistingCollectionRow>(db.prepare("SELECT id, name, source_file, manual, archived FROM notification_collections")),
    list<ExistingMessageRow>(db.prepare("SELECT id, collection_id, title, body, source_index FROM notification_messages WHERE id <> 'control:collection'")),
  ]);

  const takenNames = new Set(existingCollections.map((c) => c.name.toLowerCase()));
  const collectionBySourceFile = new Map<string, ExistingCollectionRow>();
  for (const col of existingCollections) {
    if (col.source_file) collectionBySourceFile.set(col.source_file, col);
  }

  const existingByCollectionAndIndex = new Map<string, ExistingMessageRow>();
  const existingByCopy = new Map<string, ExistingMessageRow>();
  for (const m of existingMessages) {
    if (m.collection_id && m.source_index !== null && m.source_index !== undefined) {
      existingByCollectionAndIndex.set(`${m.collection_id}:${m.source_index}`, m);
    }
    existingByCopy.set(JSON.stringify([m.title.trim(), m.body.trim()]), m);
  }

  const writes: D1PreparedStatement[] = [];
  const fileIndexToMessageId = new Map<string, Map<number, string>>();
  const fileToCollectionId = new Map<string, string>();
  const fileToName = new Map<string, string>();

  let collectionsCreated = 0;
  let messagesImported = 0;
  let messagesReused = 0;

  for (const file of files) {
    const existingCol = collectionBySourceFile.get(file.id);
    const collectionId = existingCol?.id || `legacy-file:${file.id}`;
    const collectionName = existingCol?.name || uniqueCollectionName(file.file_name, takenNames, file.id);
    fileToCollectionId.set(file.id, collectionId);
    fileToName.set(file.id, collectionName);

    if (!existingCol) {
      collectionsCreated++;
      writes.push(
        db.prepare(
          "INSERT INTO notification_collections (id, name, manual, archived, source_file) VALUES (?, ?, 0, 0, ?)"
        ).bind(collectionId, collectionName, file.id)
      );
    }

    const r2Object = env.MEMES_BUCKET ? await env.MEMES_BUCKET.get(file.storage_path) : null;
    if (!r2Object) {
      throw new RoomError(`Legacy R2 content file missing: ${file.storage_path}`, 409);
    }

    const rawText = await r2Object.text();
    let parsedEntries: Copy[] = [];
    try {
      parsedEntries = parseCopy(rawText, file.storage_path.endsWith(".csv") ? "csv" : "auto");
    } catch {
      throw new RoomError(`Legacy R2 content file is unparseable: ${file.storage_path}`, 409);
    }

    const validEntries = parsedEntries.filter((entry) => !copyError(entry));
    check(
      validEntries.length <= capacity,
      `Legacy file "${file.file_name}" has ${validEntries.length} entries, exceeding the ${capacity}-entry collection cap.`,
      409
    );

    const indexMap = new Map<number, string>();
    fileIndexToMessageId.set(file.id, indexMap);

    for (let idx = 0; idx < validEntries.length; idx++) {
      const entry = validEntries[idx];
      const byIndex = existingByCollectionAndIndex.get(`${collectionId}:${idx}`);
      if (byIndex) {
        indexMap.set(idx, byIndex.id);
        messagesReused++;
        continue;
      }

      const copyKey = JSON.stringify([entry.title.trim(), entry.body.trim()]);
      const byCopy = existingByCopy.get(copyKey);
      if (byCopy) {
        indexMap.set(idx, byCopy.id);
        messagesReused++;
        continue;
      }

      const msgId = `legacy-msg:${file.id}:${idx}`;
      indexMap.set(idx, msgId);
      messagesImported++;
      const rowRef: ExistingMessageRow = {
        id: msgId,
        collection_id: collectionId,
        title: entry.title.trim(),
        body: entry.body.trim(),
        source_index: idx,
      };
      existingByCopy.set(copyKey, rowRef);
      existingByCollectionAndIndex.set(`${collectionId}:${idx}`, rowRef);

      writes.push(
        db.prepare(
          `INSERT INTO notification_messages
           (id, title, body, screen, deep_link, expires_at, is_active, collection_id, archived, source_index)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, ?)`
        ).bind(
          msgId,
          entry.title.trim(),
          entry.body.trim(),
          entry.screen || "drop",
          entry.deep_link || null,
          entry.expires_at ?? null,
          collectionId,
          idx
        )
      );
    }
  }

  const rotationBySchedule = new Map(legacyRotations.map((r) => [r.schedule_id, r]));
  const acceptedSchedules: Schedule[] = [];
  const disabledConflicts: ReconcileReport["disabledConflicts"] = [];
  const corruptRotations: ReconcileReport["corruptRotations"] = [];
  const today = dayOf(Date.now());

  let schedulesUpdated = 0;
  let rotationsPreserved = 0;
  let rotationsReset = 0;

  for (const s of legacySchedules) {
    const mappedCollectionId =
      (s.content_file_id && fileToCollectionId.get(s.content_file_id)) ||
      s.collection_id ||
      "misc";
    const mappedName =
      s.name?.trim() ||
      (s.content_file_id && fileToName.get(s.content_file_id)) ||
      `Legacy ${s.time_local}`;
    const normalizedTz = [IST, "Asia/Calcutta"].includes(s.timezone) ? IST : IST;

    let finalEnabled = s.is_enabled ? 1 : 0;
    const candidate: Schedule = {
      id: s.id,
      name: mappedName.slice(0, 80),
      collection_id: mappedCollectionId,
      fallback_collection: null,
      fallback_message: null,
      days_of_week: s.days_of_week || "0,1,2,3,4,5,6",
      time_local: s.time_local,
      timezone: normalizedTz,
      starts: s.starts,
      ends: s.ends,
      target: s.target === "topic" ? "topic" : "all",
      topic: s.topic,
      is_enabled: finalEnabled,
      repeats: s.repeats === 0 ? 0 : 1,
    };

    if (finalEnabled) {
      const validationMsg =
        s.timezone !== IST && s.timezone !== "Asia/Calcutta"
          ? `Legacy timezone "${s.timezone}" converted to IST; disabled for manual review.`
          : scheduleError(candidate, acceptedSchedules, today);

      if (validationMsg) {
        finalEnabled = 0;
        candidate.is_enabled = 0;
        disabledConflicts.push({
          schedule_id: s.id,
          time_local: s.time_local,
          reason: validationMsg,
        });
      }
    }

    acceptedSchedules.push(candidate);
    schedulesUpdated++;
    writes.push(
      db.prepare(
        `UPDATE notification_schedules
         SET name = ?, collection_id = ?, timezone = ?, is_enabled = ?, repeats = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).bind(
        candidate.name,
        candidate.collection_id,
        candidate.timezone,
        finalEnabled,
        candidate.repeats,
        s.id
      )
    );

    const rot = rotationBySchedule.get(s.id);
    if (rot && s.content_file_id) {
      const indexMap = fileIndexToMessageId.get(rot.content_file_id);
      const entryCount = indexMap?.size || 0;
      const parsedOrder = entryCount > 0 ? parseLegacyOrder(rot.order_json, entryCount) : null;
      const validCursor =
        parsedOrder !== null &&
        Number.isInteger(rot.cursor) &&
        rot.cursor >= 0 &&
        rot.cursor <= entryCount;

      if (!parsedOrder || !validCursor || !indexMap) {
        corruptRotations.push({
          schedule_id: s.id,
          content_file_id: rot.content_file_id,
          reason: "Legacy rotation order_json/cursor could not be reconstructed cleanly.",
        });
        if (!options.forceResetCorruptRotation && !dryRun) {
          throw new RoomError(
            `Cannot reconstruct rotation for schedule ${s.id}. Approve reset (forceResetCorruptRotation) to continue.`,
            409
          );
        }
        rotationsReset++;
      } else {
        const cycle = Math.max(1, Number(rot.cycle || 1));
        const orderedIds = parsedOrder.map((idx) => indexMap.get(idx)).filter((id): id is string => Boolean(id));
        const previousId =
          rot.last_entry_index !== null && rot.last_entry_index !== undefined
            ? indexMap.get(rot.last_entry_index) || null
            : null;

        writes.push(
          db.prepare(
            `INSERT INTO notification_cycles (schedule_id, collection_id, cycle, previous, initial_order)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(schedule_id, collection_id) DO UPDATE SET
               cycle = excluded.cycle,
               previous = excluded.previous,
               initial_order = excluded.initial_order`
          ).bind(s.id, mappedCollectionId, cycle, previousId, JSON.stringify(orderedIds))
        );

        const nowMs = Date.now();
        for (let usedIdx = 0; usedIdx < rot.cursor; usedIdx++) {
          const msgId = indexMap.get(parsedOrder[usedIdx]);
          if (!msgId) continue;
          writes.push(
            db.prepare(
              `INSERT INTO notification_usage (schedule_id, collection_id, message_id, cycle, outcome, used_at)
               VALUES (?, ?, ?, ?, 'accepted', ?)
               ON CONFLICT(schedule_id, collection_id, message_id) DO UPDATE SET
                 cycle = excluded.cycle,
                 outcome = excluded.outcome,
                 used_at = excluded.used_at`
            ).bind(s.id, mappedCollectionId, msgId, cycle, nowMs)
          );
        }
        rotationsPreserved++;
      }
    }
  }

  if (!dryRun) {
    const nowMs = Date.now();
    await db.batch([
      db.prepare("UPDATE notification_settings SET revision = ?, migrated = 1, checked_at = ? WHERE id = 1").bind(
        revision + 1,
        nowMs
      ),
      ...writes,
      db.prepare("INSERT INTO notification_audit (action, entity, actor) VALUES ('reconcile', 'legacy-migration', 'admin')"),
    ]);
  }

  return {
    dryRun,
    alreadyMigrated: false,
    filesProcessed: files.length,
    collectionsCreated,
    messagesImported,
    messagesReused,
    schedulesUpdated,
    rotationsPreserved,
    rotationsReset,
    disabledConflicts,
    corruptRotations,
  };
}
