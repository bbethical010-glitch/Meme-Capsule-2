import {
  Menu,
  Pin,
  PinOff
} from "lucide-react";
import React, { ChangeEvent, FormEvent, useMemo, useState, useEffect, useCallback, useRef } from "react";
import {
  archiveBackendMeme,
  listBackendMemes,
  saveBackendMeme,
  syncR2ToD1,
  uploadBackendMemeFile,
  hardDeleteBackendMemes,
  fetchVaultMemes,
  fetchDriveNotificationsApi,
  type VaultViewMode,
  type VaultStats
} from "../lib/adminApi";
import {
  AdminMeme,
  detectMediaType,
  emptyAdminMeme,
  normalizeAdminMeme,
  parseTags,
  readAdminCollection,
  serializeTags,
  writeAdminCollection
} from "../lib/adminCollection";
import type { MemeInputMethod, MemeStatus, Rarity } from "../types";
import SqlRunner from "./sql-runner/SqlRunner";
const NotificationRoom = React.lazy(() => import("./NotificationRoom"));
import BulkIngestionWorkspace from "./BulkIngestionWorkspace";
import AutomationLogsTab from "./AutomationLogsTab";
import AppConfigPanel from "./AppConfigPanel";
import {
  CURATION_TOPICS,
  CURATION_TONES,
  CURATION_MECHANISMS,
  type CorpusStatus
} from "../curate/curateTypes";
import CorpusCategoryCards from "../components/CorpusCategoryCards";
import { useCorpusSummary } from "../hooks/useCorpusSummary";
import type { CorpusState } from "../types/corpus";
import "./admin.css";

const ImageEditorModal = React.lazy(() => import("../curate/editor/ImageEditorModal"));

type FormState = Omit<AdminMeme, "tags"> & {
  tags: string;
};

const ADMIN_TOKEN_KEY = "meme-capsule:admin-api-token";
const PAGE_SIZE = 25;

const toFormState = (meme: AdminMeme): FormState => ({
  ...meme,
  tags: serializeTags(meme.tags)
});

const fromFormState = (form: FormState): AdminMeme =>
  normalizeAdminMeme({
    ...form,
    tags: parseTags(form.tags),
    media_type: form.media_type || detectMediaType(form.url)
  });

interface MemeRowProps {
  meme: AdminMeme;
  backendMode: boolean;
  viewMode: VaultViewMode;
  onEdit: (meme: AdminMeme) => void;
  onDelete: (id: string) => void;
  onInspect: (meme: AdminMeme) => void;
  isSelected?: boolean;
  onToggleSelect?: (id: string) => void;
  isArchivedView?: boolean;
  onHardDelete?: (id: string) => void;
}

const MemeRow = React.memo(function MemeRow({
  meme,
  backendMode,
  viewMode,
  onEdit,
  onDelete,
  onInspect,
  isSelected,
  onToggleSelect,
  isArchivedView,
  onHardDelete
}: MemeRowProps) {
  const isExcluded = meme.curation_status === "excluded" || (meme as any).final_status === "excluded";
  const isNsfw = Boolean((meme as any).is_nsfw);

  return (
    <div
      className={`collection-row brutalist-border brutalist-shadow-black brutalist-interactive ${isSelected ? 'selected' : ''}`}
      onClick={() => onInspect(meme)}
      style={{ cursor: "pointer" }}
    >
      <div className="row-select" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          checked={isSelected || false}
          onChange={() => onToggleSelect && onToggleSelect(meme.id)}
          aria-label={`Select ${meme.title || meme.id}`}
        />
      </div>

      <div className="thumb brutalist-border-sm">
        {meme.media_type === "video" ? (
          <video src={meme.url} muted preload="metadata" />
        ) : (
          <img
            src={meme.url}
            alt={meme.title || "Meme preview"}
            loading="lazy"
            decoding="async"
            onError={(e) => {
              const target = e.currentTarget;
              target.style.display = "none";
              const parent = target.parentElement;
              if (parent && !parent.querySelector(".img-fallback")) {
                const fb = document.createElement("div");
                fb.className = "img-fallback";
                fb.style.cssText = "display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;width:100%;color:#ff3b30;font-size:10px;text-align:center;padding:4px;";
                fb.innerHTML = `<span class="material-symbols-outlined" style="font-size:22px;">broken_image</span><span>Missing</span>`;
                parent.appendChild(fb);
              }
            }}
          />
        )}
        <div className="overlay"></div>
        {!meme.url && <span className="material-symbols-outlined" style={{ zIndex: 2 }}>image</span>}
      </div>

      <div className="collection-meta">
        <h4 style={{ textDecoration: meme.corpus_status === "excluded" || meme.status === "archived" || isExcluded ? "line-through" : "none" }}>
          {meme.title || "Untitled Meme"}
        </h4>
        <div className="badge-row">
          {meme.corpus_status ? (
            <span className={`badge brutalist-border-sm ${meme.corpus_status}`}>
              {meme.corpus_status.toUpperCase()}
            </span>
          ) : isExcluded ? (
            <span className="badge brutalist-border-sm excluded">EXCLUDED</span>
          ) : (
            <span className={`badge brutalist-border-sm ${meme.status}`}>{meme.status}</span>
          )}
          {isNsfw && (
            <span
              className="badge brutalist-border-sm nsfw"
              style={{ background: "#dd0061", color: "#ffffff", borderColor: "#dd0061", fontWeight: 700 }}
            >
              NSFW
            </span>
          )}
          <span className="likes-count">
            <span className="material-symbols-outlined">favorite</span> {meme.likes_count ?? 0}
          </span>
        </div>
        <p className="row-id">ID: {meme.id}</p>
      </div>

      <div className="row-actions" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="brutalist-border-sm"
          title="Edit Meme"
          onClick={() => onEdit(meme)}
        >
          <span className="material-symbols-outlined">edit</span> Edit
        </button>
        <button
          type="button"
          className="delete-btn brutalist-border-sm"
          title={backendMode ? "Archive Meme" : "Delete Draft"}
          onClick={() => onDelete(meme.id)}
        >
          <span className="material-symbols-outlined">{backendMode ? "archive" : "delete"}</span>
          {backendMode ? "Archv" : "Del"}
        </button>
        {(isArchivedView || isExcluded) && onHardDelete && backendMode && (
          <button
            type="button"
            className="delete-btn brutalist-border-sm"
            style={{ backgroundColor: "#ff2a2a", color: "#fff" }}
            title="Permanently Delete (Hard Delete)"
            onClick={() => onHardDelete(meme.id)}
          >
            <span className="material-symbols-outlined">delete_forever</span>
            Hard Del
          </button>
        )}
      </div>
    </div>
  );
});

export default function AdminApp() {
  const [collection, setCollection] = useState<AdminMeme[]>(() => readAdminCollection());
  const [form, setForm] = useState<FormState>(() => toFormState(emptyAdminMeme()));
  const [editingOriginalId, setEditingOriginalId] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState(() => window.sessionStorage.getItem(ADMIN_TOKEN_KEY) || "");
  const [backendMode, setBackendMode] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncActionName, setSyncActionName] = useState("");
  const [notice, setNotice] = useState("Admin collection is local draft storage until the Cloudflare backend is connected.");
  const [backendConfig, setBackendConfig] = useState<{ hasR2PublicUrl?: boolean; hasDatabase?: boolean }>({});
  const [backendActiveCount, setBackendActiveCount] = useState<number | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [activeTab, setActiveTab] = useState<"vault" | "add" | "logs" | "sql" | "notifications" | "app-config">("vault");
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);

  // Phase 5: View Modes, Contextual Inspector, and Server Pagination
  const [viewMode, setViewMode] = useState<VaultViewMode>(() => {
    try {
      return (window.localStorage.getItem("mc_admin_vault_view_mode") as VaultViewMode) || "medium-grid";
    } catch {
      return "medium-grid";
    }
  });
  const [inspectedMeme, setInspectedMeme] = useState<AdminMeme | null>(null);
  const [pageSize, setPageSize] = useState<number>(50);
  const [totalFilteredCount, setTotalFilteredCount] = useState<number>(0);
  const [serverTotalPages, setServerTotalPages] = useState<number>(1);
  const [backendStats, setBackendStats] = useState<VaultStats | null>(null);
  const [vaultBatchId, setVaultBatchId] = useState<string | null>(null);

  // Reactively increment top-level collection counters when an upload succeeds
  const handleReactiveMemeIngested = useCallback((_meme: { id: string; title: string }) => {
    setBackendStats((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        drafts: prev.drafts + 1,
        total: prev.total + 1
      };
    });
  }, []);

  // Filtering & Pagination
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState(searchTerm);
  const { summary: corpusSummary, refresh: refreshCorpusSummary } = useCorpusSummary(adminToken, { autoFetch: false });
  const [statusFilter, setStatusFilter] = useState<"all" | "draft" | "archive" | "active" | "conflict" | "excluded">("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Resizable Details Drawer State & Canvas Image Editor State
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem("mc_admin_vault_panel_width");
      return saved ? Math.max(320, Math.min(750, parseInt(saved, 10))) : 420;
    } catch {
      return 420;
    }
  });
  const [isResizing, setIsResizing] = useState(false);
  const [editingWithImageEditor, setEditingWithImageEditor] = useState<AdminMeme | null>(null);

  // Instant In-Panel Curation State
  const [curationAction, setCurationAction] = useState<CorpusStatus>("keep");
  const [curationTopics, setCurationTopics] = useState<string[]>([]);
  const [curationTone, setCurationTone] = useState<string | null>(null);
  const [curationMechanisms, setCurationMechanisms] = useState<string[]>([]);
  const [curationDuplicateOf, setCurationDuplicateOf] = useState("");
  const [curatorNote, setCuratorNote] = useState("");
  const [isSavingCuration, setIsSavingCuration] = useState(false);

  useEffect(() => {
    if (!inspectedMeme) return;
    const currentStatus = (inspectedMeme as any).final_status || (inspectedMeme as any).curation_status;
    if (["keep", "excluded", "duplicate", "review_later"].includes(currentStatus)) {
      setCurationAction(currentStatus as CorpusStatus);
    } else {
      setCurationAction("keep");
    }
    const topics = (inspectedMeme as any).topics;
    setCurationTopics(Array.isArray(topics) ? topics : []);
    setCurationTone((inspectedMeme as any).tone || null);
    const mechs = (inspectedMeme as any).humour_mechanisms;
    setCurationMechanisms(Array.isArray(mechs) ? mechs : []);
    setCurationDuplicateOf((inspectedMeme as any).duplicate_of || "");
    setCuratorNote((inspectedMeme as any).curator_note || "");
  }, [inspectedMeme]);

  const handleSplitterMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  };

  useEffect(() => {
    if (!isResizing) return;
    const onMouseMove = (e: MouseEvent) => {
      const newWidth = Math.max(320, Math.min(750, window.innerWidth - e.clientX));
      setPanelWidth(newWidth);
    };
    const onMouseUp = () => {
      setIsResizing(false);
      try {
        window.localStorage.setItem("mc_admin_vault_panel_width", String(panelWidth));
      } catch {
        // Ignore
      }
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [isResizing, panelWidth]);

  const handleToggleNsfw = async (meme: AdminMeme) => {
    const nextNsfw = !Boolean((meme as any).is_nsfw);
    const optimisticMeme = { ...meme, is_nsfw: nextNsfw ? 1 : 0 };
    // Optimistic state update before awaiting server response
    setCollection((prev) => prev.map((m) => (m.id === meme.id ? optimisticMeme : m)));
    if (inspectedMeme?.id === meme.id) setInspectedMeme(optimisticMeme);
    setNotice(`Meme ${meme.id} marked as ${nextNsfw ? "NSFW" : "SAFE"}.`);

    try {
      const res = await fetch("/api/curate/nsfw", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`
        },
        body: JSON.stringify({ meme_id: meme.id, is_nsfw: nextNsfw })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to update NSFW flag.");
    } catch (err) {
      // Roll back optimistic state on rejection
      setCollection((prev) => prev.map((m) => (m.id === meme.id ? meme : m)));
      if (inspectedMeme?.id === meme.id) setInspectedMeme(meme);
      setNotice(`Error toggling NSFW (reverted): ${err instanceof Error ? err.message : "Request failed."}`);
    }
  };

  const handleForceRemove = async (memeId: string) => {
    if (!window.confirm(`Permanently force remove meme ${memeId}? This purges the R2 object and all database records immediately. Non-undoable.`)) {
      return;
    }
    try {
      const res = await fetch("/api/curate/force-remove", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`
        },
        body: JSON.stringify({ meme_id: memeId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to force remove meme.");
      setCollection((prev) => prev.filter((m) => m.id !== memeId));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(memeId);
        return next;
      });
      setInspectedMeme(null);
      setTotalFilteredCount((c) => Math.max(0, c - 1));
      setNotice(`Meme ${memeId} permanently force-removed from R2 and database.`);
      refreshCorpusSummary();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Error during force remove.");
    }
  };

  const handleSaveCuration = async (meme: AdminMeme) => {
    const optimisticMeme = {
      ...meme,
      curation_status: curationAction,
      topics: curationTopics,
      tone: curationTone,
      humour_mechanisms: curationMechanisms,
      duplicate_of: curationDuplicateOf,
      curator_note: curatorNote
    };
    setCollection((prev) => prev.map((m) => (m.id === meme.id ? optimisticMeme : m)));
    setInspectedMeme(optimisticMeme);
    setIsSavingCuration(true);

    try {
      const res = await fetch("/api/curate/save", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`
        },
        body: JSON.stringify({
          meme_id: meme.id,
          corpus_status: curationAction,
          duplicate_of: curationAction === "duplicate" ? curationDuplicateOf.trim() : null,
          topics: curationTopics,
          tone: curationTone,
          humour_mechanisms: curationMechanisms,
          curator_note: curatorNote.trim() || null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to save curation.");
      const settled = Boolean(data.consensus?.settled);
      const outcome = data.consensus?.outcome;
      const updatedMeme = {
        ...optimisticMeme,
        final_status: settled ? (outcome === "active" ? "keep" : outcome || curationAction) : meme.final_status,
        curation_status: settled ? (outcome === "active" ? "keep" : outcome || curationAction) : meme.curation_status
      };
      setCollection((prev) => prev.map((m) => (m.id === meme.id ? updatedMeme : m)));
      setInspectedMeme(updatedMeme);
      if (settled) {
        setNotice(`Vote saved & 3-judge consensus settled for ${meme.id}: ${String(outcome).toUpperCase()} (${data.consensus?.split || ""}).`);
        await loadBackend(currentPage, pageSize, { includeStats: false, syncSummary: true, freshSummary: false });
      } else {
        setNotice(`Human judge vote recorded for ${meme.id} (${curationAction.toUpperCase()} — ${data.consensus?.split || "pending"} awaiting remaining judges).`);
      }
    } catch (err) {
      // Roll back optimistic state on rejection
      setCollection((prev) => prev.map((m) => (m.id === meme.id ? meme : m)));
      setInspectedMeme(meme);
      setNotice(`Error saving curation (reverted): ${err instanceof Error ? err.message : "Request failed."}`);
    } finally {
      setIsSavingCuration(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
      setCurrentPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const handleViewModeChange = (mode: VaultViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem("mc_admin_vault_view_mode", mode);
    } catch {
      // Ignore
    }
  };

  // Clear selections when filter changes
  useEffect(() => {
    setSelectedIds(new Set());
  }, [statusFilter, searchTerm]);

  useEffect(() => {
    if (adminToken.trim()) {
      loadBackend();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stats = useMemo(() => {
    if (backendStats && backendMode) {
      return backendStats;
    }
    let active = 0;
    let drafts = 0;
    let uncurated = 0;
    let excluded = 0;
    let nsfw = 0;
    for (const m of collection) {
      if ((m as any).is_nsfw) nsfw++;
      if (m.status === "active") active++;
      else if (m.status === "draft") drafts++;
      else if (m.curation_status === "excluded" || (m as any).final_status === "excluded") excluded++;
      else uncurated++; // status === "archived" and not excluded
    }
    return { active, drafts, archived: uncurated, excluded, nsfw, total: collection.length };
  }, [collection, backendStats, backendMode]);

  // Filtered and paginated list for instantaneous UI responsiveness
  const filteredCollection = useMemo(() => {
    if (backendMode) return collection;
    const term = searchTerm.toLowerCase().trim();
    return collection.filter((meme) => {
      if (statusFilter === "active" && meme.status !== "active") return false;
      if (statusFilter === "draft" && meme.status !== "draft") return false;
      if (statusFilter === "excluded" && meme.curation_status !== "excluded") return false;
      if (statusFilter === "archive" && (meme.status !== "archived" || meme.curation_status === "excluded")) return false;
      if (statusFilter === "conflict" && (meme as any).corpus_status !== "conflict") return false;

      if (!term) return true;
      return (
        (meme.title && meme.title.toLowerCase().includes(term)) ||
        (meme.id && meme.id.toLowerCase().includes(term)) ||
        (meme.category && meme.category.toLowerCase().includes(term)) ||
        (meme.tags && meme.tags.some((t) => t.toLowerCase().includes(term)))
      );
    });
  }, [collection, searchTerm, statusFilter, backendMode]);

  const totalPages = backendMode
    ? Math.max(1, serverTotalPages)
    : Math.max(1, Math.ceil(filteredCollection.length / pageSize));

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(1);
    }
  }, [totalPages, currentPage]);

  const paginatedMemes = useMemo(() => {
    if (backendMode) {
      return collection;
    }
    const start = (currentPage - 1) * pageSize;
    return filteredCollection.slice(start, start + pageSize);
  }, [backendMode, collection, filteredCollection, currentPage, pageSize]);

  const updateCollection = (nextCollection: AdminMeme[], message: string) => {
    setCollection(nextCollection);
    writeAdminCollection(nextCollection);
    setNotice(message);
  };

  const updateForm = (key: keyof FormState, value: string | number) => {
    setForm((current) => ({
      ...current,
      [key]: value
    }));
  };

  const resetForm = () => {
    setForm(toFormState(emptyAdminMeme()));
    setEditingOriginalId(null);
  };

  const handleUrlInput = (inputMethod: MemeInputMethod, value: string) => {
    setForm((current) => ({
      ...current,
      input_method: inputMethod,
      url: value,
      storage_path: "",
      source_link: value,
      media_type: detectMediaType(value)
    }));
  };

  const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (backendMode && adminToken) {
      setIsSyncing(true);
      setSyncActionName("Uploading file...");
      try {
        const uploaded = await uploadBackendMemeFile(adminToken, file);
        setForm((current) => ({
          ...current,
          title: current.title || file.name.replace(/\.[^.]+$/, ""),
          url: uploaded.url,
          storage_path: uploaded.storage_path,
          source_link: uploaded.source_link,
          input_method: "upload",
          media_type: uploaded.media_type
        }));
        setNotice("File uploaded to Cloudflare R2. Review details, then save the meme.");
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Backend upload failed.");
      } finally {
        setIsSyncing(false);
        setSyncActionName("");
      }
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const fileUrl = String(reader.result || "");
      setForm((current) => ({
        ...current,
        title: current.title || file.name.replace(/\.[^.]+$/, ""),
        url: fileUrl,
        storage_path: "",
        source_link: file.name,
        input_method: "upload",
        media_type: file.type.startsWith("video/") ? "video" : "image"
      }));
      setNotice("File loaded as a local draft preview.");
    };
    reader.readAsDataURL(file);
  };

  const saveToken = () => {
    window.sessionStorage.setItem(ADMIN_TOKEN_KEY, adminToken);
    setNotice("Admin token saved for this browser session.");
    refreshCorpusSummary();
  };

  const loadBackend = useCallback(async (
    targetPage = currentPage,
    targetPerPage = pageSize,
    options?: { includeStats?: boolean; syncSummary?: boolean; freshSummary?: boolean }
  ) => {
    if (!adminToken.trim()) {
      setNotice("Enter your admin API token before loading the backend.");
      return;
    }

    const includeStats = options?.includeStats ?? false;
    const shouldSyncSummary = options?.syncSummary ?? true;
    const freshSummary = options?.freshSummary ?? false;

    setIsSyncing(true);
    setSyncActionName("Connecting backend...");
    try {
      window.sessionStorage.setItem(ADMIN_TOKEN_KEY, adminToken);

      const statusParam = statusFilter === "all" ? undefined : statusFilter;
      const curationParam = undefined;

      const data = await fetchVaultMemes(adminToken, {
        batch_id: vaultBatchId || undefined,
        page: targetPage,
        per_page: targetPerPage,
        q: debouncedSearch.trim() || undefined,
        status: statusParam as any,
        curation_status: curationParam,
        stats: includeStats
      });

      setBackendMode(true);
      setCollection(data.memes.map(normalizeAdminMeme));
      setTotalFilteredCount(data.pagination.total_count);
      setServerTotalPages(data.pagination.total_pages);
      if (data.stats) {
        setBackendStats(data.stats);
        const activeCount = data.stats.active ?? data.memes.filter((m: any) => m.status === "active").length;
        setBackendActiveCount(activeCount);
      }
      setBackendConfig(data.config || {});

      setNotice(`Backend connected. ${data.memes.length} memes loaded (Total matching: ${data.pagination.total_count}).`);
      if (shouldSyncSummary) {
        refreshCorpusSummary(freshSummary);
      }
      fetchDriveNotificationsApi(adminToken, 5)
        .then((n) => setUnreadAlertsCount(n.unread_count || 0))
        .catch(() => undefined);
    } catch (error) {
      setBackendMode(false);
      setNotice(error instanceof Error ? error.message : "Unable to load backend collection.");
    } finally {
      setIsSyncing(false);
      setSyncActionName("");
    }
  }, [adminToken, currentPage, pageSize, statusFilter, debouncedSearch, vaultBatchId, refreshCorpusSummary]);

  const handleAutoRefresh = useCallback(async () => {
    if (!adminToken.trim()) return;
    try {
      await loadBackend(currentPage, pageSize, { includeStats: false, syncSummary: true, freshSummary: true });
    } catch {
      // Silent error on background auto-refresh
    }
  }, [adminToken, loadBackend, currentPage, pageSize]);

  useEffect(() => {
    if (backendMode && adminToken.trim()) {
      // Passive pagination / search / filter changes do not need to recount the entire corpus on every keystroke or page turn.
      loadBackend(currentPage, pageSize, { includeStats: false, syncSummary: false });
    }
  }, [currentPage, pageSize, statusFilter, debouncedSearch, vaultBatchId]);

  // Intercept Ctrl+R / Cmd+R to refresh admin data without browser page reload, but allow Ctrl+Shift+R for hard browser reload
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.shiftKey) return; // Allow hard reload
      if ((e.ctrlKey || e.metaKey) && (e.key === "r" || e.key === "R")) {
        e.preventDefault();
        handleAutoRefresh();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleAutoRefresh]);

  const useLocalMode = () => {
    setCollection(readAdminCollection());
    setBackendMode(false);
    setNotice("Switched to local draft mode.");
  };

  const syncStopRequestedRef = useRef(false);

  const handleSyncR2 = async () => {
    if (!adminToken.trim() || isSyncing) return;

    syncStopRequestedRef.current = false;
    setIsSyncing(true);
    setSyncActionName("Syncing R2 bucket...");

    let cursor: string | null = null;
    let startAfter: string | null = null;
    let phase: "r2" | "verify_drafts" = "r2";
    let totalAdded = 0;
    let totalRejected = 0;
    let totalSkipped = 0;
    let totalDraftsVerified = 0;
    let totalDraftsFailed = 0;
    let rounds = 0;

    try {
      while (!syncStopRequestedRef.current && rounds < 400) {
        rounds++;
        const result = await syncR2ToD1(adminToken, {
          cursor,
          start_after: startAfter,
          phase
        });

        totalAdded += result.added || 0;
        totalRejected += result.rejected || 0;
        totalSkipped += result.skipped || 0;
        totalDraftsVerified += result.drafts_verified || 0;
        totalDraftsFailed += result.drafts_failed || 0;

        const progressMsg =
          result.next_phase === "verify_drafts"
            ? `R2 scan done (+${totalAdded} added). Verifying drafts (${result.unverified_drafts_remaining ?? 0} remaining)...`
            : `Syncing R2 (${rounds} pass): +${totalAdded} added, ${totalSkipped} skipped, ${totalDraftsVerified} drafts verified...`;
        setSyncActionName("Syncing R2...");
        setNotice(progressMsg);

        if (!result.has_more || result.next_phase === "done") {
          break;
        }

        phase = result.next_phase === "verify_drafts" ? "verify_drafts" : "r2";
        cursor = result.next_cursor || null;
        startAfter = result.next_start_after || null;
      }

      setNotice(
        `✅ R2 Sync completed: +${totalAdded} new Draft meme(s) indexed, ${totalDraftsVerified} draft(s) hash-verified, ${totalRejected + totalDraftsFailed} rejected/failed, ${totalSkipped} already in D1.`
      );
      await loadBackend(1, pageSize, { includeStats: false, syncSummary: true, freshSummary: false });
    } catch (error) {
      setNotice(
        error instanceof Error
          ? `R2 sync stopped: ${error.message} (+${totalAdded} added before error)`
          : "R2 sync failed."
      );
    } finally {
      setIsSyncing(false);
      setSyncActionName("");
    }
  };

  const [isExecutingDraftAction, setIsExecutingDraftAction] = useState(false);

  const handleRunAiJudgeDrafts = async () => {
    if (!adminToken) {
      setNotice("Admin API token is required to run AI Judge.");
      return;
    }
    setIsExecutingDraftAction(true);
    let totalPromoted = 0;
    let totalFailed = 0;
    const isTargeted = selectedIds.size > 0;
    let passes = 0;

    try {
      while (passes < 60) {
        passes++;
        setNotice(`Running AI Judge on verified drafts (pass ${passes}, promoted ${totalPromoted})...`);
        const res = await fetch("/api/admin/intake/run-ai?limit=25", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
            "X-Admin-Token": adminToken
          },
          body: JSON.stringify({
            meme_ids: isTargeted ? Array.from(selectedIds) : undefined
          })
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed running AI judge.");
        }
        totalPromoted += Number(data.promoted || 0);
        totalFailed += Number(data.failed || 0);
        if (isTargeted || !data.promoted || Number(data.remaining || 0) === 0) {
          break;
        }
      }
      setNotice(`AI Judge completed: ${totalPromoted} promoted to Archive, ${totalFailed} skipped/unverified.`);
      await loadBackend(currentPage, pageSize, { includeStats: false, syncSummary: true, freshSummary: false });
    } catch (err: any) {
      setNotice(err?.message || "Error running AI Judge.");
    } finally {
      setIsExecutingDraftAction(false);
    }
  };

  const handleVerifyIntakeDrafts = async () => {
    if (!adminToken) {
      setNotice("Admin API token is required to verify intake.");
      return;
    }
    setIsExecutingDraftAction(true);
    let totalVerified = 0;
    let totalRejected = 0;
    let lastRemaining = 0;
    let passes = 0;

    try {
      while (passes < 200) {
        passes++;
        setNotice(`Verifying draft R2 hashes (pass ${passes}, ${totalVerified} verified so far)...`);
        const res = await fetch("/api/admin/intake/verify?limit=5", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
            "X-Admin-Token": adminToken
          },
          body: JSON.stringify({})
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
      setNotice(
        `Intake verification completed: ${totalVerified} verified, ${totalRejected} rejected (${lastRemaining} remaining unverified).`
      );
      await loadBackend(currentPage, pageSize, { includeStats: false, syncSummary: true, freshSummary: false });
    } catch (err: any) {
      setNotice(err?.message || "Error verifying intake.");
    } finally {
      setIsExecutingDraftAction(false);
    }
  };

  const handleClassifyLegacyCorpus = async () => {
    if (!adminToken) {
      setNotice("Admin API token is required to classify legacy corpus.");
      return;
    }
    if (!window.confirm("Run legacy classification migration? This will classify legacy memes into active, archive, conflict, and excluded based on consensus and AI review.")) {
      return;
    }
    setIsExecutingDraftAction(true);
    setNotice("Classifying legacy corpus (moving from default draft to active, archive, conflict, excluded)...");
    try {
      const res = await fetch("/api/admin/corpus/migrate-legacy", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
          "X-Admin-Token": adminToken
        }
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed running legacy migration.");
      }
      setNotice(`Migration successful! New distribution: ${data.after.active} Active, ${data.after.archive} Archive, ${data.after.conflict} Conflict, ${data.after.excluded} Excluded, ${data.after.draft} Draft.`);
      await loadBackend(currentPage, pageSize, { includeStats: false, syncSummary: true, freshSummary: false });
    } catch (err: any) {
      setNotice(err?.message || "Error running legacy migration.");
    } finally {
      setIsExecutingDraftAction(false);
    }
  };

  const handlePurgeGhostRows = async () => {
    if (!adminToken) {
      setNotice("Admin API token is required to purge ghost rows.");
      return;
    }
    if (!window.confirm("Machine 7 (Recycling Furnace): Permanently purge all ghost rows whose physical file is missing from R2? This will remove broken records and synchronize D1 with the physical R2 bucket.")) {
      return;
    }
    setIsExecutingDraftAction(true);
    setNotice("Machine 7 Furnace: Reconciling R2 bucket and purging ghost rows...");
    try {
      const res = await fetch("/api/admin/corpus/reconcile-r2", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
          "X-Admin-Token": adminToken
        }
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed purging ghost rows.");
      }
      setNotice(`Machine 7 Furnace complete! Vanished ${data.purged_count} ghost rows. Clean Total Corpus: ${data.after_summary.total}.`);
      await loadBackend(currentPage, pageSize, { includeStats: false, syncSummary: true, freshSummary: false });
    } catch (err: any) {
      setNotice(err?.message || "Error running ghost purge.");
    } finally {
      setIsExecutingDraftAction(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const meme = fromFormState(form);

    if (!meme.url) {
      setNotice("Add a direct URL, Google Drive link, or uploaded file first.");
      return;
    }

    const idConflict = collection.some(
      (existing) => existing.id === meme.id && existing.id !== editingOriginalId
    );
    if (idConflict) {
      setNotice("That meme ID already exists. Use a unique ID before saving.");
      return;
    }

    if (backendMode) {
      if (!adminToken.trim()) {
        setNotice("Backend mode needs an admin API token.");
        return;
      }

      setIsSyncing(true);
      setSyncActionName("Saving meme...");
      try {
        const savedMeme = normalizeAdminMeme(
          await saveBackendMeme(adminToken, meme, editingOriginalId)
        );
        const nextCollection = editingOriginalId
          ? collection.map((existing) => (existing.id === editingOriginalId ? savedMeme : existing))
          : [savedMeme, ...collection];
        setCollection(nextCollection);

        const nextActiveCount = nextCollection.filter((m) => m.status === "active").length;
        setBackendActiveCount(nextActiveCount);

        setNotice(editingOriginalId ? "Meme saved to Cloudflare D1." : "Meme added to Cloudflare D1.");
        resetForm();
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Backend save failed.");
      } finally {
        setIsSyncing(false);
        setSyncActionName("");
      }
      return;
    }

    const nextCollection = editingOriginalId
      ? collection.map((existing) => (existing.id === editingOriginalId ? meme : existing))
      : [meme, ...collection];

    updateCollection(
      nextCollection,
      editingOriginalId ? "Meme details updated." : "Meme added to collection."
    );
    resetForm();
  };

  const editMeme = useCallback((meme: AdminMeme) => {
    setEditingOriginalId(meme.id);
    setForm(toFormState(meme));
    setActiveTab("vault");
    setIsMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const deleteMeme = useCallback(async (id: string) => {
    if (backendMode) {
      if (!adminToken.trim()) {
        setNotice("Backend mode needs an admin API token.");
        return;
      }

      const prevMeme = collection.find((m) => m.id === id) || null;
      if (prevMeme) {
        setCollection((current) =>
          current.map((meme) => (meme.id === id ? { ...meme, status: "archived", corpus_status: "archive" } : meme))
        );
      }
      setNotice("Archiving meme in Cloudflare...");
      try {
        const archived = normalizeAdminMeme(await archiveBackendMeme(adminToken, id));
        setCollection((current) => current.map((meme) => (meme.id === id ? archived : meme)));
        setNotice("Meme archived in Cloudflare.");
      } catch (error) {
        if (prevMeme) {
          setCollection((current) => current.map((meme) => (meme.id === id ? prevMeme : meme)));
        }
        setNotice(`Backend archive failed (reverted): ${error instanceof Error ? error.message : "Request failed."}`);
      }
      if (editingOriginalId === id) {
        resetForm();
      }
      return;
    }

    updateCollection(
      collection.filter((meme) => meme.id !== id),
      "Meme deleted from local admin collection."
    );
    if (editingOriginalId === id) {
      resetForm();
    }
  }, [backendMode, adminToken, editingOriginalId, collection]);

  const hardDeleteMemes = useCallback(async (ids: string[]) => {
    if (!backendMode || !adminToken.trim() || ids.length === 0) return;

    if (!window.confirm(`Are you absolutely sure you want to PERMANENTLY delete ${ids.length} meme(s) from D1 and R2? This action is irreversible.`)) {
      return;
    }

    setIsSyncing(true);
    setSyncActionName(`Hard-deleting ${ids.length} meme(s)...`);
    try {
      const res = await hardDeleteBackendMemes(adminToken, ids);
      if (res.success) {
        let msg = `Successfully permanently deleted ${res.deletedCount} meme(s).`;
        if ((res as any).failedR2 && (res as any).failedR2.length > 0) {
          msg += ` Warning: ${(res as any).failedR2.length} item(s) had R2 deletion issues.`;
        }
        setNotice(msg);
        setSelectedIds(new Set());
        setInspectedMeme(null);
        await loadBackend(currentPage, pageSize, { includeStats: false, syncSummary: true, freshSummary: false });
      } else {
        setNotice("Hard delete returned unsuccessful response.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Backend hard delete failed.");
    } finally {
      setIsSyncing(false);
      setSyncActionName("");
    }
  }, [backendMode, adminToken, loadBackend, currentPage, pageSize]);

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleSelectAll = useCallback(() => {
    if (selectedIds.size === paginatedMemes.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(paginatedMemes.map((m) => m.id)));
    }
  }, [paginatedMemes, selectedIds.size]);

  const exportCollection = () => {
    const blob = new Blob([JSON.stringify(collection, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "meme-collection.json";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const selectAdminView = (view: "vault" | "add" | "logs" | "sql" | "notifications" | "app-config") => {
    setActiveTab(view);
    setIsMobileNavOpen(false);
    if (view === "add") {
      resetForm();
    }
  };

  const openWorkspaceRoute = (path: string) => {
    setIsMobileNavOpen(false);
    window.location.assign(path);
  };

  return (
    <main className="admin-shell">
      <header className="top-app-bar">
        <div className="title-area">
          <button
            type="button"
            className="admin-menu-button brutalist-border-sm brutalist-interactive"
            aria-label={isMobileNavOpen ? "Close admin navigation" : "Open admin navigation"}
            aria-expanded={isMobileNavOpen}
            aria-controls="admin-navigation"
            onClick={() => {
              if (window.matchMedia("(max-width: 1024px)").matches) {
                setIsMobileNavOpen((open) => !open);
              } else {
                setIsSidebarCollapsed((collapsed) => !collapsed);
              }
            }}
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <span className="title-text">MEME CAPSULE ADMIN</span>
        </div>
        <div className="header-actions">
          <div className="backend-pill">
            <span>{backendMode ? "BACKEND MODE" : "LOCAL MODE"}</span>
            <div className={`status-dot ${backendMode ? "active" : ""}`}></div>
          </div>
          <div className="token-input">
            <span className="material-symbols-outlined">key</span>
            <input
              type="password"
              placeholder="API TOKEN..."
              value={adminToken}
              onChange={(e) => setAdminToken(e.target.value)}
            />
          </div>
          <button
            onClick={() => handleAutoRefresh()}
            className="icon-btn brutalist-interactive"
            title="Refresh Data (Ctrl+R)"
            disabled={isSyncing}
            style={{
              background: "#222",
              border: "1px solid #f4c300",
              color: "#f4c300",
              padding: "6px 12px",
              fontFamily: "Anton",
              fontSize: "12px",
              cursor: isSyncing ? "wait" : "pointer",
              display: "flex",
              alignItems: "center",
              gap: "4px"
            }}
          >
            <span>🔄</span>
            {isSyncing ? "SYNCING..." : "REFRESH (Ctrl+R)"}
          </button>
          <button
            onClick={adminToken ? () => loadBackend(currentPage, pageSize, { includeStats: false, syncSummary: true, freshSummary: true }) : saveToken}
            className="icon-btn brutalist-interactive"
            title="Sync / Load Backend"
            disabled={isSyncing}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--primary)",
              cursor: isSyncing ? "wait" : "pointer"
            }}
          >
            <span
              className="material-symbols-outlined"
              style={{
                animation: isSyncing ? "spin 1s linear infinite" : "none",
                display: "inline-block"
              }}
            >
              sync
            </span>
          </button>
        </div>
      </header>

      <div className="main-layout">
        {isMobileNavOpen && (
          <button
            type="button"
            className="admin-nav-backdrop"
            aria-label="Close admin navigation"
            onClick={() => setIsMobileNavOpen(false)}
          />
        )}
        <nav id="admin-navigation" className={`nav-drawer ${isSidebarCollapsed ? "is-collapsed" : ""} ${isMobileNavOpen ? "mobile-open" : ""}`} aria-label="Admin console navigation">
          <div className="nav-drawer-heading">
            <h2>ADMIN CONSOLE</h2>
            <button
              type="button"
              className="nav-pin-button brutalist-border-sm brutalist-interactive"
              aria-label={isSidebarCollapsed ? "Expand admin navigation" : "Collapse admin navigation"}
              aria-expanded={!isSidebarCollapsed}
              title={isSidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
              onClick={() => setIsSidebarCollapsed((collapsed) => !collapsed)}
            >
              {isSidebarCollapsed ? <Pin size={16} aria-hidden="true" /> : <PinOff size={16} aria-hidden="true" />}
            </button>
          </div>
          <div className="nav-groups">
            <section className="nav-group" aria-labelledby="collection-nav-heading">
              <h3 id="collection-nav-heading" className="nav-group-title">Collection</h3>
              <ul>
                <li>
                  <button type="button" className={activeTab === "vault" ? "active" : ""} onClick={() => selectAdminView("vault")} title="Meme Vault" aria-label="Meme Vault" aria-current={activeTab === "vault" ? "page" : undefined}>
                    <span className="material-symbols-outlined" aria-hidden="true">dashboard</span>
                    <span className="nav-label">Meme Vault</span>
                  </button>
                </li>
                <li>
                  <button type="button" className={activeTab === "add" ? "active" : ""} onClick={() => selectAdminView("add")} title="Add Memes" aria-label="Add Memes" aria-current={activeTab === "add" ? "page" : undefined}>
                    <span className="material-symbols-outlined" aria-hidden="true">add_photo_alternate</span>
                    <span className="nav-label">Add Memes</span>
                  </button>
                </li>
              </ul>
            </section>

            <section className="nav-group" aria-labelledby="curation-nav-heading">
              <h3 id="curation-nav-heading" className="nav-group-title">Curation</h3>
              <ul>
                <li>
                  <button type="button" onClick={() => openWorkspaceRoute("/curate")} title="Human Curation" aria-label="Human Curation">
                    <span className="material-symbols-outlined" aria-hidden="true">how_to_vote</span>
                    <span className="nav-label">Human Curation</span>
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => openWorkspaceRoute("/ai-judge")} title="AI Judge Workflow" aria-label="AI Judge Workflow">
                    <span className="material-symbols-outlined" aria-hidden="true">psychology</span>
                    <span className="nav-label">AI Judge Workflow</span>
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => openWorkspaceRoute("/reports")} title="Reports and Moderation" aria-label="Reports and Moderation">
                    <span className="material-symbols-outlined" aria-hidden="true">flag</span>
                    <span className="nav-label">Reports / Moderation</span>
                  </button>
                </li>
              </ul>
            </section>

            <section className="nav-group" aria-labelledby="operations-nav-heading">
              <h3 id="operations-nav-heading" className="nav-group-title">Operations</h3>
              <ul>
                <li>
                  <button type="button" className={activeTab === "logs" ? "active" : ""} onClick={() => selectAdminView("logs")} title="Notifications & Logs" aria-label="Notifications & Logs" aria-current={activeTab === "logs" ? "page" : undefined}>
                    <span className="material-symbols-outlined" aria-hidden="true">monitor_heart</span>
                    <span className="nav-label">
                      Notifications & Logs
                      {unreadAlertsCount > 0 && (
                        <span style={{ marginLeft: "6px", background: "#ff3b30", color: "#fff", padding: "1px 6px", fontSize: "10px", borderRadius: "99px", fontWeight: 900 }}>
                          {unreadAlertsCount}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
                <li>
                  <button type="button" className={activeTab === "notifications" ? "active" : ""} onClick={() => selectAdminView("notifications")} title="Push Notifications" aria-label="Push Notifications" aria-current={activeTab === "notifications" ? "page" : undefined}>
                    <span className="material-symbols-outlined" aria-hidden="true">notifications</span>
                    <span className="nav-label">Push Notifications</span>
                  </button>
                </li>
                <li>
                  <button type="button" className={activeTab === "app-config" ? "active" : ""} onClick={() => selectAdminView("app-config")} title="App Version Gate" aria-label="App Version Gate" aria-current={activeTab === "app-config" ? "page" : undefined}>
                    <span className="material-symbols-outlined" aria-hidden="true">system_update</span>
                    <span className="nav-label">App Version Gate</span>
                  </button>
                </li>
                <li>
                  <button type="button" className={activeTab === "sql" ? "active" : ""} onClick={() => selectAdminView("sql")} title="SQL Playground" aria-label="SQL Playground" aria-current={activeTab === "sql" ? "page" : undefined}>
                    <span className="material-symbols-outlined" aria-hidden="true">terminal</span>
                    <span className="nav-label">SQL Playground</span>
                  </button>
                </li>
                <li>
                  <button type="button" onClick={useLocalMode} title="Use Local Drafts" aria-label="Use Local Drafts">
                    <span className="material-symbols-outlined" aria-hidden="true">inventory_2</span>
                    <span className="nav-label">Use Local Drafts</span>
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={backendMode && !isSyncing ? handleSyncR2 : undefined}
                    disabled={!backendMode || isSyncing}
                    title="Sync R2 Files"
                    aria-label="Sync R2 Files"
                  >
                    <span
                      className="material-symbols-outlined"
                      aria-hidden="true"
                      style={{
                        animation: isSyncing && syncActionName.includes("R2") ? "spin 1s linear infinite" : "none"
                      }}
                    >
                      refresh
                    </span>
                    <span className="nav-label">{isSyncing && syncActionName.includes("R2") ? "Syncing R2..." : "Sync R2 Files"}</span>
                  </button>
                </li>
              </ul>
            </section>
          </div>
          <div className="sys-status">
            <p>SYSTEM UPTIME: 99.9%</p>
            <p>VERSION: 2.4.2-FAST</p>
          </div>
        </nav>

        <div className="content-canvas">
          {/* Canonical 5-State Corpus Category Cards */}
          <CorpusCategoryCards
            summary={corpusSummary}
            activeStateFilter={statusFilter}
            onSelectState={(st) => {
              setStatusFilter(st);
              setCurrentPage(1);
            }}
          />

          {notice && (
            <div
              className="brutalist-border-sm"
              style={{
                padding: "12px",
                background: "var(--surface-container-highest)",
                color: "var(--primary)",
                fontFamily: "monospace",
                display: "flex",
                alignItems: "center",
                gap: "8px"
              }}
            >
              <span className="material-symbols-outlined">info</span>
              <span>{notice}</span>
              {isSyncing && (
                <span style={{ marginLeft: "auto", color: "var(--secondary)", fontWeight: 700 }}>
                  ⏳ {syncActionName || "Processing..."}
                </span>
              )}
            </div>
          )}

          {/* Add Memes Workspace is kept permanently mounted in the DOM so active uploads and XHR workers never terminate on tab switch */}
          <div
            className="single-pane add-meme-layout"
            style={{ display: activeTab === "add" ? "block" : "none" }}
          >
            <BulkIngestionWorkspace
              adminToken={adminToken}
              backendMode={backendMode}
              onNotice={setNotice}
              onBackendChanged={loadBackend}
              onOpenVault={() => selectAdminView("vault")}
              onInspectBatch={(batchId) => {
                setVaultBatchId(batchId);
                selectAdminView("vault");
              }}
              onMemeIngested={handleReactiveMemeIngested}
            />
          </div>

          {activeTab === "sql" ? (
            <div
              style={{ background: "var(--background)", flex: 1, minHeight: "600px" }}
              className="brutalist-border brutalist-shadow-black"
            >
              <SqlRunner adminToken={adminToken} />
            </div>
          ) : activeTab === "logs" ? (
            <div className="brutalist-border brutalist-shadow-black" style={{ background: "var(--background)", flex: 1, minHeight: "600px" }}>
              <AutomationLogsTab adminToken={adminToken} onUnreadCountChange={setUnreadAlertsCount} />
            </div>
          ) : activeTab === "notifications" ? (
            <div className="brutalist-border brutalist-shadow-black" style={{ background: "var(--background)", flex: "0 0 auto", minWidth: 0 }}>
              <React.Suspense fallback={<p>Loading notifications…</p>}><NotificationRoom adminToken={adminToken} /></React.Suspense>
            </div>
          ) : activeTab === "app-config" ? (
            <div className="brutalist-border brutalist-shadow-black" style={{ background: "var(--background)", flex: "0 0 auto", minWidth: 0 }}>
              <AppConfigPanel adminToken={adminToken} onNotice={setNotice} />
            </div>
          ) : activeTab === "vault" ? (
            <div className={`split-pane ${editingOriginalId ? "" : "vault-single-pane"}`}>
              {/* LEFT PANE - VAULT */}
              <section className="left-pane">
                <div className="pane-header" style={{ flexDirection: "column", gap: "12px", alignItems: "stretch" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                      <h3>Meme Vault ({backendMode ? totalFilteredCount : filteredCollection.length})</h3>
                      {/* Five View Modes Selector */}
                      <div className="view-mode-selector" title="Vault View Modes">
                        {(
                          [
                            { id: "extra-large-grid", label: "XL Grid", icon: "photo_size_select_actual" },
                            { id: "medium-grid", label: "Medium", icon: "grid_view" },
                            { id: "compact-grid", label: "Compact", icon: "apps" },
                            { id: "list", label: "List", icon: "view_list" },
                            { id: "detailed-list", label: "Detailed", icon: "table_rows" }
                          ] as const
                        ).map((mode) => (
                          <button
                            key={mode.id}
                            type="button"
                            className={`view-mode-btn ${viewMode === mode.id ? "active" : ""}`}
                            onClick={() => handleViewModeChange(mode.id)}
                            title={`${mode.label} View Mode`}
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>{mode.icon}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                      <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                        {(["all", "draft", "archive", "active", "conflict", "excluded"] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => {
                              setStatusFilter(st);
                              setCurrentPage(1);
                            }}
                            className="brutalist-border-sm"
                            style={{
                              padding: "4px 8px",
                              fontSize: "11px",
                              fontWeight: 700,
                              textTransform: "uppercase",
                              background: statusFilter === st ? "var(--primary)" : "var(--surface)",
                              color: statusFilter === st ? "#ffffff" : "var(--on-surface)",
                              cursor: "pointer"
                            }}
                          >
                            {st.toUpperCase()}
                          </button>
                        ))}
                      </div>

                      {statusFilter === "draft" && (
                        <div style={{ display: "flex", gap: "6px", alignItems: "center", marginLeft: "4px" }}>
                          <button
                            type="button"
                            onClick={handleRunAiJudgeDrafts}
                            disabled={isExecutingDraftAction}
                            className="brutalist-border-sm"
                            style={{
                              padding: "4px 10px",
                              fontSize: "11px",
                              fontWeight: 700,
                              background: "#9b30ff",
                              color: "#fff",
                              border: "1px solid #c084fc",
                              cursor: isExecutingDraftAction ? "not-allowed" : "pointer"
                            }}
                            title="Run AI Judge manually on verified drafts (25 at a time)"
                          >
                            ⚡ RUN AI JUDGE
                          </button>
                          <button
                            type="button"
                            onClick={handleVerifyIntakeDrafts}
                            disabled={isExecutingDraftAction}
                            className="brutalist-border-sm"
                            style={{
                              padding: "4px 10px",
                              fontSize: "11px",
                              fontWeight: 700,
                              background: "#0284c7",
                              color: "#fff",
                              border: "1px solid #38bdf8",
                              cursor: isExecutingDraftAction ? "not-allowed" : "pointer"
                            }}
                            title="Verify intake files in R2 (MIME, SHA-256, Duplicates)"
                          >
                            🔍 VERIFY INTAKE
                          </button>
                          <button
                            type="button"
                            onClick={handleClassifyLegacyCorpus}
                            disabled={isExecutingDraftAction}
                            className="brutalist-border-sm"
                            style={{
                              padding: "4px 10px",
                              fontSize: "11px",
                              fontWeight: 700,
                              background: "#16a34a",
                              color: "#fff",
                              border: "1px solid #4ade80",
                              cursor: isExecutingDraftAction ? "not-allowed" : "pointer"
                            }}
                            title="Classify legacy draft memes into active, archive, conflict, and excluded"
                          >
                            🚀 CLASSIFY LEGACY CORPUS
                          </button>
                          <button
                            type="button"
                            onClick={handlePurgeGhostRows}
                            disabled={isExecutingDraftAction}
                            className="brutalist-border-sm"
                            style={{
                              padding: "4px 10px",
                              fontSize: "11px",
                              fontWeight: 700,
                              background: "#dc2626",
                              color: "#fff",
                              border: "1px solid #f87171",
                              cursor: isExecutingDraftAction ? "not-allowed" : "pointer"
                            }}
                            title="Machine 7: Purge all ghost rows whose physical image file is missing from R2"
                          >
                            🔥 PURGE GHOST ROWS
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {vaultBatchId && (
                    <div
                      className="brutalist-border-sm"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "8px",
                        background: "#ffe60022",
                        border: "1px solid #ffe600",
                        color: "#ffe600",
                        padding: "4px 10px",
                        fontSize: "11px",
                        fontFamily: "monospace",
                        fontWeight: 700,
                        alignSelf: "flex-start"
                      }}
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>filter_alt</span>
                      <span>Filtered by Batch: {vaultBatchId}</span>
                      <button
                        type="button"
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "#ffe600",
                          cursor: "pointer",
                          fontWeight: 900,
                          padding: "0 4px",
                          fontSize: "14px"
                        }}
                        onClick={() => setVaultBatchId(null)}
                        title="Clear batch filter"
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  {/* Search filter input & Per-Page Selector */}
                  <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                    <div style={{ flex: 1, position: "relative" }}>
                      <input
                        type="text"
                        placeholder="Quick search by title, ID, tag, category..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="brutalist-input"
                        style={{ width: "100%", padding: "8px 12px", boxSizing: "border-box" }}
                      />
                    </div>
                    {searchTerm && (
                      <button
                        type="button"
                        onClick={() => setSearchTerm("")}
                        className="brutalist-border-sm"
                        style={{
                          padding: "8px 12px",
                          background: "var(--surface-container-high)",
                          color: "var(--on-surface)",
                          cursor: "pointer"
                        }}
                      >
                        Clear
                      </button>
                    )}
                    <select
                      className="brutalist-input"
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setCurrentPage(1);
                      }}
                      style={{ padding: "8px 10px", fontWeight: 700, color: "var(--secondary)" }}
                      title="Items per page"
                    >
                      <option value={25}>25 / page</option>
                      <option value={50}>50 / page</option>
                      <option value={100}>100 / page</option>
                    </select>
                  </div>
                </div>

                {/* Archive Consensus Summary Strip (read-only from cached corpus summary) */}
                {statusFilter === "archive" && corpusSummary?.consensus_breakdown && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center", justifyContent: "space-between", marginBottom: "12px", padding: "10px 14px", background: "#141414", border: "2px solid #f4c300" }}>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center", fontSize: "12px" }}>
                      <strong style={{ color: "#f4c300", fontFamily: "var(--font-display)", letterSpacing: "0.04em" }}>
                        ARCHIVE VOTING STATUS:
                      </strong>
                      <span style={{ color: "#34c759", fontWeight: 700 }}>
                        2:0 Keep Ready: {corpusSummary.consensus_breakdown.majority_keep_ready.toLocaleString()}
                        {corpusSummary.consensus_breakdown.majority_keep_2_0_stale_7d > 0
                          ? ` (${corpusSummary.consensus_breakdown.majority_keep_2_0_stale_7d} >7d)`
                          : ""}
                      </span>
                      <span style={{ color: "#666" }}>|</span>
                      <span style={{ color: "#ff6961" }}>
                        2:0 Excl Lead: {corpusSummary.consensus_breakdown.majority_exclude_2_0.toLocaleString()}
                      </span>
                      <span style={{ color: "#666" }}>|</span>
                      <span style={{ color: "#ff9500" }}>
                        1:1 Splits: {corpusSummary.consensus_breakdown.tie_split_1_1.toLocaleString()}
                      </span>
                      <span style={{ color: "#666" }}>|</span>
                      <span style={{ color: "#38bdf8" }}>
                        1/3 Votes: {corpusSummary.consensus_breakdown.incomplete_1_vote.toLocaleString()}
                      </span>
                      <span style={{ color: "#666" }}>|</span>
                      <span style={{ color: "#a1a1aa" }}>
                        0/3 AI-Only: {corpusSummary.consensus_breakdown.ai_only_0_votes.toLocaleString()}
                      </span>
                      {corpusSummary.consensus_breakdown.complete_backlog > 0 && (
                        <>
                          <span style={{ color: "#666" }}>|</span>
                          <span style={{ color: "#60a5fa", fontWeight: 700 }}>
                            3/3 Backlog: {corpusSummary.consensus_breakdown.complete_backlog.toLocaleString()}
                          </span>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openWorkspaceRoute("/curate")}
                      className="brutalist-border-sm brutalist-interactive"
                      style={{ padding: "5px 10px", background: "#9b30ff", color: "#fff", fontWeight: 700, fontSize: "11px", cursor: "pointer" }}
                    >
                      ⚖️ SuperAdmin Votes &amp; Hold-to-Resolve
                    </button>
                  </div>
                )}

                {/* Bulk Actions Header */}
                {(statusFilter === "archive" || statusFilter === "excluded" || selectedIds.size > 0) && (
                  <div style={{ display: "flex", gap: "12px", alignItems: "center", marginBottom: "16px", padding: "12px", background: "var(--surface-container)", border: "2px solid black" }}>
                    <button
                      type="button"
                      onClick={handleSelectAll}
                      className="brutalist-border-sm brutalist-interactive"
                      style={{ padding: "6px 12px", background: "var(--surface-container-high)", color: "var(--on-surface)", fontWeight: "bold" }}
                    >
                      {selectedIds.size === paginatedMemes.length && paginatedMemes.length > 0 ? "Deselect All" : "Select All"}
                    </button>
                    <span style={{ fontSize: "14px", fontWeight: "bold", color: "var(--secondary)" }}>
                      {selectedIds.size} selected
                    </span>
                    {selectedIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => hardDeleteMemes(Array.from(selectedIds))}
                        className="brutalist-border-sm brutalist-interactive"
                        style={{ marginLeft: "auto", padding: "6px 12px", background: "#ff2a2a", color: "#fff", fontWeight: "bold", display: "flex", alignItems: "center", gap: "4px" }}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>delete_forever</span>
                        Permanently Delete Selected
                      </button>
                    )}
                  </div>
                )}

                {/* Paginated Collection List with Active View Mode */}
                <div className={`collection-list vault-view-${viewMode} custom-scrollbar`}>
                  {paginatedMemes.length === 0 ? (
                    <div style={{ color: "var(--outline-variant)", padding: "24px", textAlign: "center", gridColumn: "1 / -1" }}>
                      {searchTerm ? "No memes match your search query." : "No admin memes in this view."}
                    </div>
                  ) : (
                    paginatedMemes.map((meme) => (
                      <MemeRow
                        key={meme.id}
                        meme={meme}
                        backendMode={backendMode}
                        viewMode={viewMode}
                        onEdit={editMeme}
                        onDelete={deleteMeme}
                        onInspect={setInspectedMeme}
                        isSelected={selectedIds.has(meme.id) || (inspectedMeme?.id === meme.id)}
                        onToggleSelect={handleToggleSelect}
                        isArchivedView={statusFilter === "archive" || statusFilter === "excluded" || selectedIds.size > 0}
                        onHardDelete={(id) => hardDeleteMemes([id])}
                      />
                    ))
                  )}
                </div>

                {/* Pagination Controls */}
                {totalPages > 1 && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "12px 16px",
                      background: "var(--surface-container)",
                      border: "2px solid black"
                    }}
                  >
                    <button
                      type="button"
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="brutalist-border-sm brutalist-interactive"
                      style={{
                        padding: "6px 16px",
                        background: currentPage === 1 ? "var(--surface-container-lowest)" : "var(--surface)",
                        color: "var(--on-surface)",
                        fontWeight: 700,
                        cursor: currentPage === 1 ? "not-allowed" : "pointer",
                        opacity: currentPage === 1 ? 0.5 : 1
                      }}
                    >
                      ◀ Prev
                    </button>
                    <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--secondary)" }}>
                      Page {currentPage} of {totalPages} ({backendMode ? totalFilteredCount : filteredCollection.length} total)
                    </span>
                    <button
                      type="button"
                      disabled={currentPage === totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="brutalist-border-sm brutalist-interactive"
                      style={{
                        padding: "6px 16px",
                        background: currentPage === totalPages ? "var(--surface-container-lowest)" : "var(--surface)",
                        color: "var(--on-surface)",
                        fontWeight: 700,
                        cursor: currentPage === totalPages ? "not-allowed" : "pointer",
                        opacity: currentPage === totalPages ? 0.5 : 1
                      }}
                    >
                      Next ▶
                    </button>
                  </div>
                )}
              </section>

              {/* Resizable Details Drawer / Instant Curation Dashboard */}
              {(inspectedMeme || selectedIds.size > 1) && !editingOriginalId && (
                <>
                  <div
                    className={`vault-splitter-handle ${isResizing ? "resizing" : ""}`}
                    onMouseDown={handleSplitterMouseDown}
                    title="Click and drag to resize details panel"
                  />
                  <aside
                    className="vault-details-drawer custom-scrollbar"
                    style={{ width: `${panelWidth}px` }}
                  >
                    <div className="vault-inspector-header">
                      <h4>{selectedIds.size > 1 ? `BULK ACTIONS (${selectedIds.size} SELECTED)` : "MEME VAULT / INSTANT CURATION"}</h4>
                      <button
                        type="button"
                        className="brutalist-border-sm"
                        style={{ padding: "2px 8px", cursor: "pointer", background: "var(--surface)", color: "var(--on-surface)", fontWeight: 700 }}
                        onClick={() => {
                          setInspectedMeme(null);
                          setSelectedIds(new Set());
                        }}
                      >
                        ✕ CLOSE
                      </button>
                    </div>

                    {selectedIds.size > 1 ? (
                      <div>
                        <p style={{ margin: "4px 0 12px 0", fontSize: "12px", color: "var(--on-surface-variant)" }}>
                          You have selected <strong>{selectedIds.size}</strong> memes across the vault.
                        </p>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                          <button
                            type="button"
                            className="brutalist-border-sm"
                            style={{ padding: "6px 12px", background: "var(--surface-container-high)", color: "var(--on-surface)", fontWeight: 700 }}
                            onClick={async () => {
                              for (const id of Array.from(selectedIds)) {
                                await deleteMeme(id);
                              }
                              setSelectedIds(new Set());
                            }}
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>archive</span> Bulk Archive
                          </button>
                          <button
                            type="button"
                            className="brutalist-border-sm"
                            style={{ padding: "6px 12px", background: "#ff2a2a", color: "#fff", fontWeight: 700, display: "flex", alignItems: "center", gap: "4px" }}
                            onClick={() => hardDeleteMemes(Array.from(selectedIds))}
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>delete_forever</span> Permanently Delete
                          </button>
                          <button
                            type="button"
                            className="brutalist-border-sm"
                            style={{ padding: "6px 12px", background: "transparent", color: "var(--outline)", fontWeight: 700 }}
                            onClick={() => setSelectedIds(new Set())}
                          >
                            Deselect All
                          </button>
                        </div>
                      </div>
                    ) : inspectedMeme ? (
                      <>
                        {/* Media Preview */}
                        <div className="vault-inspector-media">
                          {inspectedMeme.media_type === "video" ? (
                            <video controls src={inspectedMeme.url} style={{ maxHeight: "200px" }} />
                          ) : (
                            <img src={inspectedMeme.url} alt={inspectedMeme.title || inspectedMeme.id} />
                          )}
                        </div>

                        {/* Quick Action Buttons */}
                        <div className="vault-quick-actions">
                          <button
                            type="button"
                            className={`vault-quick-btn ${Boolean((inspectedMeme as any).is_nsfw) ? "nsfw-active" : ""}`}
                            style={{
                              background: Boolean((inspectedMeme as any).is_nsfw) ? "#ff3366" : "var(--surface)",
                              color: Boolean((inspectedMeme as any).is_nsfw) ? "#fff" : "var(--on-surface)"
                            }}
                            onClick={() => void handleToggleNsfw(inspectedMeme)}
                            title="Toggle persisted NSFW moderation flag"
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                              {Boolean((inspectedMeme as any).is_nsfw) ? "explicit" : "verified_user"}
                            </span>
                            {Boolean((inspectedMeme as any).is_nsfw) ? "🔞 NSFW (FLAGGED)" : "SAFE"}
                          </button>

                          <button
                            type="button"
                            className="vault-quick-btn force-remove"
                            onClick={() => void handleForceRemove(inspectedMeme.id)}
                            title="Permanently remove from R2 and database"
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>delete_forever</span>
                            FORCE REMOVE
                          </button>

                          <button
                            type="button"
                            className="vault-quick-btn"
                            style={{ background: "var(--primary)", color: "var(--on-primary)" }}
                            onClick={() => setEditingWithImageEditor(inspectedMeme)}
                            title="Open Canvas Image Editor (Crop, Blur, Mosaic, Text)"
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>palette</span>
                            EDIT IMAGE
                          </button>

                          <button
                            type="button"
                            className="vault-quick-btn"
                            style={{ background: "var(--secondary)", color: "#000" }}
                            onClick={() => editMeme(inspectedMeme)}
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>edit</span>
                            METADATA
                          </button>
                        </div>

                        {/* Metadata Snapshot */}
                        <div className="vault-inspector-fields">
                          <div className="vault-inspector-field">
                            <label>Meme ID (Immutable)</label>
                            <span>{inspectedMeme.id}</span>
                          </div>
                          <div className="vault-inspector-field">
                            <label>Title</label>
                            <span>{inspectedMeme.title || "Untitled"}</span>
                          </div>
                          <div className="vault-inspector-field">
                            <label>Lifecycle Status</label>
                            <span className={`badge ${inspectedMeme.status}`}>{inspectedMeme.status}</span>
                          </div>
                          <div className="vault-inspector-field">
                            <label>Curation Status</label>
                            <span>{(inspectedMeme as any).final_status || (inspectedMeme as any).curation_status || "Unreviewed"}</span>
                          </div>
                          <div className="vault-inspector-field">
                            <label>Category</label>
                            <span>{inspectedMeme.category || "Unsorted"}</span>
                          </div>
                          <div className="vault-inspector-field">
                            <label>Rarity</label>
                            <span>{inspectedMeme.rarity || "Common"}</span>
                          </div>

                          {Boolean((inspectedMeme as any).batch_id || (inspectedMeme as any).original_filename) && (
                            <div
                              className="vault-inspector-field"
                              style={{
                                gridColumn: "1 / -1",
                                background: "#ffe60012",
                                border: "1px solid #ffe60055",
                                padding: "8px",
                                marginTop: "6px"
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "#ffe600", fontWeight: 800, fontSize: "11px" }}>
                                <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>inventory_2</span>
                                BATCH PROVENANCE
                              </div>
                              <div style={{ fontSize: "10px", fontFamily: "monospace", display: "flex", flexDirection: "column", gap: "2px", marginTop: "4px" }}>
                                {(inspectedMeme as any).batch_id && (
                                  <div><strong>Batch ID:</strong> {(inspectedMeme as any).batch_id}</div>
                                )}
                                {(inspectedMeme as any).original_filename && (
                                  <div><strong>Original File:</strong> {(inspectedMeme as any).original_filename}</div>
                                )}
                                {(inspectedMeme as any).batch_uploaded_at && (
                                  <div><strong>Uploaded:</strong> {new Date((inspectedMeme as any).batch_uploaded_at).toLocaleString()}</div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>

                        {/* INSTANT IN-PANEL CURATION DASHBOARD */}
                        <div style={{ marginTop: "8px", borderTop: "2px solid #000", paddingTop: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>
                          <h4 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "15px", color: "var(--secondary)", letterSpacing: "0.05em", textTransform: "uppercase" }}>
                            ⚡ Instant Curation Dashboard
                          </h4>

                          {/* LAYER 0 — EDITORIAL ACTION */}
                          <div className="vault-curation-section">
                            <div className="vault-curation-header">
                              <span style={{ color: "var(--primary)" }}>LAYER 0 — EDITORIAL ACTION</span>
                              <span style={{ fontSize: "10px", fontWeight: 700, color: "var(--secondary)" }}>{curationAction.toUpperCase()}</span>
                            </div>
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "6px" }}>
                              <button
                                type="button"
                                className="brutalist-border-sm"
                                style={{
                                  padding: "6px",
                                  fontSize: "11px",
                                  fontWeight: 800,
                                  cursor: "pointer",
                                  background: curationAction === "keep" ? "#34c759" : "#242424",
                                  color: "#fff"
                                }}
                                onClick={() => setCurationAction("keep")}
                              >
                                [KEEP]
                              </button>
                              <button
                                type="button"
                                className="brutalist-border-sm"
                                style={{
                                  padding: "6px",
                                  fontSize: "11px",
                                  fontWeight: 800,
                                  cursor: "pointer",
                                  background: curationAction === "excluded" ? "#ff3366" : "#242424",
                                  color: "#fff"
                                }}
                                onClick={() => setCurationAction("excluded")}
                              >
                                [EXCLUDED]
                              </button>
                              <button
                                type="button"
                                className="brutalist-border-sm"
                                style={{
                                  padding: "6px",
                                  fontSize: "11px",
                                  fontWeight: 800,
                                  cursor: "pointer",
                                  background: curationAction === "duplicate" ? "#ff9f0a" : "#242424",
                                  color: "#fff"
                                }}
                                onClick={() => setCurationAction("duplicate")}
                              >
                                [DUPLICATE]
                              </button>
                            </div>

                            {curationAction === "duplicate" && (
                              <div style={{ marginTop: "4px" }}>
                                <label style={{ display: "block", fontSize: "10px", color: "var(--outline)", fontWeight: 700 }}>DUPLICATE TARGET (MEME ID OR SHORTCODE):</label>
                                <input
                                  className="brutalist-input"
                                  style={{ fontSize: "11px", padding: "4px 8px" }}
                                  value={curationDuplicateOf}
                                  onChange={(e) => setCurationDuplicateOf(e.target.value)}
                                  placeholder="e.g. meme-8e8cfb7f..."
                                />
                              </div>
                            )}
                          </div>

                          {/* 1. TOPIC (WHAT IS IT ABOUT?) */}
                          <div className="vault-curation-section">
                            <div className="vault-curation-header">
                              <span style={{ color: "#9b30ff" }}>1. TOPIC (WHAT IS IT ABOUT?)</span>
                              <span style={{ fontSize: "10px", fontWeight: 700, color: curationTopics.length >= 3 ? "#f4c300" : "#888" }}>
                                {curationTopics.length} / 3 MAX
                              </span>
                            </div>
                            <div className="vault-curation-pills">
                              {CURATION_TOPICS.map((t) => {
                                const isSelected = curationTopics.includes(t.id);
                                return (
                                  <button
                                    key={t.id}
                                    type="button"
                                    className={`vault-curation-pill ${isSelected ? "selected" : ""}`}
                                    style={{
                                      background: isSelected ? "#9b30ff" : "#242424",
                                      color: isSelected ? "#fff" : "#ddd"
                                    }}
                                    onClick={() => {
                                      setCurationTopics((prev) =>
                                        prev.includes(t.id) ? prev.filter((id) => id !== t.id) : prev.length < 3 ? [...prev, t.id] : prev
                                      );
                                    }}
                                  >
                                    {t.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* 2. DOMINANT TONE */}
                          <div className="vault-curation-section">
                            <div className="vault-curation-header">
                              <span style={{ color: "#f4c300" }}>2. DOMINANT TONE</span>
                              <span style={{ fontSize: "10px", fontWeight: 700, color: "#888" }}>
                                {curationTone ? curationTone.toUpperCase() : "1 DOMINANT TONE"}
                              </span>
                            </div>
                            <div className="vault-curation-pills">
                              {CURATION_TONES.map((t) => {
                                const isSelected = curationTone === t.id;
                                return (
                                  <button
                                    key={t.id}
                                    type="button"
                                    className={`vault-curation-pill ${isSelected ? "selected" : ""}`}
                                    style={{
                                      background: isSelected ? t.color : "#242424",
                                      color: isSelected ? "#000" : "#ddd"
                                    }}
                                    onClick={() => setCurationTone((prev) => (prev === t.id ? null : t.id))}
                                  >
                                    {t.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* 3. HUMOUR MECHANISM */}
                          <div className="vault-curation-section">
                            <div className="vault-curation-header">
                              <span style={{ color: "var(--primary)" }}>3. HUMOUR MECHANISM</span>
                              <span style={{ fontSize: "10px", fontWeight: 700, color: curationMechanisms.length >= 2 ? "#f4c300" : "#888" }}>
                                {curationMechanisms.length} / 2 MAX
                              </span>
                            </div>
                            <div className="vault-curation-pills">
                              {CURATION_MECHANISMS.map((m) => {
                                const isSelected = curationMechanisms.includes(m.id);
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    className={`vault-curation-pill ${isSelected ? "selected" : ""}`}
                                    style={{
                                      background: isSelected ? "var(--primary)" : "#242424",
                                      color: isSelected ? "#000" : "#ddd"
                                    }}
                                    onClick={() => {
                                      setCurationMechanisms((prev) =>
                                        prev.includes(m.id) ? prev.filter((id) => id !== m.id) : prev.length < 2 ? [...prev, m.id] : prev
                                      );
                                    }}
                                  >
                                    {m.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Curator Note */}
                          <div>
                            <label style={{ display: "block", fontSize: "10px", color: "var(--outline)", fontWeight: 700, marginBottom: "2px" }}>
                              CURATOR NOTE (OPTIONAL):
                            </label>
                            <input
                              className="brutalist-input"
                              style={{ fontSize: "11px", padding: "4px 8px" }}
                              value={curatorNote}
                              onChange={(e) => setCuratorNote(e.target.value)}
                              placeholder="Notes about editorial nuance, translation, or context..."
                            />
                          </div>

                          {/* Save Curation Button */}
                          <button
                            type="button"
                            className="btn-primary brutalist-border brutalist-shadow-black brutalist-interactive"
                            style={{ padding: "8px", fontWeight: 900, fontSize: "13px", cursor: isSavingCuration ? "wait" : "pointer" }}
                            disabled={isSavingCuration}
                            onClick={() => void handleSaveCuration(inspectedMeme)}
                          >
                            {isSavingCuration ? "Saving Curation..." : "💾 Commit Curation to Database"}
                          </button>
                        </div>
                      </>
                    ) : null}
                  </aside>
                </>
              )}

              {/* RIGHT PANE - EDITOR (ONLY WHEN EDITING AN EXISTING MEME) */}
              {editingOriginalId && (
                <section className="right-pane brutalist-border brutalist-shadow-black-lg">
                  <div className="edit-mode-tag brutalist-border-sm">EDIT MODE</div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
                    <h3 style={{ margin: 0 }}>Edit Meme</h3>
                    <button
                      type="button"
                      className="brutalist-border-sm"
                      onClick={resetForm}
                      style={{ padding: "4px 10px", background: "var(--surface)", color: "var(--on-surface)", fontWeight: 700, cursor: "pointer" }}
                    >
                      ✕ CANCEL
                    </button>
                  </div>

                  <form onSubmit={handleSubmit}>
                    {/* Media Preview (Read-only; legacy single-item upload portal removed) */}
                    {form.url && (
                      <div className="form-group">
                        <label>Current Media</label>
                        <div style={{ display: "flex", alignItems: "center", gap: "12px", background: "var(--surface-container-low)", padding: "10px", border: "2px solid var(--outline-variant)" }}>
                          {form.media_type === "video" ? (
                            <video controls src={form.url} style={{ maxHeight: "90px", maxWidth: "120px", border: "1px solid black" }} />
                          ) : (
                            <img src={form.url} alt="Preview" style={{ maxHeight: "90px", maxWidth: "120px", objectFit: "contain", border: "1px solid black" }} />
                          )}
                          <div style={{ fontSize: "11px", wordBreak: "break-all", color: "var(--on-surface-variant)" }}>
                            <strong>{form.storage_path || form.url}</strong>
                            <br />
                            <small style={{ color: "var(--outline)", fontSize: "10px" }}>Canonical media can be visually modified in curation via the Image Editor.</small>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="metadata-grid">
                      <div className="form-group col-span-2">
                        <label>Title</label>
                        <input
                          className="brutalist-input"
                          style={{ fontFamily: "var(--font-display)", fontSize: "20px", textTransform: "uppercase" }}
                          value={form.title}
                          onChange={(e) => updateForm("title", e.target.value)}
                          placeholder="Exam week survival"
                        />
                      </div>
                      <div className="form-group">
                        <label>Category</label>
                        <input
                          className="brutalist-input"
                          style={{ textTransform: "uppercase", fontWeight: 700 }}
                          value={form.category}
                          onChange={(e) => updateForm("category", e.target.value)}
                        />
                      </div>
                      <div className="form-group">
                        <label>Status</label>
                        <select
                          className="brutalist-input"
                          style={{ textTransform: "uppercase", fontWeight: 700, color: "var(--secondary)" }}
                          value={form.status}
                          onChange={(e) => updateForm("status", e.target.value as MemeStatus)}
                        >
                          <option
                            value="active"
                            disabled={backendMode && Boolean(editingOriginalId) && !(collection.find((m) => m.id === editingOriginalId) as unknown as { is_finalized_keep?: boolean })?.is_finalized_keep}
                          >
                            Active {backendMode && Boolean(editingOriginalId) && !(collection.find((m) => m.id === editingOriginalId) as unknown as { is_finalized_keep?: boolean })?.is_finalized_keep ? "(Requires Superadmin Finalization)" : ""}
                          </option>
                          <option value="draft">Draft</option>
                          <option value="archived">Archived</option>
                        </select>
                      </div>
                      <div className="form-group">
                        <label>Rarity</label>
                        <select
                          className="brutalist-input"
                          style={{ textTransform: "uppercase", fontWeight: 700, color: "var(--tertiary-container)" }}
                          value={form.rarity}
                          onChange={(e) => updateForm("rarity", e.target.value as Rarity)}
                        >
                          <option value="Common">Common</option>
                          <option value="Rare">Rare</option>
                          <option value="Legendary">Legendary</option>
                        </select>
                      </div>
                      <div className="form-group">
                        <label>Likes Count</label>
                        <input
                          type="number"
                          className="brutalist-input"
                          style={{ fontFamily: "monospace" }}
                          value={form.likes_count ?? 0}
                          onChange={(e) => updateForm("likes_count", Number(e.target.value))}
                        />
                      </div>
                    </div>

                    <div className="advanced-toggle">
                      <details className="group cursor-pointer">
                        <summary className="advanced-summary" onClick={(e) => {
                          e.preventDefault();
                          setShowAdvanced(!showAdvanced);
                        }}>
                          <span className="material-symbols-outlined" style={{ transform: showAdvanced ? "rotate(90deg)" : "none", transition: "transform 0.2s" }}>chevron_right</span>
                          Advanced Options
                        </summary>
                        {showAdvanced && (
                          <div className="advanced-content brutalist-border-sm">
                            <div className="form-group">
                              <label style={{ color: "var(--outline)", fontSize: "10px" }}>Meme ID (Immutable)</label>
                              <input
                                className="brutalist-input"
                                value={form.id}
                                readOnly
                                disabled
                                style={{ opacity: 0.7, cursor: "not-allowed" }}
                              />
                              <span style={{ fontSize: "10px", color: "var(--outline)", display: "block", marginTop: "4px" }}>
                                🔒 Meme ID is immutable and cannot be changed through ordinary editing.
                              </span>
                            </div>
                            <div className="form-group">
                              <label style={{ color: "var(--outline)", fontSize: "10px" }}>Tags (Comma separated)</label>
                              <input className="brutalist-input" value={form.tags} onChange={(e) => updateForm("tags", e.target.value)} />
                            </div>
                            <div className="form-group">
                              <label style={{ color: "var(--outline)", fontSize: "10px" }}>Storage Path</label>
                              <input className="brutalist-input" value={form.storage_path || ""} onChange={(e) => updateForm("storage_path", e.target.value)} />
                            </div>
                            <div className="form-group">
                              <label style={{ color: "var(--outline)", fontSize: "10px" }}>Share Text</label>
                              <input className="brutalist-input" value={form.share_text} onChange={(e) => updateForm("share_text", e.target.value)} />
                            </div>
                            <div className="form-group">
                              <label style={{ color: "var(--outline)", fontSize: "10px" }}>Rights Note</label>
                              <input className="brutalist-input" value={form.rights_note} onChange={(e) => updateForm("rights_note", e.target.value)} />
                            </div>
                            <button type="button" onClick={exportCollection} className="btn-clear brutalist-border-sm" style={{ padding: "8px", color: "var(--primary)", borderColor: "var(--primary)", marginTop: "8px", width: "fit-content" }}>
                              Export JSON
                            </button>
                          </div>
                        )}
                      </details>
                    </div>

                    <div className="form-actions">
                      <button
                        type="submit"
                        disabled={isSyncing}
                        className="btn-primary brutalist-border brutalist-shadow-black brutalist-interactive"
                        style={{
                          opacity: isSyncing ? 0.7 : 1,
                          cursor: isSyncing ? "wait" : "pointer"
                        }}
                      >
                        {isSyncing && syncActionName.includes("Saving")
                          ? "Saving..."
                          : "Save Changes"}
                      </button>
                      <button type="button" className="btn-clear brutalist-border-sm" onClick={resetForm} disabled={isSyncing}>
                        Cancel
                      </button>
                    </div>
                  </form>
                </section>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {editingWithImageEditor && (
        <React.Suspense fallback={null}>
          <ImageEditorModal
            meme={{
              id: editingWithImageEditor.id,
              image_url: editingWithImageEditor.url,
              title: editingWithImageEditor.title
            } as any}
            token={adminToken}
            onClose={() => setEditingWithImageEditor(null)}
            onSaveSuccess={({ id, image_url, storage_path }) => {
              const updatedMeme = {
                ...editingWithImageEditor,
                url: image_url,
                storage_path: storage_path || editingWithImageEditor.storage_path
              };
              setCollection((prev) => prev.map((m) => (m.id === id ? updatedMeme : m)));
              if (inspectedMeme?.id === id) setInspectedMeme(updatedMeme);
              setEditingWithImageEditor(null);
              setNotice(`Image edited and saved successfully for ${id}!`);
            }}
          />
        </React.Suspense>
      )}
    </main>
  );
}
