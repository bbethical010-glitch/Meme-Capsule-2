import { useState, useEffect, useCallback, useRef } from "react";
import {
  fetchSuperSummary,
  fetchSuperMemes,
  bulkResolveSuper,
  getSuperExportUrl,
  type HumanJudgeSlot,
  type SuperSummaryResponse,
  type SuperMemeItem
} from "./curateSuperApi";
import CuratorComparisonTable from "./CuratorComparisonTable";
import CorpusCategoryCards from "../../components/CorpusCategoryCards";
import HoldToConfirmButton from "../../components/HoldToConfirmButton";
import type { CorpusState } from "../../types/corpus";

const CONSENSUS_FILTER_VALUES = new Set([
  "archive",
  "has_human_votes",
  "majority_keep",
  "majority_keep_2_0",
  "majority_exclude",
  "majority_duplicate",
  "tie_split",
  "incomplete_1",
  "incomplete_0",
  "majority_backlog"
]);

interface CurateSuperDashboardProps {
  onSwitchToJudgeMode: () => void;
  onLogout: () => void;
}

export default function CurateSuperDashboard({
  onSwitchToJudgeMode,
  onLogout
}: CurateSuperDashboardProps) {
  const [summary, setSummary] = useState<SuperSummaryResponse | null>(null);
  const [memes, setMemes] = useState<SuperMemeItem[]>([]);
  const [humanJudgesRoster, setHumanJudgesRoster] = useState<HumanJudgeSlot[] | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>("all");
  const [sortOrder, setSortOrder] = useState<string>("votes_desc");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [lastRefreshed, setLastRefreshed] = useState<string>("");
  const [showIntegrityModal, setShowIntegrityModal] = useState<boolean>(false);
  const [integrityReport, setIntegrityReport] = useState<any>(null);
  const [integrityLoading, setIntegrityLoading] = useState<boolean>(false);
  const [integrityPurging, setIntegrityPurging] = useState<boolean>(false);
  const [draftActionLoading, setDraftActionLoading] = useState<boolean>(false);
  const [draftActionNotice, setDraftActionNotice] = useState<string>("");
  const [bulkLoading, setBulkLoading] = useState<boolean>(false);
  const [bulkNotice, setBulkNotice] = useState<string>("");
  const bulkStopRef = useRef<boolean>(false);

  const latestSummaryLoad = useRef(0);
  const latestMemesLoad = useRef(0);

  const loadSummary = useCallback(async (forceFresh = false) => {
    const loadId = ++latestSummaryLoad.current;
    try {
      const sumRes = await fetchSuperSummary(forceFresh);
      if (loadId === latestSummaryLoad.current) {
        setSummary(sumRes);
        setLastRefreshed(new Date().toLocaleTimeString());
      }
    } catch (err) {
      console.error("Error fetching super summary:", err);
    }
  }, []);

  const loadMemes = useCallback(async (forceFresh = false) => {
    const loadId = ++latestMemesLoad.current;
    setLoading(true);
    try {
      const effectiveSort = CONSENSUS_FILTER_VALUES.has(filter) ? sortOrder : "";
      const memesRes = await fetchSuperMemes(filter, page, 20, search, effectiveSort, forceFresh);
      if (loadId !== latestMemesLoad.current) return;
      setMemes(memesRes?.memes || []);
      if (memesRes?.human_judges_roster) {
        setHumanJudgesRoster(memesRes.human_judges_roster);
      }
      setTotalPages(memesRes?.total_pages || 1);
      setTotalCount(memesRes?.total || 0);
      setLastRefreshed(new Date().toLocaleTimeString());
    } catch (err) {
      console.error("Error fetching super memes:", err);
    } finally {
      if (loadId === latestMemesLoad.current) setLoading(false);
    }
  }, [filter, page, search, sortOrder]);

  const loadData = useCallback(async (forceFresh = false) => {
    await Promise.allSettled([loadSummary(forceFresh), loadMemes(forceFresh)]);
  }, [loadSummary, loadMemes]);

  useEffect(() => {
    void loadSummary(false);
  }, [loadSummary]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadMemes(false), search ? 300 : 0);
    return () => { window.clearTimeout(timer); latestMemesLoad.current++; };
  }, [loadMemes, search]);

  // Intercept Ctrl+R / Cmd+R to silently refresh dashboard data without full page reload
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "r" || e.key === "R")) {
        e.preventDefault();
        loadData(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loadData]);

  const handleBulkResolve = async (mode: "majority_keep" | "complete_backlog") => {
    if (bulkLoading) return;
    setBulkLoading(true);
    bulkStopRef.current = false;
    let totalResolved = 0;
    let passes = 0;
    let remaining = 0;

    try {
      while (passes < 40 && !bulkStopRef.current) {
        passes++;
        setBulkNotice(
          mode === "majority_keep"
            ? `Bulk resolving qualifying 2:0/2:1 Keep memes to ACTIVE (chunk ${passes}, ${totalResolved} resolved so far)...`
            : `Settling completed 3/3 human-vote backlog (chunk ${passes}, ${totalResolved} settled so far)...`
        );
        const res = await bulkResolveSuper(mode, 50);
        totalResolved += Number(res.resolved || 0);
        remaining = Number(res.remaining || 0);
        if (!res.has_more || Number(res.resolved || 0) === 0 || bulkStopRef.current) {
          break;
        }
      }

      if (bulkStopRef.current) {
        setBulkNotice(`Bulk resolve paused safely: ${totalResolved} resolved cleanly (${remaining} still eligible).`);
      } else if (totalResolved === 0) {
        setBulkNotice(
          mode === "majority_keep"
            ? "No qualifying 2:0/2:1 Keep memes remaining to resolve."
            : "No completed 3/3 backlog memes remaining in Archive."
        );
      } else {
        setBulkNotice(
          mode === "majority_keep"
            ? `✓ Bulk Keep resolved ${totalResolved} memes to ACTIVE (${remaining} remaining).`
            : `✓ Backlog settled ${totalResolved} completed 3-vote memes (${remaining} remaining).`
        );
      }
      await loadData(false);
    } catch (err: any) {
      setBulkNotice(
        `Bulk resolve stopped after ${totalResolved} resolved: ${err?.message || "Unknown error"}`
      );
      await loadData(false);
    } finally {
      setBulkLoading(false);
    }
  };

  const handleOpenIntegrity = async () => {
    setShowIntegrityModal(true);
    setIntegrityLoading(true);
    try {
      const token = sessionStorage.getItem("curator_token") || "";
      const res = await fetch("/api/curate/super/integrity", {
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) }
      });
      if (res.ok) {
        const data = await res.json();
        setIntegrityReport(data);
      }
    } catch (err) {
      console.error("Failed loading integrity report:", err);
    } finally {
      setIntegrityLoading(false);
    }
  };

  const handlePurgeGhosts = async () => {
    if (!confirm("Are you sure you want to purge all detected ghost rows? This action is permanent and audited.")) {
      return;
    }
    setIntegrityPurging(true);
    try {
      const token = sessionStorage.getItem("curator_token") || "";
      const res = await fetch("/api/curate/super/integrity", {
        method: "POST",
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) }
      });
      if (res.ok) {
        const data = await res.json();
        alert(`Successfully purged ${data.purgedCount || 0} ghost rows.`);
        handleOpenIntegrity();
        loadData();
      }
    } catch (err) {
      alert("Error purging ghosts: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIntegrityPurging(false);
    }
  };

  const handleRunAiJudgeDrafts = async () => {
    const token = sessionStorage.getItem("curator_token") || "";
    setDraftActionLoading(true);
    let totalPromoted = 0;
    let totalFailed = 0;
    let passes = 0;
    try {
      while (passes < 60) {
        passes++;
        setDraftActionNotice(`Running AI Judge on verified drafts (pass ${passes}, promoted ${totalPromoted})...`);
        const res = await fetch("/api/admin/intake/run-ai?limit=25", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          }
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed running AI judge.");
        }
        totalPromoted += Number(data.promoted || 0);
        totalFailed += Number(data.failed || 0);
        if (!data.promoted || Number(data.remaining || 0) === 0) {
          break;
        }
      }
      setDraftActionNotice(`AI Judge completed: ${totalPromoted} promoted to Archive, ${totalFailed} skipped/unverified.`);
      await loadData();
    } catch (err: any) {
      setDraftActionNotice(err?.message || "Error running AI Judge.");
    } finally {
      setDraftActionLoading(false);
    }
  };

  const handleVerifyIntakeDrafts = async () => {
    const token = sessionStorage.getItem("curator_token") || "";
    setDraftActionLoading(true);
    let totalVerified = 0;
    let totalRejected = 0;
    let lastRemaining = 0;
    let passes = 0;
    try {
      while (passes < 200) {
        passes++;
        setDraftActionNotice(`Verifying draft R2 hashes (pass ${passes}, ${totalVerified} verified)...`);
        const res = await fetch("/api/admin/intake/verify?limit=5", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          }
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed verifying intake.");
        }
        totalVerified += Number(data.verified || 0);
        totalRejected += Number(data.rejected || 0);
        lastRemaining = Number(data.remaining || 0);
        if (lastRemaining === 0 || (Number(data.verified || 0) === 0 && Number(data.rejected || 0) === 0)) {
          break;
        }
      }
      setDraftActionNotice(`Intake verification completed: ${totalVerified} verified, ${totalRejected} rejected (${lastRemaining} remaining unverified).`);
      await loadData();
    } catch (err: any) {
      setDraftActionNotice(err?.message || "Error verifying intake.");
    } finally {
      setDraftActionLoading(false);
    }
  };

  const handleClassifyLegacyCorpus = async () => {
    const token = sessionStorage.getItem("curator_token") || sessionStorage.getItem("admin_token") || "";
    if (!window.confirm("Run legacy classification migration? This will classify legacy memes into active, archive, conflict, and excluded based on consensus and AI review.")) {
      return;
    }
    setDraftActionLoading(true);
    setDraftActionNotice("Classifying legacy corpus (moving from default draft to active, archive, conflict, excluded)...");
    try {
      const res = await fetch("/api/admin/corpus/migrate-legacy", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed running legacy migration.");
      }
      setDraftActionNotice(`Migration successful! New distribution: ${data.after.active} Active, ${data.after.archive} Archive, ${data.after.conflict} Conflict, ${data.after.excluded} Excluded, ${data.after.draft} Draft.`);
      await loadData();
    } catch (err: any) {
      setDraftActionNotice(err?.message || "Error running legacy migration.");
    } finally {
      setDraftActionLoading(false);
    }
  };

  const handlePurgeGhostRows = async () => {
    const token = sessionStorage.getItem("curator_token") || sessionStorage.getItem("admin_token") || "";
    if (!window.confirm("Machine 7 (Recycling Furnace): Permanently purge all ghost rows whose physical image file is missing from R2? This will remove broken records and synchronize D1 with R2.")) {
      return;
    }
    setDraftActionLoading(true);
    setDraftActionNotice("Machine 7 Furnace: Reconciling R2 bucket and purging ghost rows...");
    try {
      const res = await fetch("/api/admin/corpus/reconcile-r2", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed purging ghost rows.");
      }
      setDraftActionNotice(`Machine 7 Furnace complete! Vanished ${data.purged_count} ghost rows. Clean Total Corpus: ${data.after_summary.total}.`);
      await loadData();
    } catch (err: any) {
      setDraftActionNotice(err?.message || "Error running ghost purge.");
    } finally {
      setDraftActionLoading(false);
    }
  };

  return (
    <div className="curate-root" style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* Top Header */}
      <header className="curate-topbar" style={{ borderColor: "#f4c300" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          <span className="curate-anton" style={{ fontSize: "20px", color: "#f4c300" }}>
            🛡️ CURATOR SUPER ADMIN COMMAND CENTER
          </span>
          <span style={{ fontSize: "11px", background: "#262626", padding: "3px 8px", borderRadius: "2px", color: "#34C759", fontFamily: "monospace" }}>
            {summary ? `${summary.active} ACTIVE / ${summary.total} TOTAL` : "LOADING..."}
          </span>
          {lastRefreshed && (
            <span style={{ fontSize: "10px", color: "#888", fontFamily: "monospace" }}>
              SYNCED: {lastRefreshed}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={loading}
            style={{
              background: "#222",
              border: "1px solid #f4c300",
              color: "#f4c300",
              padding: "6px 14px",
              fontFamily: "Anton",
              fontSize: "12px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: "6px"
            }}
            title="Refresh dashboard data (or press Ctrl+R)"
          >
            <span>🔄</span>
            {loading ? "REFRESHING..." : "REFRESH DATA (Ctrl+R)"}
          </button>

          {/* Integrity Chip */}
          <button
            type="button"
            onClick={handleOpenIntegrity}
            style={{
              background: summary?.integrity?.ok ? "rgba(52, 199, 89, 0.15)" : "rgba(255, 59, 48, 0.15)",
              color: summary?.integrity?.ok ? "#34c759" : "#ff3b30",
              border: `1px solid ${summary?.integrity?.ok ? "#34c759" : "#ff3b30"}`,
              padding: "6px 12px",
              fontFamily: "Anton",
              fontSize: "12px",
              cursor: "pointer"
            }}
          >
            {summary?.integrity?.ok ? "✓ INTACT" : "⚠ INTEGRITY DRIFT"}
          </button>



          <button
            type="button"
            onClick={onSwitchToJudgeMode}
            style={{
              background: "#9b30ff",
              color: "#ffffff",
              border: "1px solid #f4c300",
              padding: "6px 14px",
              fontFamily: "Anton",
              fontSize: "12px",
              cursor: "pointer"
            }}
          >
            ⚡ QUICK JUDGE MODE
          </button>

          <button
            type="button"
            onClick={onLogout}
            style={{
              background: "transparent",
              border: "none",
              color: "#FF3B30",
              cursor: "pointer",
              fontSize: "12px",
              fontFamily: "Oswald",
              letterSpacing: "0.5px"
            }}
          >
            LOG OUT
          </button>
        </div>
      </header>

      {/* Main Container */}
      <div style={{ maxWidth: "1600px", margin: "0 auto", padding: "24px", width: "100%", flex: 1 }}>
        {/* 1. TOTAL CORPUS + Exactly 5 Category Cards */}
        <CorpusCategoryCards
          summary={summary}
          activeStateFilter={filter}
          onSelectState={(state: CorpusState) => {
            setFilter(state);
            setPage(1);
          }}
        />

        {/* 2. Per-Judge Progress Block */}
        {summary && summary.judges && summary.judges.length > 0 && (
          <div style={{ background: "#181818", border: "1px solid #333", padding: "16px", marginBottom: "24px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <h3 className="curate-anton" style={{ margin: 0, fontSize: "16px", color: "#f4c300" }}>
                  PER-JUDGE PROGRESS (3 DESIGNATED HUMAN JUDGES + AI ADVISORY)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => loadData(true)}
                style={{ background: "transparent", border: "none", color: "#f4c300", cursor: "pointer", fontSize: "12px", fontFamily: "Oswald" }}
              >
                🔄 Update Counts
              </button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
              {summary.judges.map((j) => (
                <div key={j.name} style={{ background: "#222", border: "1px solid #3d3d3d", padding: "12px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <div>
                      <strong style={{ color: "#fff", fontSize: "14px" }}>{j.name.toUpperCase()}</strong>
                      <span style={{
                        fontSize: "9px",
                        marginLeft: "6px",
                        padding: "1px 5px",
                        borderRadius: "2px",
                        background: "#9b30ff",
                        color: "#fff",
                        fontFamily: "monospace"
                      }}>
                        HUMAN
                      </span>
                    </div>
                    <span style={{ fontSize: "12px", fontFamily: "monospace", color: "#f4c300" }}>
                      {j.reviewed} reviewed
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: "8px", fontSize: "11px", color: "#aaa", flexWrap: "wrap", marginTop: "8px" }}>
                    <span style={{ color: "#34C759" }}>{j.keep} Keep</span>
                    <span>•</span>
                    <span style={{ color: "#FF3B30", fontWeight: "bold" }}>{j.exclude} Excl</span>
                    <span>•</span>
                    <span style={{ color: "#FF9F0A" }}>{j.duplicate} Dup</span>
                    <span>•</span>
                    <span style={{ color: "#8e8e93" }}>{j.queue_left} Left</span>
                  </div>
                </div>
              ))}

              {/* AI Judge 4 advisory block */}
              <div style={{ background: "#222", border: "1px dashed #555", padding: "12px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                  <div>
                    <strong style={{ color: "#fff", fontSize: "14px" }}>AI JUDGE (GEMINI)</strong>
                    <span style={{
                      fontSize: "9px",
                      marginLeft: "6px",
                      padding: "1px 5px",
                      borderRadius: "2px",
                      background: "#333",
                      color: "#f4c300",
                      fontFamily: "monospace"
                    }}>
                      ADVISORY
                    </span>
                  </div>
                  <span style={{ fontSize: "12px", fontFamily: "monospace", color: "#f4c300" }}>
                    {summary.ai_judge?.judged || 0} evaluated
                  </span>
                </div>
                <div style={{ fontSize: "11px", color: "#888", marginTop: "8px" }}>
                  Pre-evaluated drafts promoted to archive
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2.5 Majority Consensus Overview & Filter Bar */}
        {summary?.consensus_breakdown && (
          <div style={{ background: "#181818", border: "1px solid #333", padding: "14px 16px", marginBottom: "18px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginBottom: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <h3 className="curate-anton" style={{ margin: 0, fontSize: "15px", color: "#f4c300" }}>
                  ARCHIVE CONSENSUS OVERVIEW ({summary.consensus_breakdown.archive_total.toLocaleString()} IN VOTING QUEUE)
                </h3>
                <span style={{ fontSize: "11px", color: "#888", fontFamily: "monospace" }}>
                  Click any bucket to inspect votes · 2:0 Exclude stays with Judge 3 (3:0 Purge vs 2:1 Soft)
                </span>
              </div>
              <span style={{ fontSize: "11px", color: "#8fdba6", fontFamily: "monospace" }}>
                {summary.consensus_breakdown.majority_keep_2_0_stale_7d.toLocaleString()} Keep leads older than 7 days
              </span>
            </div>

            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {[
                { key: "archive", label: "All Archive", count: summary.consensus_breakdown.archive_total, color: "#f4c300" },
                { key: "majority_keep", label: "2:0 Keep Ready", count: summary.consensus_breakdown.majority_keep_ready, color: "#34C759" },
                { key: "majority_exclude", label: "2:0 Excl Lead", count: summary.consensus_breakdown.majority_exclude_2_0, color: "#FF6961" },
                { key: "majority_duplicate", label: "2:0 Dup Lead", count: summary.consensus_breakdown.majority_duplicate_2_0, color: "#FF9F0A" },
                { key: "tie_split", label: "1:1 Tied Split", count: summary.consensus_breakdown.tie_split_1_1, color: "#FF9500" },
                { key: "incomplete_1", label: "1/3 Votes", count: summary.consensus_breakdown.incomplete_1_vote, color: "#38bdf8" },
                { key: "incomplete_0", label: "0/3 AI-Only", count: summary.consensus_breakdown.ai_only_0_votes, color: "#a1a1aa" },
                { key: "has_human_votes", label: "Has Human Votes", count: summary.consensus_breakdown.has_human_votes, color: "#c084fc" },
                { key: "majority_backlog", label: "3/3 Backlog", count: summary.consensus_breakdown.complete_backlog, color: "#60a5fa" }
              ].map((pill) => {
                const active = filter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => {
                      setFilter(pill.key);
                      setPage(1);
                    }}
                    style={{
                      background: active ? `${pill.color}22` : "#222",
                      border: `1px solid ${active ? pill.color : "#3a3a3a"}`,
                      color: active ? pill.color : "#ddd",
                      padding: "6px 10px",
                      fontSize: "11px",
                      fontFamily: "Oswald",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px"
                    }}
                  >
                    <span>{pill.label}:</span>
                    <strong style={{ color: pill.color, fontFamily: "monospace", fontSize: "12px" }}>
                      {pill.count.toLocaleString()}
                    </strong>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 3. Action & Filter Toolbar */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "16px" }}>
          {/* Filters & Search */}
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(1);
              }}
              style={{
                background: "#222",
                border: "1px solid #9b30ff",
                color: "#f4c300",
                padding: "8px 12px",
                fontFamily: "Oswald",
                fontSize: "13px",
                outline: "none"
              }}
            >
              <option value="all">All States ({totalCount})</option>
              <option value="conflict">⚠️ Conflict (Needs Arbitration)</option>
              <option value="archive">📦 Archive (All Voting Queue)</option>
              <option value="has_human_votes">👤 Archive: Has Human Votes ({summary?.consensus_breakdown?.has_human_votes ?? "—"})</option>
              <option value="majority_keep">✓ Archive: 2:0 Keep Ready ({summary?.consensus_breakdown?.majority_keep_ready ?? "—"})</option>
              <option value="majority_exclude">✖ Archive: 2:0 Exclude Lead ({summary?.consensus_breakdown?.majority_exclude_2_0 ?? "—"})</option>
              <option value="tie_split">⚖️ Archive: 1:1 Tied Split ({summary?.consensus_breakdown?.tie_split_1_1 ?? "—"})</option>
              <option value="incomplete_1">⏳ Archive: 1/3 Votes ({summary?.consensus_breakdown?.incomplete_1_vote ?? "—"})</option>
              <option value="incomplete_0">🤖 Archive: 0/3 AI-Only ({summary?.consensus_breakdown?.ai_only_0_votes ?? "—"})</option>
              <option value="majority_backlog">🔁 Archive: 3/3 Backlog ({summary?.consensus_breakdown?.complete_backlog ?? "—"})</option>
              <option value="draft">📝 Draft (Awaiting AI Judge)</option>
              <option value="active">✓ Active (Live in App)</option>
              <option value="excluded">❌ Excluded (7-day Purge Queue)</option>
            </select>

            {CONSENSUS_FILTER_VALUES.has(filter) && (
              <select
                value={sortOrder}
                onChange={(e) => {
                  setSortOrder(e.target.value);
                  setPage(1);
                }}
                style={{
                  background: "#222",
                  border: "1px solid #444",
                  color: "#ddd",
                  padding: "8px 10px",
                  fontFamily: "Oswald",
                  fontSize: "12px",
                  outline: "none"
                }}
                title="Archive sort order"
              >
                <option value="votes_desc">Sort: Most Human Votes First</option>
                <option value="newest">Sort: Newest Uploads First</option>
                <option value="oldest">Sort: Oldest Uploads First</option>
              </select>
            )}

            <input
              type="text"
              placeholder="Search Meme ID or Title..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              style={{
                background: "#222",
                border: "1px solid #444",
                color: "#fff",
                padding: "8px 12px",
                fontSize: "13px",
                fontFamily: "Oswald",
                outline: "none",
                width: "220px"
              }}
            />

            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={loading}
              style={{
                background: "#333",
                border: "1px solid #666",
                color: "#fff",
                padding: "8px 14px",
                fontSize: "12px",
                fontFamily: "Anton",
                cursor: "pointer"
              }}
            >
              {loading ? "LOADING..." : "🔄 RELOAD"}
            </button>

            {filter === "draft" && (
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button
                  type="button"
                  onClick={handleRunAiJudgeDrafts}
                  disabled={draftActionLoading}
                  style={{
                    background: "#9b30ff",
                    color: "#fff",
                    border: "1px solid #c084fc",
                    padding: "8px 14px",
                    fontSize: "12px",
                    fontFamily: "Anton",
                    cursor: draftActionLoading ? "not-allowed" : "pointer"
                  }}
                  title="Run AI Judge manually on verified drafts (25 at a time)"
                >
                  ⚡ RUN AI JUDGE
                </button>
                <button
                  type="button"
                  onClick={handleVerifyIntakeDrafts}
                  disabled={draftActionLoading}
                  style={{
                    background: "#0284c7",
                    color: "#fff",
                    border: "1px solid #38bdf8",
                    padding: "8px 14px",
                    fontSize: "12px",
                    fontFamily: "Anton",
                    cursor: draftActionLoading ? "not-allowed" : "pointer"
                  }}
                  title="Verify physical R2 files for drafts (MIME, SHA-256, Duplicates)"
                >
                  🔍 VERIFY INTAKE
                </button>
                <button
                  type="button"
                  onClick={handleClassifyLegacyCorpus}
                  disabled={draftActionLoading}
                  style={{
                    background: "#16a34a",
                    color: "#fff",
                    border: "1px solid #4ade80",
                    padding: "8px 14px",
                    fontSize: "12px",
                    fontFamily: "Anton",
                    cursor: draftActionLoading ? "not-allowed" : "pointer"
                  }}
                  title="Classify legacy draft memes into active, archive, conflict, and excluded"
                >
                  🚀 CLASSIFY LEGACY CORPUS
                </button>
                <button
                  type="button"
                  onClick={handlePurgeGhostRows}
                  disabled={draftActionLoading}
                  style={{
                    background: "#dc2626",
                    color: "#fff",
                    border: "1px solid #f87171",
                    padding: "8px 14px",
                    fontSize: "12px",
                    fontFamily: "Anton",
                    cursor: draftActionLoading ? "not-allowed" : "pointer"
                  }}
                  title="Machine 7: Purge all ghost rows whose physical image file is missing from R2"
                >
                  🔥 PURGE GHOST ROWS
                </button>
              </div>
            )}
          </div>

          {/* Hold-to-Confirm Bulk Majority Resolution & Exports */}
          <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
            <HoldToConfirmButton
              label={
                bulkLoading
                  ? "RESOLVING KEEPS..."
                  : `HOLD TO RESOLVE KEEPS (${summary?.consensus_breakdown?.majority_keep_ready ?? 0})`
              }
              holdingLabel="HOLDING TO PROMOTE ACTIVE"
              hotkeyHint="Hold Shift+B"
              enableShiftBHotkey={true}
              disabled={!summary?.consensus_breakdown?.majority_keep_ready}
              busy={bulkLoading}
              accentColor="#34C759"
              backgroundColor="#14261a"
              textColor="#34C759"
              title="Press & hold 1.4s (or hold Shift+B) to safely resolve all qualifying 2:0/2:1 Keep memes into ACTIVE"
              onConfirm={() => handleBulkResolve("majority_keep")}
              onCancelHold={() => setBulkNotice("Hold released early — no changes made.")}
            />

            {(summary?.consensus_breakdown?.complete_backlog ?? 0) > 0 && (
              <HoldToConfirmButton
                label={
                  bulkLoading
                    ? "SETTLING 3/3..."
                    : `HOLD TO SETTLE 3/3 BACKLOG (${summary?.consensus_breakdown?.complete_backlog ?? 0})`
                }
                holdingLabel="HOLDING TO SETTLE 3/3"
                disabled={!summary?.consensus_breakdown?.complete_backlog}
                busy={bulkLoading}
                accentColor="#38bdf8"
                backgroundColor="#102533"
                textColor="#38bdf8"
                title="Press & hold 1.4s to settle completed 3/3 consensus memes in Archive"
                onConfirm={() => handleBulkResolve("complete_backlog")}
                onCancelHold={() => setBulkNotice("Hold released early — backlog untouched.")}
              />
            )}

            {bulkLoading && (
              <button
                type="button"
                onClick={() => {
                  bulkStopRef.current = true;
                }}
                style={{
                  background: "#7f1d1d",
                  color: "#fff",
                  border: "1px solid #f87171",
                  padding: "8px 12px",
                  fontFamily: "Anton",
                  fontSize: "12px",
                  cursor: "pointer"
                }}
              >
                ⏹ STOP
              </button>
            )}

            <a
              href={getSuperExportUrl("active", "csv")}
              download="meme_capsule_active_corpus.csv"
              style={{
                background: "#34c759",
                color: "#121212",
                border: "1px solid #34c759",
                padding: "8px 14px",
                fontFamily: "Anton",
                fontSize: "12px",
                textDecoration: "none",
                fontWeight: "bold"
              }}
            >
              ↓ EXPORT ACTIVE CORPUS (CSV)
            </a>
          </div>

          {bulkNotice && (
            <div style={{ width: "100%", padding: "8px 12px", background: "#14221a", border: "1px solid #34C759", color: "#bbf7d0", fontSize: "12px", fontFamily: "monospace" }}>
              {bulkNotice}
            </div>
          )}

          {draftActionNotice && (
            <div style={{ width: "100%", padding: "8px 12px", background: "#222", border: "1px solid #9b30ff", color: "#f4c300", fontSize: "12px", fontFamily: "monospace" }}>
              ℹ️ {draftActionNotice}
            </div>
          )}
        </div>

        {/* 4. Meme Comparison Data Table */}
        <CuratorComparisonTable
          memes={memes}
          roster={humanJudgesRoster}
          loading={loading}
          onRefresh={() => loadData(false)}
        />

        {/* 5. Pagination Bar */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "16px", color: "#888", fontSize: "12px" }}>
          <div>
            Showing Page <strong>{page}</strong> of <strong>{totalPages}</strong> ({totalCount} total memes)
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              style={{ background: "#222", border: "1px solid #444", color: "#fff", padding: "6px 12px", cursor: page <= 1 ? "not-allowed" : "pointer" }}
            >
              ← PREVIOUS
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              style={{ background: "#222", border: "1px solid #444", color: "#fff", padding: "6px 12px", cursor: page >= totalPages ? "not-allowed" : "pointer" }}
            >
              NEXT →
            </button>
          </div>
        </div>
      </div>

      {/* Integrity & Ghost Purge Modal */}
      {showIntegrityModal && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0, 0, 0, 0.85)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px"
          }}
        >
          <div
            style={{
              background: "#18181b",
              border: "2px solid #333",
              borderRadius: "8px",
              maxWidth: "700px",
              width: "100%",
              maxHeight: "85vh",
              overflowY: "auto",
              padding: "24px"
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
              <h2 className="curate-anton" style={{ margin: 0, fontSize: "18px", color: "#f4c300" }}>
                🛡️ DATABASE INTEGRITY & GHOST SCANNER
              </h2>
              <button
                type="button"
                onClick={() => setShowIntegrityModal(false)}
                style={{ background: "transparent", border: "none", color: "#aaa", fontSize: "18px", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>

            {integrityLoading ? (
              <div style={{ padding: "40px", textAlign: "center", color: "#888" }}>
                Scanning database for ghost rows and orphaned references...
              </div>
            ) : integrityReport ? (
              <div>
                <div
                  style={{
                    background: integrityReport.totalGhosts === 0 ? "rgba(52, 199, 89, 0.15)" : "rgba(255, 59, 48, 0.15)",
                    border: `1px solid ${integrityReport.totalGhosts === 0 ? "#34c759" : "#ff3b30"}`,
                    padding: "12px",
                    borderRadius: "4px",
                    marginBottom: "16px",
                    color: integrityReport.totalGhosts === 0 ? "#34c759" : "#ff3b30",
                    fontWeight: "bold"
                  }}
                >
                  {integrityReport.totalGhosts === 0
                    ? "✓ Database is 100% clean. Zero ghost rows detected."
                    : `⚠️ Detected ${integrityReport.totalGhosts} ghost rows across 9 audit classes.`}
                </div>

                <div style={{ fontSize: "12px", color: "#ccc", display: "grid", gap: "8px", marginBottom: "20px" }}>
                  {Object.entries(integrityReport.classes || {}).map(([key, count]: [string, any]) => (
                    <div key={key} style={{ display: "flex", justifyContent: "space-between", padding: "6px 10px", background: "#222" }}>
                      <span>Class ({key}):</span>
                      <strong>{count} ghosts</strong>
                    </div>
                  ))}
                </div>

                {integrityReport.totalGhosts > 0 && (
                  <button
                    type="button"
                    onClick={handlePurgeGhosts}
                    disabled={integrityPurging}
                    style={{
                      width: "100%",
                      background: "#ff3b30",
                      color: "#fff",
                      border: "none",
                      padding: "12px",
                      fontFamily: "Anton",
                      fontSize: "14px",
                      cursor: "pointer"
                    }}
                  >
                    {integrityPurging ? "PURGING GHOSTS..." : "⚡ PURGE ALL GHOST ROWS"}
                  </button>
                )}
              </div>
            ) : (
              <div style={{ color: "#888" }}>No report generated yet.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
