import { at, dayOf, dayMs, nextRun, type Copy, type Schedule } from "./notificationRules";

export type Assignment = {
  id: string;
  kind: "special" | "pause" | "skip" | "replace";
  schedule_id: string | null;
  from_day: string;
  through_day: string;
  time_local: string;
  payload: { name?: string; copy?: Copy; message_id?: string; collection_id?: string };
};
export type Slot = {
  when: number;
  copy?: Copy | null;
  messageId?: string;
  source?: string | null;
  edit?: Assignment;
  cycle?: number;
};
export type Queue = { slots: Slot[]; used: number; total: number; revision: number };
export function exceptionFor(rows: Assignment[], s: Schedule, d: string) {
  const active = rows.filter((x) => x.from_day <= d && x.through_day >= d);
  return (
    active.find((x) => x.kind === "special") ||
    active.find((x) => x.schedule_id === s.id && x.kind === "pause") ||
    active.find((x) => x.schedule_id === s.id && x.time_local === s.time_local)
  );
}
export function nextSlots(rows: Assignment[], s: Schedule, now: number, count = 7, includeSkipped = false) {
  const slots: { when: number; edit?: Assignment }[] = [];
  let cursor = now;
  // Jump over an inclusive pause, even if it lasts longer than a week.
  for (let i = 0; i < rows.length + count && slots.length < count; i++) {
    const when = nextRun(s, cursor);
    if (!when) break;
    const edit = exceptionFor(rows, s, dayOf(when));
    cursor = when + 1;
    if (edit?.kind === "pause") {
      cursor = at(edit.through_day, "00:00") + dayMs;
      continue;
    }
    if (edit?.kind === "special" || (!includeSkipped && edit?.kind === "skip")) continue;
    slots.push({ when, edit });
  }
  return slots;
}
