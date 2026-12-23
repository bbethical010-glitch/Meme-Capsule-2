import React, { useCallback, useEffect, useState } from "react";
import {
  getAdminAppConfigApi,
  saveAdminAppConfigApi,
  type AdminAndroidAppConfig,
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

function evaluatePreview(cfg: AdminAndroidAppConfig, installedCode = 31): "none" | "optional" | "force" {
  if (installedCode < cfg.minVersionCode) return "force";
  if (cfg.forceUpdate && installedCode < cfg.latestVersionCode) return "force";
  if (installedCode < cfg.latestVersionCode) return "optional";
  return "none";
}

export default function AppConfigPanel({ adminToken, onNotice }: AppConfigPanelProps) {
  const [form, setForm] = useState<AdminAndroidAppConfig>(DEFAULT_CONFIG);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [source, setSource] = useState<"d1" | "default">("default");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
      setForm(res.android);
      setUpdatedAt(res.updated_at);
      setSource(res.source);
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
      const saved = await saveAdminAppConfigApi(adminToken, form);
      setForm(saved.android);
      setUpdatedAt(saved.updated_at);
      setSource(saved.source);
      const okMsg = `Saved Android app-config (minVersionCode=${saved.android.minVersionCode}, latestVersionCode=${saved.android.latestVersionCode}).`;
      setStatusMessage(okMsg);
      onNotice?.(okMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save app config.";
      setErrorMessage(msg);
    } finally {
      setSaving(false);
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
        <button
          type="button"
          onClick={loadConfig}
          disabled={loading || saving}
          className="brutalist-border-sm brutalist-interactive"
          style={{ padding: "8px 14px", background: "var(--surface-container-highest)", color: "var(--on-surface)", fontWeight: 700, cursor: "pointer" }}
        >
          {loading ? "Reloading..." : "Reload Config"}
        </button>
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
        style={{ padding: "10px 14px", background: "var(--surface-container-highest)", fontSize: "12px", fontFamily: "monospace", lineHeight: 1.5 }}
      >
        Rollout rule: Only raise <strong>minVersionCode</strong> AFTER the new APK/AAB is 100% rolled out on Google Play.
        To offer an optional prompt first, bump <strong>latestVersionCode</strong> and <strong>latestVersionName</strong> while leaving{" "}
        <strong>minVersionCode</strong> at 31 and <strong>forceUpdate</strong> unchecked.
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

        <div style={{ gridColumn: "1 / -1", display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="submit"
            disabled={saving || loading}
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
