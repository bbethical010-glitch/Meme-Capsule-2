import { FormEvent, useEffect, useState } from "react";

type Message = { id: string; title: string; body: string };
type ContentFile = { id: string; file_name: string; entry_count: number; created_at: string };
type Schedule = {
  id: string; message_id: string; content_file_id: string | null; content_file_name?: string;
  content_entry_count?: number; rotation_cursor?: number; rotation_cycle?: number;
  time_local: string; timezone: string; days_of_week: string; is_enabled: number; title: string;
};
type DeliveryRun = {
  id: string; schedule_id: string; occurrence_key: string; status: string; total_attempted: number;
  total_sent: number; stale_pruned: number; error: string | null; started_at?: string; completed_at?: string | null;
  selected_title?: string | null; selected_body?: string | null;
  content_file_id?: string | null; selected_entry_index?: number | null;
  selected_entry_cycle?: number | null; selected_entry_position?: number | null;
  total_content_entries?: number | null; selection_order?: number | null;
  is_repeat?: number | null; repeat_gap_occurrences?: number | null;
};

const headers = (token: string) => ({
  "X-Admin-Token": token,
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
});

export default function ScheduledNotifications({ adminToken }: { adminToken: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [files, setFiles] = useState<ContentFile[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [runs, setRuns] = useState<DeliveryRun[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [messageId, setMessageId] = useState("");
  const [fileId, setFileId] = useState("");
  const [timeLocal, setTimeLocal] = useState("09:00");
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [days, setDays] = useState("0,1,2,3,4,5,6");
  const [notice, setNotice] = useState("");
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [showAllRuns, setShowAllRuns] = useState(false);
  const [runStatusFilter, setRunStatusFilter] = useState("all");

  const load = async () => {
    try {
      const [messageResponse, scheduleResponse, fileResponse] = await Promise.all([
        fetch("/api/admin/notifications/messages", { headers: headers(adminToken), cache: "no-store" }),
        fetch("/api/admin/notifications/schedules", { headers: headers(adminToken), cache: "no-store" }),
        fetch("/api/admin/notifications/content-files", { headers: headers(adminToken), cache: "no-store" }),
      ]);
      const messagePayload = (await messageResponse.json()) as { messages?: Message[]; error?: string };
      const schedulePayload = (await scheduleResponse.json()) as { schedules?: Schedule[]; runs?: DeliveryRun[]; error?: string };
      const filePayload = (await fileResponse.json()) as { files?: ContentFile[]; error?: string };
      if (!messageResponse.ok) throw new Error(messagePayload.error || "Failed to load messages");
      if (!scheduleResponse.ok) throw new Error(schedulePayload.error || "Failed to load schedules");
      if (!fileResponse.ok) throw new Error(filePayload.error || "Failed to load content files");
      setMessages(messagePayload.messages || []);
      setSchedules(schedulePayload.schedules || []);
      setRuns(schedulePayload.runs || []);
      setFiles(filePayload.files || []);
      if (!messageId && messagePayload.messages?.[0]) setMessageId(messagePayload.messages[0].id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Failed to load notification settings");
    }
  };

  useEffect(() => { if (adminToken) void load(); }, [adminToken]);

  const createMessage = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const response = await fetch("/api/admin/notifications/messages", {
        method: "POST", headers: headers(adminToken), body: JSON.stringify({ title, body, screen: "drop" }),
      });
      const payload = (await response.json()) as { id?: string; error?: string };
      if (!response.ok) throw new Error(payload.error || "Message creation failed");
      setTitle(""); setBody(""); setNotice("Message saved."); await load();
      if (payload.id) setMessageId(payload.id);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Message creation failed"); }
  };

  const uploadFile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("content-file") as HTMLInputElement;
    if (!input.files?.[0]) { setNotice("Choose a JSON, CSV, or TXT file first."); return; }
    const formData = new FormData(); formData.append("file", input.files[0]);
    try {
      const response = await fetch("/api/admin/notifications/content-files", {
        method: "POST", headers: { "X-Admin-Token": adminToken, Authorization: `Bearer ${adminToken}` }, body: formData,
      });
      const payload = (await response.json()) as { id?: string; error?: string };
      if (!response.ok) throw new Error(payload.error || "File upload failed");
      setFileId(payload.id || ""); setNotice("Content file stored permanently in R2."); input.value = ""; await load();
    } catch (error) { setNotice(error instanceof Error ? error.message : "File upload failed"); }
  };

  const createSchedule = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const response = await fetch("/api/admin/notifications/schedules", {
        method: "POST", headers: headers(adminToken),
        body: JSON.stringify({ message_id: messageId, content_file_id: fileId || undefined, time_local: timeLocal, timezone, days_of_week: days }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Schedule creation failed");
      setNotice("Schedule enabled."); await load();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Schedule creation failed"); }
  };

  const deleteContentFile = async (file: ContentFile) => {
    if (!window.confirm(`Delete uploaded content file "${file.file_name}"?`)) return;
    setDeletingFileId(file.id);
    try {
      const response = await fetch("/api/admin/notifications/content-files", {
        method: "DELETE",
        headers: headers(adminToken),
        body: JSON.stringify({ id: file.id }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "File deletion failed");
      if (fileId === file.id) setFileId("");
      setNotice("Content file deleted.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "File deletion failed");
    } finally {
      setDeletingFileId(null);
    }
  };

  const toggleSchedule = async (schedule: Schedule) => {
    try {
      const response = await fetch("/api/admin/notifications/schedules", {
        method: "PATCH", headers: headers(adminToken), body: JSON.stringify({ id: schedule.id, is_enabled: !schedule.is_enabled }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Schedule update failed");
      await load();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Schedule update failed"); }
  };

  const deleteSchedule = async (schedule: Schedule) => {
    if (!window.confirm(`Delete the ${schedule.time_local} schedule?`)) return;
    try {
      const response = await fetch("/api/admin/notifications/schedules", {
        method: "DELETE", headers: headers(adminToken), body: JSON.stringify({ id: schedule.id }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Schedule deletion failed");
      setNotice("Schedule deleted."); await load();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Schedule deletion failed"); }
  };

  const repeatRuns = runs.filter((run) => run.is_repeat === 1);
  const repeatGaps = repeatRuns
    .map((run) => Number(run.repeat_gap_occurrences || 0))
    .filter((gap) => gap > 0);
  const averageRepeatGap = repeatGaps.length
    ? Math.round(repeatGaps.reduce((sum, gap) => sum + gap, 0) / repeatGaps.length)
    : null;
  const latestRepeatedRun = repeatRuns[0] || null;
  const filteredRuns = runs.filter((run) => runStatusFilter === "all" || run.status === runStatusFilter);
  const visibleRuns = showAllRuns ? filteredRuns : filteredRuns.slice(0, 8);
  const scheduleLabel = (run: DeliveryRun) => {
    const schedule = schedules.find((item) => item.id === run.schedule_id);
    return schedule?.content_file_name || schedule?.title || run.schedule_id;
  };

  const rotationLabel = (schedule: Schedule) => {
    const total = Number(schedule.content_entry_count || 0);
    const cursor = Number(schedule.rotation_cursor || 0);
    const cycle = Number(schedule.rotation_cycle || 1);
    if (!schedule.content_file_id || !total) return "FALLBACK MESSAGE";
    return `Cycle ${cycle} · ${cursor}/${total} entries used`;
  };

  const rotationPercent = (schedule: Schedule) => {
    const total = Number(schedule.content_entry_count || 0);
    if (!total) return 0;
    return Math.min(100, Math.round((Number(schedule.rotation_cursor || 0) / total) * 100));
  };

  return (
    <section className="scheduled-console">
      <div className="scheduled-heading">
        <div><p className="push-kicker">CLOUDFLARE WORKER / D1 + R2</p><h2>Scheduled Drops</h2><p>Rotates through every uploaded entry once before repetition.</p></div>
        <button type="button" className="push-button push-button-dark push-button-compact" onClick={() => void load()}>REFRESH</button>
      </div>
      {notice && <p className="push-log scheduled-notice">{notice}</p>}
      <div className="scheduled-grid">
        <div className="scheduled-column">
          <form className="push-form compact-form" onSubmit={createMessage}>
            <h3>MESSAGE LIBRARY</h3>
            <label>TITLE<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required /></label>
            <label>MESSAGE<textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={300} rows={2} required /></label>
            <button type="submit" className="push-button push-button-yellow push-button-compact">SAVE MESSAGE</button>
          </form>
          <form className="push-form compact-form" onSubmit={uploadFile}>
            <h3>ROTATING CONTENT FILE</h3>
            <p className="form-help">Supports JSON/CSV and the catalog TXT format: section heading, numbered entries, then two lines per entry. TXT section names become notification titles.</p>
            <input name="content-file" type="file" accept=".json,.csv,.txt" required />
            <button type="submit" className="push-button push-button-yellow push-button-compact">UPLOAD & STORE</button>
            <div className="compact-list">
              {files.map((file) => (
                <div className="compact-item" key={file.id}>
                  <div className="compact-item-main">
                    <strong>{file.file_name}</strong>
                    <span>{file.entry_count} messages</span>
                  </div>
                  <div className="compact-item-actions">
                    <button
                      type="button"
                      className="push-button push-button-danger push-button-compact"
                      onClick={() => void deleteContentFile(file)}
                      disabled={deletingFileId === file.id}
                    >
                      {deletingFileId === file.id ? "DELETING..." : "DELETE"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </form>
        </div>
        <form className="push-form compact-form" onSubmit={createSchedule}>
          <h3>NEW SCHEDULE</h3>
          <label>ROTATING CONTENT FILE<select value={fileId} onChange={(event) => setFileId(event.target.value)} required><option value="" disabled>Select uploaded file</option>{files.map((file) => <option key={file.id} value={file.id}>{file.file_name} ({file.entry_count})</option>)}</select></label>
          <label>FALLBACK MESSAGE (OPTIONAL)<select value={messageId} onChange={(event) => setMessageId(event.target.value)}><option value="">Use library content</option>{messages.map((message) => <option key={message.id} value={message.id}>{message.title}</option>)}</select></label>
          <div className="schedule-fields"><label>TIME<input type="time" value={timeLocal} onChange={(event) => setTimeLocal(event.target.value)} required /></label><label>TIMEZONE<input value={timezone} onChange={(event) => setTimezone(event.target.value)} required /></label></div>
          <label>DAYS <input value={days} onChange={(event) => setDays(event.target.value)} placeholder="0,1,2,3,4,5,6" required /></label>
          <button type="submit" className="push-button push-button-yellow push-button-compact" disabled={!files.length}>ENABLE SCHEDULE</button>
          <div className="compact-list schedule-list">
            {schedules.map((schedule) => (
              <div className="schedule-card schedule-card-with-progress" key={schedule.id}>
                <div className="schedule-card-main">
                  <strong>{schedule.time_local}</strong>
                  <span>{schedule.timezone} · {schedule.content_file_name || schedule.title}</span>
                  <span className="rotation-progress-label">{rotationLabel(schedule)}</span>
                  {schedule.content_file_id && (
                    <div className="rotation-progress-track" aria-label={rotationLabel(schedule)}>
                      <div className="rotation-progress-bar" style={{ width: `${rotationPercent(schedule)}%` }} />
                    </div>
                  )}
                </div>
                <div className="schedule-actions">
                  <button type="button" className="push-button push-button-dark push-button-compact" onClick={() => void toggleSchedule(schedule)}>{schedule.is_enabled ? "DISABLE" : "ENABLE"}</button>
                  <button type="button" className="push-button push-button-danger push-button-compact" onClick={() => void deleteSchedule(schedule)}>DELETE</button>
                </div>
              </div>
            ))}
          </div>
          <h3>ROTATION SUMMARY</h3>
          <div className="rotation-summary-grid">
            <div className="rotation-summary-card"><strong>{repeatRuns.length}</strong><span>Repeats in recent runs</span></div>
            <div className="rotation-summary-card"><strong>{averageRepeatGap ?? "—"}</strong><span>Average repeat gap</span></div>
            <div className="rotation-summary-card"><strong>{latestRepeatedRun?.selected_entry_index !== null && latestRepeatedRun?.selected_entry_index !== undefined ? latestRepeatedRun.selected_entry_index + 1 : "—"}</strong><span>Latest repeated entry</span></div>
          </div>
          <div className="delivery-log-heading">
            <div><h3>DELIVERY LOG PREVIEW</h3><p>Latest {runs.length} of up to 50 recorded deliveries.</p></div>
            <button type="button" className="push-button push-button-dark push-button-compact" onClick={() => setShowAllRuns((current) => !current)} aria-expanded={showAllRuns}>
              {showAllRuns ? "SHOW RECENT 8" : "VIEW ALL LOGS"}
            </button>
          </div>
          <div className="delivery-log-controls">
            <label htmlFor="delivery-status-filter">FILTER BY STATUS</label>
            <select id="delivery-status-filter" value={runStatusFilter} onChange={(event) => setRunStatusFilter(event.target.value)}>
              <option value="all">All statuses</option>
              <option value="sent">Sent</option>
              <option value="partial">Partial</option>
              <option value="failed">Failed</option>
              <option value="no_recipients">No recipients</option>
              <option value="processing">Processing</option>
            </select>
            <span>{filteredRuns.length} matching run{filteredRuns.length === 1 ? "" : "s"}</span>
          </div>
          <div className="compact-list recent-runs-list delivery-log-list" aria-live="polite">
            {visibleRuns.map((run) => {
              const repeated = run.is_repeat === 1;
              const statusClass = run.status === "sent" ? "run-success" : run.status === "partial" ? "run-partial" : run.status === "failed" ? "run-failed" : run.status === "no_recipients" ? "run-no-recipients" : "run-processing";
              const cycle = run.selected_entry_cycle ? `Cycle ${run.selected_entry_cycle}` : null;
              const position = run.selected_entry_position && run.total_content_entries
                ? `Entry ${run.selected_entry_position}/${run.total_content_entries}`
                : null;
              const repeatText = repeated
                ? `REPEAT${run.repeat_gap_occurrences ? ` · gap ${run.repeat_gap_occurrences}` : ""}`
                : position
                  ? "NO REPEAT THIS CYCLE"
                  : "NO ROTATION DATA";
              return (
                <div className={`compact-item recent-run ${statusClass}`} key={run.id}>
                  <div className="recent-run-main">
                    <strong>{run.status.toUpperCase()} · {run.occurrence_key}</strong>
                    <span>{scheduleLabel(run)}</span>
                    <span>{run.total_sent}/{run.total_attempted} sent</span>
                    <span>Stale tokens pruned: {run.stale_pruned}</span>
                    <span>Started: {run.started_at || "Unknown"}</span>
                    <span>Completed: {run.completed_at || (run.status === "processing" ? "In progress" : "Unknown")}</span>
                    {(cycle || position) && <span className="run-rotation-detail">{[cycle, position].filter(Boolean).join(" · ")}</span>}
                    {run.selection_order !== null && run.selection_order !== undefined && <span>Selection order: {run.selection_order}</span>}
                  </div>
                  <div className="run-telemetry">
                    <span className={repeated ? "repeat-flag repeat-flag-active" : "repeat-flag"}>{repeatText}</span>
                    {run.error && <span className="run-error">{run.error}</span>}
                  </div>
                  <details className="run-entry-details">
                    <summary>PREVIEW SENT ENTRY</summary>
                    {run.selected_title || run.selected_body ? (
                      <div className="run-entry-preview">
                        <div><strong>Title sent</strong><p>{run.selected_title || "—"}</p></div>
                        <div><strong>Message sent</strong><p>{run.selected_body || "—"}</p></div>
                        <div className="run-entry-meta">
                          <span>File: {run.content_file_id || "Fallback message"}</span>
                          {run.selected_entry_index !== null && run.selected_entry_index !== undefined && <span>Entry: {run.selected_entry_index + 1}</span>}
                          {run.selected_entry_cycle !== null && run.selected_entry_cycle !== undefined && <span>Cycle: {run.selected_entry_cycle}</span>}
                          {position && <span>{position}</span>}
                          {run.is_repeat !== null && run.is_repeat !== undefined && <span>{repeated ? `Repeat · gap ${run.repeat_gap_occurrences ?? "unknown"}` : "First use in cycle"}</span>}
                        </div>
                      </div>
                    ) : (
                      <p className="run-entry-empty">No content snapshot is available for this run. Older records or failures before content selection may not include one.</p>
                    )}
                  </details>
                </div>
              );
            })}
            {visibleRuns.length === 0 && <p className="run-entry-empty">{runs.length ? "No delivery runs match this status." : "No notification deliveries have been recorded yet."}</p>}
          </div>
        </form>
      </div>
    </section>
  );
}
