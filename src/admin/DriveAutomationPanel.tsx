import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  getDriveAutomationOverview,
  retryDriveErrorsApi,
  runDriveAutomationPulseApi,
  runDriveDedupAuditApi,
  saveDriveAutomationConfig,
  testDriveFolderConnectionApi,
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

export default function DriveAutomationPanel({
  adminToken,
  backendMode,
  onNotice,
  onBackendChanged,
}: DriveAutomationPanelProps) {
  const [expanded, setExpanded] = useState(true);
  const [showAuditTool, setShowAuditTool] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [overview, setOverview] = useState<DriveConfigOverviewResponse | null>(null);
  const [folderInput, setFolderInput] = useState("");
  const [extraFoldersInput, setExtraFoldersInput] = useState("");
  const [scanSubfolders, setScanSubfolders] = useState(true);

  // Advanced settings (collapsed by default)
  const [duplicateAction, setDuplicateAction] = useState<"move_to_skipped" | "leave_in_folder">("move_to_skipped");
  const [uploadedFolderName, setUploadedFolderName] = useState("_Uploaded_Memes");
  const [skippedFolderName, setSkippedFolderName] = useState("_Duplicates_Skipped");
  const [enabled, setEnabled] = useState(true);
  const [cadenceMinutes, setCadenceMinutes] = useState(15);
  const [aiAutoReview, setAiAutoReview] = useState(true);
  const [aiFallbackEnabled, setAiFallbackEnabled] = useState(true);
  const [saJsonInput, setSaJsonInput] = useState("");

  // Action states
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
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

  const loadOverview = useCallback(async () => {
    if (!backendMode || !adminToken) return;
    try {
      const data = await getDriveAutomationOverview(adminToken);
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
    } catch {
      // Admin token may not be verified yet
    }
  }, [adminToken, backendMode]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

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
      setStatusBanner({ tone: "success", text: "Saved Google Drive folder & automation settings." });
      onNotice("Google Drive automation settings saved.");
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
          text: `Connected across ${count} folder(s). Found ${res.pending_images} image(s) waiting for review or upload.`,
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
          max_ai: 2,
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

        if (!res.success && (res.status === "auth_error" || res.status === "drive_error")) {
          setStatusBanner({ tone: "error", text: `Stopped: ${res.message}` });
          break;
        }
        if (res.status === "unconfigured") {
          setStatusBanner({ tone: "warning", text: res.message });
          break;
        }
        if (!res.has_more || res.status === "busy") {
          setStatusBanner({
            tone: "success",
            text: `Done: ${totals.ingested} new meme(s) saved (${totals.relocated} moved), ${totals.duplicates} duplicate(s) skipped, ${totals.aiPromoted} sent to Archive for human judges.`,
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
              text: `Safely moved ${totalMoved} confirmed duplicate file(s) to "${auditTargetFolder.trim() || "already_uploaded"}". Uncertain & new files were untouched.`,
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
          onNotice(`Checked ${res.checked ?? res.results?.length ?? 0} uncertain file(s); promoted ${res.newly_confirmed ?? 0} byte match(es). Refreshing preview...`);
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
      onNotice(`Copied Google robot email (${email})`);
    } catch {
      onNotice(`Google robot email: ${email}`);
    }
  };

  const handleRetryErrors = async () => {
    try {
      const res = await retryDriveErrorsApi(adminToken);
      onNotice(`Reset ${res.reset_count} Drive error item(s) for retry.`);
      await loadOverview();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "Failed to reset errors");
    }
  };

  const cfg = overview?.config;
  const ledger = overview?.ledger_stats;

  return (
    <section
      className="brutalist-border brutalist-shadow-black"
      style={{
        background: "#16161a",
        padding: "16px 18px",
        marginBottom: "16px",
        borderColor: cfg?.folder_id ? "#00f0ff" : "#f4c300",
      }}
    >
      {/* Top Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "11px", fontFamily: "monospace", color: "#00f0ff", letterSpacing: "0.8px" }}>
            GOOGLE DRIVE → DRAFTS → AI REVIEW → ARCHIVE (READY FOR HUMAN JUDGES)
          </div>
          <h3 style={{ margin: "2px 0 0 0", fontFamily: "Anton", fontSize: "20px", color: "#fff", letterSpacing: "0.6px" }}>
            GOOGLE DRIVE AUTO-INGESTION
          </h3>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <span
            style={{
              fontSize: "11px",
              fontFamily: "monospace",
              padding: "4px 8px",
              border: `1px solid ${cfg?.service_account_configured ? "#34C759" : "#FF3B30"}`,
              color: cfg?.service_account_configured ? "#34C759" : "#FF3B30",
              background: "#111",
            }}
          >
            {cfg?.service_account_configured ? "✓ CREDENTIAL READY" : "✕ CREDENTIAL MISSING"}
          </span>

          <span
            style={{
              fontSize: "11px",
              fontFamily: "monospace",
              padding: "4px 8px",
              border: "1px solid #f4c300",
              color: "#f4c300",
              background: "#111",
            }}
          >
            DRAFTS WAITING AI: {overview?.pending_drafts_for_ai ?? 0}
          </span>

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
          {!backendMode && (
            <div style={{ padding: "10px", background: "#2a160c", border: "1px solid #ff9500", color: "#ffd599", fontSize: "12px" }}>
              Enter your Admin Token at the top of this page to use Google Drive controls.
            </div>
          )}

          {/* Step 1: Folders & Connection */}
          <div style={{ background: "#111115", border: "1px solid #2b2b33", padding: "12px 14px", display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ fontSize: "12px", fontWeight: 700, color: "#fff", letterSpacing: "0.4px" }}>
              Step 1 · Choose Which Google Drive Folders to Watch
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "10px" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                <label style={{ fontSize: "11px", color: "#bbb", fontFamily: "monospace" }}>
                  MAIN DRIVE FOLDER (ID or Share Link)
                </label>
                <input
                  type="text"
                  value={folderInput}
                  onChange={(e) => setFolderInput(e.target.value)}
                  placeholder="Paste folder ID or https://drive.google.com/drive/folders/..."
                  style={{
                    background: "#09090c",
                    border: "1px solid #444",
                    color: "#fff",
                    padding: "8px 10px",
                    fontFamily: "monospace",
                    fontSize: "12px",
                  }}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                <label style={{ fontSize: "11px", color: "#bbb", fontFamily: "monospace" }}>
                  EXTRA SUBFOLDERS (Optional · One ID or Link per line)
                </label>
                <textarea
                  rows={2}
                  value={extraFoldersInput}
                  onChange={(e) => setExtraFoldersInput(e.target.value)}
                  placeholder="Optional: paste any specific subfolder IDs/links to also scan"
                  style={{
                    background: "#09090c",
                    border: "1px solid #444",
                    color: "#fff",
                    padding: "6px 10px",
                    fontFamily: "monospace",
                    fontSize: "11px",
                    resize: "vertical",
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", fontSize: "11px", color: "#aaa" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: "#ddd", cursor: "pointer" }}>
                  <input type="checkbox" checked={scanSubfolders} onChange={(e) => setScanSubfolders(e.target.checked)} />
                  Also scan subfolders inside main folder (automatically ignores uploaded/skipped folders)
                </label>
                {cfg?.service_account_email && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                    <span>Share folder(s) as <strong>Editor</strong> with:</span>
                    <button
                      type="button"
                      onClick={handleCopyEmail}
                      style={{
                        background: "#1c1c22",
                        border: "1px solid #00f0ff55",
                        color: "#00f0ff",
                        padding: "2px 8px",
                        fontSize: "10px",
                        fontFamily: "monospace",
                        cursor: "pointer",
                      }}
                    >
                      📋 {cfg.service_account_email}
                    </button>
                  </span>
                )}
              </div>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={!backendMode || saving}
                  style={{
                    background: "#f4c300",
                    color: "#111",
                    border: "none",
                    padding: "7px 14px",
                    fontFamily: "Anton",
                    fontSize: "13px",
                    cursor: "pointer",
                  }}
                >
                  {saving ? "SAVING..." : "💾 SAVE FOLDERS"}
                </button>
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={!backendMode || testing}
                  style={{
                    background: "#1d1d24",
                    color: "#00f0ff",
                    border: "1px solid #00f0ff",
                    padding: "6px 14px",
                    fontFamily: "Anton",
                    fontSize: "13px",
                    cursor: "pointer",
                  }}
                >
                  {testing ? "CHECKING..." : "🔌 CHECK FOLDER ACCESS"}
                </button>
              </div>
            </div>
          </div>

          {/* Step 2: Primary Everyday Actions */}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              onClick={() => handleRunAutonomousLoop("full")}
              disabled={!backendMode || Boolean(runningMode)}
              style={{
                background: "#34C759",
                color: "#111",
                border: "none",
                padding: "9px 18px",
                fontFamily: "Anton",
                fontSize: "14px",
                cursor: runningMode ? "wait" : "pointer",
              }}
            >
              {runningMode === "full" ? "⏳ SCANNING & PROCESSING..." : "🚀 SCAN & IMPORT NEW MEMES"}
            </button>

            <button
              type="button"
              onClick={() => handleRunAutonomousLoop("ai_only")}
              disabled={!backendMode || Boolean(runningMode)}
              style={{
                background: "#9b30ff",
                color: "#fff",
                border: "1px solid #f4c300",
                padding: "8px 14px",
                fontFamily: "Anton",
                fontSize: "13px",
                cursor: runningMode ? "wait" : "pointer",
              }}
            >
              {runningMode === "ai_only" ? "🧠 AI REVIEWING..." : "🧠 RUN AI REVIEW ON DRAFTS"}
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
              {showAuditTool ? "✕ CLOSE DUPLICATE CHECKER" : "🛡️ DUPLICATE SAFETY CHECK & CLEANUP"}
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
              {showAdvanced ? "Hide Advanced ▲" : "⚙️ Advanced Options"}
            </button>
          </div>

          {/* Clear Status / Error Callout with Direct Google API Enable Button */}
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
                    Open Google Cloud & Enable Drive API ↗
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

          {/* Optional Duplicate Safety Checker & Uploaded Reference Verification */}
          {showAuditTool && (
            <div style={{ background: "#0e0e12", border: "1px solid #f4c30088", padding: "12px 14px", display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                <strong style={{ fontSize: "13px", color: "#f4c300" }}>
                  Duplicate Safety Checker (Safe Preview First · Never Deletes or Edits Live Memes)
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
                placeholder="Optional: paste filenames from your .txt list (one filename per line) to verify which ones are already in Meme Capsule vs missing..."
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
                  disabled={auditBusy}
                  onClick={() => handleRunDedupAction("dry_run")}
                  style={{
                    background: "#00f0ff",
                    color: "#111",
                    border: "none",
                    padding: "7px 14px",
                    fontFamily: "Anton",
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  {auditBusy ? "CHECKING..." : "👁 PREVIEW DUPLICATES IN DRIVE (SAFE DRY RUN)"}
                </button>

                <button
                  type="button"
                  disabled={auditBusy || !referenceText.trim()}
                  onClick={() => handleRunDedupAction("offline_reference_check")}
                  style={{
                    background: "#222",
                    color: "#f4c300",
                    border: "1px solid #f4c300",
                    padding: "6px 12px",
                    fontFamily: "Anton",
                    fontSize: "12px",
                    cursor: referenceText.trim() ? "pointer" : "not-allowed",
                  }}
                >
                  📋 CHECK .TXT AGAINST DATABASE (NO DRIVE NEEDED)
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

              {/* Offline Reference Check Results */}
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
                      Uncertain filename examples (kept untouched until byte check):{" "}
                      {auditResult.uncertain_samples?.slice(0, 4).map((s) => s.file_name).join(", ")}
                    </div>
                  )}
                </div>
              )}

              {/* Live Drive Dry-Run / Move Results */}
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
                    {(auditResult.moved_count || 0) > 0 && (
                      <span style={{ padding: "4px 8px", background: "#132c1b", border: "1px solid #22c55e", color: "#fff" }}>
                        Moved Now: <strong>{auditResult.moved_count}</strong>
                      </span>
                    )}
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

          {/* Collapsible Advanced Technical Settings */}
          {showAdvanced && (
            <div style={{ background: "#0f0f13", border: "1px solid #333", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ fontSize: "11px", color: "#f4c300", fontFamily: "monospace" }}>
                ADVANCED AUTOMATION SETTINGS (Usually left at defaults)
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "10px", fontSize: "11px" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <label style={{ color: "#aaa" }}>When duplicates are found during import</label>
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
                  <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                  Background Cron Active
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                  <input type="checkbox" checked={aiAutoReview} onChange={(e) => setAiAutoReview(e.target.checked)} />
                  Auto AI Review After Upload
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                  <input type="checkbox" checked={aiFallbackEnabled} onChange={(e) => setAiFallbackEnabled(e.target.checked)} />
                  Auto AI Model Fallback
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                  Cadence
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    value={cadenceMinutes}
                    onChange={(e) => setCadenceMinutes(Math.max(5, Number(e.target.value) || 15))}
                    style={{ width: "54px", background: "#09090c", border: "1px solid #444", color: "#f4c300", padding: "2px 4px" }}
                  />
                  min
                </label>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <label style={{ fontSize: "11px", color: "#aaa", fontFamily: "monospace" }}>
                  Optional Custom Google Service Account JSON (leave blank to keep default project key)
                </label>
                <textarea
                  rows={3}
                  value={saJsonInput}
                  onChange={(e) => setSaJsonInput(e.target.value)}
                  placeholder='{"type":"service_account","client_email":"...","private_key":"-----BEGIN PRIVATE KEY-----..."}'
                  style={{ background: "#08080a", color: "#00f0ff", border: "1px solid #444", padding: "6px", fontFamily: "monospace", fontSize: "11px" }}
                />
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
