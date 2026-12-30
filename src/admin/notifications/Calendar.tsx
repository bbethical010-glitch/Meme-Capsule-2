import { useEffect, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Ellipsis,
  Folder,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  at,
  copyError,
  dayMs,
  dayOf,
  local,
  screens,
  type Copy,
  type Message,
  type Schedule,
} from "../../lib/notificationRules";
import { nextSlots, type Assignment, type Queue, type Slot } from "../../lib/notificationCalendar";
import sun from "./sun.svg";
import moon from "./moon.svg";

type Group = { id: string; name: string };
type Write = (action: string, payload: object) => void;
const clock = (t: string) => (Number(t.slice(0, 2)) % 12 || 12) + t.slice(2) + (t < "12" ? " AM" : " PM");
const date = (d: string) =>
  new Date(d + "T12:00Z").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
export const slotLabel = (when: number) => date(dayOf(when)) + " · " + clock(local(when).slice(-5));
export function CopyFields({ copy, set }: { copy: Copy; set: (v: Copy) => void }) {
  return (
    <>
      <label>
        Title
        <input
          maxLength={120}
          placeholder="Give your notification a title"
          value={copy.title}
          onChange={(e) => set({ ...copy, title: e.target.value })}
        />
      </label>
      <label>
        Message · {copy.body.length}/300
        <textarea
          rows={4}
          maxLength={300}
          placeholder="Write your message"
          value={copy.body}
          onChange={(e) => set({ ...copy, body: e.target.value })}
        />
      </label>
      <details>
        <summary>App destination</summary>
        <label>
          Open screen
          <select value={copy.screen || "drop"} onChange={(e) => set({ ...copy, screen: e.target.value })}>
            {screens.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Deep link (HTTPS)
          <input
            type="url"
            value={copy.deep_link || ""}
            onChange={(e) => set({ ...copy, deep_link: e.target.value })}
          />
        </label>
      </details>
      {copy.title && copy.body && copyError(copy) && <p role="alert">{copyError(copy)}</p>}
    </>
  );
}

type BoardProps = {
  plans: Schedule[];
  now: number;
  rows: Assignment[];
  queues: Record<string, Queue>;
  ready: boolean;
  label: (id: string) => string;
  create: () => void;
  select: (s: Schedule, panel: string, slot?: Slot) => void;
  collection: (id: string) => void;
  write: Write;
  event: (e?: Assignment) => void;
  events: () => void;
};
export function Board({
  create,
  plans,
  now,
  rows,
  queues,
  ready,
  label,
  select,
  collection,
  write,
  event,
  events,
}: BoardProps) {
  const today = dayOf(now),
    special = rows.find((x) => x.kind === "special");
  return (
    <>
      <div className="between toolbar">
        <div className="group">
          <h2>Schedules</h2>
          <small>· IST (UTC+5:30)</small>
        </div>
        <button className="primary" onClick={create}>
          <Plus />
          New automation
        </button>
      </div>
      {!plans.length && <p>Create your first schedule using a collection.</p>}
      <div className="grid">
        {plans.map((s) => {
          const pause = rows.find((r) => r.kind === "pause" && r.schedule_id === s.id);
          const on = !!s.is_enabled && !(pause && pause.from_day <= today);
          const q = queues[s.id],
            n = q?.slots.find((x) => x.edit?.kind !== "skip");
          const night = s.time_local >= "15:00",
            [hour, period] = clock(s.time_local).split(" ");
          const days = s.days_of_week.split(",");
          const toggle = () =>
            !s.is_enabled
              ? write("schedule", { id: s.id, schedule: { ...s, is_enabled: 1 } })
              : pause && pause.from_day <= today
                ? write("removeException", { id: pause.id })
                : select(s, "Pause automation");
          return (
            <article key={s.id} className={"box schedule " + (night ? "night" : "day")}>
              <div className="art">
                <img className="scene" src={night ? moon : sun} alt="" />
                <h3>{s.name || "Legacy schedule"}</h3>
                <div className="display">
                  {hour}
                  <span>{period}</span>
                </div>
                <div className="row repeat">
                  <CalendarDays />
                  {days.length === 7
                    ? "Every day"
                    : days.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][+d]).join(", ")}
                </div>
              </div>
              <div className="preview">
                {pause && (
                  <div className="between">
                    <small className="warn">
                      Pause · {date(pause.from_day)}
                      {pause.through_day !== pause.from_day && " through " + date(pause.through_day)}
                    </small>
                    <button className="link" onClick={() => write("removeException", { id: pause.id })}>
                      Clear pause
                    </button>
                  </div>
                )}
                <div className="between">
                  <span className="eyebrow">
                    {!s.is_enabled
                      ? "Disabled"
                      : !q
                        ? "Loading queue…"
                        : !n
                          ? "No upcoming send"
                          : (n.edit ? "Edited" : "Up next") +
                            " · " +
                            (dayOf(n.when) === today
                              ? "Today"
                              : dayOf(n.when) === dayOf(now + dayMs)
                                ? "Tomorrow"
                                : date(dayOf(n.when)))}
                  </span>
                  {!!s.is_enabled && n && ready && (
                    <button
                      className="tool"
                      aria-label={"Edit next " + s.name}
                      onClick={() => select(s, "Edit this send", n)}
                    >
                      <Pencil />
                    </button>
                  )}
                </div>
                <h3>
                  {s.is_enabled ? n?.copy?.title || (q ? "No eligible message" : "") : "Automation disabled"}
                </h3>
                <p>{s.is_enabled ? n?.copy?.body : "Enable to resume. Collection progress is saved."}</p>
                {s.target === "topic" && <small>Topic · {s.topic}</small>}
                <div className="between info meta">
                  <button className="plain" onClick={() => collection(s.collection_id)}>
                    <Folder />
                    {label(s.collection_id)}
                  </button>
                  {q && (
                    <span>
                      {q.used} of {q.total} used
                    </span>
                  )}
                </div>
                <div className="bar">
                  <div style={{ width: q?.total ? (100 * q.used) / q.total + "%" : "0%" }} />
                </div>
              </div>
              <div className="between foot">
                <button role="switch" aria-checked={on} className="toggle" onClick={toggle}>
                  <span className="switch" />
                  {on ? "Active" : s.is_enabled ? "Paused" : "Disabled"}
                </button>
                <div className="row">
                  {!!s.is_enabled && (
                    <button className="link upcoming" disabled={!q} onClick={() => select(s, "Upcoming")}>
                      View upcoming
                      <ChevronRight />
                    </button>
                  )}
                  <button
                    className="tool"
                    aria-label={"Manage " + s.name}
                    onClick={() => select(s, "Manage automation")}
                  >
                    <Ellipsis />
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
      {ready && (
        <div className="box between subcard">
          <div className="row">
            <span className="glyph">
              <Sparkles />
            </span>
            <div>
              <h3>{special ? special.payload.name + " · " + date(special.from_day) : "Special dates"}</h3>
              <p>
                {special
                  ? "One notification at " + clock(special.time_local) + " replaces all regular sends that day."
                  : "Replace a day’s regular sends with a single notification."}
              </p>
            </div>
          </div>
          <button className="link" onClick={special ? events : () => event()}>
            {special ? "Manage" : "Create"}
            <ArrowRight />
          </button>
        </div>
      )}
    </>
  );
}

export function SpecialDates({
  rows,
  now,
  edit,
  write,
  ready,
}: {
  rows: Assignment[];
  now: number;
  edit: (e?: Assignment) => void;
  write: Write;
  ready: boolean;
}) {
  return (
    <div className="stack">
      <div className="between toolbar">
        <h2>Special dates</h2>
        <button className="primary" disabled={!ready} onClick={() => edit()}>
          <Plus />
          Add special date
        </button>
      </div>
      <div className="note">
        Each event replaces all regular automations for the entire date in IST, even if the event fails. Regular
        schedules resume the following day. Events lock at midnight.
      </div>
      {rows
        .filter((e) => e.kind === "special")
        .map((e) => (
          <article key={e.id} className="box pad stack">
            <div className="between">
              <div className="row">
                <span className="glyph">
                  <Sparkles />
                </span>
                <div>
                  <h3>{e.payload.name}</h3>
                  <p>
                    {date(e.from_day)} · {clock(e.time_local)} IST · All devices
                  </p>
                </div>
              </div>
              {e.from_day > dayOf(now) && (
                <div className="row">
                  <button className="tool" aria-label="Edit event" onClick={() => edit(e)}>
                    <Pencil />
                  </button>
                  <button
                    className="tool danger"
                    aria-label="Cancel event"
                    onClick={() => {
                      if (confirm("Cancel this event and restore regular schedules for this date?"))
                        write("removeException", { id: e.id });
                    }}
                  >
                    <Trash2 />
                  </button>
                </div>
              )}
            </div>
            <div>
              <b>{e.payload.copy?.title}</b>
              <p>{e.payload.copy?.body}</p>
            </div>
          </article>
        ))}
    </div>
  );
}

export function Pause({
  plan,
  rows,
  now,
  write,
  ready,
}: {
  plan: Schedule;
  rows: Assignment[];
  now: number;
  write: Write;
  ready: boolean;
}) {
  const pause = rows.find((r) => r.schedule_id === plan.id && r.kind === "pause");
  const next = nextSlots(
    rows.filter((r) => r !== pause),
    plan,
    now,
    1,
  )[0];
  const [mode, setMode] = useState(ready && next ? "Skip next notification" : "Disable indefinitely");
  const [start, setStart] = useState(dayOf(now)),
    [end, setEnd] = useState(dayOf(now));
  const once = mode === "Skip next notification",
    range = mode === "Pause for a date range";
  function save() {
    if (!range && !once) return write("disableSchedule", { id: plan.id });
    const d = once ? dayOf(next.when) : start;
    write("exception", {
      kind: "pause",
      schedule_id: plan.id,
      from_day: d,
      through_day: once ? d : end,
      once,
      id: pause?.id,
    });
  }
  return (
    <div className="stack">
      <h3>{plan.name}</h3>
      {["Disable indefinitely", "Skip next notification", "Pause for a date range"].map((v, i) => (
        <label className="choice" key={v}>
          <input
            type="radio"
            name="mode"
            disabled={i > 0 && (!ready || (i === 1 && !next))}
            checked={mode === v}
            onChange={() => setMode(v)}
          />
          <span>
            {v}
            <small>
              {i === 0
                ? "Resume manually"
                : i === 1
                  ? next
                    ? slotLabel(next.when) + " IST"
                    : "No upcoming send"
                  : "Both dates included"}
            </small>
          </span>
        </label>
      ))}
      {range && (
        <div className="pair">
          <label>
            From
            <input type="date" min={dayOf(now)} value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            Through
            <input type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
      )}
      {pause && <p>This automation already has a pause. Saving a new temporary pause replaces it.</p>}
      <button className="primary" onClick={save}>
        Confirm pause
      </button>
    </div>
  );
}

export function AssignmentEditor({
  slot,
  event,
  plan,
  now,
  groups,
  load,
  write,
}: {
  slot?: Slot;
  event?: Assignment;
  plan: Schedule;
  now: number;
  groups: Group[];
  load: (id: string) => Promise<Message[]>;
  write: Write;
}) {
  const prev = slot?.edit || event,
    existing = prev?.payload;
  const [name, setName] = useState(existing?.name || ""),
    [day, setDay] = useState(slot ? dayOf(slot.when) : event?.from_day || dayOf(now + dayMs));
  const [time, setTime] = useState(event?.time_local || "12:00");
  const [group, setGroup] = useState(slot ? plan.collection_id : existing?.collection_id || "");
  const [messages, setMessages] = useState<Message[]>([]),
    [error, setError] = useState("");
  const [id, setId] = useState(existing?.message_id || "");
  const [copy, setCopy] = useState<Copy>(slot?.copy || existing?.copy || { title: "", body: "", screen: "drop" });
  useEffect(() => {
    let live = true;
    setMessages([]);
    setError("");
    if (group)
      load(group)
        .then((rows) => {
          if (live) setMessages(rows.filter((m) => m.is_active && !m.archived));
        })
        .catch((e) => {
          if (live) setError(String(e));
        });
    return () => {
      live = false;
    };
  }, [group, load]);
  const save = (skip = false) =>
    write("exception", {
      kind: slot ? (skip ? "skip" : "replace") : "special",
      name,
      id: prev?.id,
      from_day: day,
      time_local: time,
      schedule_id: slot ? plan.id : null,
      collection_id: group,
      message_id: id,
      copy,
    });
  return (
    <div className="stack">
      {slot ? (
        <div className="note">
          {plan.name} · {slotLabel(slot.when)} IST
          <br />
          Only this send changes. Other schedules and the original message stay intact.
        </div>
      ) : (
        <>
          <label>
            Event name
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="pair">
            <label>
              Date
              <input type="date" min={dayOf(now + dayMs)} value={day} onChange={(e) => setDay(e.target.value)} />
            </label>
            <label>
              Time (IST)
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
          </div>
          <label>
            Collection
            <select
              value={group}
              onChange={(e) => {
                setGroup(e.target.value);
                setId("");
                setCopy({ title: "", body: "" });
              }}
            >
              <option value="">Write a custom message</option>
              {groups.map((g) => (
                <option value={g.id} key={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <p className="note">Send to all devices instead of every regular automation that day.</p>
        </>
      )}
      {group && (
        <label>
          Choose from collection
          <select
            value={id}
            onChange={(e) => {
              const m = messages.find((x) => x.id === e.target.value);
              setId(m?.id || "");
              if (m) setCopy(m);
            }}
          >
            <option value="">Custom message</option>
            {messages.map((m) => (
              <option
                key={m.id}
                value={m.id}
                disabled={!!m.expires_at && m.expires_at <= (slot?.when || at(day, time))}
              >
                {m.title} — {m.body.slice(0, 60)}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <CopyFields
        copy={copy}
        set={(c) => {
          setCopy(c);
          setId("");
        }}
      />
      {slot && (
        <div className="between">
          {prev?.kind !== "skip" && (
            <button className="link danger" onClick={() => save(true)}>
              Skip this send
            </button>
          )}
          {prev && (
            <button className="link" onClick={() => write("removeException", { id: prev.id })}>
              Restore original
            </button>
          )}
        </div>
      )}
      <button
        className="primary"
        disabled={!!copyError(copy) || (!slot && (!name.trim() || !day || !time))}
        onClick={() => save()}
      >
        {slot ? "Save this send" : "Save special date"}
      </button>
    </div>
  );
}
