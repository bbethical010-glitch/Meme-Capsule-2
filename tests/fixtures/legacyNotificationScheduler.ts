/**
 * Durable scheduled FCM delivery.
 *
 * This Worker is intentionally separate from Pages so it keeps running when
 * the admin UI is closed. Cloudflare invokes it every 5 minutes via cron
 * with a -4..0 minute catch-up window and KV schedule caching (0 D1 reads on idle ticks).
 */
import { getFcmAuth } from "../../functions/_shared/fcmAuth";
import { sendFcmMessage } from "../../functions/api/notifications/_fcm";

const NOTIF_SCHEDULES_KV_KEY = "notif:schedules:v1";
const NOTIF_SCHEDULES_TTL_SECONDS = 300;

interface Env {
  DB: D1Database;
  MEMES_BUCKET: R2Bucket;
  ANALYTICS_KV?: KVNamespace;
  FIREBASE_SERVICE_ACCOUNT?: string;
  NOTIFICATION_WORKER_TOKEN?: string;
}

interface ScheduleRow {
  id: string;
  message_id: string;
  time_local: string;
  timezone: string;
  days_of_week: string;
  target: string;
  topic: string | null;
  content_file_id: string | null;
  content_file_path: string | null;
  title: string;
  body: string;
  screen: string;
}

const localParts = (date: Date, timezone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekdays: Record<string, string> = { Sun: "0", Mon: "1", Tue: "2", Wed: "3", Thu: "4", Fri: "5", Sat: "6" };
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
    weekday: weekdays[values.weekday],
  };
};

const minuteOffsets = [-4, -3, -2, -1, 0];

type NotificationContent = { title: string; body: string };
type PickedContent = NotificationContent & {
  contentFileId: string | null;
  selectedEntryIndex: number | null;
  selectedEntryCycle: number | null;
  selectedEntryPosition: number | null;
  totalContentEntries: number | null;
  selectionOrder: number | null;
  isRepeat: number | null;
  repeatGapOccurrences: number | null;
};

interface RotationStateRow {
  schedule_id: string;
  content_file_id: string;
  order_json: string;
  cursor: number;
  cycle: number;
  last_entry_index: number | null;
}

const randomInt = (max: number): number => {
  if (max <= 1) return 0;
  const randomBytes = new Uint32Array(1);
  crypto.getRandomValues(randomBytes);
  return randomBytes[0] % max;
};

const buildShuffledOrder = (size: number, previousLast: number | null): number[] => {
  const order = Array.from({ length: size }, (_unused, index) => index);
  for (let index = order.length - 1; index > 0; index--) {
    const swapIndex = randomInt(index + 1);
    [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
  }
  if (size > 1 && previousLast !== null && order[0] === previousLast) {
    const alternateIndex = order.findIndex((value) => value !== previousLast);
    if (alternateIndex > 0) [order[0], order[alternateIndex]] = [order[alternateIndex], order[0]];
  }
  return order;
};

const parseOrder = (value: string, size: number): number[] | null => {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length !== size) return null;
    const asInts = parsed.map((entry) => Number(entry));
    if (asInts.some((entry) => !Number.isInteger(entry) || entry < 0 || entry >= size)) return null;
    if (new Set(asInts).size !== size) return null;
    return asInts;
  } catch {
    return null;
  }
};

const normalizeContent = (value: unknown): NotificationContent[] => {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const item = entry as Record<string, unknown>;
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const body = typeof item.body === "string"
        ? item.body.trim()
        : typeof item.message === "string"
          ? item.message.trim()
          : [item.header, item.subtitle]
            .filter((part): part is string => typeof part === "string")
            .map((part) => part.trim())
            .filter(Boolean)
            .join("\n");
      return title && body ? [{ title, body }] : [];
    });
  }
  if (!value || typeof value !== "object") return [];
  const document = value as Record<string, unknown>;
  if (Array.isArray(document.entries)) return normalizeContent(document.entries);
  if (!Array.isArray(document.sections)) return [];
  return document.sections.flatMap((section) => {
    if (!section || typeof section !== "object") return [];
    const item = section as Record<string, unknown>;
    const title = typeof item.name === "string"
      ? item.name.trim()
      : typeof item.title === "string"
        ? item.title.trim()
        : "";
    return title && Array.isArray(item.entries)
      ? normalizeContent(item.entries.map((entry) => (
        entry && typeof entry === "object"
          ? { ...(entry as Record<string, unknown>), title }
          : { title, body: entry }
      )))
      : [];
  });
};

const pickContent = async (env: Env, schedule: ScheduleRow): Promise<PickedContent> => {
  let contentPath = schedule.content_file_path;
  if (schedule.content_file_id && !contentPath) {
    const file = await env.DB.prepare(
      "SELECT storage_path FROM notification_content_files WHERE id = ?"
    ).bind(schedule.content_file_id).first<{ storage_path: string }>();
    contentPath = file?.storage_path || null;
  }
  const contentFileId = schedule.content_file_id || null;
  if (contentFileId && !contentPath) {
    throw new Error("Scheduled content library is not linked to an R2 object");
  }
  if (!contentPath) {
    return {
      title: schedule.title,
      body: schedule.body,
      contentFileId: null,
      selectedEntryIndex: null,
      selectedEntryCycle: null,
      selectedEntryPosition: null,
      totalContentEntries: null,
      selectionOrder: null,
      isRepeat: null,
      repeatGapOccurrences: null,
    };
  }
  const object = await env.MEMES_BUCKET.get(contentPath);
  if (!object) throw new Error("Scheduled content file is missing from R2");
  let parsed: unknown;
  try {
    parsed = JSON.parse(await object.text());
  } catch {
    throw new Error("Scheduled content file contains invalid JSON");
  }
  const entries = normalizeContent(parsed);
  if (!entries.length) throw new Error("Scheduled content file has no valid title/body entries");
  if (!contentFileId) throw new Error("Scheduled content file ID is missing");

  const stateRow = await env.DB.prepare(`
    SELECT schedule_id, content_file_id, order_json, cursor, cycle, last_entry_index
    FROM notification_content_rotation_state
    WHERE schedule_id = ?
  `).bind(schedule.id).first<RotationStateRow>();

  let order = stateRow ? parseOrder(stateRow.order_json, entries.length) : null;
  let cursor = stateRow ? Number(stateRow.cursor || 0) : 0;
  let cycle = stateRow ? Number(stateRow.cycle || 1) : 1;
  let lastEntryIndex = stateRow?.last_entry_index ?? null;

  const requiresReset = !order || cursor >= entries.length || stateRow?.content_file_id !== contentFileId;
  if (requiresReset) {
    cycle = stateRow ? cycle + 1 : 1;
    order = buildShuffledOrder(entries.length, lastEntryIndex);
    cursor = 0;
  }

  const selectedEntryIndex = order[cursor];
  const selectedEntryPosition = cursor + 1;
  const selectedEntryCycle = cycle;
  lastEntryIndex = selectedEntryIndex;
  cursor += 1;

  if (stateRow) {
    await env.DB.prepare(`
      UPDATE notification_content_rotation_state
      SET content_file_id = ?, order_json = ?, cursor = ?, cycle = ?, last_entry_index = ?, updated_at = CURRENT_TIMESTAMP
      WHERE schedule_id = ?
    `).bind(contentFileId, JSON.stringify(order), cursor, selectedEntryCycle, selectedEntryIndex, schedule.id).run();
  } else {
    await env.DB.prepare(`
      INSERT INTO notification_content_rotation_state
        (schedule_id, content_file_id, order_json, cursor, cycle, last_entry_index)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(schedule.id, contentFileId, JSON.stringify(order), cursor, selectedEntryCycle, selectedEntryIndex).run();
  }

  const [{ totalSelections }, lastRepeat] = await Promise.all([
    env.DB.prepare(`
      SELECT COUNT(1) AS totalSelections
      FROM notification_delivery_runs
      WHERE schedule_id = ? AND selection_order IS NOT NULL
    `).bind(schedule.id).first<{ totalSelections: number }>(),
    env.DB.prepare(`
      SELECT selection_order AS selectionOrder
      FROM notification_delivery_runs
      WHERE schedule_id = ? AND selected_entry_index = ? AND selection_order IS NOT NULL
      ORDER BY selection_order DESC
      LIMIT 1
    `).bind(schedule.id, selectedEntryIndex).first<{ selectionOrder: number }>(),
  ]);
  const selectionOrder = Number(totalSelections || 0) + 1;
  const previousOrder = lastRepeat ? Number(lastRepeat.selectionOrder || 0) : 0;
  const isRepeat = previousOrder > 0 ? 1 : 0;
  const repeatGapOccurrences = previousOrder > 0 ? selectionOrder - previousOrder : null;

  const chosen = entries[selectedEntryIndex];
  return {
    title: chosen.title,
    body: chosen.body,
    contentFileId,
    selectedEntryIndex,
    selectedEntryCycle,
    selectedEntryPosition,
    totalContentEntries: entries.length,
    selectionOrder,
    isRepeat,
    repeatGapOccurrences,
  };
};

const dispatchSchedule = async (env: Env, schedule: ScheduleRow, now: Date, offset: number) => {
  const candidate = new Date(now.getTime() + offset * 60_000);
  const local = localParts(candidate, schedule.timezone);
  if (local.time !== schedule.time_local || !schedule.days_of_week.split(",").includes(local.weekday)) return;

  const occurrenceKey = `${local.date}T${schedule.time_local}`;
  const claim = await env.DB.prepare(`
    INSERT INTO notification_delivery_runs
      (id, schedule_id, occurrence_key, status)
    VALUES (?, ?, ?, 'processing')
    ON CONFLICT(schedule_id, occurrence_key) DO UPDATE SET
      status = 'processing',
      error = NULL,
      total_attempted = 0,
      total_sent = 0,
      stale_pruned = 0,
      selected_title = NULL,
      selected_body = NULL,
      content_file_id = NULL,
      selected_entry_index = NULL,
      selected_entry_cycle = NULL,
      selected_entry_position = NULL,
      total_content_entries = NULL,
      selection_order = NULL,
      is_repeat = NULL,
      repeat_gap_occurrences = NULL,
      started_at = CURRENT_TIMESTAMP,
      completed_at = NULL
    WHERE notification_delivery_runs.status = 'failed'
       OR (notification_delivery_runs.status = 'processing'
           AND notification_delivery_runs.started_at < datetime('now', '-5 minutes'))
  `).bind(crypto.randomUUID(), schedule.id, occurrenceKey).run();
  if (!claim.meta.changes) return;

  let attempted = 0;
  let sent = 0;
  let stalePruned = 0;
  let content: PickedContent | null = null;
  let selectedTitle: string | null = null;
  let selectedBody: string | null = null;
  const errors: string[] = [];
  try {
    const { accessToken, projectId } = await getFcmAuth(env);
    content = await pickContent(env, schedule);
    selectedTitle = (content.title || schedule.title).slice(0, 120);
    selectedBody = content.body;
    await env.DB.prepare(`
      UPDATE notification_delivery_runs
      SET selected_title = ?, selected_body = ?, content_file_id = ?,
          selected_entry_index = ?, selected_entry_cycle = ?, selected_entry_position = ?,
          total_content_entries = ?, selection_order = ?, is_repeat = ?,
          repeat_gap_occurrences = ?
      WHERE schedule_id = ? AND occurrence_key = ?
    `).bind(
      selectedTitle,
      selectedBody,
      content.contentFileId,
      content.selectedEntryIndex,
      content.selectedEntryCycle,
      content.selectedEntryPosition,
      content.totalContentEntries,
      content.selectionOrder,
      content.isRepeat,
      content.repeatGapOccurrences,
      schedule.id,
      occurrenceKey
    ).run();
    if (schedule.target === "topic") {
      attempted = 1;
      const result = await sendFcmMessage(env, accessToken, {
        topic: schedule.topic || "",
        projectId,
        title: selectedTitle,
        body: selectedBody,
        data: { screen: schedule.screen, action: schedule.screen === "drop" ? "drop" : "navigate" },
      });
      if (result.success) sent = 1;
      else if (result.error) errors.push(result.error);
    } else {
      const tokens = (await env.DB.prepare(
        "SELECT token FROM notification_tokens WHERE is_active = 1"
      ).all<{ token: string }>()).results || [];
      attempted = tokens.length;
      for (let index = 0; index < tokens.length; index += 100) {
        const batch = tokens.slice(index, index + 100);
        const results = await Promise.all(batch.map((row) => sendFcmMessage(env, accessToken, {
          token: row.token,
          projectId,
          title: selectedTitle,
          body: selectedBody,
          data: { screen: schedule.screen, action: schedule.screen === "drop" ? "drop" : "navigate" },
        })));
        for (let resultIndex = 0; resultIndex < results.length; resultIndex++) {
          const result = results[resultIndex];
          if (result.success) sent++;
          else if (result.error) errors.push(result.error);
          if (result.unregistered) {
            stalePruned++;
            await env.DB.prepare(
              "UPDATE notification_tokens SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE token = ?"
            ).bind(batch[resultIndex].token).run();
          }
        }
      }
    }
    const status = attempted === 0 ? "no_recipients" : sent === attempted ? "sent" : sent > 0 ? "partial" : "failed";
    await env.DB.prepare(`
      UPDATE notification_delivery_runs
      SET status = ?, total_attempted = ?, total_sent = ?, stale_pruned = ?, error = ?,
          selected_title = ?, selected_body = ?,
          content_file_id = ?, selected_entry_index = ?, selected_entry_cycle = ?,
          selected_entry_position = ?, total_content_entries = ?, selection_order = ?,
          is_repeat = ?, repeat_gap_occurrences = ?, completed_at = CURRENT_TIMESTAMP
      WHERE schedule_id = ? AND occurrence_key = ?
    `).bind(
      status,
      attempted,
      sent,
      stalePruned,
      errors.slice(0, 5).join(" | ") || null,
      selectedTitle,
      selectedBody,
      content.contentFileId,
      content.selectedEntryIndex,
      content.selectedEntryCycle,
      content.selectedEntryPosition,
      content.totalContentEntries,
      content.selectionOrder,
      content.isRepeat,
      content.repeatGapOccurrences,
      schedule.id,
      occurrenceKey
    ).run();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scheduled dispatch failed";
    await env.DB.prepare(`
      UPDATE notification_delivery_runs
      SET status = 'failed', total_attempted = ?, total_sent = ?, stale_pruned = ?,
          error = ?, selected_title = ?, selected_body = ?, content_file_id = ?,
          selected_entry_index = ?, selected_entry_cycle = ?, selected_entry_position = ?,
          total_content_entries = ?, selection_order = ?, is_repeat = ?,
          repeat_gap_occurrences = ?, completed_at = CURRENT_TIMESTAMP
      WHERE schedule_id = ? AND occurrence_key = ?
    `).bind(
      attempted,
      sent,
      stalePruned,
      message.slice(0, 1000),
      selectedTitle,
      selectedBody,
      content?.contentFileId ?? null,
      content?.selectedEntryIndex ?? null,
      content?.selectedEntryCycle ?? null,
      content?.selectedEntryPosition ?? null,
      content?.totalContentEntries ?? null,
      content?.selectionOrder ?? null,
      content?.isRepeat ?? null,
      content?.repeatGapOccurrences ?? null,
      schedule.id,
      occurrenceKey
    ).run();
    console.error(`Schedule ${schedule.id} failed: ${message}`);
  }
};

const loadActiveSchedules = async (env: Env, bypassCache = false): Promise<ScheduleRow[]> => {
  if (env.ANALYTICS_KV && !bypassCache) {
    try {
      const cached = await env.ANALYTICS_KV.get<ScheduleRow[]>(NOTIF_SCHEDULES_KV_KEY, "json");
      if (Array.isArray(cached)) {
        return cached;
      }
    } catch {
      // Fall through cleanly to D1
    }
  }

  const schedules = (await env.DB.prepare(`
    SELECT s.id, s.message_id, s.time_local, s.timezone, s.days_of_week, s.target,
           s.topic, s.content_file_id, f.storage_path AS content_file_path,
           m.title, m.body, m.screen
    FROM notification_schedules s
    INNER JOIN notification_messages m ON m.id = s.message_id
    LEFT JOIN notification_content_files f ON f.id = s.content_file_id
    WHERE s.is_enabled = 1 AND m.is_active = 1
  `).all<ScheduleRow>()).results || [];

  if (env.ANALYTICS_KV) {
    try {
      await env.ANALYTICS_KV.put(NOTIF_SCHEDULES_KV_KEY, JSON.stringify(schedules), {
        expirationTtl: NOTIF_SCHEDULES_TTL_SECONDS,
      });
    } catch {
      // Cache write failure is non-fatal
    }
  }

  return schedules;
};

const runSchedules = async (env: Env, bypassCache = false): Promise<void> => {
  const schedules = await loadActiveSchedules(env, bypassCache);
  const now = new Date();
  await Promise.all(schedules.flatMap((schedule) =>
    minuteOffsets.map((offset) => dispatchSchedule(env, schedule, now, offset))
  ));
};

export default {
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await runSchedules(env, false);
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST" || request.headers.get("X-Notification-Worker-Token") !== env.NOTIFICATION_WORKER_TOKEN) {
      return new Response("Unauthorized", { status: 401 });
    }
    await runSchedules(env, true);
    return new Response(JSON.stringify({ success: true, timestamp: new Date().toISOString() }), {
      headers: { "Content-Type": "application/json" },
    });
  },
};
