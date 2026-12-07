import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  getDriveAutomationOverview,
  retryDriveErrorsApi,
  runDriveAutomationPulseApi,
  saveDriveAutomationConfig,
  testDriveFolderConnectionApi,
  type DriveConfigOverviewResponse,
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
  const [overview, setOverview] = useState<DriveConfigOverviewResponse | null>(null);
  const [folderInput, setFolderInput] = useState("");
  const [duplicateAction, setDuplicateAction] = useState<"move_to_skipped" | "leave_in_folder">("move_to_skipped");
  const [enabled, setEnabled] = useState(true);
  const [cadenceMinutes, setCadenceMinutes] = useState(15);
  const [aiAutoReview, setAiAutoReview] = useState(true);
  const [aiFallbackEnabled, setAiFallbackEnabled] = useState(true);
  const [showSaBox, setShowSaBox] = useState(false);
  const [saJsonInput, setSaJsonInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [runningMode, setRunningMode] = useState<"full" | "ai_only" | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [liveLogs, setLiveLogs] = useState<DrivePulseResponse["logs"]>([]);
  const [runTotals, setRunTotals] = useState<{
    pulses: number;
    ingested: number;
    relocated: number;
    duplicates: number;
    aiPromoted: number;
    errors: number;
  } | null>(null);

  const stopRequestedRef = useRef(false);

  const loadOverview = useCallback(async () => {
    if (!backendMode || !adminToken) return;
    try {
      const data = await getDriveAutomationOverview(adminToken);
      setOverview(data);
      setFolderInput((prev) => prev || data.config.folder_id || "");
      setDuplicateAction(data.config.duplicate_action);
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
    setTestResult(null);
    try {
      const res = await saveDriveAutomationConfig(adminToken, {
        folder_id: folderInput.trim(),
        duplicate_action: duplicateAction,
        enabled,
        cadence_minutes: cadenceMinutes,
        ai_auto_review: aiAutoReview,
        ai_fallback_enabled: aiFallbackEnabled,
        ...(saJsonInput.trim() ? { service_account_json: saJsonInput.trim() } : {}),
      });
      setFolderInput(res.config.folder_id || "");
      setSaJsonInput("");
      setShowSaBox(false);
      await loadOverview();
      onNotice("Google Drive automation settings saved.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save settings";
      setTestResult(`Save error: ${msg}`);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testDriveFolderConnectionApi(adminToken, {
        folder_id: folderInput.trim() || undefined,
        service_account_json: saJsonInput.trim() || undefined,
      });
      if (res.ok) {
        setTestResult(
          `✅ Connected to "${res.folder_name || res.folder_id}" · ${res.pending_images} image(s) waiting at top level · _Uploaded_Memes ${res.uploaded_subfolder_exists ? "ready" : "will be auto-created"}.`
        );
      } else {
        setTestResult(`⚠️ ${res.error || "Connection check failed."}`);
      }
    } catch (err) {
      setTestResult(`⚠️ ${err instanceof Error ? err.message : "Connection check failed."}`);
    } finally {
      setTesting(false);
    }
  };

  const handleRunAutonomousLoop = async (mode: "full" | "ai_only") => {
    if (runningMode) return;
    stopRequestedRef.current = false;
    setRunningMode(mode);
    setLiveLogs([]);
    setTestResult(null);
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
          setTestResult(`🛑 Stopped: ${res.message}`);
          break;
        }
        if (res.status === "unconfigured") {
          setTestResult(`⚠️ ${res.message}`);
          break;
        }
        if (!res.has_more || res.status === "busy") {
          setTestResult(`✅ Complete: ${totals.ingested} uploaded (${totals.relocated} moved), ${totals.duplicates} duplicate(s) skipped, ${totals.aiPromoted} promoted to Archive.`);
          break;
        }
      }

      await loadOverview();
      await onBackendChanged();
    } catch (err) {
      setTestResult(`⚠️ Run interrupted: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRunningMode(null);
    }
  };

  const handleCopyEmail = async () => {
    const email = overview?.config.service_account_email;
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      onNotice(`Copied Service Account email (${email})`);
    } catch {
      onNotice(`Service Account email: ${email}`);
    }
  };

  const handleRetryErrors = async () => {
    try {
      const res = await retryDriveErrorsApi(adminToken);
      onNotice(`Reset ${res.reset_count} Drive error item(s) for retry on next scan.`);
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
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "11px", fontFamily: "monospace", color: "#00f0ff", letterSpacing: "0.8px" }}>
            AUTONOMOUS 6-BOT PIPELINE · GOOGLE DRIVE → R2 → DRAFT → AI JUDGE → ARCHIVE
          </div>
          <h3 style={{ margin: "2px 0 0 0", fontFamily: "Anton", fontSize: "20px", color: "#fff", letterSpacing: "0.6px" }}>
            GOOGLE DRIVE AUTO-INGESTION CONTROL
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
            {cfg?.service_account_configured ? "✓ DRIVE CREDENTIAL READY" : "✕ NO DRIVE CREDENTIAL"}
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
            DRAFTS WAITING FOR AI: {overview?.pending_drafts_for_ai ?? 0}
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
            {expanded ? "Collapse ▲" : "Configure / Scan ▼"}
          </button>
        </div>
      </div>

      {expanded && (
        <div style={{ marginTop: "14px", display: "flex", flexDirection: "column", gap: "14px" }}>
          {!backendMode && (
            <div style={{ padding: "10px", background: "#2a160c", border: "1px solid #ff9500", color: "#ffd599", fontSize: "12px" }}>
              Connect with your Admin API Token in the top bar to configure or trigger Google Drive automation.
            </div>
          )}

          {/* Setup Row */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "12px" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label style={{ fontSize: "11px", color: "#ccc", fontFamily: "monospace" }}>
                GOOGLE DRIVE FOLDER ID OR SHARE LINK
              </label>
              <input
                type="text"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder="Paste https://drive.google.com/drive/folders/... or ID"
                style={{
                  background: "#0d0d0f",
                  border: "1px solid #444",
                  color: "#fff",
                  padding: "8px 10px",
                  fontFamily: "monospace",
                  fontSize: "12px",
                }}
              />
              {cfg?.service_account_email && (
                <div style={{ fontSize: "11px", color: "#a1a1aa", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <span>Share Drive folder as <strong>Editor</strong> with:</span>
                  <button
                    type="button"
                    onClick={handleCopyEmail}
                    style={{
                      background: "#222",
                      border: "1px solid #00f0ff55",
                      color: "#00f0ff",
                      padding: "2px 6px",
                      fontSize: "10px",
                      fontFamily: "monospace",
                      cursor: "pointer",
                    }}
                    title="Click to copy Service Account email"
                  >
                    📋 {cfg.service_account_email}
                  </button>
                </div>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <label style={{ fontSize: "11px", color: "#ccc", fontFamily: "monospace" }}>
                DUPLICATES / INVALID FILES ACTION
              </label>
              <select
                value={duplicateAction}
                onChange={(e) => setDuplicateAction(e.target.value as "move_to_skipped" | "leave_in_folder")}
                style={{
                  background: "#0d0d0f",
                  border: "1px solid #444",
                  color: "#fff",
                  padding: "8px 10px",
                  fontSize: "12px",
                }}
              >
                <option value="move_to_skipped">Move to _Duplicates_Skipped (Recommended)</option>
                <option value="leave_in_folder">Leave in Main Drive Folder</option>
              </select>

              <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", fontSize: "11px", color: "#ddd", marginTop: "4px" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                  <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                  Cron Enabled
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                  <input type="checkbox" checked={aiAutoReview} onChange={(e) => setAiAutoReview(e.target.checked)} />
                  Auto AI → Archive
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                  <input type="checkbox" checked={aiFallbackEnabled} onChange={(e) => setAiFallbackEnabled(e.target.checked)} />
                  AI Model Failover
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                  Every
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    value={cadenceMinutes}
                    onChange={(e) => setCadenceMinutes(Math.max(5, Number(e.target.value) || 15))}
                    style={{ width: "54px", background: "#0d0d0f", border: "1px solid #444", color: "#f4c300", padding: "2px 4px", fontSize: "11px" }}
                  />
                  m
                </label>
              </div>
            </div>
          </div>

          {showSaBox && (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px", background: "#0f0f12", padding: "10px", border: "1px solid #333" }}>
              <label style={{ fontSize: "11px", color: "#f4c300", fontFamily: "monospace" }}>
                OPTIONAL CUSTOM GOOGLE DRIVE SERVICE ACCOUNT JSON (Encrypted AES-256 in D1)
              </label>
              <textarea
                rows={4}
                value={saJsonInput}
                onChange={(e) => setSaJsonInput(e.target.value)}
                placeholder='{"type":"service_account","client_email":"...","private_key":"-----BEGIN PRIVATE KEY-----..."}'
                style={{ background: "#09090b", color: "#00f0ff", border: "1px solid #444", padding: "8px", fontFamily: "monospace", fontSize: "11px" }}
              />
            </div>
          )}

          {/* Action Buttons */}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              onClick={handleSave}
              disabled={!backendMode || saving}
              style={{
                background: "#f4c300",
                color: "#111",
                border: "none",
                padding: "8px 14px",
                fontFamily: "Anton",
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              {saving ? "SAVING..." : "💾 SAVE SETTINGS"}
            </button>

            <button
              type="button"
              onClick={handleTest}
              disabled={!backendMode || testing}
              style={{
                background: "#222",
                color: "#00f0ff",
                border: "1px solid #00f0ff",
                padding: "7px 14px",
                fontFamily: "Anton",
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              {testing ? "TESTING..." : "🔌 TEST DRIVE FOLDER"}
            </button>

            <button
              type="button"
              onClick={() => handleRunAutonomousLoop("full")}
              disabled={!backendMode || Boolean(runningMode)}
              style={{
                background: "#34C759",
                color: "#111",
                border: "none",
                padding: "8px 16px",
                fontFamily: "Anton",
                fontSize: "13px",
                cursor: runningMode ? "wait" : "pointer",
              }}
            >
              {runningMode === "full" ? "⏳ PROCESSING BOTS 1→6..." : "🚀 SCAN & PROCESS DRIVE NOW"}
            </button>

            <button
              type="button"
              onClick={() => handleRunAutonomousLoop("ai_only")}
              disabled={!backendMode || Boolean(runningMode)}
              style={{
                background: "#9b30ff",
                color: "#fff",
                border: "1px solid #f4c300",
                padding: "7px 14px",
                fontFamily: "Anton",
                fontSize: "13px",
                cursor: runningMode ? "wait" : "pointer",
              }}
            >
              {runningMode === "ai_only" ? "🧠 AI REVIEW RUNNING..." : "🧠 AUTO AI REVIEW DRAFTS"}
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
                  padding: "7px 12px",
                  fontFamily: "Anton",
                  fontSize: "12px",
                  cursor: "pointer",
                }}
              >
                ⏹ STOP
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowSaBox((v) => !v)}
              style={{
                background: "transparent",
                border: "1px solid #444",
                color: "#aaa",
                padding: "6px 10px",
                fontSize: "11px",
                cursor: "pointer",
                marginLeft: "auto",
              }}
            >
              {showSaBox ? "Hide Service Key Box" : "🔑 Custom Service Account JSON"}
            </button>
          </div>

          {testResult && (
            <div style={{ padding: "9px 12px", background: "#111", border: "1px solid #444", color: "#eee", fontSize: "12px", fontFamily: "monospace" }}>
              {testResult}
            </div>
          )}

          {/* Ledger Metrics Strip */}
          {ledger && (
            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", fontSize: "11px", fontFamily: "monospace", color: "#ccc" }}>
              <span style={{ padding: "4px 8px", background: "#111", border: "1px solid #333" }}>
                📂 Moved to {cfg?.uploaded_folder_name || "_Uploaded_Memes"}: <strong style={{ color: "#34C759" }}>{ledger.relocated}</strong>
              </span>
              <span style={{ padding: "4px 8px", background: "#111", border: "1px solid #333" }}>
                🛡️ Duplicates Skipped: <strong style={{ color: "#f4c300" }}>{ledger.duplicate}</strong>
              </span>
              <span style={{ padding: "4px 8px", background: "#111", border: "1px solid #333" }}>
                🚫 Invalid/Rejected: <strong style={{ color: "#ff9500" }}>{ledger.rejected}</strong>
              </span>
              <span style={{ padding: "4px 8px", background: "#111", border: "1px solid #333" }}>
                ❗ Drive Errors: <strong style={{ color: ledger.error > 0 ? "#FF3B30" : "#888" }}>{ledger.error}</strong>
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
                  ↻ Retry Drive Errors
                </button>
              )}
              {runTotals && (
                <span style={{ padding: "4px 8px", background: "#102418", border: "1px solid #34C759", color: "#86efac" }}>
                  Live Run: Pulse #{runTotals.pulses} · +{runTotals.ingested} uploaded · +{runTotals.aiPromoted} Archive
                </span>
              )}
            </div>
          )}

          {/* Live Step Feed */}
          {liveLogs.length > 0 && (
            <div style={{ maxHeight: "170px", overflowY: "auto", background: "#09090b", border: "1px solid #333", padding: "8px 10px", fontFamily: "monospace", fontSize: "11px", display: "flex", flexDirection: "column", gap: "4px" }}>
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
