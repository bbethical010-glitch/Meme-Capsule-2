import { type Assignment, type Queue, nextSlots, exceptionFor } from "../../src/lib/notificationCalendar";
import {
  type Schedule,
  type Copy,
  type Message,
  applies,
  at,
  dayOf,
  validDate,
  quiet,
  copyError,
} from "../../src/lib/notificationRules";
import { check, list, mutation, rotation, selection, type Projection } from "./notificationStore";

export async function calendar(db: D1Database, day: string, todayOnly = false) {
  const columns = await list<{ name: string }>(db.prepare("PRAGMA table_info(notification_exceptions)"));
  if (!columns.length) return { ready: false, rows: [] as Assignment[] };
  check(
    "id kind schedule_id from_day through_day time_local payload"
      .split(" ")
      .every((c) => columns.some((v) => v.name === c)),
    "Incomplete notification migration 048.",
    503,
  );
  const stmt = todayOnly
    ? db.prepare("SELECT * FROM notification_exceptions WHERE through_day>=? AND from_day<=?").bind(day, day)
    : db
        .prepare("SELECT * FROM notification_exceptions WHERE through_day>=? ORDER BY from_day LIMIT 513")
        .bind(day);
  const records = await list<Omit<Assignment, "payload"> & { payload: string }>(stmt);
  check(records.length <= 512, "Too many upcoming overrides.", 409);
  return {
    ready: true,
    rows: records.map((r) => ({ ...r, payload: JSON.parse(r.payload) as Assignment["payload"] })),
  };
}

export async function project(
  db: D1Database,
  s: Schedule,
  rows: Assignment[],
  revision: number,
  now: number,
): Promise<Queue> {
  const slots: Queue["slots"] = [],
    projection: Projection = new Map();
  const windows = nextSlots(rows, s, now, 7, true);
  const stats = await rotation(db, s, s.collection_id, windows[0]?.when || now, projection, undefined, true);
  for (const { when, edit } of windows) {
    if (edit) {
      if (edit.payload.message_id)
        await rotation(db, s, s.collection_id, when, projection, edit.payload.message_id);
      slots.push({
        when,
        edit,
        copy: edit.payload.copy,
        messageId: edit.payload.message_id,
        source: edit.payload.collection_id,
      });
    } else {
      const sel = await selection(db, s, when, projection);
      slots.push({ when, copy: sel.choice, source: sel.source, messageId: sel.choice?.id, cycle: sel.cycle });
    }
  }
  return { slots, used: stats.used, total: stats.total, revision };
}

export async function changeCalendar(db: D1Database, p: Record<string, any>, plans: Schedule[], rev: number) {
  const now = Date.now(),
    today = dayOf(now);
  const { ready, rows } = await calendar(db, today);
  check(ready, "Apply migration 048 before using calendar controls.", 503);
  const old = rows.find((r) => r.id === p.id);
  const id = old?.id || crypto.randomUUID();
  if (p.id) check(old, "This entry has expired or changed.", 409);
  if (p.action === "removeException") {
    check(
      old &&
        (old.kind === "pause" ||
          (old.kind === "special" ? old.from_day > today : at(old.from_day, old.time_local) > now)),
      "Only future entries can be removed.",
      409,
    );
    await mutation(db, rev, "remove:" + old.kind, id, [
      db.prepare("DELETE FROM notification_exceptions WHERE id=?").bind(id),
    ]);
    return { id };
  }
  const kind = p.kind as Assignment["kind"];
  check(["special", "pause", "skip", "replace"].includes(kind), "Choose a calendar action.");
  const special = kind === "special",
    pause = kind === "pause";
  const s = special ? null : plans.find((v) => v.id === p.schedule_id);
  check(special || s?.is_enabled, "Choose an enabled automation.");
  if (old) {
    check(
      old.schedule_id === (s?.id || null) &&
        (old.kind === kind || (["skip", "replace"].includes(old.kind) && ["skip", "replace"].includes(kind))),
      "Cannot change another automation.",
    );
    if (special) check(old.from_day > today, "Today's special date is locked.", 409);
    else if (!pause)
      check(old.from_day === p.from_day && old.time_local === s!.time_local, "Choose the original occurrence.");
  } else check(rows.length < 512, "Calendar is full.");
  const start = p.from_day,
    end = pause ? p.through_day : start;
  check(
    typeof start === "string" &&
      typeof end === "string" &&
      validDate(start) &&
      validDate(end) &&
      start >= today &&
      end >= start,
    "Choose valid dates in IST.",
  );
  const time = special ? p.time_local : pause ? "" : s!.time_local;
  const payload: Assignment["payload"] = {};
  if (!pause) {
    check(
      typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && !quiet(time) && at(start, time) > now,
      "Choose a future time from 08:00 through 21:59 IST.",
    );
    if (special) {
      check(
        start > today && typeof p.name === "string" && p.name.trim() && p.name.length <= 80,
        "Name this event and select a future date.",
      );
      check(
        !rows.some((e) => e.kind === "special" && e.from_day === start && e.id !== id),
        "A special notification already replaces this date.",
        409,
      );
      payload.name = p.name.trim();
    } else {
      const conflict = exceptionFor(rows, s!, start);
      check(
        applies(s!, start) && (!conflict || conflict.id === id),
        "This send is paused, replaced or already edited.",
        409,
      );
    }
    if (kind !== "skip") {
      let copy = p.copy as Copy;
      if (p.message_id) {
        const m = await db
          .prepare(
            `SELECT m.* FROM notification_messages m JOIN notification_collections c ON c.id=m.collection_id
          WHERE m.id=? AND c.archived=0 AND c.manual=0 AND m.is_active=1 AND m.archived=0`,
          )
          .bind(p.message_id)
          .first<Message>();
        check(
          m && m.collection_id === p.collection_id && (!s || s.collection_id === m.collection_id),
          "Select an active message from this collection.",
        );
        payload.message_id = m.id;
        payload.collection_id = m.collection_id;
        copy = m;
      }
      check(!copyError(copy), copyError(copy));
      check(
        !copy.expires_at || copy.expires_at > at(start, time),
        "This message expires before the scheduled time.",
      );
      payload.copy = {
        title: copy.title.trim(),
        body: copy.body.trim(),
        screen: copy.screen || "drop",
        deep_link: copy.deep_link || null,
        expires_at: copy.expires_at || null,
      };
    }
  } else {
    check(
      !rows.some((x) => x.kind === "pause" && x.schedule_id === s!.id && x.id !== id),
      "Clear the existing pause before replacing it.",
    );
    if (p.once)
      check(
        nextSlots(
          rows.filter((x) => x.id !== id),
          s!,
          now,
          1,
        )[0]?.when === at(start, s!.time_local) && start === end,
        "Next send changed. Refresh and try again.",
        409,
      );
  }
  const writes: D1PreparedStatement[] = [];
  // An expired pause may still occupy the per-schedule unique key.
  if (pause)
    writes.push(
      db.prepare("DELETE FROM notification_exceptions WHERE kind='pause' AND schedule_id=?").bind(s!.id),
    );
  else if (old) writes.push(db.prepare("DELETE FROM notification_exceptions WHERE id=?").bind(id));
  writes.push(
    db
      .prepare(
        `INSERT INTO notification_exceptions(id,kind,schedule_id,from_day,through_day,time_local,payload)
    VALUES(?,?,?,?,?,?,?)`,
      )
      .bind(id, kind, s?.id || null, start, end, time, JSON.stringify(payload)),
  );
  await mutation(db, rev, "calendar:" + kind, id, writes);
  return { id };
}
