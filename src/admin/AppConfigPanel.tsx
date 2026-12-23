import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  getAdminAppConfigApi,
  saveAdminAppConfigApi,
  syncPlayConsoleNowApi,
  type AdminAndroidAppConfig,
  type AdminPlaySyncSettings,
  type AdminPlaySyncState,
} from "../lib/adminApi";

interface AppConfigPanelProps {
  adminToken: string;
  onNotice?: (message: string) => void;
}

const DEFAULT_CONFIG: AdminAndroidAppConfig = {
  minVersionCode: 31,
  latestVersionCode: 31,
  latestVersionName: "3.9",
  forceUpdate: false,
  title: "UPDATE REQUIRED",
  message: "A required update is live on Google Play. Please update Meme Capsule to continue.",
  storeUrl: "https://play.google.com/store/apps/details?id=com.meme.capsule",
};

const DEFAULT_PLAY_SYNC: AdminPlaySyncSettings = {
  packageName: "com.meme.capsule",
  autoSyncEnabled: true,
  autoEnforceMinVersion: false,
  autoNotifyEnabled: true,
  bufferHours: 24,
  notifyTitle: "MEME CAPSULE UPDATE LIVE",
  notifyBody: "A fresh Meme Capsule update is live on Google Play. Tap to update!",
};

const EMPTY_PLAY_STATE: AdminPlaySyncState = {
  pendingVersionCode: null,
  pendingVersionName: null,
  pendingObservedAt: null,
  playTrackStatus: null,
  playUserFraction: null,
  lastSyncedAt: null,
  lastSyncError: null,
  lastNotifiedVersionCode: null,
  lastNotifiedAt: null,
};

function evaluatePreview(cfg: AdminAndroidAppConfig, installedCode: number): "none" | "optional" | "force" {
  if (installedCode < cfg.minVersionCode) return "force";
  if (cfg.forceUpdate && installedCode < cfg.latestVersionCode) return "force";
  if (installedCode < cfg.latestVersionCode) return "optional";
  return "none";
}

function formatShortTime(iso: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AppConfigPanel({ adminToken, onNotice }: AppConfigPanelProps) {
  const [form, setForm] = useState<AdminAndroidAppConfig>(DEFAULT_CONFIG);
  const [playSync, setPlaySync] = useState<AdminPlaySyncSettings>(DEFAULT_PLAY_SYNC);
  const [playState, setPlayState] = useState<AdminPlaySyncState>(EMPTY_PLAY_STATE);
  const [savedSnapshot, setSavedSnapshot] = useState<string>("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [source, setSource] = useState<"d1" | "default">("default");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncingPlay, setSyncingPlay] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<"modal" | "push">("modal");
  const [simulatedInstalledCode, setSimulatedInstalledCode] = useState<number>(31);

  const applyResponse = (res: {
    android: AdminAndroidAppConfig;
    playSync?: AdminPlaySyncSettings;
    playState?: AdminPlaySyncState;
    updated_at: string | null;
    source: "d1" | "default";
  }) => {
    setForm(res.android);
    const nextPlaySync = res.playSync ?? DEFAULT_PLAY_SYNC;
    setPlaySync(nextPlaySync);
    if (res.playState) setPlayState(res.playState);
    setUpdatedAt(res.updated_at);
    setSource(res.source);
    setSavedSnapshot(JSON.stringify({ android: res.android, playSync: nextPlaySync }));
  };

  const loadConfig = useCallback(async () => {
    if (!adminToken.trim()) {
      setErrorMessage("Enter and connect your Admin API Token above to manage the App Version Gate.");
      return;
    }
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await getAdminAppConfigApi(adminToken);
      applyResponse(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load app config.";
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    if (adminToken.trim()) {
      loadConfig();
    }
  }, [adminToken, loadConfig]);

  const isDirty = useMemo(() => {
    if (!savedSnapshot) return false;
    return JSON.stringify({ android: form, playSync }) !== savedSnapshot;
  }, [form, playSync, savedSnapshot]);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!adminToken.trim()) {
      setErrorMessage("Enter and connect your Admin API Token above before saving.");
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const saved = await saveAdminAppConfigApi(adminToken, form, playSync);
      applyResponse(saved);
      const okMsg = `Saved App Version Gate (minCode=${saved.android.minVersionCode}, latestCode=${saved.android.latestVersionCode}, buffer=${saved.playSync.bufferHours}h).`;
      setStatusMessage(okMsg);
      onNotice?.(okMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save app config.";
      setErrorMessage(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSyncPlay = async (dryRun = false) => {
    if (!adminToken.trim()) {
      setErrorMessage("Enter and connect your Admin API Token above before syncing Play Console.");
      return;
    }
    setSyncingPlay(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await syncPlayConsoleNowApi(adminToken, { force: true, dryRun });
      applyResponse(res.config);
      let summary = `${dryRun ? "[DRY RUN] " : ""}Play Console sync: ${res.action.replace(/_/g, " ").toUpperCase()}`;
      if (res.playRelease) {
        summary += ` · v${res.playRelease.versionName} (code ${res.playRelease.versionCode}, ${res.playRelease.status})`;
      }
      if (res.buffer) {
        summary += ` · Buffer ${res.buffer.elapsedHours}h / ${res.buffer.requiredHours}h`;
      }
      if (res.notification) {
        summary += ` · FCM ${res.notification.sent}/${res.notification.attempted}`;
      }
      setStatusMessage(summary);
      onNotice?.(summary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Play Console sync failed.";
      setErrorMessage(msg);
    } finally {
      setSyncingPlay(false);
    }
  };

  const liveOutcomeFor31 = evaluatePreview(form, 31);
  const simulatedOutcome = evaluatePreview(form, simulatedInstalledCode);

  const bufferProgress = useMemo(() => {
    if (!playState.pendingVersionCode || !playState.pendingObservedAt) return null;
    const observedMs = Date.parse(playState.pendingObservedAt);
    if (!Number.isFinite(observedMs)) return null;
    const requiredMs = Math.max(0, playSync.bufferHours) * 3_600_000;
    const elapsedMs = Math.max(0, Date.now() - observedMs);
    const pct = requiredMs === 0 ? 100 : Math.min(100, Math.round((elapsedMs / requiredMs) * 100));
    return {
      elapsedHours: (elapsedMs / 3_600_000).toFixed(1),
      requiredHours: playSync.bufferHours,
      pct,
    };
  }, [playState.pendingObservedAt, playState.pendingVersionCode, playSync.bufferHours]);

  const renderedNotifyTitle = playSync.notifyTitle.replace(/\{version\}/gi, form.latestVersionName || "3.9");
  const renderedNotifyBody = playSync.notifyBody.replace(/\{version\}/gi, form.latestVersionName || "3.9");

  return (
    <div className="push-console">
      {/* Header */}
      <div className="push-heading">
        <div>
          <p className="push-kicker">REMOTE RELEASE CONTROL · GET /API/APP-CONFIG</p>
          <h2>APP VERSION GATE</h2>
          <p>
            Manage Android optional/force update prompts and 24-hour Play Console auto-sync without redeploying.
          </p>
        </div>

        <div className="app-gate-actions">
          <button
            type="button"
            onClick={() => handleSyncPlay(false)}
            disabled={syncingPlay || loading || saving}
            className="push-button push-button-purple"
          >
            {syncingPlay ? "SYNCING PLAY..." : "SYNC PLAY CONSOLE"}
          </button>
          <button
            type="button"
            onClick={() => handleSyncPlay(true)}
            disabled={syncingPlay || loading || saving}
            className="push-button push-button-dark"
            title="Check Play Console production track without writing to D1 or sending notifications"
          >
            DRY RUN
          </button>
          <button
            type="button"
            onClick={loadConfig}
            disabled={loading || saving || syncingPlay}
            className="push-button push-button-dark"
          >
            {loading ? "RELOADING..." : "RELOAD"}
          </button>
          <button
            type="button"
            onClick={() => handleSave()}
            disabled={saving || loading || syncingPlay}
            className="push-button push-button-yellow"
          >
            {saving ? "SAVING..." : isDirty ? "SAVE CHANGES *" : "SAVE CHANGES"}
          </button>
        </div>
      </div>

      {/* 4 Telemetry Stat Cards */}
      <div className="push-stat-grid">
        <div className="push-stat">
          <span>LIVE GATE (MIN → LATEST)</span>
          <strong>
            {form.minVersionCode} → {form.latestVersionCode}
          </strong>
          <div style={{ marginTop: "8px" }}>
            <span className={`app-gate-pill ${liveOutcomeFor31 === "none" ? "pass" : liveOutcomeFor31}`}>
              {liveOutcomeFor31 === "none"
                ? "PASS FOR V3.9 (31)"
                : liveOutcomeFor31 === "optional"
                ? "OPTIONAL FOR 31"
                : "FORCE BLOCK ON 31"}
            </span>
          </div>
        </div>

        <div className="push-stat push-stat-wide">
          <span>PLAY PRODUCTION TRACK</span>
          <strong>
            {playState.playTrackStatus ? playState.playTrackStatus.toUpperCase() : "NOT SYNCED YET"}
            {playState.playUserFraction !== null ? ` (${Math.round(playState.playUserFraction * 100)}%)` : ""}
          </strong>
          <span style={{ marginTop: "6px" }}>
            Last sync: {formatShortTime(playState.lastSyncedAt)} · Source: {source.toUpperCase()}
          </span>
        </div>

        <div className="push-stat push-stat-wide">
          <span>{playSync.bufferHours}H CRASH-TEST BUFFER</span>
          <strong>
            {playState.pendingVersionCode
              ? `v${playState.pendingVersionName || "?"} (code ${playState.pendingVersionCode})`
              : "IDLE · READY"}
          </strong>
          {bufferProgress ? (
            <>
              <span style={{ marginTop: "4px" }}>
                {bufferProgress.elapsedHours}h / {bufferProgress.requiredHours}h elapsed ({bufferProgress.pct}%)
              </span>
              <div className="app-gate-buffer-track">
                <div className="app-gate-buffer-fill" style={{ width: `${bufferProgress.pct}%` }} />
              </div>
            </>
          ) : (
            <span style={{ marginTop: "6px" }}>Waiting for next 100% Play release</span>
          )}
        </div>

        <div className="push-stat push-stat-wide">
          <span>LAST NOTIFIED RELEASE</span>
          <strong>
            {playState.lastNotifiedVersionCode ? `code ${playState.lastNotifiedVersionCode}` : "NONE YET"}
          </strong>
          <span style={{ marginTop: "6px" }}>
            {playState.lastNotifiedAt
              ? `Sent ${formatShortTime(playState.lastNotifiedAt)}`
              : updatedAt
              ? `Config saved ${formatShortTime(updatedAt)}`
              : "No update push sent yet"}
          </span>
        </div>
      </div>

      {/* Banners */}
      {playState.lastSyncError && (
        <div className="app-gate-banner error">
          <span>Last Play Console sync error: {playState.lastSyncError}</span>
        </div>
      )}
      {errorMessage && (
        <div className="app-gate-banner error">
          <span>{errorMessage}</span>
        </div>
      )}
      {statusMessage && (
        <div className="app-gate-banner success">
          <span>{statusMessage}</span>
        </div>
      )}
      {isDirty && !errorMessage && (
        <div className="app-gate-banner info">
          <span>You have unsaved edits. Preview them on the right, then click SAVE CHANGES to publish live.</span>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="push-grid">
        {/* Left: Form Controls */}
        <form className="push-form" onSubmit={handleSave}>
          <div className="app-gate-section-title">
            <h3>1. Update Gate Policy</h3>
            <span>Evaluated by APK on launch &amp; resume</span>
          </div>

          {/* Quick Rollout Mode Presets */}
          <div>
            <span style={{ display: "block", color: "var(--secondary)", fontSize: "11px", fontWeight: 700, marginBottom: "6px" }}>
              QUICK UPDATE MODE PRESET
            </span>
            <div className="app-gate-presets">
              <button
                type="button"
                className={`app-gate-preset-btn ${!form.forceUpdate && form.minVersionCode >= form.latestVersionCode ? "active" : ""}`}
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    forceUpdate: false,
                    minVersionCode: Math.min(prev.minVersionCode, prev.latestVersionCode),
                  }))
                }
              >
                <strong>NO PROMPT</strong>
                <small>All current builds run freely</small>
              </button>

              <button
                type="button"
                className={`app-gate-preset-btn ${!form.forceUpdate && form.latestVersionCode > form.minVersionCode ? "active-purple" : ""}`}
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    forceUpdate: false,
                    latestVersionCode: Math.max(prev.latestVersionCode, prev.minVersionCode + 1),
                  }))
                }
              >
                <strong>OPTIONAL</strong>
                <small>Dismissible prompt for older APKs</small>
              </button>

              <button
                type="button"
                className={`app-gate-preset-btn ${form.forceUpdate ? "active-red" : ""}`}
                onClick={() => setForm((prev) => ({ ...prev, forceUpdate: true }))}
              >
                <strong>FORCE LOCK</strong>
                <small>Hard-blocks any APK below latest</small>
              </button>
            </div>
          </div>

          <div className="app-gate-row-3">
            <label>
              <span>MIN VERSION CODE (FLOOR)</span>
              <input
                type="number"
                min={1}
                max={999999}
                step={1}
                required
                value={form.minVersionCode}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, minVersionCode: Math.max(1, parseInt(e.target.value || "1", 10) || 1) }))
                }
              />
              <span className="app-gate-field-hint">Bump only after 100% Play rollout</span>
            </label>

            <label>
              <span>LATEST VERSION CODE</span>
              <input
                type="number"
                min={1}
                max={999999}
                step={1}
                required
                value={form.latestVersionCode}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, latestVersionCode: Math.max(1, parseInt(e.target.value || "1", 10) || 1) }))
                }
              />
              <span className="app-gate-field-hint">Must be ≥ minVersionCode</span>
            </label>

            <label>
              <span>LATEST VERSION NAME</span>
              <input
                type="text"
                maxLength={32}
                required
                value={form.latestVersionName}
                onChange={(e) => setForm((prev) => ({ ...prev, latestVersionName: e.target.value }))}
              />
              <span className="app-gate-field-hint">Shown in release labels</span>
            </label>
          </div>

          <label className="app-gate-toggle-card">
            <div className="app-gate-toggle-meta">
              <strong>Force Update Override (`forceUpdate`)</strong>
              <small>When ON, any APK below latestVersionCode ({form.latestVersionCode}) is hard-blocked.</small>
            </div>
            <input
              type="checkbox"
              checked={form.forceUpdate}
              onChange={(e) => setForm((prev) => ({ ...prev, forceUpdate: e.target.checked }))}
            />
          </label>

          <div className="app-gate-row-2">
            <label>
              <span>MODAL TITLE</span>
              <input
                type="text"
                maxLength={120}
                required
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
              />
            </label>

            <label>
              <span>GOOGLE PLAY STORE URL</span>
              <input
                type="url"
                maxLength={300}
                required
                value={form.storeUrl}
                onChange={(e) => setForm((prev) => ({ ...prev, storeUrl: e.target.value }))}
              />
            </label>
          </div>

          <label>
            <span>MODAL MESSAGE</span>
            <textarea
              rows={2}
              maxLength={500}
              required
              value={form.message}
              onChange={(e) => setForm((prev) => ({ ...prev, message: e.target.value }))}
            />
          </label>

          <div className="app-gate-section-title" style={{ marginTop: "8px" }}>
            <h3>2. Play Console Auto-Sync &amp; {playSync.bufferHours}h Crash Buffer</h3>
            <span>30m cron · cancels automatically if halted</span>
          </div>

          <div className="app-gate-row-2">
            <label>
              <span>ANDROID PACKAGE ID</span>
              <input
                type="text"
                maxLength={120}
                required
                value={playSync.packageName}
                onChange={(e) => setPlaySync((prev) => ({ ...prev, packageName: e.target.value }))}
              />
            </label>

            <label>
              <span>STABILITY BUFFER (HOURS)</span>
              <input
                type="number"
                min={0}
                max={168}
                step={1}
                required
                value={playSync.bufferHours}
                onChange={(e) =>
                  setPlaySync((prev) => ({
                    ...prev,
                    bufferHours: Math.max(0, parseInt(e.target.value || "0", 10) || 0),
                  }))
                }
              />
            </label>
          </div>

          <label className="app-gate-toggle-card">
            <div className="app-gate-toggle-meta">
              <strong>Scheduled Play Console Sync (Every 30m)</strong>
              <small>Polls production track via Play Developer API and tracks staged rollouts safely.</small>
            </div>
            <input
              type="checkbox"
              checked={playSync.autoSyncEnabled}
              onChange={(e) => setPlaySync((prev) => ({ ...prev, autoSyncEnabled: e.target.checked }))}
            />
          </label>

          <label className="app-gate-toggle-card">
            <div className="app-gate-toggle-meta">
              <strong>Send Push Notification After {playSync.bufferHours}h Buffer</strong>
              <small>Broadcasts once per completed version over existing active FCM tokens.</small>
            </div>
            <input
              type="checkbox"
              checked={playSync.autoNotifyEnabled}
              onChange={(e) => setPlaySync((prev) => ({ ...prev, autoNotifyEnabled: e.target.checked }))}
            />
          </label>

          <label className="app-gate-toggle-card">
            <div className="app-gate-toggle-meta">
              <strong>
                Auto-Bump minVersionCode After {playSync.bufferHours}h{" "}
                <span className={`app-gate-pill ${playSync.autoEnforceMinVersion ? "force" : "pass"}`} style={{ fontSize: "10px", padding: "1px 6px", marginLeft: "6px" }}>
                  {playSync.autoEnforceMinVersion ? "STRICT" : "SAFE: OFF"}
                </span>
              </strong>
              <small>Optional: automatically hard-block older APKs once the {playSync.bufferHours}h crash window clears.</small>
            </div>
            <input
              type="checkbox"
              checked={playSync.autoEnforceMinVersion}
              onChange={(e) => setPlaySync((prev) => ({ ...prev, autoEnforceMinVersion: e.target.checked }))}
            />
          </label>

          <div className="app-gate-row-2">
            <label>
              <span>PUSH TITLE (SUPPORTS {"{version}"})</span>
              <input
                type="text"
                maxLength={100}
                required
                value={playSync.notifyTitle}
                onChange={(e) => setPlaySync((prev) => ({ ...prev, notifyTitle: e.target.value }))}
              />
            </label>

            <label>
              <span>PUSH BODY (SUPPORTS {"{version}"})</span>
              <input
                type="text"
                maxLength={240}
                required
                value={playSync.notifyBody}
                onChange={(e) => setPlaySync((prev) => ({ ...prev, notifyBody: e.target.value }))}
              />
            </label>
          </div>
        </form>

        {/* Right: Live Android Preview */}
        <div className="push-preview-column">
          <div className="app-gate-section-title">
            <h3>Live Device Preview</h3>
            <span>Matches Android Neo-Brutalist UI</span>
          </div>

          <div className="app-gate-preview-tabs">
            <button
              type="button"
              className={`app-gate-tab-btn ${previewTab === "modal" ? "active" : ""}`}
              onClick={() => setPreviewTab("modal")}
            >
              UPDATE GATE MODAL
            </button>
            <button
              type="button"
              className={`app-gate-tab-btn ${previewTab === "push" ? "active" : ""}`}
              onClick={() => setPreviewTab("push")}
            >
              PUSH NOTIFICATION
            </button>
          </div>

          {previewTab === "modal" ? (
            <>
              <div className="app-gate-sim-bar">
                <span>Simulate user installed versionCode:</span>
                <input
                  type="number"
                  min={1}
                  max={999999}
                  value={simulatedInstalledCode}
                  onChange={(e) => setSimulatedInstalledCode(Math.max(1, parseInt(e.target.value || "1", 10) || 1))}
                />
              </div>

              <div className="phone-preview">
                <div className="phone-status">
                  <strong>MEME CAPSULE</strong>
                  <span>code {simulatedInstalledCode}</span>
                </div>

                {simulatedOutcome === "none" ? (
                  <div
                    style={{
                      background: "#1c1b1b",
                      border: "2px solid #34c759",
                      padding: "16px",
                      textAlign: "center",
                      display: "grid",
                      gap: "8px",
                    }}
                  >
                    <span className="app-gate-pill pass" style={{ justifySelf: "center" }}>
                      NO MODAL SHOWN
                    </span>
                    <p style={{ margin: 0, fontSize: "12px", color: "#cdc3d0" }}>
                      Users on versionCode <strong>{simulatedInstalledCode}</strong> enter the app immediately without any update interruption.
                    </p>
                  </div>
                ) : (
                  <div className={`app-gate-phone-modal ${simulatedOutcome === "force" ? "force" : ""}`}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                      <span className={`app-gate-pill ${simulatedOutcome}`}>
                        {simulatedOutcome === "force" ? "FORCE BLOCK" : "OPTIONAL UPDATE"}
                      </span>
                      <span style={{ fontSize: "11px", color: "#968e99" }}>v{form.latestVersionName}</span>
                    </div>
                    <h4>{form.title || "UPDATE REQUIRED"}</h4>
                    <p>{form.message}</p>
                    <div className="app-gate-phone-cta">UPDATE ON GOOGLE PLAY</div>
                    {simulatedOutcome === "optional" && (
                      <div className="app-gate-phone-later">MAYBE LATER</div>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="phone-preview">
              <div className="phone-status">
                <strong>ANDROID SHADE</strong>
                <span>{playSync.autoNotifyEnabled ? "ENABLED" : "MUTED"}</span>
              </div>
              <div className="phone-notification">
                <div className="phone-icon">MC</div>
                <div>
                  <strong>{renderedNotifyTitle}</strong>
                  <p>{renderedNotifyBody}</p>
                </div>
              </div>
              <p style={{ margin: "12px 4px 0", fontSize: "11px", color: "#968e99", lineHeight: 1.45 }}>
                Dispatched once per Play release after <strong>{playSync.bufferHours}h</strong> at 100% production rollout (`completed`), using active rows in `notification_tokens`.
              </p>
            </div>
          )}

          <div className="push-log">
            <p>
              <strong>Endpoint:</strong> <code>GET /api/app-config</code> (`Cache-Control: no-store`)
            </p>
            <p>
              <strong>Package:</strong> <code>{playSync.packageName}</code>
            </p>
            <p>
              <strong>Rollout rule:</strong> `inProgress` updates `latestVersionCode` only; `completed` starts the{" "}
              {playSync.bufferHours}h stability clock; `halted` aborts it.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
