import React, { useCallback, useEffect, useState } from "react";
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

function evaluatePreview(cfg: AdminAndroidAppConfig, installedCode = 31): "none" | "optional" | "force" {
  if (installedCode < cfg.minVersionCode) return "force";
  if (cfg.forceUpdate && installedCode < cfg.latestVersionCode) return "force";
  if (installedCode < cfg.latestVersionCode) return "optional";
  return "none";
}

export default function AppConfigPanel({ adminToken, onNotice }: AppConfigPanelProps) {
  const [form, setForm] = useState<AdminAndroidAppConfig>(DEFAULT_CONFIG);
  const [playSync, setPlaySync] = useState<AdminPlaySyncSettings>(DEFAULT_PLAY_SYNC);
  const [playState, setPlayState] = useState<AdminPlaySyncState>(EMPTY_PLAY_STATE);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [source, setSource] = useState<"d1" | "default">("default");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncingPlay, setSyncingPlay] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const applyResponse = (res: {
    android: AdminAndroidAppConfig;
    playSync?: AdminPlaySyncSettings;
    playState?: AdminPlaySyncState;
    updated_at: string | null;
    source: "d1" | "default";
  }) => {
    setForm(res.android);
    if (res.playSync) setPlaySync(res.playSync);
    if (res.playState) setPlayState(res.playState);
    setUpdatedAt(res.updated_at);
    setSource(res.source);
  };

  const loadConfig = useCallback(async () => {
    if (!adminToken.trim()) {
      setErrorMessage("Enter and save your Admin API Token above to manage remote app-config.");
      return;
    }
    setLoading(true);
    setErrorMessage(null);
    setStatusMessage(null);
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken.trim()) {
      setErrorMessage("Enter and save your Admin API Token above before saving.");
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const saved = await saveAdminAppConfigApi(adminToken, form, playSync);
      applyResponse(saved);
      const okMsg = `Saved Android app-config (minVersionCode=${saved.android.minVersionCode}, latestVersionCode=${saved.android.latestVersionCode}, buffer=${saved.playSync.bufferHours}h).`;
      setStatusMessage(okMsg);
      onNotice?.(okMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save app config.";
      setErrorMessage(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSyncPlay = async () => {
    if (!adminToken.trim()) {
      setErrorMessage("Enter and save your Admin API Token above before syncing Play Console.");
      return;
    }
    setSyncingPlay(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await syncPlayConsoleNowApi(adminToken, { force: true });
      applyResponse(res.config);
      let summary = `Play Console sync: ${res.action}`;
      if (res.playRelease) {
        summary += ` (v${res.playRelease.versionName} / code ${res.playRelease.versionCode}, status=${res.playRelease.status})`;
      }
      if (res.buffer) {
        summary += ` · Buffer: ${res.buffer.elapsedHours}h / ${res.buffer.requiredHours}h`;
      }
      if (res.notification) {
        summary += ` · FCM sent ${res.notification.sent}/${res.notification.attempted}`;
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

  const previewOutcome = evaluatePreview(form, 31);
  const previewColors: Record<"none" | "optional" | "force", { bg: string; fg: string; label: string }> = {
    none: { bg: "#34C759", fg: "#000", label: "PASS — v3.9 (code 31) is NOT blocked" },
    optional: { bg: "#f4c300", fg: "#000", label: "OPTIONAL — v3.9 (code 31) sees dismissible prompt" },
    force: { bg: "#ff3b30", fg: "#fff", label: "FORCE BLOCK — v3.9 (code 31) is hard-blocked" },
  };
  const badge = previewColors[previewOutcome];

  return (
    <div style={{ padding: "20px", display: "flex", flexDirection: "column", gap: "16px", color: "var(--on-surface)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "20px", letterSpacing: "0.04em", textTransform: "uppercase" }}>
            Android App Version Gate (GET /api/app-config)
          </h2>
          <p style={{ margin: "6px 0 0", opacity: 0.8, fontSize: "13px", fontFamily: "monospace" }}>
            Source: <strong>{source.toUpperCase()}</strong>
            {updatedAt ? ` · Last updated: ${updatedAt}` : ""}
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={handleSyncPlay}
            disabled={syncingPlay || loading || saving}
            className="brutalist-border-sm brutalist-interactive"
            style={{ padding: "8px 14px", background: "var(--secondary)", color: "#000", fontWeight: 900, cursor: "pointer" }}
          >
            {syncingPlay ? "Syncing Play..." : "Sync Play Console Now"}
          </button>
          <button
            type="button"
            onClick={loadConfig}
            disabled={loading || saving || syncingPlay}
            className="brutalist-border-sm brutalist-interactive"
            style={{ padding: "8px 14px", background: "var(--surface-container-highest)", color: "var(--on-surface)", fontWeight: 700, cursor: "pointer" }}
          >
            {loading ? "Reloading..." : "Reload Config"}
          </button>
        </div>
      </div>

      <div
        className="brutalist-border-sm"
        style={{
          padding: "10px 14px",
          background: badge.bg,
          color: badge.fg,
          fontWeight: 900,
          fontFamily: "monospace",
          fontSize: "13px",
        }}
      >
        Live Impact on Current APK v3.9 (versionCode 31): {badge.label}
      </div>

      <div
        className="brutalist-border-sm"
        style={{
          padding: "12px 14px",
          background: "var(--surface-container)",
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: "10px",
          fontFamily: "monospace",
          fontSize: "12px",
        }}
      >
        <div>
          <div style={{ opacity: 0.7 }}>PLAY PRODUCTION TRACK</div>
          <strong>
            {playState.playTrackStatus || "Not synced yet"}
            {playState.playUserFraction !== null ? ` (${Math.round(playState.playUserFraction * 100)}%)` : ""}
          </strong>
        </div>
        <div>
          <div style={{ opacity: 0.7 }}>24H CRASH-TEST BUFFER</div>
          <strong>
            {playState.pendingVersionCode
              ? `v${playState.pendingVersionName || "?"} (code ${playState.pendingVersionCode}) since ${playState.pendingObservedAt || "?"}`
              : "Idle (no release waiting)"}
          </strong>
        </div>
        <div>
          <div style={{ opacity: 0.7 }}>LAST NOTIFIED VERSION</div>
          <strong>
            {playState.lastNotifiedVersionCode
              ? `code ${playState.lastNotifiedVersionCode}${playState.lastNotifiedAt ? ` @ ${playState.lastNotifiedAt}` : ""}`
              : "None yet"}
          </strong>
        </div>
        <div>
          <div style={{ opacity: 0.7 }}>LAST PLAY SYNC</div>
          <strong>{playState.lastSyncedAt || "Never"}</strong>
        </div>
        {playState.lastSyncError && (
          <div style={{ gridColumn: "1 / -1", color: "#ffb4ab" }}>
            Last Sync Error: {playState.lastSyncError}
          </div>
        )}
      </div>

      <div
        className="brutalist-border-sm"
        style={{ padding: "10px 14px", background: "var(--surface-container-highest)", fontSize: "12px", fontFamily: "monospace", lineHeight: 1.5 }}
      >
        Rollout rule: Play Console auto-sync polls the <strong>production</strong> track, waits{" "}
        <strong>{playSync.bufferHours}h</strong> after a release reaches <strong>completed</strong> (100% live) so crash
        monitoring clears (and cancels automatically if halted), and only then dispatches one FCM update push via the
        existing notification tokens.
      </div>

      {errorMessage && (
        <div className="brutalist-border-sm" style={{ padding: "10px 14px", background: "#ff3b30", color: "#fff", fontWeight: 700, fontFamily: "monospace" }}>
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div className="brutalist-border-sm" style={{ padding: "10px 14px", background: "#34C759", color: "#000", fontWeight: 700, fontFamily: "monospace" }}>
          {statusMessage}
        </div>
      )}

      <form onSubmit={handleSave} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "14px" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700 }}>
          <span>minVersionCode (hard floor)</span>
          <input
            type="number"
            min={1}
            max={999999}
            step={1}
            required
            value={form.minVersionCode}
            onChange={(e) => setForm((prev) => ({ ...prev, minVersionCode: parseInt(e.target.value || "0", 10) || 1 }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)" }}
          />
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700 }}>
          <span>latestVersionCode (Play Store release)</span>
          <input
            type="number"
            min={1}
            max={999999}
            step={1}
            required
            value={form.latestVersionCode}
            onChange={(e) => setForm((prev) => ({ ...prev, latestVersionCode: parseInt(e.target.value || "0", 10) || 1 }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)" }}
          />
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700 }}>
          <span>latestVersionName</span>
          <input
            type="text"
            maxLength={32}
            required
            value={form.latestVersionName}
            onChange={(e) => setForm((prev) => ({ ...prev, latestVersionName: e.target.value }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)" }}
          />
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13px", fontWeight: 700, paddingTop: "20px", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={form.forceUpdate}
            onChange={(e) => setForm((prev) => ({ ...prev, forceUpdate: e.target.checked }))}
          />
          <span>forceUpdate (block any build below latestVersionCode)</span>
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700, gridColumn: "1 / -1" }}>
          <span>Modal Title</span>
          <input
            type="text"
            maxLength={120}
            required
            value={form.title}
            onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)" }}
          />
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700, gridColumn: "1 / -1" }}>
          <span>Modal Message</span>
          <textarea
            rows={3}
            maxLength={500}
            required
            value={form.message}
            onChange={(e) => setForm((prev) => ({ ...prev, message: e.target.value }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)", resize: "vertical" }}
          />
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700, gridColumn: "1 / -1" }}>
          <span>Google Play Store URL</span>
          <input
            type="url"
            maxLength={300}
            required
            value={form.storeUrl}
            onChange={(e) => setForm((prev) => ({ ...prev, storeUrl: e.target.value }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)" }}
          />
        </label>

        <div style={{ gridColumn: "1 / -1", borderTop: "2px solid var(--outline-variant)", paddingTop: "14px", marginTop: "4px" }}>
          <h3 style={{ margin: "0 0 10px", fontSize: "15px", letterSpacing: "0.04em", textTransform: "uppercase" }}>
            Play Console Auto-Sync & 24h Stability Buffer
          </h3>
        </div>

        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700 }}>
          <span>Android Package Name</span>
          <input
            type="text"
            maxLength={120}
            required
            value={playSync.packageName}
            onChange={(e) => setPlaySync((prev) => ({ ...prev, packageName: e.target.value }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)" }}
          />
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700 }}>
          <span>Stability Buffer (Hours before notify / enforce)</span>
          <input
            type="number"
            min={0}
            max={168}
            step={1}
            required
            value={playSync.bufferHours}
            onChange={(e) => setPlaySync((prev) => ({ ...prev, bufferHours: Math.max(0, parseInt(e.target.value || "0", 10) || 0) }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)" }}
          />
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={playSync.autoSyncEnabled}
            onChange={(e) => setPlaySync((prev) => ({ ...prev, autoSyncEnabled: e.target.checked }))}
          />
          <span>Enable scheduled Play Console sync</span>
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={playSync.autoNotifyEnabled}
            onChange={(e) => setPlaySync((prev) => ({ ...prev, autoNotifyEnabled: e.target.checked }))}
          />
          <span>Send FCM push after {playSync.bufferHours}h buffer</span>
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13px", fontWeight: 700, gridColumn: "1 / -1", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={playSync.autoEnforceMinVersion}
            onChange={(e) => setPlaySync((prev) => ({ ...prev, autoEnforceMinVersion: e.target.checked }))}
          />
          <span>Auto-bump minVersionCode (force-update older APKs) after {playSync.bufferHours}h buffer</span>
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700, gridColumn: "1 / -1" }}>
          <span>Push Notification Title (supports {"{version}"})</span>
          <input
            type="text"
            maxLength={100}
            required
            value={playSync.notifyTitle}
            onChange={(e) => setPlaySync((prev) => ({ ...prev, notifyTitle: e.target.value }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)" }}
          />
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", fontWeight: 700, gridColumn: "1 / -1" }}>
          <span>Push Notification Body (supports {"{version}"})</span>
          <textarea
            rows={2}
            maxLength={240}
            required
            value={playSync.notifyBody}
            onChange={(e) => setPlaySync((prev) => ({ ...prev, notifyBody: e.target.value }))}
            className="brutalist-border-sm"
            style={{ padding: "8px 10px", background: "var(--surface-container-highest)", color: "var(--on-surface)", resize: "vertical" }}
          />
        </label>

        <div style={{ gridColumn: "1 / -1", display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="submit"
            disabled={saving || loading || syncingPlay}
            className="brutalist-border-sm brutalist-shadow-black brutalist-interactive"
            style={{
              padding: "10px 20px",
              background: "var(--primary)",
              color: "#000",
              fontWeight: 900,
              cursor: saving ? "wait" : "pointer",
              textTransform: "uppercase",
            }}
          >
            {saving ? "Saving..." : "Save App Config"}
          </button>
        </div>
      </form>
    </div>
  );
}
