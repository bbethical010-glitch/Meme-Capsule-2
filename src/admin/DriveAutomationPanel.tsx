import { pollWhileVisible } from "../lib/visiblePolling";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  getBotStatusApi,
  getDriveAutomationOverview,
  postBotControlApi,
  retryDriveErrorsApi,
  runDriveAutomationPulseApi,
  runDriveDedupAuditApi,
  saveDriveAutomationConfig,
  testDriveFolderConnectionApi,
  type BotScheduleStatusItem,
  type BotStatusOverviewResponse,
  type DriveAuditResponse,
  type DriveConfigOverviewResponse,
  type DriveFolderScanReport,
  type DrivePulseResponse,
} from "../lib/adminApi";

interface DriveAutomationPanelProps {
  adminToken: string;
  backendMode: boolean;
  onNotice: (msg: string) => void;
  onBackendChanged: () => Promise<void> | void;
}

function formatCountdown(targetIso: string | null, adjustedNowMs: number): string {
  if (!targetIso) return "--:--";
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return "--:--";
  const diffSec = Math.floor((targetMs - adjustedNowMs) / 1000);
  if (diffSec <= 0) return "Due now (awaiting tick)";
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function formatRelativeAgo(iso: string | null, adjustedNowMs: number): string {
  if (!iso) return "Never run yet";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const sec = Math.max(0, Math.floor((adjustedNowMs - ms) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

export default function DriveAutomationPanel({
  adminToken,
  backendMode,
  onNotice,
  onBackendChanged,
}: DriveAutomationPanelProps) {
  const [expanded, setExpanded] = useState(true);
  const [showAuditTool, setShowAuditTool] = useState(false);
  const [showAppsScriptGuide, setShowAppsScriptGuide] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [overview, setOverview] = useState<DriveConfigOverviewResponse | null>(null);
  const [botOverview, setBotOverview] = useState<BotStatusOverviewResponse | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [folderInput, setFolderInput] = useState("");
  const [extraFoldersInput, setExtraFoldersInput] = useState("");
  const [scanSubfolders, setScanSubfolders] = useState(true);

  // Advanced / Legacy settings (collapsed by default)
  const [duplicateAction, setDuplicateAction] = useState<"move_to_skipped" | "leave_in_folder">("move_to_skipped");
  const [uploadedFolderName, setUploadedFolderName] = useState("_Uploaded_Memes");
  const [skippedFolderName, setSkippedFolderName] = useState("_Duplicates_Skipped");
  const [enabled, setEnabled] = useState(true);
  const [cadenceMinutes, setCadenceMinutes] = useState(15);
  const [aiAutoReview, setAiAutoReview] = useState(true);
  const [aiFallbackEnabled, setAiFallbackEnabled] = useState(true);
  const [saJsonInput, setSaJsonInput] = useState("");
  const [aiThresholdInput, setAiThresholdInput] = useState(100);

  // Action states
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [botBusyKey, setBotBusyKey] = useState<string | null>(null);
  const [runningMode, setRunningMode] = useState<"full" | "ai_only" | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: "success" | "warning" | "error";
    text: string;
    enableApiUrl?: string;
    folderReports?: DriveFolderScanReport[];
  } | null>(null);
  const [liveLogs, setLiveLogs] = useState<DrivePulseResponse["logs"]>([]);
  const [runTotals, setRunTotals] = useState<{
    pulses: number;
    ingested: number;
    relocated: number;
    duplicates: number;
    aiPromoted: number;
    errors: number;
  } | null>(null);

  // Duplicate Cleanup & Reference List state
  const [referenceText, setReferenceText] = useState("");
  const [auditTargetFolder, setAuditTargetFolder] = useState("already_uploaded");
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditResult, setAuditResult] = useState<DriveAuditResponse | null>(null);
  const [activePreviewTab, setActivePreviewTab] = useState<"confirmed" | "uncertain" | "new">("uncertain");

  const stopRequestedRef = useRef(false);

  const loadId = useRef(0);
  const loadOverview = useCallback(async (signal?: AbortSignal) => {
    if (!backendMode || !adminToken) return;
    const id = ++loadId.current;
    try {
      const data = await getDriveAutomationOverview(adminToken, signal);
      if (signal?.aborted || id !== loadId.current) return;
      // Older Pages builds do not include bot_status during a rolling release.
      const botData = data.bot_status ?? await getBotStatusApi(adminToken).catch(() => null);
      if (signal?.aborted || id !== loadId.current) return;
      setOverview(data);
      setFolderInput((prev) => prev || data.config.folder_id || "");
      setExtraFoldersInput((prev) => prev || (data.config.extra_folder_ids || []).join("\n"));
      setScanSubfolders(data.config.scan_subfolders ?? true);
      setDuplicateAction(data.config.duplicate_action);
      setUploadedFolderName(data.config.uploaded_folder_name || "_Uploaded_Memes");
      setSkippedFolderName(data.config.skipped_folder_name || "_Duplicates_Skipped");
      setEnabled(data.config.enabled);
      setCadenceMinutes(data.config.cadence_minutes);
      setAiAutoReview(data.config.ai_auto_review);
      setAiFallbackEnabled(data.config.ai_fallback_enabled);

      if (botData) {
        setBotOverview(botData);
        setAiThresholdInput(botData.ai_threshold ?? 100);
        const srvMs = Date.parse(botData.server_now_utc);
        if (Number.isFinite(srvMs)) {
          setClockOffsetMs(srvMs - Date.now());
        }
      }
    } catch {
      // Admin token may not be verified yet
    }
  }, [adminToken, backendMode]);

  useEffect(() => {
    if (!backendMode || !adminToken || !expanded) return;
    return pollWhileVisible(120_000, loadOverview);
  }, [adminToken, backendMode, expanded, loadOverview]);

  // 100% local 1-second timer tick (ZERO server polling per second!)
  useEffect(() => {
    if (!expanded) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expanded]);

  const handleToggleBotEnabled = async (bot: BotScheduleStatusItem) => {
    setBotBusyKey(bot.bot_key);
    try {
      const res = await postBotControlApi(adminToken, {
        action: "configure",
        bot_key: bot.bot_key,
        enabled: !bot.enabled,
        reset_next_run: !bot.enabled,
      });
      if (res.success) {
        onNotice(`${bot.display_name} ${!bot.enabled ? "resumed" : "paused"}.`);
        await loadOverview();
      } else {
        onNotice(res.error || "Failed to update bot status.");
      }
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Failed to toggle bot");
    } finally {
      setBotBusyKey(null);
    }
  };

  const handlePauseOrResumeAll = async (pauseAll: boolean) => {
    setBotBusyKey(pauseAll ? "pause_all" : "resume_all");
    try {
      const res = await postBotControlApi(adminToken, {
        action: pauseAll ? "pause_all" : "resume_all",
      });
      if (res.success) {
        setStatusBanner({
          tone: pauseAll ? "warning" : "success",
          text: pauseAll
            ? "All autonomous bots are now PAUSED (scheduled pings exit immediately using KV cache with 0 D1 reads)."
            : "All autonomous bots are now ARMED & running on their synced schedules.",
        });
        onNotice(pauseAll ? "Paused all bots." : "Resumed all bots.");
        await loadOverview();
      } else {
        onNotice(res.error || "Could not update master automation state.");
      }
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Failed to update automation state");
    } finally {
      setBotBusyKey(null);
    }
  };

  const handleSaveThreshold = async () => {
    setBotBusyKey("ai_curator");
    try {
      const res = await postBotControlApi(adminToken, {
        action: "configure",
        bot_key: "ai_curator",
        threshold_trigger: Math.max(0, Number(aiThresholdInput) || 100),
      });
      if (res.success) {
        onNotice(`Saved AI Curator threshold trigger (${aiThresholdInput} Drafts).`);
        await loadOverview();
      }
    } finally {
      setBotBusyKey(null);
    }
  };

  const handleSealRollingBatch = async (batchId: string) => {
    if (!window.confirm("Seal the current rolling batch early? New incoming memes will start filling Batch #Next.")) return;
    setBotBusyKey("seal_batch");
    try {
      const res = await postBotControlApi(adminToken, { action: "seal_batch", batch_id: batchId });
      if (res.success) {
        onNotice("Current rolling batch sealed cleanly.");
        await loadOverview();
      }
    } finally {
      setBotBusyKey(null);
    }
  };

  const handleDispatchGitHub = async () => {
    setBotBusyKey("dispatch_github");
    try {
      const res = await postBotControlApi(adminToken, { action: "dispatch_github", mode: "ai_only" });
      if (res.success) {
        setStatusBanner({ tone: "success", text: "GitHub Actions AI Curator workflow dispatched cleanly!" });
      } else {
        setStatusBanner({
          tone: "warning",
          text: res.error || "Run from your GitHub repo Actions tab or wait for the 30-minute timer.",
        });
      }
    } finally {
      setBotBusyKey(null);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusBanner(null);
    try {
      const res = await saveDriveAutomationConfig(adminToken, {
        folder_id: folderInput.trim(),
        extra_folder_ids: extraFoldersInput.trim(),
        scan_subfolders: scanSubfolders,
        duplicate_action: duplicateAction,
        uploaded_folder_name: uploadedFolderName.trim() || "_Uploaded_Memes",
        skipped_folder_name: skippedFolderName.trim() || "_Duplicates_Skipped",
        enabled,
        cadence_minutes: cadenceMinutes,
        ai_auto_review: aiAutoReview,
        ai_fallback_enabled: aiFallbackEnabled,
        ...(saJsonInput.trim() ? { service_account_json: saJsonInput.trim() } : {}),
      });
      setFolderInput(res.config.folder_id || "");
      setExtraFoldersInput((res.config.extra_folder_ids || []).join("\n"));
      setSaJsonInput("");
      await loadOverview();
      setStatusBanner({ tone: "success", text: "Saved settings." });
      onNotice("Automation settings saved.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save settings";
      setStatusBanner({ tone: "error", text: `Save error: ${msg}` });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setStatusBanner(null);
    try {
      const res = await testDriveFolderConnectionApi(adminToken, {
        folder_id: folderInput.trim() || undefined,
        extra_folder_ids: extraFoldersInput.trim() || undefined,
        service_account_json: saJsonInput.trim() || undefined,
      });
      if (res.ok) {
        const count = res.scanned_folders_count ?? res.folder_reports?.length ?? 1;
        setStatusBanner({
          tone: "success",
          text: `Connected across ${count} folder(s). Found ${res.pending_images} image(s) waiting.`,
          folderReports: res.folder_reports,
        });
      } else {
        setStatusBanner({
          tone: res.error_code === "drive_api_disabled" ? "warning" : "error",
          text: res.error || "Connection check failed.",
          enableApiUrl: res.enable_api_url,
          folderReports: res.folder_reports,
        });
      }
    } catch (err) {
      setStatusBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "Connection check failed.",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleRunAutonomousLoop = async (mode: "full" | "ai_only") => {
    if (runningMode) return;
    stopRequestedRef.current = false;
    setRunningMode(mode);
    setLiveLogs([]);
    setStatusBanner(null);
    const totals = { pulses: 0, ingested: 0, relocated: 0, duplicates: 0, aiPromoted: 0, errors: 0 };
    setRunTotals({ ...totals });

    try {
      for (let pulse = 0; pulse < 25; pulse++) {
        if (stopRequestedRef.current) break;

        const res = await runDriveAutomationPulseApi(adminToken, {
          mode,
          max_files: 4,
          max_ai: mode === "ai_only" ? 5 : 2,
        });

        totals.pulses += 1;
        totals.ingested += res.ingested_count || 0;
        totals.relocated += res.relocated_count || 0;
        totals.duplicates += res.skipped_duplicates || 0;
        totals.aiPromoted += res.ai_reviewed_succeeded || 0;
        totals.errors += (res.error_count || 0) + (res.ai_failed || 0);
        setRunTotals({ ...totals });

        if (res.logs?.length) {
          setLiveLogs((prev) => [...res.logs, ...prev].slice(0, 60));
        }

        if (res.status === "busy") {
          setStatusBanner({ tone: "warning", text: `⏳ ${res.message}` });
          break;
        }
        if (!res.success && (res.status === "auth_error" || res.status === "drive_error")) {
          setStatusBanner({ tone: "error", text: `Stopped: ${res.message}` });
          break;
        }
        if (res.status === "unconfigured") {
          setStatusBanner({ tone: "warning", text: res.message });
          break;
        }
        if (!res.has_more) {
          setStatusBanner({
            tone: "success",
            text:
              mode === "ai_only"
                ? `Done: ${totals.aiPromoted} meme(s) promoted to Archive for Human Judges.`
                : `Done: ${totals.ingested} saved (${totals.relocated} moved), ${totals.duplicates} dups skipped, ${totals.aiPromoted} sent to Archive.`,
          });
          break;
        }
      }

      await loadOverview();
      await onBackendChanged();
    } catch (err) {
      setStatusBanner({
        tone: "error",
        text: `Run interrupted: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setRunningMode(null);
    }
  };

  const handleLoadTxtFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setReferenceText(content);
      onNotice(`Loaded ${file.name} (${content.split(/\r?\n/).filter((l) => l.trim()).length} filenames).`);
    } catch {
      onNotice("Failed to read .txt file.");
    }
  };

  const handleRunDedupAction = async (
    action: "offline_reference_check" | "dry_run" | "move_confirmed" | "hash_check_uncertain"
  ) => {
    if (auditBusy) return;
    setAuditBusy(true);
    try {
      if (action === "move_confirmed") {
        let totalMoved = 0;
        let lastRes: DriveAuditResponse | null = null;
        for (let pass = 0; pass < 40; pass++) {
          const res = await runDriveDedupAuditApi(adminToken, {
            action: "move_confirmed",
            reference_filenames: referenceText,
            target_folder_name: auditTargetFolder.trim() || "already_uploaded",
            max_moves: 25,
          });
          lastRes = res;
          totalMoved += res.moved_count || 0;
          if (!res.ok || !res.has_more_moves) break;
        }
        if (lastRes) {
          setAuditResult({ ...lastRes, moved_count: totalMoved });
          if (lastRes.error_code === "drive_api_disabled" || !lastRes.ok) {
            setStatusBanner({
              tone: lastRes.error_code === "drive_api_disabled" ? "warning" : "error",
              text: lastRes.error || "Move failed.",
              enableApiUrl: lastRes.enable_api_url,
            });
          } else {
            setStatusBanner({
              tone: "success",
              text: `Safely moved ${totalMoved} confirmed duplicate file(s) to "${auditTargetFolder.trim() || "already_uploaded"}".`,
            });
          }
        }
        await loadOverview();
      } else if (action === "hash_check_uncertain") {
        const ids = auditResult?.uncertain_file_ids || [];
        if (ids.length === 0) {
          onNotice("No uncertain files to hash-check.");
          return;
        }
        const res = await runDriveDedupAuditApi(adminToken, {
          action: "hash_check_uncertain",
          drive_file_ids: ids,
          max_checks: 8,
        });
        if (!res.success) {
          setStatusBanner({ tone: "error", text: res.error || "Byte hash-check failed." });
        } else {
          onNotice(`Checked ${res.checked ?? res.results?.length ?? 0} file(s); promoted ${res.newly_confirmed ?? 0} match(es). Refreshing preview...`);
          const refresh = await runDriveDedupAuditApi(adminToken, {
            action: "dry_run",
            reference_filenames: referenceText,
          });
          setAuditResult(refresh);
        }
      } else {
        const res = await runDriveDedupAuditApi(adminToken, {
          action,
          reference_filenames: referenceText,
        });
        setAuditResult(res);
        if (action === "dry_run" && !res.ok) {
          setStatusBanner({
            tone: res.error_code === "drive_api_disabled" ? "warning" : "error",
            text: res.error || "Drive duplicate preview could not complete.",
            enableApiUrl: res.enable_api_url,
            folderReports: res.folder_reports,
          });
        }
      }
    } catch (err) {
      setStatusBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "Duplicate audit failed.",
      });
    } finally {
      setAuditBusy(false);
    }
  };

  const handleCopyEmail = async () => {
    const email = overview?.config.service_account_email;
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      onNotice(`Copied email (${email})`);
    } catch {
      onNotice(`Email: ${email}`);
    }
  };

  const handleRetryErrors = async () => {
    try {
      const res = await retryDriveErrorsApi(adminToken);
      onNotice(`Reset ${res.reset_count} error item(s) for retry.`);
      await loadOverview();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Failed to reset errors");
    }
  };

  const cfg = overview?.config;
  const ledger = overview?.ledger_stats;
  const adjustedNowMs = nowMs + clockOffsetMs;
  const rolling = botOverview?.rolling_batch;
  const draftsAwaiting = botOverview?.drafts_awaiting_ai ?? overview?.pending_drafts_for_ai ?? 0;
  const bots = botOverview?.bots || [];

  return (
    <section
      className="brutalist-border brutalist-shadow-black"
      style={{
        background: "#16161a",
        padding: "16px 18px",
        marginBottom: "16px",
        borderColor: "#00f0ff",
      }}
    >
      {/* Top Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "11px", fontFamily: "monospace", color: "#00f0ff", letterSpacing: "0.8px" }}>
            APPS SCRIPT BRIDGE + GITHUB ACTIONS · ROLLING 1,000-MEME BATCHES · HUMAN JUDGES TAKE OVER AT ARCHIVE
          </div>
          <h3 style={{ margin: "2px 0 0 0", fontFamily: "Anton", fontSize: "20px", color: "#fff", letterSpacing: "0.6px" }}>
            AUTONOMOUS INTAKE & AI CURATOR CONTROL
          </h3>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <span
            style={{
              fontSize: "11px",
              fontFamily: "monospace",
              padding: "4px 8px",
              border: `1px solid ${draftsAwaiting >= (botOverview?.ai_threshold ?? 100) ? "#34C759" : "#f4c300"}`,
              color: draftsAwaiting >= (botOverview?.ai_threshold ?? 100) ? "#34C759" : "#f4c300",
              background: "#111",
            }}
          >
            DRAFTS WAITING AI: {draftsAwaiting} / {botOverview?.ai_threshold ?? 100}
          </span>

          {backendMode && (
            <button
              type="button"
              className="brutalist-border-sm"
              disabled={botBusyKey === "pause_all" || botBusyKey === "resume_all"}
              onClick={() => handlePauseOrResumeAll(!botOverview?.paused)}
              style={{
                background: botOverview?.paused ? "#0f2e1a" : "#2e1f08",
                borderColor: botOverview?.paused ? "#34C759" : "#f4c300",
                color: botOverview?.paused ? "#86efac" : "#fde047",
                padding: "5px 10px",
                fontSize: "11px",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {botBusyKey === "pause_all"
                ? "Pausing..."
                : botBusyKey === "resume_all"
                ? "Resuming..."
                : botOverview?.paused
                ? "▶ Resume All Bots"
                : "⏸ Pause All Bots"}
            </button>
          )}

          <button
            type="button"
            className="brutalist-border-sm"
            onClick={() => loadOverview()}
            disabled={!backendMode}
            style={{
              background: "#1c1c22",
              color: "#00f0ff",
              padding: "5px 10px",
              fontSize: "11px",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            ↻ Sync Timers
          </button>

          <button
            type="button"
            className="brutalist-border-sm"
            onClick={() => setExpanded((e) => !e)}
            style={{
              background: "#262626",
              color: "#fff",
              padding: "5px 10px",
              fontSize: "11px",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {expanded ? "Hide ▲" : "Open ▼"}
          </button>
        </div>
      </div>

      {expanded && (
        <div style={{ marginTop: "14px", display: "flex", flexDirection: "column", gap: "14px" }}>
          {botOverview?.paused && (
            <div
              style={{
                padding: "11px 14px",
                background: "#2a1b07",
                border: "1px solid #f4c300",
                color: "#fde68a",
                fontSize: "12px",
                lineHeight: 1.5,
              }}
            >
              <strong>⏸ ALL AUTOMATIONS PAUSED IN ADMIN CONTROL:</strong> Automated Drive scans, threshold AI triggers, and scheduled GitHub Actions preflight checks stop immediately via Workers KV cache (<strong>0 D1 reads</strong>). Click <strong>▶ Resume All Bots</strong> (or <strong>▶ Resume</strong> on an individual bot) whenever you want to restart autonomy.
            </div>
          )}

          {!backendMode && (
            <div style={{ padding: "10px", background: "#2a160c", border: "1px solid #ff9500", color: "#ffd599", fontSize: "12px" }}>
              Enter your Admin Token in the top bar to view live bot countdowns and run pipeline controls.
            </div>
          )}

          {/* LIVE PER-BOT COUNTDOWNS & ROLLING 1,000-MEME BATCH PROGRESS */}
          {backendMode && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(265px, 1fr))", gap: "10px" }}>
              {bots.map((bot) => {
                const isRunning = bot.status === "running";
                const isPaused = !bot.enabled || bot.status === "paused";
                const isError = bot.status === "error";
                const borderCol = isRunning ? "#00f0ff" : isPaused ? "#71717a" : isError ? "#FF3B30" : "#34C759";
                const countdownStr = isRunning
                  ? "RUNNING NOW..."
                  : isPaused
                  ? "PAUSED"
                  : formatCountdown(bot.next_run_at, adjustedNowMs);

                return (
                  <div
                    key={bot.bot_key}
                    style={{
                      background: "#101014",
                      border: `1px solid ${borderCol}`,
                      padding: "11px 13px",
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                      <span style={{ fontSize: "12px", fontWeight: 700, color: "#fff" }}>
                        {bot.bot_key === "drive_collector" ? "📂" : "🧠"} {bot.display_name}
                      </span>
                      <span
                        style={{
                          fontSize: "10px",
                          fontFamily: "monospace",
                          padding: "2px 6px",
                          background: "#18181f",
                          border: `1px solid ${borderCol}`,
                          color: borderCol,
                          textTransform: "uppercase",
                        }}
                      >
                        {isRunning ? "ACTIVE LOCK" : isPaused ? "PAUSED" : isError ? "ATTN" : "ARMED"}
                      </span>
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px" }}>
                      <span style={{ fontSize: "11px", color: "#a1a1aa" }}>Next scheduled run:</span>
                      <span
                        style={{
                          fontFamily: "monospace",
                          fontSize: "16px",
                          fontWeight: 700,
                          color: isRunning ? "#00f0ff" : isPaused ? "#71717a" : "#f4c300",
                        }}
                      >
                        {countdownStr}
                      </span>
                    </div>

                    <div style={{ fontSize: "11px", fontFamily: "monospace", color: "#a1a1aa", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "6px" }}>
                      <span>
                        {bot.runner_platform === "github_actions"
                          ? `Every ${Math.round(bot.cadence_seconds / 60)}m (:00/:30 UTC ±3–5m)`
                          : `Every ${Math.round(bot.cadence_seconds / 60)}m (±1–2m)`}
                      </span>
                      {bot.threshold_trigger > 0 && (
                        <span style={{ color: "#c084fc" }}>or ≥{bot.threshold_trigger} Drafts</span>
                      )}
                      <span>Last: {formatRelativeAgo(bot.last_finished_at, adjustedNowMs)}</span>
                    </div>

                    {(bot.last_result || bot.last_error) && (
                      <div
                        style={{
                          fontSize: "11px",
                          color: bot.last_error ? "#fca5a5" : "#d4d4d8",
                          background: "#09090c",
                          padding: "4px 6px",
                          border: "1px solid #222",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                        title={bot.last_error || bot.last_result || ""}
                      >
                        {bot.last_error || bot.last_result}
                      </div>
                    )}

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginTop: "2px" }}>
                      <span style={{ fontSize: "10px", fontFamily: "monospace", color: "#71717a" }}>
                        Runs: {bot.run_count} · Via {bot.runner_platform}
                      </span>
                      <button
                        type="button"
                        disabled={botBusyKey === bot.bot_key}
                        onClick={() => handleToggleBotEnabled(bot)}
                        style={{
                          background: "#1c1c22",
                          border: "1px solid #444",
                          color: "#ddd",
                          padding: "2px 8px",
                          fontSize: "10px",
                          cursor: "pointer",
                        }}
                      >
                        {isPaused ? "▶ Resume" : "⏸ Pause"}
                      </button>
                    </div>
                  </div>
                );
              })}

              {/* Open Rolling Batch Card (up to 1,000 memes across hours/days) */}
              <div
                style={{
                  background: "#101014",
                  border: "1px solid #f4c30088",
                  padding: "11px 13px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "12px", fontWeight: 700, color: "#fff" }}>
                    📦 Active Rolling Batch (Max 1,000)
                  </span>
                  <span style={{ fontSize: "10px", fontFamily: "monospace", color: rolling?.sealed ? "#f4c300" : "#34C759" }}>
                    {rolling ? (rolling.sealed ? "SEALED" : "OPEN") : "WAITING"}
                  </span>
                </div>

                {rolling ? (
                  <>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px", fontFamily: "monospace" }}>
                      <strong style={{ color: "#00f0ff" }}>{rolling.label}</strong>
                      <strong style={{ color: "#fff" }}>
                        {rolling.total_items} / {rolling.max_items} slots
                      </strong>
                    </div>
                    <div style={{ height: "8px", background: "#09090c", border: "1px solid #333", overflow: "hidden" }}>
                      <div
                        style={{
                          width: `${Math.min(100, Math.round((rolling.total_items / Math.max(1, rolling.max_items)) * 100))}%`,
                          height: "100%",
                          background: rolling.sealed ? "#f4c300" : "#34C759",
                        }}
                      />
                    </div>
                    <div style={{ fontSize: "10px", fontFamily: "monospace", color: "#d4d4d8", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "4px" }}>
                      <span>Live in corpus: <strong>{rolling.uploaded_items ?? rolling.total_items}</strong></span>
                      {(rolling.curated_purged_items ?? 0) > 0 && (
                        <span style={{ color: "#fcd34d" }}>
                          {rolling.curated_purged_items} removed in curation
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: "11px", color: "#a1a1aa", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span>{rolling.remaining_slots} slot(s) free before Batch #Next</span>
                      {!rolling.sealed && rolling.total_items > 0 && (
                        <button
                          type="button"
                          disabled={botBusyKey === "seal_batch"}
                          onClick={() => handleSealRollingBatch(rolling.batch_id)}
                          style={{
                            background: "#262010",
                            border: "1px solid #f4c300",
                            color: "#f4c300",
                            padding: "2px 7px",
                            fontSize: "10px",
                            cursor: "pointer",
                          }}
                        >
                          Seal Early
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: "11px", color: "#a1a1aa", paddingTop: "6px" }}>
                    No Drive rolling batch created yet. The first uploaded meme creates Batch #1 and fills up to 1,000 items cleanly.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Everyday Control Strip */}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              onClick={() => handleRunAutonomousLoop("ai_only")}
              disabled={!backendMode || Boolean(runningMode)}
              style={{
                background: "#9b30ff",
                color: "#fff",
                border: "1px solid #f4c300",
                padding: "8px 16px",
                fontFamily: "Anton",
                fontSize: "13px",
                cursor: runningMode ? "wait" : "pointer",
              }}
            >
              {runningMode === "ai_only" ? "🧠 AI REVIEWING..." : "🧠 RUN AI REVIEW NOW"}
            </button>

            <button
              type="button"
              onClick={handleDispatchGitHub}
              disabled={!backendMode || botBusyKey === "dispatch_github"}
              style={{
                background: "#1c2838",
                color: "#67e8f9",
                border: "1px solid #00f0ff",
                padding: "8px 14px",
                fontFamily: "Anton",
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              {botBusyKey === "dispatch_github" ? "DISPATCHING..." : "⚡ TRIGGER GITHUB AI RUN"}
            </button>

            <button
              type="button"
              onClick={() => setShowAuditTool((v) => !v)}
              disabled={!backendMode}
              style={{
                background: showAuditTool ? "#2a2308" : "#1d1d24",
                color: "#f4c300",
                border: "1px solid #f4c300",
                padding: "8px 14px",
                fontFamily: "Anton",
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              {showAuditTool ? "✕ CLOSE DUPLICATE CHECKER" : "🛡️ DUPLICATE SAFETY CHECK"}
            </button>

            <button
              type="button"
              onClick={() => setShowAppsScriptGuide((v) => !v)}
              style={{
                background: showAppsScriptGuide ? "#102818" : "#1d1d24",
                color: "#34C759",
                border: "1px solid #34C759",
                padding: "8px 14px",
                fontFamily: "Anton",
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              {showAppsScriptGuide ? "✕ HIDE SETUP GUIDE" : "📋 APPS SCRIPT & GITHUB SETUP"}
            </button>

            {runningMode && (
              <button
                type="button"
                onClick={() => {
                  stopRequestedRef.current = true;
                }}
                style={{
                  background: "#FF3B30",
                  color: "#fff",
                  border: "none",
                  padding: "8px 14px",
                  fontFamily: "Anton",
                  fontSize: "13px",
                  cursor: "pointer",
                }}
              >
                ⏹ STOP
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              style={{
                background: "transparent",
                border: "1px solid #444",
                color: "#aaa",
                padding: "7px 11px",
                fontSize: "11px",
                cursor: "pointer",
                marginLeft: "auto",
              }}
            >
              {showAdvanced ? "Hide Advanced ▲" : "⚙️ Advanced & Legacy Folders"}
            </button>
          </div>

          {/* Status Banner */}
          {statusBanner && (
            <div
              style={{
                padding: "10px 12px",
                background:
                  statusBanner.tone === "success"
                    ? "#0d2415"
                    : statusBanner.tone === "warning"
                    ? "#291d06"
                    : "#2c0d0d",
                border: `1px solid ${
                  statusBanner.tone === "success"
                    ? "#34C759"
                    : statusBanner.tone === "warning"
                    ? "#f4c300"
                    : "#FF3B30"
                }`,
                color: "#f4f4f5",
                fontSize: "12px",
                display: "flex",
                flexDirection: "column",
                gap: "8px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <span>
                  {statusBanner.tone === "success" ? "✅ " : statusBanner.tone === "warning" ? "⚠️ " : "🛑 "}
                  {statusBanner.text}
                </span>
                {statusBanner.enableApiUrl && (
                  <a
                    href={statusBanner.enableApiUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      background: "#00f0ff",
                      color: "#111",
                      padding: "5px 12px",
                      fontWeight: 700,
                      fontSize: "11px",
                      textDecoration: "none",
                      borderRadius: "2px",
                    }}
                  >
                    Open Google Cloud Console ↗
                  </a>
                )}
              </div>
              {statusBanner.folderReports && statusBanner.folderReports.length > 0 && (
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {statusBanner.folderReports.map((fr) => (
                    <span
                      key={fr.folder_id}
                      style={{
                        fontSize: "11px",
                        fontFamily: "monospace",
                        padding: "3px 8px",
                        background: "#0a0a0d",
                        border: `1px solid ${fr.ok ? "#34C759" : "#FF3B30"}`,
                        color: fr.ok ? "#86efac" : "#fca5a5",
                      }}
                    >
                      {fr.ok ? "✓" : "✕"} {fr.folder_name || fr.folder_id.slice(0, 12)} ({fr.pending_images} img)
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Apps Script & GitHub Actions Quick Reference Card */}
          {showAppsScriptGuide && (
            <div style={{ background: "#0e1511", border: "1px solid #34C759", padding: "12px 14px", fontSize: "12px", color: "#e4e4e7", display: "flex", flexDirection: "column", gap: "8px" }}>
              <strong style={{ color: "#34C759", fontSize: "13px" }}>
                Zero-GCP Setup Checklist (Google Apps Script + GitHub Actions)
              </strong>
              <ol style={{ margin: 0, paddingLeft: "18px", display: "flex", flexDirection: "column", gap: "4px" }}>
                <li>
                  Open <strong>script.google.com</strong> logged into the Google account that owns your Drive folders, create a project, and paste <code>scripts/apps-script/meme-capsule-drive-sync.gs</code> from this repo.
                </li>
                <li>
                  Under <strong>Project Settings → Script Properties</strong>, set: <code>MC_BASE_URL</code>, <code>MC_BRIDGE_TOKEN</code>, and <code>DRIVE_FOLDER_IDS</code> (comma-separated folder IDs).
                </li>
                <li>
                  Run <code>dryRunDuplicateAudit</code> once to authorize Drive access cleanly (0 Google Cloud Console needed), then run <code>installEvery15MinTrigger</code>. Handles ~35 images/pulse, normalizes WebP-in-<code>.jpg</code> paths safely, and stops automatically with 0 D1 reads when paused above.
                </li>
                <li>
                  In GitHub Repo <strong>Settings → Secrets and variables → Actions</strong>, add secret <code>MC_ADMIN_TOKEN</code> so <code>.github/workflows/autonomous-curator.yml</code> sweeps Drafts every 30 min (<code>:00/:30 UTC</code>, or immediately when Drafts reach {botOverview?.ai_threshold ?? 100}) whenever Bot 2 is Armed.
                </li>
              </ol>
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", paddingTop: "4px" }}>
                <span>Threshold wake-up trigger at Drafts ≥</span>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={aiThresholdInput}
                  onChange={(e) => setAiThresholdInput(Number(e.target.value) || 0)}
                  style={{ width: "70px", background: "#09090c", border: "1px solid #555", color: "#f4c300", padding: "3px 6px", fontFamily: "monospace" }}
                />
                <button
                  type="button"
                  disabled={botBusyKey === "ai_curator"}
                  onClick={handleSaveThreshold}
                  style={{ background: "#34C759", color: "#111", border: "none", padding: "4px 10px", fontWeight: 700, cursor: "pointer", fontSize: "11px" }}
                >
                  Save Threshold
                </button>
              </div>
            </div>
          )}

          {/* Optional Duplicate Safety Checker & Uploaded Reference Verification */}
          {showAuditTool && (
            <div style={{ background: "#0e0e12", border: "1px solid #f4c30088", padding: "12px 14px", display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                <strong style={{ fontSize: "13px", color: "#f4c300" }}>
                  Duplicate Safety Checker (Safe Preview First · Never Deletes Live Memes)
                </strong>
                <label style={{ fontSize: "11px", background: "#1d1d24", border: "1px solid #555", padding: "4px 10px", cursor: "pointer", color: "#00f0ff" }}>
                  📄 Load .txt List
                  <input type="file" accept=".txt" onChange={handleLoadTxtFile} style={{ display: "none" }} />
                </label>
              </div>

              <textarea
                rows={4}
                value={referenceText}
                onChange={(e) => setReferenceText(e.target.value)}
                placeholder="Paste filenames from your .txt list (one filename per line) to verify which ones are already in Meme Capsule DB..."
                style={{
                  background: "#08080a",
                  border: "1px solid #333",
                  color: "#d4d4d8",
                  padding: "8px",
                  fontFamily: "monospace",
                  fontSize: "11px",
                }}
              />

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                <button
                  type="button"
                  disabled={auditBusy || !referenceText.trim()}
                  onClick={() => handleRunDedupAction("offline_reference_check")}
                  style={{
                    background: "#f4c300",
                    color: "#111",
                    border: "none",
                    padding: "7px 14px",
                    fontFamily: "Anton",
                    fontSize: "12px",
                    cursor: referenceText.trim() ? "pointer" : "not-allowed",
                  }}
                >
                  📋 CHECK .TXT AGAINST DATABASE (NO DRIVE API NEEDED)
                </button>

                <button
                  type="button"
                  disabled={auditBusy}
                  onClick={() => handleRunDedupAction("dry_run")}
                  style={{
                    background: "#1c1c24",
                    color: "#00f0ff",
                    border: "1px solid #00f0ff",
                    padding: "6px 12px",
                    fontFamily: "Anton",
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  {auditBusy ? "CHECKING..." : "👁 LEGACY DIRECT DRIVE DRY RUN"}
                </button>

                {auditResult?.uncertain_file_ids && auditResult.uncertain_file_ids.length > 0 && (
                  <button
                    type="button"
                    disabled={auditBusy}
                    onClick={() => handleRunDedupAction("hash_check_uncertain")}
                    style={{
                      background: "#1f1635",
                      color: "#d8b4fe",
                      border: "1px solid #9b30ff",
                      padding: "6px 12px",
                      fontSize: "11px",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    🔍 Check Bytes (SHA-256) of Next 8 Uncertain Files
                  </button>
                )}

                {auditResult && (auditResult.confirmed_duplicates_count || 0) > 0 && (
                  <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", marginLeft: "auto", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "11px", color: "#aaa" }}>Move folder:</span>
                    <input
                      type="text"
                      value={auditTargetFolder}
                      onChange={(e) => setAuditTargetFolder(e.target.value)}
                      style={{
                        width: "130px",
                        background: "#08080a",
                        border: "1px solid #555",
                        color: "#fff",
                        padding: "4px 6px",
                        fontSize: "11px",
                        fontFamily: "monospace",
                      }}
                    />
                    <button
                      type="button"
                      disabled={auditBusy}
                      onClick={() => handleRunDedupAction("move_confirmed")}
                      style={{
                        background: "#34C759",
                        color: "#111",
                        border: "none",
                        padding: "7px 12px",
                        fontFamily: "Anton",
                        fontSize: "12px",
                        cursor: "pointer",
                      }}
                    >
                      📂 MOVE {auditResult.confirmed_duplicates_count} CONFIRMED ONLY
                    </button>
                  </div>
                )}
              </div>

              {auditResult?.action === "offline_reference_check" && (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingTop: "6px", borderTop: "1px solid #222" }}>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", fontSize: "11px", fontFamily: "monospace" }}>
                    <span style={{ padding: "4px 8px", background: "#141418", border: "1px solid #444" }}>
                      Lines Checked: <strong>{auditResult.total_lines}</strong>
                    </span>
                    <span style={{ padding: "4px 8px", background: "#0d2415", border: "1px solid #34C759", color: "#86efac" }}>
                      Confirmed in DB: <strong>{auditResult.confirmed_in_db}</strong>
                    </span>
                    <span style={{ padding: "4px 8px", background: "#291d06", border: "1px solid #f4c300", color: "#fde047" }}>
                      Uncertain (Timestamp/Partial): <strong>{auditResult.uncertain_manual_review_count}</strong>
                    </span>
                    <span style={{ padding: "4px 8px", background: "#1e1b2e", border: "1px solid #818cf8", color: "#c7d2fe" }}>
                      Not Matched by Filename in DB: <strong>{auditResult.not_found_in_db}</strong>
                    </span>
                  </div>
                  {(auditResult.uncertain_samples?.length || 0) > 0 && (
                    <div style={{ fontSize: "11px", color: "#fcd34d" }}>
                      Uncertain examples (never auto-deleted):{" "}
                      {auditResult.uncertain_samples?.slice(0, 4).map((s) => s.file_name).join(", ")}
                    </div>
                  )}
                </div>
              )}

              {auditResult && auditResult.action !== "offline_reference_check" && auditResult.ok && (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingTop: "6px", borderTop: "1px solid #222" }}>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", fontSize: "11px", fontFamily: "monospace" }}>
                    <span style={{ padding: "4px 8px", background: "#141418", border: "1px solid #444" }}>
                      Detected in Drive: <strong>{auditResult.detected_in_drive}</strong>
                    </span>
                    <span style={{ padding: "4px 8px", background: "#0d2415", border: "1px solid #34C759", color: "#86efac" }}>
                      Confirmed Already Uploaded: <strong>{auditResult.confirmed_duplicates_count}</strong>
                    </span>
                    <span style={{ padding: "4px 8px", background: "#0a222b", border: "1px solid #00f0ff", color: "#67e8f9" }}>
                      Genuinely New: <strong>{auditResult.genuinely_new_count}</strong>
                    </span>
                    <span style={{ padding: "4px 8px", background: "#291d06", border: "1px solid #f4c300", color: "#fde047" }}>
                      Needs Manual Review: <strong>{auditResult.uncertain_manual_review_count}</strong>
                    </span>
                  </div>

                  <div style={{ display: "flex", gap: "6px" }}>
                    <button type="button" onClick={() => setActivePreviewTab("uncertain")} style={{ fontSize: "11px", padding: "3px 8px", background: activePreviewTab === "uncertain" ? "#f4c300" : "#1c1c22", color: activePreviewTab === "uncertain" ? "#111" : "#ddd", border: "none", cursor: "pointer" }}>
                      Needs Review ({auditResult.uncertain_manual_review_count})
                    </button>
                    <button type="button" onClick={() => setActivePreviewTab("confirmed")} style={{ fontSize: "11px", padding: "3px 8px", background: activePreviewTab === "confirmed" ? "#34C759" : "#1c1c22", color: activePreviewTab === "confirmed" ? "#111" : "#ddd", border: "none", cursor: "pointer" }}>
                      Confirmed Uploaded ({auditResult.confirmed_duplicates_count})
                    </button>
                    <button type="button" onClick={() => setActivePreviewTab("new")} style={{ fontSize: "11px", padding: "3px 8px", background: activePreviewTab === "new" ? "#00f0ff" : "#1c1c22", color: activePreviewTab === "new" ? "#111" : "#ddd", border: "none", cursor: "pointer" }}>
                      Genuinely New ({auditResult.genuinely_new_count})
                    </button>
                  </div>

                  <div style={{ maxHeight: "150px", overflowY: "auto", background: "#070709", border: "1px solid #222", padding: "6px 8px", fontFamily: "monospace", fontSize: "11px" }}>
                    {(activePreviewTab === "uncertain"
                      ? auditResult.uncertain_manual_review
                      : activePreviewTab === "confirmed"
                      ? auditResult.confirmed_duplicates
                      : auditResult.genuinely_new_samples
                    )?.map((item) => (
                      <div key={item.drive_file_id} style={{ padding: "2px 0", borderBottom: "1px solid #16161a", color: "#d4d4d8" }}>
                        <strong style={{ color: "#fff" }}>{item.file_name}</strong>{" "}
                        <span style={{ color: "#71717a" }}>({item.parent_folder_name || "folder"})</span>{" "}
                        — <span style={{ color: activePreviewTab === "uncertain" ? "#fde047" : activePreviewTab === "confirmed" ? "#86efac" : "#67e8f9" }}>{item.reason}</span>
                      </div>
                    )) || <div style={{ color: "#71717a" }}>No files in this category.</div>}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Collapsible Advanced & Legacy Direct-Drive / GCP Options */}
          {showAdvanced && (
            <div style={{ background: "#0f0f13", border: "1px solid #333", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ fontSize: "11px", color: "#f4c300", fontFamily: "monospace" }}>
                ADVANCED PIPELINE & OPTIONAL DIRECT GCP DRIVE SETTINGS (Apps Script Bridge requires zero GCP setup)
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "10px", fontSize: "11px" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <label style={{ color: "#aaa" }}>Saved Primary Drive Folder ID</label>
                  <input
                    type="text"
                    value={folderInput}
                    onChange={(e) => setFolderInput(e.target.value)}
                    style={{ background: "#09090c", border: "1px solid #444", color: "#fff", padding: "6px", fontFamily: "monospace" }}
                  />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <label style={{ color: "#aaa" }}>Saved Extra Subfolder IDs</label>
                  <textarea
                    rows={2}
                    value={extraFoldersInput}
                    onChange={(e) => setExtraFoldersInput(e.target.value)}
                    style={{ background: "#09090c", border: "1px solid #444", color: "#fff", padding: "6px", fontFamily: "monospace" }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "10px", fontSize: "11px" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <label style={{ color: "#aaa" }}>Duplicate Handling</label>
                  <select
                    value={duplicateAction}
                    onChange={(e) => setDuplicateAction(e.target.value as "move_to_skipped" | "leave_in_folder")}
                    style={{ background: "#09090c", border: "1px solid #444", color: "#fff", padding: "6px" }}
                  >
                    <option value="move_to_skipped">Move to Skipped Folder (Recommended)</option>
                    <option value="leave_in_folder">Leave in Source Folder</option>
                  </select>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <label style={{ color: "#aaa" }}>Uploaded Subfolder Name</label>
                  <input
                    type="text"
                    value={uploadedFolderName}
                    onChange={(e) => setUploadedFolderName(e.target.value)}
                    style={{ background: "#09090c", border: "1px solid #444", color: "#fff", padding: "6px", fontFamily: "monospace" }}
                  />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <label style={{ color: "#aaa" }}>Duplicates Subfolder Name</label>
                  <input
                    type="text"
                    value={skippedFolderName}
                    onChange={(e) => setSkippedFolderName(e.target.value)}
                    style={{ background: "#09090c", border: "1px solid #444", color: "#fff", padding: "6px", fontFamily: "monospace" }}
                  />
                </div>
              </div>

              <div style={{ display: "flex", gap: "14px", flexWrap: "wrap", fontSize: "11px", color: "#ddd" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                  <input type="checkbox" checked={scanSubfolders} onChange={(e) => setScanSubfolders(e.target.checked)} />
                  Scan child subfolders
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                  <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                  Direct Cron Enabled
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                  <input type="checkbox" checked={aiAutoReview} onChange={(e) => setAiAutoReview(e.target.checked)} />
                  Auto AI Review
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                  <input type="checkbox" checked={aiFallbackEnabled} onChange={(e) => setAiFallbackEnabled(e.target.checked)} />
                  AI Model Failover
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                  Legacy Cadence
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    value={cadenceMinutes}
                    onChange={(e) => setCadenceMinutes(Math.max(5, Number(e.target.value) || 15))}
                    style={{ width: "54px", background: "#09090c", border: "1px solid #444", color: "#f4c300", padding: "2px 4px" }}
                  />
                  m
                </label>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <label style={{ fontSize: "11px", color: "#aaa", fontFamily: "monospace" }}>
                  Optional Custom Google Cloud Service Account JSON (Only needed for Direct Cloudflare Drive access; not needed for Apps Script)
                </label>
                <textarea
                  rows={2}
                  value={saJsonInput}
                  onChange={(e) => setSaJsonInput(e.target.value)}
                  placeholder='{"type":"service_account","client_email":"...","private_key":"-----BEGIN PRIVATE KEY-----..."}'
                  style={{ background: "#08080a", color: "#00f0ff", border: "1px solid #444", padding: "6px", fontFamily: "monospace", fontSize: "11px" }}
                />
                {cfg?.service_account_email && (
                  <div style={{ fontSize: "10px", color: "#888", display: "flex", alignItems: "center", gap: "6px" }}>
                    <span>Legacy Service Account: {cfg.service_account_email}</span>
                    <button type="button" onClick={handleCopyEmail} style={{ background: "#1c1c22", border: "1px solid #444", color: "#aaa", padding: "1px 6px", fontSize: "10px", cursor: "pointer" }}>
                      Copy
                    </button>
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={!backendMode || saving}
                  style={{ background: "#f4c300", color: "#111", border: "none", padding: "6px 12px", fontFamily: "Anton", fontSize: "12px", cursor: "pointer" }}
                >
                  {saving ? "SAVING..." : "💾 SAVE ADVANCED SETTINGS"}
                </button>
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={!backendMode || testing}
                  style={{ background: "#1d1d24", color: "#00f0ff", border: "1px solid #00f0ff", padding: "5px 12px", fontFamily: "Anton", fontSize: "12px", cursor: "pointer" }}
                >
                  {testing ? "CHECKING..." : "🔌 TEST LEGACY GCP ACCESS"}
                </button>
                <button
                  type="button"
                  onClick={() => handleRunAutonomousLoop("full")}
                  disabled={!backendMode || Boolean(runningMode)}
                  style={{ background: "#193320", color: "#86efac", border: "1px solid #34C759", padding: "5px 12px", fontFamily: "Anton", fontSize: "12px", cursor: "pointer" }}
                >
                  🚀 RUN LEGACY GCP PULSE
                </button>
              </div>
            </div>
          )}

          {/* Compact Progress Summary Strip */}
          {ledger && (
            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", fontSize: "11px", fontFamily: "monospace", color: "#ccc" }}>
              <span style={{ padding: "4px 8px", background: "#111", border: "1px solid #333" }}>
                📂 Uploaded & Moved: <strong style={{ color: "#34C759" }}>{ledger.relocated}</strong>
              </span>
              <span style={{ padding: "4px 8px", background: "#111", border: "1px solid #333" }}>
                🛡️ Duplicates Skipped: <strong style={{ color: "#f4c300" }}>{ledger.duplicate}</strong>
              </span>
              <span style={{ padding: "4px 8px", background: "#111", border: "1px solid #333" }}>
                🚫 Rejected: <strong style={{ color: "#ff9500" }}>{ledger.rejected}</strong>
              </span>
              <span style={{ padding: "4px 8px", background: "#111", border: "1px solid #333" }}>
                ❗ Errors: <strong style={{ color: ledger.error > 0 ? "#FF3B30" : "#888" }}>{ledger.error}</strong>
              </span>
              {ledger.error > 0 && (
                <button
                  type="button"
                  onClick={handleRetryErrors}
                  style={{
                    background: "#380d0d",
                    border: "1px solid #FF3B30",
                    color: "#ff8888",
                    padding: "3px 8px",
                    fontSize: "11px",
                    cursor: "pointer",
                  }}
                >
                  ↻ Retry Errors
                </button>
              )}
              {runTotals && (
                <span style={{ padding: "4px 8px", background: "#102418", border: "1px solid #34C759", color: "#86efac" }}>
                  Run #{runTotals.pulses}: +{runTotals.ingested} saved · +{runTotals.aiPromoted} Archive
                </span>
              )}
            </div>
          )}

          {/* Live Step Feed (Only shown during / after a run) */}
          {liveLogs.length > 0 && (
            <div style={{ maxHeight: "160px", overflowY: "auto", background: "#09090b", border: "1px solid #333", padding: "8px 10px", fontFamily: "monospace", fontSize: "11px", display: "flex", flexDirection: "column", gap: "4px" }}>
              {liveLogs.map((l, idx) => (
                <div
                  key={`${l.timestamp}-${idx}`}
                  style={{
                    color: l.severity === "error" ? "#ff6b6b" : l.severity === "warning" ? "#f4c300" : "#a5f3fc",
                  }}
                >
                  <span style={{ color: "#71717a" }}>[{new Date(l.timestamp).toLocaleTimeString()}]</span>{" "}
                  <strong>[{l.bot}]</strong> {l.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
