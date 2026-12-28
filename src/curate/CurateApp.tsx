import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from "react";
import {
  CURATION_TOPICS,
  CURATION_TONES,
  CURATION_MECHANISMS,
  type CurateMemeItem,
  type CorpusStatus,
  type CuratorUser
} from "./curateTypes";
import { fetchNextMeme, approveCuration, saveCuration, forceRemoveMeme, updateMemeNsfw, setMemeNsfw, saveAdvisoryEvaluation, fetchCurateBatches, fetchCurationFailures, recoverAiFailure, type CurateBatchItem, type CurationFailureItem } from "./curateApi";
import EditorialButtons from "./EditorialButtons";
import CategorizationPanel from "./CategorizationPanel";
import CurationStatsModal from "./CurationStatsModal";
import CurateLogin from "./CurateLogin";
import CurateSuperDashboard from "./super/CurateSuperDashboard";
import CurateAccountModal from "./CurateAccountModal";
import AiReviewPanel from "./AiReviewPanel";
import AiPreJudgePanel from "./AiPreJudgePanel";
import type { AiJudgeConfig, AiJudgeDecision } from "./ai-judge/aiJudgeTypes";
import { DEFAULT_AI_JUDGE_CONFIG } from "./ai-judge/aiJudgeTypes";
import AiJudgeConsole from "./ai-judge/AiJudgeConsole";
import { useAiJudgeLoop } from "./ai-judge/useAiJudgeLoop";
import { analyzeMemeWithAi } from "./ai-judge/aiJudgeClient";
import { useIsMobile } from "./useIsMobile";
import { useCurateGestures } from "./useCurateGestures";
import "./curate.css";

const ImageEditorModal = lazy(() => import("./editor/ImageEditorModal"));

interface UndoHistoryItem {
  meme: CurateMemeItem;
  status: CorpusStatus;
  topics: string[];
  tone: string | null;
  mechanisms: string[];
  duplicateOf: string;
  note: string;
}

export default function CurateApp() {
  // Authentication State
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem("curator_token"));
  const [user, setUser] = useState<CuratorUser | null>(() => {
    const raw = sessionStorage.getItem("curator_user");
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  });

  const [viewMode, setViewMode] = useState<"super" | "judge">(() => {
    const raw = sessionStorage.getItem("curator_user");
    if (!raw) return "judge";
    try {
      const u = JSON.parse(raw);
      return u.role === "superadmin" ? "super" : "judge";
    } catch {
      return "judge";
    }
  });

  const isAiJudge = user?.id === "user-judge4" || user?.username === "ai-judge" || user?.username === "judge4";
  const [selectedBatchId, setSelectedBatchId] = useState<string>("");
  const [batches, setBatches] = useState<CurateBatchItem[]>([]);
  const [loadingBatches, setLoadingBatches] = useState<boolean>(false);

  const [currentMeme, setCurrentMeme] = useState<CurateMemeItem | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [filterQueue, setFilterQueue] = useState<string>(() => (user?.id === "user-judge4" || user?.username === "ai-judge" || user?.username === "judge4" ? "draft" : "unreviewed"));
  const [stats, setStats] = useState<{
    total: number;
    reviewed: number;
    remaining: number;
    current_index: number;
    unverified_drafts?: number;
    failed?: number;
    pool_total?: number;
    lifetime_reviewed?: number;
    mode?: "ai" | "human";
  }>({ total: 0, reviewed: 0, remaining: 0, current_index: 1, unverified_drafts: 0, failed: 0 });
  const [showStatsModal, setShowStatsModal] = useState<boolean>(false);
  const [showAccountModal, setShowAccountModal] = useState<boolean>(false);
  const [showFailuresModal, setShowFailuresModal] = useState<boolean>(false);
  const [failuresLoading, setFailuresLoading] = useState<boolean>(false);
  const [failuresList, setFailuresList] = useState<CurationFailureItem[]>([]);
  const [failureActionId, setFailureActionId] = useState<string | null>(null);

  const [overrideMode, setOverrideMode] = useState<boolean>(false);

  // Form State for current meme
  const [status, setStatus] = useState<CorpusStatus | null>(null);
  const [topics, setTopics] = useState<string[]>([]);
  const [tone, setTone] = useState<string | null>(null);
  const [mechanisms, setMechanisms] = useState<string[]>([]);
  const [duplicateOf, setDuplicateOf] = useState<string>("");
  const [note, setNote] = useState<string>("");

  const [undoStack, setUndoStack] = useState<UndoHistoryItem[]>([]);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Force Remove state
  const [showForceRemoveModal, setShowForceRemoveModal] = useState<boolean>(false);
  const [forceRemoveReason, setForceRemoveReason] = useState<string>("");
  const [forceRemoveLoading, setForceRemoveLoading] = useState<boolean>(false);
  const [showImageEditor, setShowImageEditor] = useState<boolean>(false);
  const [nsfwLoading, setNsfwLoading] = useState<boolean>(false);
  const [toast, setToast] = useState<{ message: string; type: "success" | "warning" | "error" } | null>(null);
  const isNsfw = Boolean(currentMeme?.is_nsfw);

  // Mobile Responsiveness & Touch Gestures
  const isMobile = useIsMobile(768);
  const [showMobileMenu, setShowMobileMenu] = useState<boolean>(false);
  const [swipeAnimation, setSwipeAnimation] = useState<"right" | "left" | "up" | null>(null);
  const [isPulseRemove, setIsPulseRemove] = useState<boolean>(false);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (isAiJudge && filterQueue === "unreviewed") {
      setFilterQueue("draft");
    }
  }, [isAiJudge, filterQueue]);

  useEffect(() => {
    if (token) {
      setLoadingBatches(true);
      fetchCurateBatches()
        .then((res) => {
          if (res.batches) {
            setBatches(res.batches);
            if (res.batches.length > 0 && !selectedBatchId) {
              setSelectedBatchId(res.batches[0].id);
            }
          }
        })
        .catch((err) => console.error("Error loading curation batches:", err))
        .finally(() => setLoadingBatches(false));
    }
  }, [token]);


  // AI Judge State & Hook
  const [aiConfig, setAiConfig] = useState<AiJudgeConfig>(DEFAULT_AI_JUDGE_CONFIG);

  const handleApplyAiDecision = useCallback((decision: AiJudgeDecision) => {
    setStatus(decision.corpus_status);
    setTopics(decision.topics || []);
    setTone(decision.tone || null);
    setMechanisms(decision.humour_mechanisms || []);
    setDuplicateOf(decision.duplicate_of || "");
    const noteText = decision.curator_note
      ? `[AI ${decision.modelUsed || "Vision"} ${Math.round((decision.confidence || 0) * 100)}%] ${decision.curator_note}`
      : "";
    setNote(noteText);
  }, []);

  // Ref to decouple AI loop from human approval voting and persist advisory decisions to D1
  const aiAdvanceRef = useRef<(decision?: any) => Promise<CurateMemeItem | null>>(async () => null);

  const aiLoop = useAiJudgeLoop({
    currentMeme,
    config: aiConfig,
    onApplyDecision: handleApplyAiDecision,
    onAdvance: async (decision) => {
      // Passes AI decision to aiAdvanceRef to atomically persist to D1 before advancing
      return aiAdvanceRef.current(decision);
    },
    onFailure: async (failedMeme, errMsg, isFatal) => {
      pendingApprovalIdsRef.current.add(failedMeme.id);
      prefetchQueueRef.current = prefetchQueueRef.current.filter((m) => m.id !== failedMeme.id);
      await saveAdvisoryEvaluation({
        meme_id: failedMeme.id,
        status: "failed",
        error_code: isFatal ? "fatal_model_error" : "ai_eval_failed",
        error_message: errMsg,
        model: aiConfig.model,
        judge_key: "judge4"
      }).catch(() => undefined);
      setStats((prev) => ({
        ...prev,
        remaining: Math.max(0, prev.remaining - 1),
        failed: (prev.failed ?? 0) + 1
      }));
    }
  });

  const aiLoopRef = useRef(aiLoop);
  useEffect(() => {
    aiLoopRef.current = aiLoop;
  }, [aiLoop]);

  // Refs for zero-latency keyboard shortcut execution (prevents stale closure issues)
  const stateRef = useRef({
    status,
    topics,
    tone,
    mechanisms,
    duplicateOf,
    note,
    currentMeme,
    isSaving: false,
    undoStack,
    overrideMode,
    showForceRemoveModal: false,
    forceRemoveLoading: false,
    showImageEditor: false
  });

  useEffect(() => {
    stateRef.current = {
      status,
      topics,
      tone,
      mechanisms,
      duplicateOf,
      note,
      currentMeme,
      isSaving,
      undoStack,
      overrideMode,
      showForceRemoveModal,
      forceRemoveLoading,
      showImageEditor
    };
  }, [status, topics, tone, mechanisms, duplicateOf, note, currentMeme, isSaving, undoStack, overrideMode, showForceRemoveModal, forceRemoveLoading, showImageEditor]);

  const handleLoginSuccess = (newToken: string, newUser: CuratorUser) => {
    sessionStorage.setItem("curator_token", newToken);
    sessionStorage.setItem("curator_user", JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
    setViewMode(newUser.role === "superadmin" ? "super" : "judge");
  };

  const handleLogout = () => {
    sessionStorage.removeItem("curator_token");
    sessionStorage.removeItem("curator_user");
    setToken(null);
    setUser(null);
    setViewMode("judge");
  };

  interface HistoryEntry {
    meme: CurateMemeItem;
    status: CorpusStatus | null;
    topics: string[];
    tone: string | null;
    mechanisms: string[];
    duplicateOf: string;
    note: string;
    overrideMode: boolean;
  }

  const prefetchQueueRef = useRef<CurateMemeItem[]>([]);
  const pendingApprovalIdsRef = useRef<Set<string>>(new Set());
  const historyStackRef = useRef<HistoryEntry[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const historyIndexRef = useRef<number>(-1);
  useEffect(() => {
    historyIndexRef.current = historyIndex;
  }, [historyIndex]);
  const isPrefetchingRef = useRef<boolean>(false);
  const [reCuratingMemeId, setReCuratingMemeId] = useState<string | null>(null);

  const getExcludedIds = useCallback((extraIds: string[] = []): string[] => {
    const ids = new Set<string>(extraIds.filter(Boolean));
    if (stateRef.current.currentMeme?.id) ids.add(stateRef.current.currentMeme.id);
    for (const id of pendingApprovalIdsRef.current) ids.add(id);
    for (const m of prefetchQueueRef.current) ids.add(m.id);
    if (filterQueue === "unreviewed" || filterQueue === "draft" || filterQueue === "batch") {
      for (const h of historyStackRef.current) {
        if (h.status !== null || pendingApprovalIdsRef.current.has(h.meme.id)) {
          ids.add(h.meme.id);
        }
      }
    }
    return Array.from(ids).slice(-50);
  }, [filterQueue]);

  // Determine if the currently viewed meme has already been curated by this judge
  const currentHistoryEntry = (historyIndex >= 0 && historyIndex < historyStackRef.current.length)
    ? historyStackRef.current[historyIndex]
    : null;
  const isAlreadyCurated = Boolean(
    (currentHistoryEntry && currentHistoryEntry.status !== null) ||
    (!isAiJudge && currentMeme?.curation && currentMeme.curation.corpus_status !== null)
  );
  const savedStatus = currentHistoryEntry?.status || currentMeme?.curation?.corpus_status || "keep";
  const savedTopics = currentHistoryEntry?.topics || currentMeme?.curation?.topics || [];
  const savedTone = currentHistoryEntry?.tone || currentMeme?.curation?.tone || null;

  const preloadImage = (url: string) => {
    if (!url) return;
    const img = new Image();
    img.src = url;
  };

  const applyMemeToForm = useCallback((meme: CurateMemeItem, savedEntry?: HistoryEntry) => {
    if (savedEntry) {
      setStatus(savedEntry.status);
      setTopics(savedEntry.topics);
      setTone(savedEntry.tone);
      setMechanisms(savedEntry.mechanisms);
      setDuplicateOf(savedEntry.duplicateOf);
      setNote(savedEntry.note);
      setOverrideMode(savedEntry.overrideMode);
      return;
    }

    if (meme.curation) {
      setStatus(meme.curation.corpus_status);
      setTopics(meme.curation.topics || []);
      setTone(meme.curation.tone || null);
      setMechanisms(meme.curation.humour_mechanisms || []);
      setDuplicateOf(meme.curation.duplicate_of || "");
      setNote(meme.curation.curator_note || "");
      setOverrideMode(true);
    } else {
      const j4 = meme.ai_judgements?.judge4;
      const prefill = j4 || null;
      setStatus(prefill?.corpus_status || null);
      setTopics(prefill?.topics || []);
      setTone(prefill?.tone || null);
      setMechanisms(prefill?.humour_mechanisms || []);
      setDuplicateOf(prefill?.duplicate_of || "");
      setNote("");
      setOverrideMode(false);
    }
  }, []);

  const refillPrefetchQueue = useCallback(async (tailId?: string) => {
    if (!token || isPrefetchingRef.current) return;
    if (prefetchQueueRef.current.length >= 4) return;

    isPrefetchingRef.current = true;
    try {
      const queue = prefetchQueueRef.current;
      const targetId = tailId || (queue.length > 0 ? queue[queue.length - 1].id : stateRef.current.currentMeme?.id);
      const activeBatchId = filterQueue === "batch" ? selectedBatchId : undefined;
      const excludeIds = getExcludedIds();

      const res = await fetchNextMeme(filterQueue, targetId, "next", false, 4, activeBatchId, excludeIds);
      const incoming = (res.memes && res.memes.length > 0) ? res.memes : (res.meme ? [res.meme] : []);
      
      const existingIds = new Set([
        stateRef.current.currentMeme?.id,
        ...pendingApprovalIdsRef.current,
        ...prefetchQueueRef.current.map((m) => m.id),
        ...historyStackRef.current.map((h) => h.meme.id),
      ]);

      for (const m of incoming) {
        if (!existingIds.has(m.id)) {
          preloadImage(m.image_url);
          prefetchQueueRef.current.push(m);
          existingIds.add(m.id);
        }
      }
    } catch (err) {
      console.warn("Background prefetch error:", err);
    } finally {
      isPrefetchingRef.current = false;
    }
  }, [token, filterQueue, selectedBatchId, getExcludedIds]);

  const loadInitialMeme = useCallback(async () => {
    if (!token) return;
    try {
      setLoading(true);
      prefetchQueueRef.current = [];
      pendingApprovalIdsRef.current.clear();
      historyStackRef.current = [];
      setHistoryIndex(-1);
      historyIndexRef.current = -1;

      const activeBatchId = filterQueue === "batch" ? selectedBatchId : undefined;
      const res = await fetchNextMeme(filterQueue, undefined, "next", true, 4, activeBatchId);
      if (res.stats) {
        setStats(res.stats);
      }

      const incoming = (res.memes && res.memes.length > 0) ? res.memes : (res.meme ? [res.meme] : []);
      if (incoming.length > 0) {
        const first = incoming[0];
        setCurrentMeme(first);
        preloadImage(first.image_url);
        applyMemeToForm(first);

        const initialEntry: HistoryEntry = {
          meme: first,
          status: first.curation?.corpus_status || null,
          topics: first.curation?.topics || [],
          tone: first.curation?.tone || null,
          mechanisms: first.curation?.humour_mechanisms || [],
          duplicateOf: first.curation?.duplicate_of || "",
          note: first.curation?.curator_note || "",
          overrideMode: false,
        };
        historyStackRef.current = [initialEntry];
        setHistoryIndex(0);
        historyIndexRef.current = 0;

        const rest = incoming.slice(1);
        for (const m of rest) {
          preloadImage(m.image_url);
          prefetchQueueRef.current.push(m);
        }
      } else {
        setCurrentMeme(null);
      }
    } catch (err) {
      console.error("Error loading curation memes:", err);
      setToast({ message: "Failed to load curation memes", type: "error" });
    } finally {
      setLoading(false);
    }
  }, [filterQueue, token, applyMemeToForm, selectedBatchId]);

  useEffect(() => {
    if (token && viewMode === "judge") {
      loadInitialMeme();
    }
  }, [token, viewMode, filterQueue, selectedBatchId, loadInitialMeme]);

  const handleNavigatePrev = useCallback(() => {
    const currIdx = historyIndexRef.current;
    if (currIdx > 0) {
      const newIdx = currIdx - 1;
      setHistoryIndex(newIdx);
      historyIndexRef.current = newIdx;
      setReCuratingMemeId(null);
      const entry = historyStackRef.current[newIdx];
      setCurrentMeme(entry.meme);
      applyMemeToForm(entry.meme, entry);
    } else {
      setToast({ message: "At earliest reviewed meme in this session", type: "warning" });
    }
  }, [applyMemeToForm]);

  const handleNavigateNext = useCallback(async () => {
    const currIdx = historyIndexRef.current;
    setReCuratingMemeId(null);
    if (currIdx < historyStackRef.current.length - 1) {
      const newIdx = currIdx + 1;
      setHistoryIndex(newIdx);
      historyIndexRef.current = newIdx;
      const entry = historyStackRef.current[newIdx];
      setCurrentMeme(entry.meme);
      applyMemeToForm(entry.meme, entry);
      return;
    }

    if (prefetchQueueRef.current.length > 0) {
      const nextMeme = prefetchQueueRef.current.shift()!;
      setCurrentMeme(nextMeme);
      applyMemeToForm(nextMeme);

      const newEntry: HistoryEntry = {
        meme: nextMeme,
        status: nextMeme.curation?.corpus_status || null,
        topics: nextMeme.curation?.topics || [],
        tone: nextMeme.curation?.tone || null,
        mechanisms: nextMeme.curation?.humour_mechanisms || [],
        duplicateOf: nextMeme.curation?.duplicate_of || "",
        note: nextMeme.curation?.curator_note || "",
        overrideMode: false,
      };
      historyStackRef.current.push(newEntry);
      const newIdx = historyStackRef.current.length - 1;
      setHistoryIndex(newIdx);
      historyIndexRef.current = newIdx;

      if (prefetchQueueRef.current.length <= 2) {
        refillPrefetchQueue(nextMeme.id);
      }
    } else {
      setLoading(true);
      try {
        const currentId = stateRef.current.currentMeme?.id;
        const activeBatchId = filterQueue === "batch" ? selectedBatchId : undefined;
        const res = await fetchNextMeme(filterQueue, currentId, "next", false, 4, activeBatchId, getExcludedIds());
        const excluded = new Set(getExcludedIds());
        const incoming = ((res.memes && res.memes.length > 0) ? res.memes : (res.meme ? [res.meme] : []))
          .filter((m) => !excluded.has(m.id));
        if (incoming.length > 0) {
          const nextMeme = incoming[0];
          setCurrentMeme(nextMeme);
          applyMemeToForm(nextMeme);
          preloadImage(nextMeme.image_url);

          const newEntry: HistoryEntry = {
            meme: nextMeme,
            status: nextMeme.curation?.corpus_status || null,
            topics: nextMeme.curation?.topics || [],
            tone: nextMeme.curation?.tone || null,
            mechanisms: nextMeme.curation?.humour_mechanisms || [],
            duplicateOf: nextMeme.curation?.duplicate_of || "",
            note: "",
            overrideMode: false,
          };
          historyStackRef.current.push(newEntry);
          const newIdx = historyStackRef.current.length - 1;
          setHistoryIndex(newIdx);
          historyIndexRef.current = newIdx;

          for (const m of incoming.slice(1)) {
            preloadImage(m.image_url);
            prefetchQueueRef.current.push(m);
          }
        } else {
          setToast({ message: "No more memes in this queue", type: "warning" });
        }
      } finally {
        setLoading(false);
      }
    }
  }, [applyMemeToForm, filterQueue, selectedBatchId, refillPrefetchQueue, getExcludedIds]);

  // Dedicated advisory advance handler: atomically persists AI decisions to D1 and advances
  const handleAiAdvisoryAdvance = useCallback(async (decision?: any): Promise<CurateMemeItem | null> => {
    const memeToSave = stateRef.current.currentMeme;
    if (memeToSave) {
      pendingApprovalIdsRef.current.add(memeToSave.id);
      prefetchQueueRef.current = prefetchQueueRef.current.filter((m) => m.id !== memeToSave.id);
    }
    if (decision && memeToSave && isAiJudge) {
      try {
        await saveAdvisoryEvaluation({
          meme_id: memeToSave.id,
          corpus_status: decision.corpus_status,
          duplicate_of: decision.duplicate_of || null,
          topics: decision.topics || [],
          tone: decision.tone || null,
          humour_mechanisms: decision.humour_mechanisms || [],
          curator_note: decision.curator_note || null,
          confidence: decision.confidence,
          model: decision.modelUsed,
          latency_ms: decision.latencyMs,
          judge_key: "judge4"
        });
        setStats((prev) => ({
          ...prev,
          reviewed: prev.reviewed + 1,
          remaining: Math.max(0, prev.remaining - 1)
        }));
      } catch (saveErr) {
        console.error("Failed to save advisory evaluation:", saveErr);
      }
    }

    const activeBatchId = filterQueue === "batch" ? selectedBatchId : undefined;
    const currIdx = historyIndexRef.current;
    setReCuratingMemeId(null);
    if (currIdx < historyStackRef.current.length - 1) {
      const newIdx = currIdx + 1;
      setHistoryIndex(newIdx);
      historyIndexRef.current = newIdx;
      const entry = historyStackRef.current[newIdx];
      setCurrentMeme(entry.meme);
      applyMemeToForm(entry.meme, entry);
      return entry.meme;
    }

    if (prefetchQueueRef.current.length > 0) {
      const nextMeme = prefetchQueueRef.current.shift()!;
      setCurrentMeme(nextMeme);
      applyMemeToForm(nextMeme);

      const newEntry: HistoryEntry = {
        meme: nextMeme,
        status: nextMeme.curation?.corpus_status || null,
        topics: nextMeme.curation?.topics || [],
        tone: nextMeme.curation?.tone || null,
        mechanisms: nextMeme.curation?.humour_mechanisms || [],
        duplicateOf: nextMeme.curation?.duplicate_of || "",
        note: nextMeme.curation?.curator_note || "",
        overrideMode: false,
      };
      historyStackRef.current.push(newEntry);
      const newIdx = historyStackRef.current.length - 1;
      setHistoryIndex(newIdx);
      historyIndexRef.current = newIdx;

      if (prefetchQueueRef.current.length <= 2) {
        refillPrefetchQueue(nextMeme.id);
      }
      return nextMeme;
    } else {
      setLoading(true);
      try {
        const currentId = stateRef.current.currentMeme?.id;
        const excludeIds = getExcludedIds();
        const res = await fetchNextMeme(filterQueue, currentId, "next", false, 4, activeBatchId, excludeIds);
        const excludedSet = new Set(excludeIds);
        const incoming = ((res.memes && res.memes.length > 0) ? res.memes : (res.meme ? [res.meme] : []))
          .filter((m) => !excludedSet.has(m.id));
        if (incoming.length > 0) {
          const nextMeme = incoming[0];
          setCurrentMeme(nextMeme);
          applyMemeToForm(nextMeme);
          preloadImage(nextMeme.image_url);

          const newEntry: HistoryEntry = {
            meme: nextMeme,
            status: nextMeme.curation?.corpus_status || null,
            topics: nextMeme.curation?.topics || [],
            tone: nextMeme.curation?.tone || null,
            mechanisms: nextMeme.curation?.humour_mechanisms || [],
            duplicateOf: nextMeme.curation?.duplicate_of || "",
            note: "",
            overrideMode: false,
          };
          historyStackRef.current.push(newEntry);
          const newIdx = historyStackRef.current.length - 1;
          setHistoryIndex(newIdx);
          historyIndexRef.current = newIdx;

          for (const m of incoming.slice(1)) {
            preloadImage(m.image_url);
            prefetchQueueRef.current.push(m);
          }
          return nextMeme;
        } else {
          setToast({ message: "No more memes in this queue", type: "warning" });
          return null;
        }
      } finally {
        setLoading(false);
      }
    }
  }, [applyMemeToForm, filterQueue, isAiJudge, refillPrefetchQueue, selectedBatchId, user?.id, getExcludedIds]);

  const reloadBatchesList = useCallback(() => {
    if (!token) return;
    fetchCurateBatches()
      .then((res) => {
        if (res.batches) {
          setBatches(res.batches);
        }
      })
      .catch(() => undefined);
  }, [token]);

  const openFailuresModal = useCallback(async () => {
    setShowFailuresModal(true);
    setFailuresLoading(true);
    try {
      const activeBatchId = filterQueue === "batch" ? selectedBatchId : undefined;
      const res = await fetchCurationFailures(filterQueue, activeBatchId);
      setFailuresList(res.failures || []);
    } catch (err) {
      console.error("Failed to fetch failures list:", err);
      setToast({ message: "Failed to load curation failures", type: "error" });
    } finally {
      setFailuresLoading(false);
    }
  }, [filterQueue, selectedBatchId]);

  const handleRetryFailure = useCallback(async (item: CurationFailureItem) => {
    setFailureActionId(item.meme_id);
    try {
      await recoverAiFailure({
        action: "retry_ai",
        meme_id: item.meme_id,
        job_id: item.job_id,
        batch_id: item.batch_id || undefined,
      });
      setFailuresList((prev) => prev.filter((f) => f.meme_id !== item.meme_id));
      pendingApprovalIdsRef.current.delete(item.meme_id);
      await loadInitialMeme();
      reloadBatchesList();
      setToast({ message: "Re-queued meme for AI review", type: "success" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to re-queue";
      setToast({ message: msg, type: "error" });
    } finally {
      setFailureActionId(null);
    }
  }, [loadInitialMeme, reloadBatchesList]);

  const handleRetryAllFailures = useCallback(async () => {
    setFailureActionId("__all__");
    try {
      const activeBatchId = filterQueue === "batch" ? selectedBatchId : undefined;
      const res = await recoverAiFailure({
        action: "retry_all_ai",
        batch_id: activeBatchId,
      });
      await openFailuresModal();
      pendingApprovalIdsRef.current.clear();
      await loadInitialMeme();
      reloadBatchesList();
      setToast({ message: `Re-queued ${res.retried} AI failure(s)`, type: "success" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to re-queue all";
      setToast({ message: msg, type: "error" });
    } finally {
      setFailureActionId(null);
    }
  }, [filterQueue, selectedBatchId, openFailuresModal, loadInitialMeme, reloadBatchesList]);

  const handlePurgeFailure = useCallback(async (item: CurationFailureItem) => {
    setFailureActionId(item.meme_id);
    try {
      await forceRemoveMeme(item.meme_id);
      setFailuresList((prev) => prev.filter((f) => f.meme_id !== item.meme_id));
      await loadInitialMeme();
      reloadBatchesList();
      setToast({ message: "Duplicate / failed item permanently purged", type: "success" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Force remove failed";
      setToast({ message: msg, type: "error" });
    } finally {
      setFailureActionId(null);
    }
  }, [loadInitialMeme, reloadBatchesList]);

  useEffect(() => {
    aiAdvanceRef.current = handleAiAdvisoryAdvance;
  }, [handleAiAdvisoryAdvance]);

  const [isSingleEvaluating, setIsSingleEvaluating] = useState(false);

  const handleTestEvaluateCurrentMeme = useCallback(async () => {
    const meme = stateRef.current.currentMeme;
    if (!meme || isSingleEvaluating) return;
    setIsSingleEvaluating(true);
    setToast({ message: "Analyzing with AI vision model...", type: "warning" });
    try {
      const decision = await analyzeMemeWithAi(meme, aiConfig);
      handleApplyAiDecision(decision);
      await handleAiAdvisoryAdvance(decision);
      setToast({
        message: `AI Evaluation Complete: ${decision.corpus_status.toUpperCase()} (${Math.round((decision.confidence || 0) * 100)}%)`,
        type: "success"
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("Test evaluate failed:", err);
      setToast({ message: `AI Evaluation Failed: ${msg}`, type: "error" });
    } finally {
      setIsSingleEvaluating(false);
    }
  }, [aiConfig, isSingleEvaluating, handleApplyAiDecision, handleAiAdvisoryAdvance]);

  // Jump directly to the latest unreviewed meme
  const handleJumpToUnreviewed = useCallback(async () => {
    const stack = historyStackRef.current;
    let targetIdx = -1;
    for (let i = historyIndexRef.current + 1; i < stack.length; i++) {
      if (!stack[i].status && !stack[i].meme.curation?.corpus_status) {
        targetIdx = i;
        break;
      }
    }

    if (targetIdx !== -1) {
      setHistoryIndex(targetIdx);
      historyIndexRef.current = targetIdx;
      setReCuratingMemeId(null);
      const entry = stack[targetIdx];
      setCurrentMeme(entry.meme);
      applyMemeToForm(entry.meme, entry);
      return;
    }

    setHistoryIndex(stack.length - 1);
    historyIndexRef.current = stack.length - 1;
    setReCuratingMemeId(null);
    await handleNavigateNext();
  }, [applyMemeToForm, handleNavigateNext]);

  // Backward-compatible loadMeme alias for external/shortcut calls
  const loadMeme = useCallback(async (
    _currentId?: string,
    direction: "next" | "prev" = "next",
    _includeStats: boolean = false
  ): Promise<CurateMemeItem | null> => {
    if (direction === "prev") {
      handleNavigatePrev();
      return stateRef.current.currentMeme;
    }
    await handleNavigateNext();
    return stateRef.current.currentMeme;
  }, [handleNavigatePrev, handleNavigateNext]);

  // Approve current decision and advance instantly with 0ms perceived latency
  const handleApproveAndAdvance = useCallback(async (
    source: "manual" | "judge4" | "consensus" = "manual",
    forcedStatus?: CorpusStatus,
    forcedDecision?: AiJudgeDecision | import("./curateTypes").CuratedMemeData
  ): Promise<CurateMemeItem | null> => {
    const s = stateRef.current;
    if (!s.currentMeme) return null;

    const activeStatus = forcedDecision?.corpus_status || forcedStatus || s.status || "keep";
    const activeTopics = forcedDecision ? (forcedDecision.topics || []) : (activeStatus === "keep" ? s.topics : []);
    const activeTone = forcedDecision ? (forcedDecision.tone || null) : (activeStatus === "keep" ? s.tone : null);
    const activeMechanisms = forcedDecision ? (forcedDecision.humour_mechanisms || []) : (activeStatus === "keep" ? s.mechanisms : []);
    
    let activeNote = s.note || null;
    if (forcedDecision) {
      if ('modelUsed' in forcedDecision) {
        activeNote = forcedDecision.curator_note ? `[AI ${forcedDecision.modelUsed || "Vision"} ${Math.round((forcedDecision.confidence || 0) * 100)}%] ${forcedDecision.curator_note}` : null;
      } else {
        activeNote = forcedDecision.curator_note || null;
      }
    }
    const activeDuplicateOf = forcedDecision ? (forcedDecision.duplicate_of || null) : (activeStatus === "duplicate" ? s.duplicateOf : null);

    const completedMeme = s.currentMeme;
    const currentMemeId = completedMeme.id;
    pendingApprovalIdsRef.current.add(currentMemeId);
    prefetchQueueRef.current = prefetchQueueRef.current.filter((m) => m.id !== currentMemeId);

    // 1. Snapshot for undo
    const snapshot: UndoHistoryItem = {
      meme: completedMeme,
      status: activeStatus,
      topics: activeTopics,
      tone: activeTone,
      mechanisms: activeMechanisms,
      duplicateOf: activeDuplicateOf || "",
      note: activeNote || ""
    };
    setUndoStack((prev) => [...prev.slice(-20), snapshot]);

    // 2. Snapshot current history entry and update optimistically
    const currIdx = historyIndexRef.current;
    const prevHistoryEntry =
      currIdx >= 0 && currIdx < historyStackRef.current.length
        ? { ...historyStackRef.current[currIdx] }
        : null;
    if (currIdx >= 0 && currIdx < historyStackRef.current.length) {
      historyStackRef.current[currIdx] = {
        meme: completedMeme,
        status: activeStatus,
        topics: activeTopics,
        tone: activeTone,
        mechanisms: activeMechanisms,
        duplicateOf: activeDuplicateOf || "",
        note: activeNote || "",
        overrideMode: s.overrideMode
      };
    }

    // 3. Optimistic real-time Reviewed Count increment with clean rollback if API rejects
    setStats((prev) => ({
      ...prev,
      reviewed: prev.reviewed + 1,
      remaining: Math.max(0, prev.remaining - 1),
      current_index: prev.current_index + 1
    }));

    // 4. Non-blocking asynchronous approval API call with rollback on failure
    approveCuration({
      meme_id: currentMemeId,
      corpus_status: activeStatus,
      duplicate_of: activeDuplicateOf,
      topics: activeTopics,
      tone: activeTone,
      humour_mechanisms: activeMechanisms,
      curator_note: activeNote,
      user_id: user?.id,
      user_name: user?.display_name,
      adopted_from: source
    }).catch((err: unknown) => {
      console.error("Failed to approve curation decision:", err);
      pendingApprovalIdsRef.current.delete(currentMemeId);
      setStats((prev) => ({
        ...prev,
        reviewed: Math.max(0, prev.reviewed - 1),
        remaining: prev.remaining + 1,
        current_index: Math.max(0, prev.current_index - 1)
      }));
      setUndoStack((prev) => prev.filter((item) => item.meme.id !== currentMemeId));
      if (prevHistoryEntry && currIdx >= 0 && currIdx < historyStackRef.current.length) {
        historyStackRef.current[currIdx] = prevHistoryEntry;
      }
      if (!stateRef.current.currentMeme) {
        setCurrentMeme(completedMeme);
        applyMemeToForm(completedMeme);
      } else if (!prefetchQueueRef.current.some((m) => m.id === currentMemeId)) {
        prefetchQueueRef.current.unshift(completedMeme);
      }
      const errMsg = err instanceof Error ? err.message : "Approval failed";
      setToast({ message: `Vote rolled back — ${errMsg}`, type: "error" });
    });

    // 5. INSTANT 0ms advance to the next buffered meme
    let nextMeme: CurateMemeItem | null = null;
    if (prefetchQueueRef.current.length > 0) {
      nextMeme = prefetchQueueRef.current.shift()!;
      setCurrentMeme(nextMeme);
      applyMemeToForm(nextMeme);

      const newEntry: HistoryEntry = {
        meme: nextMeme,
        status: nextMeme.curation?.corpus_status || null,
        topics: nextMeme.curation?.topics || [],
        tone: nextMeme.curation?.tone || null,
        mechanisms: nextMeme.curation?.humour_mechanisms || [],
        duplicateOf: nextMeme.curation?.duplicate_of || "",
        note: "",
        overrideMode: false
      };
      historyStackRef.current.push(newEntry);
      const newIdx = historyStackRef.current.length - 1;
      setHistoryIndex(newIdx);
      historyIndexRef.current = newIdx;

      if (prefetchQueueRef.current.length <= 2) {
        refillPrefetchQueue(nextMeme.id);
      }
    } else {
      setLoading(true);
      try {
        const activeBatchId = filterQueue === "batch" ? selectedBatchId : undefined;
        const excludeIds = getExcludedIds([currentMemeId]);
        const res = await fetchNextMeme(filterQueue, currentMemeId, "next", false, 4, activeBatchId, excludeIds);
        const excludedSet = new Set(excludeIds);
        const incoming = ((res.memes && res.memes.length > 0) ? res.memes : (res.meme ? [res.meme] : []))
          .filter((m) => !excludedSet.has(m.id));
        if (incoming.length > 0) {
          nextMeme = incoming[0];
          setCurrentMeme(nextMeme);
          applyMemeToForm(nextMeme);
          preloadImage(nextMeme.image_url);

          const newEntry: HistoryEntry = {
            meme: nextMeme,
            status: nextMeme.curation?.corpus_status || null,
            topics: nextMeme.curation?.topics || [],
            tone: nextMeme.curation?.tone || null,
            mechanisms: nextMeme.curation?.humour_mechanisms || [],
            duplicateOf: nextMeme.curation?.duplicate_of || "",
            note: "",
            overrideMode: false
          };
          historyStackRef.current.push(newEntry);
          const newIdx = historyStackRef.current.length - 1;
          setHistoryIndex(newIdx);
          historyIndexRef.current = newIdx;

          for (const m of incoming.slice(1)) {
            preloadImage(m.image_url);
            prefetchQueueRef.current.push(m);
          }
        } else {
          setCurrentMeme(null);
        }
      } finally {
        setLoading(false);
      }
    }

    return nextMeme;
  }, [user, applyMemeToForm, filterQueue, selectedBatchId, refillPrefetchQueue, getExcludedIds]);

  // Mobile Touch Gesture Actions: both left and right swiping gestures adopt AI Judge evaluation
  const handleAdoptAiSwipe = useCallback(async (direction: "left" | "right") => {
    const s = stateRef.current;
    const aiJudge = s.currentMeme?.ai_judgements?.judge4;
    if (!aiJudge?.corpus_status) return;

    setSwipeAnimation(direction);
    const nextMeme = await handleApproveAndAdvance("judge4", aiJudge.corpus_status, aiJudge);
    if (!nextMeme) {
      setSwipeAnimation(null);
    } else {
      setTimeout(() => setSwipeAnimation(null), 180);
    }
  }, [handleApproveAndAdvance]);

  const handleSwipeRight = useCallback(() => handleAdoptAiSwipe("right"), [handleAdoptAiSwipe]);
  const handleSwipeLeft = useCallback(() => handleAdoptAiSwipe("left"), [handleAdoptAiSwipe]);

  const handleDoubleTap = useCallback(() => {
    const s = stateRef.current;
    if (!s.currentMeme || s.forceRemoveLoading) return;
    setIsPulseRemove(true);
    setTimeout(() => setIsPulseRemove(false), 500);
    setShowForceRemoveModal(true);
  }, []);

  const gestures = useCurateGestures({
    enabled: isMobile && !overrideMode && !showForceRemoveModal && (!isAlreadyCurated || reCuratingMemeId === currentMeme?.id),
    handlers: {
      onSwipeRight: handleSwipeRight,
      onSwipeLeft: handleSwipeLeft,
      onDoubleTap: handleDoubleTap
    }
  });

  // Permanently delete invalid/non-meme image from R2 and database with instant advance
  const handleForceRemove = useCallback(async () => {
    const s = stateRef.current;
    if (!s.currentMeme) return;
    const memeId = s.currentMeme.id;

    pendingApprovalIdsRef.current.add(memeId);
    prefetchQueueRef.current = prefetchQueueRef.current.filter((m) => m.id !== memeId);
    setShowForceRemoveModal(false);
    setForceRemoveReason("");
    setUndoStack((prev) => prev.filter((item) => item.meme.id !== memeId));

    // Update real-time counter immediately
    setStats((prev) => ({
      ...prev,
      total: Math.max(0, prev.total - 1),
      remaining: Math.max(0, prev.remaining - 1)
    }));

    // Asynchronously trigger force-remove in background
    forceRemoveMeme(memeId).then(() => {
      setToast({
        message: "FORCE REMOVED ✓ (Purged from R2 & DB)",
        type: "success"
      });
    }).catch((err: unknown) => {
      const errorMsg = err instanceof Error ? err.message : "Force remove failed";
      console.error("Failed to force-remove meme:", err);
      setToast({ message: errorMsg, type: "error" });
    });

    // Instantly advance to next meme from prefetch buffer
    if (prefetchQueueRef.current.length > 0) {
      const nextMeme = prefetchQueueRef.current.shift()!;
      setCurrentMeme(nextMeme);
      applyMemeToForm(nextMeme);

      const newEntry: HistoryEntry = {
        meme: nextMeme,
        status: nextMeme.curation?.corpus_status || null,
        topics: nextMeme.curation?.topics || [],
        tone: nextMeme.curation?.tone || null,
        mechanisms: nextMeme.curation?.humour_mechanisms || [],
        duplicateOf: nextMeme.curation?.duplicate_of || "",
        note: "",
        overrideMode: false
      };
      historyStackRef.current.push(newEntry);
      const newIdx = historyStackRef.current.length - 1;
      setHistoryIndex(newIdx);
      historyIndexRef.current = newIdx;

      if (prefetchQueueRef.current.length <= 2) {
        refillPrefetchQueue(nextMeme.id);
      }
    } else {
      handleNavigateNext();
    }
  }, [applyMemeToForm, refillPrefetchQueue, handleNavigateNext]);

  const handleToggleNsfw = useCallback(async () => {
    const meme = stateRef.current.currentMeme;
    if (!meme || nsfwLoading) return;

    const prevIsNsfw = meme.is_nsfw;
    const prevFlaggedBy = meme.nsfw_flagged_by;
    const nextValue = !prevIsNsfw;

    // Optimistic UI update before awaiting API
    setCurrentMeme((current) =>
      current && current.id === meme.id
        ? { ...current, is_nsfw: nextValue, nsfw_flagged_by: nextValue ? "curator" : null }
        : current
    );
    setNsfwLoading(true);
    try {
      await setMemeNsfw(meme.id, nextValue);
      setToast({ message: nextValue ? "NSFW TAG ADDED" : "NSFW TAG REMOVED", type: "success" });
    } catch (err: unknown) {
      // Roll back optimistic toggle on server rejection
      setCurrentMeme((current) =>
        current && current.id === meme.id
          ? { ...current, is_nsfw: prevIsNsfw, nsfw_flagged_by: prevFlaggedBy }
          : current
      );
      setToast({
        message: err instanceof Error ? err.message : "Failed to update NSFW tag",
        type: "error"
      });
    } finally {
      setNsfwLoading(false);
    }
  }, [nsfwLoading]);

  // Topic Toggle (Max 3)
  const handleToggleTopic = useCallback((topicId: string) => {
    setTopics((prev) => {
      if (prev.includes(topicId)) {
        return prev.filter((t) => t !== topicId);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), topicId];
      }
      return [...prev, topicId];
    });
  }, []);

  // Tone Select (1 Dominant Tone)
  const handleSelectTone = useCallback((toneId: string) => {
    setTone((prev) => (prev === toneId ? null : toneId));
  }, []);

  // Humour Mechanism Toggle (Max 2)
  const handleToggleMechanism = useCallback((mechId: string) => {
    setMechanisms((prev) => {
      if (prev.includes(mechId)) {
        return prev.filter((m) => m !== mechId);
      }
      if (prev.length >= 2) {
        return [...prev.slice(1), mechId];
      }
      return [...prev, mechId];
    });
  }, []);

  // Undo Last Action
  const handleUndo = useCallback(() => {
    const s = stateRef.current;
    if (s.undoStack.length === 0 || s.isSaving) return;
    const last = s.undoStack[s.undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));

    setCurrentMeme(last.meme);
    setStatus(last.status);
    setTopics(last.topics);
    setTone(last.tone);
    setMechanisms(last.mechanisms);
    setDuplicateOf(last.duplicateOf);
    setNote(last.note);
  }, []);

  // Image Editor Save Callback (Phase 6 CAS canonical media update)
  const handleEditorSaveSuccess = useCallback((updated: { id: string; image_url: string; storage_path?: string }) => {
    setCurrentMeme((prev) => {
      if (!prev || prev.id !== updated.id) return prev;
      return {
        ...prev,
        image_url: updated.image_url,
        storage_path: updated.storage_path || prev.storage_path
      };
    });
    prefetchQueueRef.current = prefetchQueueRef.current.map((m) =>
      m.id === updated.id
        ? { ...m, image_url: updated.image_url, storage_path: updated.storage_path || m.storage_path }
        : m
    );
    setShowImageEditor(false);
    setToast({ message: "CANONICAL IMAGE UPDATED ✓", type: "success" });
  }, []);

  // Conflict-free Keyboard Event Listener (Active only in Judge view)
  useEffect(() => {
    if (viewMode !== "judge") return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName)) {
        return;
      }

      // If Force Remove modal is open, intercept Escape and Enter
      if (stateRef.current.showForceRemoveModal) {
        if (e.key === "Escape") {
          e.preventDefault();
          if (!stateRef.current.forceRemoveLoading) {
            setShowForceRemoveModal(false);
            setForceRemoveReason("");
          }
          return;
        }
        if (e.key === "Enter" && !stateRef.current.forceRemoveLoading) {
          e.preventDefault();
          handleForceRemove();
          return;
        }
        return; // Suspend all other shortcuts while modal is open
      }

      // If Image Editor modal is open, suspend all curation shortcuts
      if (stateRef.current.showImageEditor) {
        return;
      }

      // Force Remove shortcut: Shift+X (works anywhere in Judge view)
      if (e.shiftKey && (e.key === "X" || e.key === "x")) {
        e.preventDefault();
        if (stateRef.current.currentMeme && !stateRef.current.forceRemoveLoading && !stateRef.current.isSaving) {
          setShowForceRemoveModal(true);
        }
        return;
      }

      // Image Editor shortcut: E / e (works anywhere in Judge view when viewing meme)
      if ((e.key === "E" || e.key === "e") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (stateRef.current.currentMeme && !stateRef.current.isSaving) {
          setShowImageEditor(true);
        }
        return;
      }

      const key = e.key.toLowerCase();

      // Escape stops AI Mode if running, or exits manual override back to review mode
      if (e.key === "Escape") {
        e.preventDefault();
        if (aiLoopRef.current.isRunning) {
          aiLoopRef.current.stop("Stopped via ESC key");
          return;
        }
        if (stateRef.current.overrideMode) {
          setOverrideMode(false);
          return;
        }
        return;
      }

      // Intercept Ctrl+R / Cmd+R to silently refresh the current queue/state
      if ((e.ctrlKey || e.metaKey) && (e.key === "r" || e.key === "R")) {
        e.preventDefault();
        loadInitialMeme();
        setToast({ message: "Curation queue refreshed", type: "success" });
        return;
      }

      // Prev / Next on Left/Right Arrows (Available in both modes)
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleNavigatePrev();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNavigateNext();
        return;
      }

      // If currently viewing an already curated meme and not in re-curating mode,
      // lock all decision mutation hotkeys (4, 5, D, R, etc.) to prevent accidental overwrites
      if (isAlreadyCurated && reCuratingMemeId !== stateRef.current.currentMeme?.id) {
        return;
      }

      // FORCE REMOVE: Shift+Delete or Shift+Backspace (Available in both modes)
      if (e.shiftKey && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        handleForceRemove();
        return;
      }

      // Undo: Ctrl+Z / Cmd+Z, or U / Backspace (without Shift)
      if (((e.ctrlKey || e.metaKey) && key === "z") || key === "u" || (!e.shiftKey && e.key === "Backspace")) {
        e.preventDefault();
        handleUndo();
        return;
      }

      // 0. REVIEW MODE KEYMAP (!overrideMode)
      if (!stateRef.current.overrideMode) {
        const j4 = stateRef.current.currentMeme?.ai_judgements?.judge4;
        const aiEvaluation = j4?.corpus_status ? j4 : null;
        const adoptSource: "judge4" = "judge4";
        const hasAi = Boolean(aiEvaluation?.corpus_status);

        // Space OR Enter: Adopt AI Evaluation
        if (e.key === "Enter" || e.code === "Space") {
          e.preventDefault();
          if (hasAi) {
            handleApproveAndAdvance(adoptSource, aiEvaluation!.corpus_status, aiEvaluation!);
            return;
          }
          if (isAiJudge) {
            handleTestEvaluateCurrentMeme();
            return;
          }
          setOverrideMode(true);
          return;
        }

        // Key 4 or 5 fallback: Adopt AI Evaluation
        if ((key === "4" || key === "5") && hasAi) {
          e.preventDefault();
          handleApproveAndAdvance(adoptSource, aiEvaluation!.corpus_status, aiEvaluation!);
          return;
        }

        // Key O: Switch to manual override
        if (key === "o") {
          e.preventDefault();
          setOverrideMode(true);
          return;
        }

        return; // Prevent Layer 0 shortcuts when in Review mode
      }

      // 1. OVERRIDE / MANUAL MODE KEYMAP (overrideMode)

      // Confirm & advance on Enter or Space
      if (e.key === "Enter" || e.code === "Space") {
        e.preventDefault();
        handleApproveAndAdvance("manual");
        return;
      }

      // Editorial status: K, X, D, R
      if (key === "k") {
        e.preventDefault();
        setStatus("keep");
        return;
      }
      if (key === "x") {
        e.preventDefault();
        setStatus("excluded");
        handleApproveAndAdvance("manual", "excluded");
        return;
      }
      if (key === "d") {
        e.preventDefault();
        setStatus("duplicate");
        return;
      }

      // Topics shortcuts: 1-9, 0, -, =
      const matchedTopic = CURATION_TOPICS.find((t) => t.key.toLowerCase() === key);
      if (matchedTopic) {
        e.preventDefault();
        handleToggleTopic(matchedTopic.id);
        return;
      }

      // Tones shortcuts: Q, W, E, A, S, F
      const matchedTone = CURATION_TONES.find((t) => t.key.toLowerCase() === key);
      if (matchedTone) {
        e.preventDefault();
        handleSelectTone(matchedTone.id);
        return;
      }

      // Mechanisms shortcuts: Z, C, V, B, N, M, J, P, O
      const matchedMech = CURATION_MECHANISMS.find((m) => m.key.toLowerCase() === key);
      if (matchedMech) {
        e.preventDefault();
        handleToggleMechanism(matchedMech.id);
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [viewMode, handleApproveAndAdvance, handleForceRemove, handleUndo, handleToggleTopic, handleSelectTone, handleToggleMechanism, loadInitialMeme, isAlreadyCurated, reCuratingMemeId]);

  const renderAlreadyCuratedOverlay = () => {
    if (!isAlreadyCurated || !currentMeme || reCuratingMemeId === currentMeme.id) {
      return null;
    }

    const statusLabel =
      savedStatus === "keep"
        ? "KEEP / APPROVED"
        : savedStatus === "excluded"
        ? "EXCLUDED"
        : savedStatus === "duplicate"
        ? "DUPLICATE"
        : String(savedStatus).toUpperCase();

    const statusBadgeClass =
      savedStatus === "keep"
        ? "curate-saved-status-badge--keep"
        : savedStatus === "excluded"
        ? "curate-saved-status-badge--excluded"
        : savedStatus === "duplicate"
        ? "curate-saved-status-badge--duplicate"
        : "";

    return (
      <div className="curate-already-curated-overlay">
        <div className="curate-already-curated-badge">
          🔒 MEME ALREADY CURATED
        </div>

        <div className="curate-already-curated-body">
          <div style={{ fontSize: "12px", color: "#888", textTransform: "uppercase", letterSpacing: "0.5px" }}>
            Saved Decision by You:
          </div>
          <div className={`curate-saved-status-badge ${statusBadgeClass}`}>
            {statusLabel}
          </div>
          {savedTopics && savedTopics.length > 0 && (
            <div style={{ fontSize: "11px", color: "#aaa", marginTop: "4px" }}>
              Topics: {savedTopics.join(", ")}
            </div>
          )}
          {savedTone && (
            <div style={{ fontSize: "11px", color: "#aaa" }}>
              Tone: {savedTone}
            </div>
          )}
        </div>

        <div className="curate-already-curated-actions">
          <button
            type="button"
            className="curate-recurate-btn"
            onClick={() => {
              setReCuratingMemeId(currentMeme.id);
              setOverrideMode(true);
            }}
          >
            ✏️ RE-CURATE THIS MEME
          </button>

          <button
            type="button"
            className="curate-skip-unreviewed-btn"
            onClick={handleJumpToUnreviewed}
          >
            SKIP TO UNREVIEWED ➔
          </button>
        </div>
      </div>
    );
  };

  if (!token || !user) {
    return <CurateLogin onLoginSuccess={handleLoginSuccess} />;
  }

  // Superadmin Command Center View
  if (user.role === "superadmin" && viewMode === "super") {
    return (
      <CurateSuperDashboard
        onSwitchToJudgeMode={() => setViewMode("judge")}
        onLogout={handleLogout}
      />
    );
  }

  const poolTotal = stats.pool_total || stats.total;
  const percentComplete = poolTotal > 0
    ? Math.min(100, Math.round((stats.reviewed / poolTotal) * 100))
    : 0;
  const aiFailuresCount = stats.failed ?? 0;

  return (
    <div className="curate-root">
      {/* Top Header */}
      <header className="curate-topbar">
        {isMobile ? (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
              <span className="curate-anton" style={{ fontSize: "17px", color: "#9b30ff" }}>
                CURATOR
              </span>
              {isAiJudge ? (
                <>
                  <span style={{ fontSize: "11px", background: "#16262a", border: "1px solid #00f0ff55", padding: "2px 6px", borderRadius: "2px", color: "#00f0ff", fontFamily: "monospace" }}>
                    {stats.remaining} LEFT
                  </span>
                  <button
                    type="button"
                    onClick={openFailuresModal}
                    style={{
                      fontSize: "11px",
                      background: aiFailuresCount > 0 ? "#380d0d" : "#222",
                      border: `1px solid ${aiFailuresCount > 0 ? "#FF3B30" : "#444"}`,
                      padding: "2px 6px",
                      borderRadius: "2px",
                      color: aiFailuresCount > 0 ? "#ff6b6b" : "#999",
                      fontFamily: "monospace",
                      cursor: "pointer"
                    }}
                  >
                    {aiFailuresCount} FAIL
                  </button>
                </>
              ) : (
                <span
                  style={{ fontSize: "11px", background: "#262626", padding: "2px 6px", borderRadius: "2px", color: "#f4c300", fontFamily: "monospace" }}
                  title={stats.lifetime_reviewed !== undefined ? `Lifetime votes cast: ${stats.lifetime_reviewed.toLocaleString()}` : undefined}
                >
                  {filterQueue === "unreviewed" || filterQueue === "batch" || filterQueue === "review_later"
                    ? `${stats.remaining} LEFT (${stats.reviewed}/${poolTotal})`
                    : `${stats.reviewed} REVIEWED`}
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <button
                type="button"
                onClick={() => {
                  loadInitialMeme();
                  reloadBatchesList();
                }}
                disabled={loading}
                style={{
                  background: "#222",
                  border: "1px solid #555",
                  color: "#f4c300",
                  padding: "4px 8px",
                  fontSize: "12px",
                  cursor: "pointer",
                  borderRadius: "2px"
                }}
                title="Refresh queue & counts"
              >
                🔄
              </button>
              <button
                type="button"
                onClick={() => setShowMobileMenu((prev) => !prev)}
                style={{
                  background: showMobileMenu ? "#9b30ff" : "#222",
                  border: "1px solid #9b30ff",
                  color: "#fff",
                  padding: "4px 8px",
                  fontSize: "12px",
                  cursor: "pointer",
                  borderRadius: "2px"
                }}
                title="Toggle menu"
              >
                ⚙️
              </button>
              <button
                type="button"
                onClick={handleLogout}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#FF3B30",
                  cursor: "pointer",
                  fontSize: "11px",
                  fontFamily: "Oswald"
                }}
              >
                LOGOUT
              </button>
            </div>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <span className="curate-anton" style={{ fontSize: "20px", color: "#9b30ff" }}>
                MEME CAPSULE CURATOR
              </span>
              {isAiJudge ? (
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span
                    style={{
                      fontSize: "11px",
                      background: "#132226",
                      border: "1px solid #00f0ff66",
                      padding: "3px 8px",
                      borderRadius: "2px",
                      color: "#00f0ff",
                      fontFamily: "monospace",
                      fontWeight: "bold"
                    }}
                    title={stats.lifetime_reviewed !== undefined ? `Lifetime historical AI evaluations: ${stats.lifetime_reviewed.toLocaleString()}` : undefined}
                  >
                    {stats.remaining.toLocaleString()} AWAITING AI
                  </span>
                  <button
                    type="button"
                    onClick={openFailuresModal}
                    style={{
                      fontSize: "11px",
                      background: aiFailuresCount > 0 ? "#380d0d" : "#202024",
                      border: `1px solid ${aiFailuresCount > 0 ? "#FF3B30" : "#444"}`,
                      padding: "3px 8px",
                      borderRadius: "2px",
                      color: aiFailuresCount > 0 ? "#ff6b6b" : "#a1a1aa",
                      fontFamily: "monospace",
                      fontWeight: "bold",
                      cursor: "pointer"
                    }}
                    title="Inspect failed AI / intake items and retry"
                  >
                    {aiFailuresCount > 0 ? `⚠️ ${aiFailuresCount.toLocaleString()} FAILURES` : "0 FAILURES"}
                  </button>
                </div>
              ) : (
                <span
                  style={{ fontSize: "11px", background: "#262626", padding: "3px 8px", borderRadius: "2px", color: "#f4c300", fontFamily: "monospace" }}
                  title={stats.lifetime_reviewed !== undefined ? `Lifetime total votes by you: ${stats.lifetime_reviewed.toLocaleString()}` : undefined}
                >
                  {filterQueue === "unreviewed" || filterQueue === "batch" || filterQueue === "review_later"
                    ? `${stats.remaining.toLocaleString()} LEFT IN ${filterQueue === "batch" ? "BATCH" : "ARCHIVE"} · ${stats.reviewed.toLocaleString()}/${poolTotal.toLocaleString()} (${percentComplete}%)`
                    : `${stats.reviewed.toLocaleString()} REVIEWED`}
                </span>
              )}
            </div>

            {/* Center: Queue Selector & Refresh */}
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ fontSize: "11px", color: "#888" }}>QUEUE:</span>
              {isAiJudge ? (
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <select
                    value={filterQueue}
                    onChange={(e) => {
                      const nextQ = e.target.value;
                      setFilterQueue(nextQ);
                      if (nextQ === "batch" && batches.length > 0 && !selectedBatchId) {
                        setSelectedBatchId(batches[0].id);
                      }
                    }}
                    style={{
                      background: "#1c1b1b",
                      border: "1px solid #00f0ff",
                      color: "#00f0ff",
                      padding: "4px 10px",
                      fontFamily: "Oswald",
                      fontSize: "12px",
                      fontWeight: "bold",
                      outline: "none",
                      cursor: "pointer"
                    }}
                  >
                    <option value="draft">⚡ Draft Queue (All Unreviewed)</option>
                    <option value="batch">📦 Batches Queue</option>
                  </select>

                  {filterQueue === "batch" && (
                    <select
                      value={selectedBatchId}
                      onChange={(e) => setSelectedBatchId(e.target.value)}
                      style={{
                        background: "#1c1b1b",
                        border: "1px solid #ffe600",
                        color: "#ffe600",
                        padding: "4px 8px",
                        fontFamily: "monospace",
                        fontSize: "11px",
                        maxWidth: "280px",
                        outline: "none",
                        cursor: "pointer"
                      }}
                    >
                      {batches.length === 0 ? (
                        <option value="">No Ingestion Batches</option>
                      ) : (
                        batches.map((b) => {
                          const rem = b.ai_remaining ?? b.judge4?.remaining ?? 0;
                          const fail = b.ai_failed ?? b.judge4?.failed ?? 0;
                          const shortId = b.id.replace(/^batch-/, "").slice(0, 8);
                          return (
                            <option key={b.id} value={b.id}>
                              [{shortId}..] {rem} awaiting AI{fail > 0 ? ` · ${fail} failed` : ""}
                            </option>
                          );
                        })
                      )}
                    </select>
                  )}
                </div>
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <select
                    value={filterQueue}
                    onChange={(e) => {
                      const nextQ = e.target.value;
                      setFilterQueue(nextQ);
                      if (nextQ === "batch" && batches.length > 0 && !selectedBatchId) {
                        setSelectedBatchId(batches[0].id);
                      }
                    }}
                    style={{
                      background: "#262626",
                      border: "1px solid #9b30ff",
                      color: "#f4c300",
                      padding: "4px 10px",
                      fontFamily: "Oswald",
                      fontSize: "12px",
                      outline: "none",
                      cursor: "pointer"
                    }}
                  >
                    <option value="unreviewed">⚡ Unreviewed Memes (Global)</option>
                    <option value="batch">📦 Batches Queue</option>
                    <option value="keep">✓ Kept Active Memes</option>
                    <option value="excluded">✕ Excluded Memes</option>
                    <option value="duplicate">⎘ Duplicates</option>
                    <option value="all">All Corpus</option>
                  </select>

                  {filterQueue === "batch" && (
                    <select
                      value={selectedBatchId}
                      onChange={(e) => setSelectedBatchId(e.target.value)}
                      style={{
                        background: "#1c1b1b",
                        border: "1px solid #9b30ff",
                        color: "#f4c300",
                        padding: "4px 8px",
                        fontFamily: "monospace",
                        fontSize: "11px",
                        maxWidth: "320px",
                        outline: "none",
                        cursor: "pointer"
                      }}
                    >
                      {batches.length === 0 ? (
                        <option value="">No Ingestion Batches</option>
                      ) : (
                        batches.map((b) => {
                          const prog = b.user_progress;
                          const batchLabel = b.name || b.id.replace(/^batch-/, "").slice(0, 8);
                          const pool = prog?.pool_total ?? b.archive_pool ?? b.eligible_memes ?? 0;
                          const reviewed = prog ? prog.reviewed : 0;
                          const remaining = prog ? prog.remaining : 0;
                          const pct = prog ? prog.percent_complete : 0;
                          return (
                            <option key={b.id} value={b.id}>
                              {batchLabel}: {remaining} left ({reviewed}/{pool}, {pct}%)
                            </option>
                          );
                        })
                      )}
                    </select>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={handleToggleNsfw}
                disabled={nsfwLoading}
                style={{
                  background: currentMeme?.is_nsfw ? "#dd0061" : "#1c1b1b",
                  border: "2px solid #dd0061",
                  color: "#fff",
                  padding: "4px 10px",
                  fontSize: "11px",
                  fontFamily: "Oswald, sans-serif",
                  fontWeight: "bold",
                  cursor: nsfwLoading ? "not-allowed" : "pointer",
                  opacity: nsfwLoading ? 0.6 : 1,
                  boxShadow: nsfwLoading ? "none" : "2px 2px 0px #dd0061",
                  letterSpacing: "0.5px"
                }}
                title="Toggle NSFW moderation tag"
              >
                {nsfwLoading ? "SAVING..." : currentMeme?.is_nsfw ? "✓ NSFW TAGGED" : "⚠ TAG NSFW"}
              </button>
              <button
                type="button"
                onClick={() => {
                  loadInitialMeme();
                  reloadBatchesList();
                }}
                disabled={loading}
                style={{
                  background: "#222",
                  border: "1px solid #555",
                  color: "#f4c300",
                  padding: "4px 10px",
                  fontFamily: "Anton",
                  fontSize: "12px",
                  cursor: "pointer"
                }}
                title="Reload queue from server"
              >
                {loading ? "..." : "🔄 REFRESH"}
              </button>

              <button
                type="button"
                onClick={() => setShowStatsModal(true)}
                style={{
                  background: "#9b30ff",
                  border: "1px solid #f4c300",
                  color: "#fff",
                  padding: "4px 12px",
                  fontFamily: "Anton",
                  fontSize: "12px",
                  cursor: "pointer"
                }}
              >
                📊 STATS & EXPORT
              </button>
            </div>

            {/* Right: User profile, superadmin switch and logout */}
            <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
              {user.role === "superadmin" && (
                <button
                  type="button"
                  onClick={() => setViewMode("super")}
                  style={{
                    background: "#f4c300",
                    color: "#121212",
                    border: "none",
                    padding: "4px 10px",
                    fontFamily: "Anton",
                    fontSize: "11px",
                    cursor: "pointer"
                  }}
                >
                  🛡️ SUPER ADMIN VIEW
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowAccountModal(true)}
                style={{
                  background: "#262626",
                  border: "1px solid #9b30ff",
                  color: "#f4c300",
                  padding: "4px 10px",
                  fontFamily: "Oswald",
                  fontSize: "12px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px"
                }}
                title="Manage your username, display name, and password"
              >
                <span>👤 {user.display_name}</span>
                <span style={{ fontSize: "10px", color: "#aaa", fontFamily: "monospace" }}>({user.username})</span>
                <span style={{ fontSize: "10px", color: "#9b30ff" }}>⚙️</span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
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
          </>
        )}

        {/* Progress Bar Line */}
        <div className="curate-progress-bar">
          <div className="curate-progress-fill" style={{ width: `${percentComplete}%` }} />
        </div>
      </header>

      {/* Mobile Tray / Drawer (when showMobileMenu is true) */}
      {isMobile && showMobileMenu && (
        <div className="curate-mobile-drawer">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
            <span style={{ fontSize: "12px", color: "#888", fontFamily: "Oswald" }}>QUEUE:</span>
            {isAiJudge ? (
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "6px" }}>
                <select
                  value={filterQueue}
                  onChange={(e) => {
                    const nextQ = e.target.value;
                    setFilterQueue(nextQ);
                    if (nextQ === "batch" && batches.length > 0 && !selectedBatchId) {
                      setSelectedBatchId(batches[0].id);
                    }
                    setShowMobileMenu(false);
                  }}
                  style={{
                    background: "#1c1b1b",
                    border: "1px solid #00f0ff",
                    color: "#00f0ff",
                    padding: "6px 8px",
                    fontFamily: "Oswald",
                    fontSize: "13px"
                  }}
                >
                  <option value="draft">⚡ Draft Queue (All Unreviewed)</option>
                  <option value="batch">📦 Batches Queue</option>
                </select>
                {filterQueue === "batch" && (
                  <select
                    value={selectedBatchId}
                    onChange={(e) => {
                      setSelectedBatchId(e.target.value);
                      setShowMobileMenu(false);
                    }}
                    style={{
                      background: "#1c1b1b",
                      border: "1px solid #ffe600",
                      color: "#ffe600",
                      padding: "6px 8px",
                      fontFamily: "monospace",
                      fontSize: "11px"
                    }}
                  >
                    {batches.map((b) => {
                      const rem = b.ai_remaining ?? b.judge4?.remaining ?? 0;
                      const fail = b.ai_failed ?? b.judge4?.failed ?? 0;
                      return (
                        <option key={b.id} value={b.id}>
                          [{b.id.replace(/^batch-/, "").slice(0, 8)}..] {rem} awaiting AI{fail > 0 ? ` · ${fail} failed` : ""}
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px", width: "100%" }}>
                <select
                  value={filterQueue}
                  onChange={(e) => {
                    const nextQ = e.target.value;
                    setFilterQueue(nextQ);
                    if (nextQ === "batch" && batches.length > 0 && !selectedBatchId) {
                      setSelectedBatchId(batches[0].id);
                    }
                    if (nextQ !== "batch") {
                      setShowMobileMenu(false);
                    }
                  }}
                  style={{
                    width: "100%",
                    background: "#262626",
                    border: "1px solid #9b30ff",
                    color: "#f4c300",
                    padding: "6px 8px",
                    fontFamily: "Oswald",
                    fontSize: "13px"
                  }}
                >
                  <option value="unreviewed">⚡ Unreviewed Memes (Global)</option>
                  <option value="batch">📦 Batches Queue</option>
                  <option value="keep">✓ Kept Active Memes</option>
                  <option value="excluded">✕ Excluded Memes</option>
                  <option value="duplicate">⎘ Duplicates</option>
                  <option value="all">All Corpus</option>
                </select>

                {filterQueue === "batch" && (
                  <select
                    value={selectedBatchId}
                    onChange={(e) => {
                      setSelectedBatchId(e.target.value);
                      setShowMobileMenu(false);
                    }}
                    style={{
                      width: "100%",
                      background: "#1c1b1b",
                      border: "1px solid #9b30ff",
                      color: "#f4c300",
                      padding: "6px 8px",
                      fontFamily: "monospace",
                      fontSize: "11px"
                    }}
                  >
                    {batches.length === 0 ? (
                      <option value="">No Ingestion Batches</option>
                    ) : (
                      batches.map((b) => {
                        const prog = b.user_progress;
                        const batchLabel = b.name || b.id.replace(/^batch-/, "").slice(0, 8);
                        const pool = prog?.pool_total ?? b.archive_pool ?? b.eligible_memes ?? 0;
                        const reviewed = prog ? prog.reviewed : 0;
                        const remaining = prog ? prog.remaining : 0;
                        const pct = prog ? prog.percent_complete : 0;
                        return (
                          <option key={b.id} value={b.id}>
                            {batchLabel}: {remaining} left ({reviewed}/{pool}, {pct}%)
                          </option>
                        );
                      })
                    )}
                  </select>
                )}
              </div>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
            <button
              type="button"
              onClick={handleToggleNsfw}
              disabled={nsfwLoading}
              style={{
                background: currentMeme?.is_nsfw ? "#dd0061" : "#1c1b1b",
                border: "1px solid #dd0061",
                color: "#fff",
                padding: "8px",
                fontSize: "12px",
                fontFamily: "Oswald",
                cursor: "pointer"
              }}
            >
              {nsfwLoading ? "SAVING..." : currentMeme?.is_nsfw ? "✓ NSFW (18+)" : "🔞 TAG NSFW"}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowStatsModal(true);
                setShowMobileMenu(false);
              }}
              style={{
                background: "#9b30ff",
                border: "1px solid #f4c300",
                color: "#fff",
                padding: "8px",
                fontSize: "12px",
                fontFamily: "Anton",
                cursor: "pointer"
              }}
            >
              📊 STATS
            </button>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "6px", borderTop: "1px solid #333" }}>
            <button
              type="button"
              onClick={() => {
                setShowAccountModal(true);
                setShowMobileMenu(false);
              }}
              style={{
                background: "transparent",
                border: "none",
                color: "#f4c300",
                fontSize: "12px",
                cursor: "pointer",
                padding: 0
              }}
            >
              👤 {user.display_name} ({user.username})
            </button>
            {user.role === "superadmin" && (
              <button
                type="button"
                onClick={() => setViewMode("super")}
                style={{
                  background: "#f4c300",
                  color: "#121212",
                  border: "none",
                  padding: "4px 8px",
                  fontSize: "11px",
                  fontFamily: "Anton",
                  cursor: "pointer"
                }}
              >
                SUPER ADMIN
              </button>
            )}
          </div>
        </div>
      )}

      {/* AI Judge Continuous Console — Visible to AI Judge operators (judge4, judge5) on Desktop only */}
      {!isMobile && (user.username === "ai-judge" || user.username === "judge4" || user.id === "user-judge4") && (
        <div style={{ padding: "0 24px", maxWidth: "1600px", width: "100%", margin: "16px auto 0 auto" }}>
          <AiJudgeConsole
            userId={user?.id}
            config={aiConfig}
            onUpdateConfig={setAiConfig}
            isRunning={aiLoop.isRunning}
            loopState={aiLoop.loopState}
            statusMessage={aiLoop.statusMessage}
            previewProgress={aiLoop.previewProgress}
            lastDecision={aiLoop.lastDecision}
            errorMessage={aiLoop.errorMessage}
            batchProcessed={aiLoop.batchProcessed}
            recoveredCount={aiLoop.recoveredCount}
            skippedCount={aiLoop.skippedCount}
            onStart={aiLoop.start}
            onStop={aiLoop.stop}
          />
        </div>
      )}

      {/* Main Curation Workspace */}
      {isMobile ? (
        <main className="curate-main-grid curate-main-mobile">
          {/* 1. Mobile Compact AI Strip (above meme) */}
          {!overrideMode && currentMeme && (
            <AiReviewPanel
              j4={currentMeme.ai_judgements?.judge4}
              onEnterOverride={() => setOverrideMode(true)}
              onAdopt={(j, src) => handleApproveAndAdvance(src, j.corpus_status, j)}
              onForceRemove={handleForceRemove}
              isMobile={true}
              isAiJudge={isAiJudge}
              judgeName={user?.display_name || "AI Judge"}
              onTestEvaluate={handleTestEvaluateCurrentMeme}
              isTesting={isSingleEvaluating}
              activeModel={aiConfig.model}
            />
          )}

          {/* 2. Mobile Dynamic Meme Card with Gestures & APK-style Stacked Deck */}
          <div className="curate-mobile-card-stack">
            {/* Behind Card (prefetched next meme in deck) */}
            {prefetchQueueRef.current.length > 0 && (
              <div
                className="curate-meme-card--behind"
                style={{
                  transform:
                    gestures.isDragging && gestures.dragOffset.x !== 0
                      ? `scale(${Math.min(1, 0.94 + Math.abs(gestures.dragOffset.x) / 1000)}) translateY(${Math.max(0, 10 - Math.abs(gestures.dragOffset.x) / 25)}px)`
                      : "scale(0.94) translateY(10px)",
                  opacity:
                    gestures.isDragging && gestures.dragOffset.x !== 0
                      ? Math.min(1, 0.65 + Math.abs(gestures.dragOffset.x) / 600)
                      : 0.65,
                  transition: gestures.isDragging ? "none" : "all 0.25s ease"
                }}
              >
                <div className="curate-meme-display" style={{ height: "100%", filter: "blur(0.5px)" }}>
                  <img
                    src={prefetchQueueRef.current[0].image_url}
                    alt="Next meme preview"
                    className="curate-meme-img"
                    style={{ opacity: 0.85 }}
                  />
                </div>
              </div>
            )}

            <section
              className={`curate-meme-card curate-meme-card--mobile ${
                swipeAnimation === "right"
                  ? "curate-meme-card--swiping-right"
                  : swipeAnimation === "left"
                  ? "curate-meme-card--swiping-left"
                  : swipeAnimation === "up"
                  ? "curate-meme-card--swiping-up"
                  : ""
              } ${isPulseRemove ? "curate-meme-card--force-remove-pulse" : ""}`}
              onTouchStart={isAlreadyCurated && reCuratingMemeId !== currentMeme?.id ? undefined : gestures.onTouchStart}
              onTouchMove={isAlreadyCurated && reCuratingMemeId !== currentMeme?.id ? undefined : gestures.onTouchMove}
              onTouchEnd={isAlreadyCurated && reCuratingMemeId !== currentMeme?.id ? undefined : gestures.onTouchEnd}
              onTouchCancel={isAlreadyCurated && reCuratingMemeId !== currentMeme?.id ? undefined : gestures.onTouchCancel}
              style={{
                transform:
                  gestures.isDragging && gestures.dragOffset.x !== 0
                    ? `translateX(${gestures.dragOffset.x * 0.75}px) rotate(${gestures.dragOffset.x * 0.04}deg)`
                    : undefined,
                position: "relative"
              }}
            >
              {renderAlreadyCuratedOverlay()}

              {/* Real-time Gesture Direction Badges */}
              <div
                className={`curate-swipe-indicator curate-swipe-indicator--right ${
                  gestures.swipePreview === "right" ? "visible" : ""
                }`}
              >
                ADOPT AI ✓
              </div>
              <div
                className={`curate-swipe-indicator curate-swipe-indicator--left ${
                  gestures.swipePreview === "left" ? "visible" : ""
                }`}
              >
                ✓ ADOPT AI
              </div>

              <div className="curate-meme-display">
                {loading && !currentMeme ? (
                  <div style={{ color: "#888" }}>LOADING MEME...</div>
                ) : currentMeme ? (
                  <img
                    key={currentMeme.id}
                    src={currentMeme.image_url}
                    alt={currentMeme.title}
                    className="curate-meme-img"
                  />
                ) : isAiJudge && (stats.unverified_drafts ?? 0) > 0 ? (
                  <div style={{ textAlign: "center", color: "#fbbf24", padding: "20px", maxWidth: "460px" }}>
                    <h3 className="curate-anton" style={{ color: "#fbbf24", fontSize: "22px" }}>
                      ⚠️ {stats.unverified_drafts} UNVERIFIED DRAFTS IN D1
                    </h3>
                    <p style={{ fontSize: "12px", color: "#d4d4d8" }}>
                      {stats.unverified_drafts} draft meme(s) are missing verification hashes (content_hash). Run VERIFY INTAKE or Sync R2 Files in Admin before AI Judge review.
                    </p>
                  </div>
                ) : (
                  <div style={{ textAlign: "center", color: "#888", padding: "20px" }}>
                    <h3 className="curate-anton" style={{ color: "#34C759", fontSize: "24px" }}>
                      {filterQueue === "batch" ? "🎉 ALL DONE IN THIS BATCH!" : "ALL DONE!"}
                    </h3>
                    <p style={{ fontSize: "12px" }}>
                      {filterQueue === "batch"
                        ? "You have reviewed all eligible memes in this batch. Select another batch or queue above."
                        : "Switch queues or export your curated dataset."}
                    </p>
                  </div>
                )}
              </div>

              {currentMeme && (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "8px", borderTop: "1px solid #282828" }}>
                  <div>
                    <div style={{ fontFamily: "monospace", fontSize: "10px", color: "#888" }}>ID: {currentMeme.id}</div>
                    <div style={{ fontSize: "13px", fontWeight: "bold", color: "#fff" }}>{currentMeme.title}</div>
                  </div>
                  <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                    <button
                      type="button"
                      onClick={handleNavigatePrev}
                      style={{ background: "#222", border: "1px solid #444", color: "#fff", padding: "4px 8px", fontSize: "11px", cursor: "pointer" }}
                      title="Previous"
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      onClick={handleNavigateNext}
                      style={{ background: "#222", border: "1px solid #444", color: "#fff", padding: "4px 8px", fontSize: "11px", cursor: "pointer" }}
                      title="Next"
                    >
                      →
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* 3. Mobile Quick Action Tap Buttons Bar (3-Column: Override + NSFW + Force Remove) */}
          {!overrideMode && currentMeme && (
            <div className="curate-mobile-quick-actions">
              <button
                type="button"
                className="curate-mobile-action-btn curate-mobile-action-btn--edit"
                onClick={() => setShowImageEditor(true)}
                title="Edit / Redact Meme (Crop, Blur, Draw, Text)"
              >
                <span>🎨 EDIT IMAGE</span>
                <span style={{ fontSize: "9px", opacity: 0.8 }}>REDACT & CROP</span>
              </button>
              <button
                type="button"
                className="curate-mobile-action-btn curate-mobile-action-btn--override"
                onClick={() => setOverrideMode(true)}
              >
                <span>✏️ MANUAL OVERRIDE</span>
                <span style={{ fontSize: "9px", opacity: 0.8 }}>CUSTOM ATTRIBUTES</span>
              </button>

              <button
                type="button"
                className={`curate-mobile-action-btn curate-mobile-action-btn--nsfw ${isNsfw ? "curate-mobile-action-btn--nsfw-active" : ""}`}
                onClick={handleToggleNsfw}
                disabled={nsfwLoading || !currentMeme}
                title="Flag content as 18+ NSFW (client-gated, independent of exclude)"
              >
                <span>{nsfwLoading ? "SAVING..." : isNsfw ? "✓ NSFW (18+)" : "🔞 TAG NSFW"}</span>
                <span style={{ fontSize: "9px", opacity: 0.8 }}>
                  {nsfwLoading ? "UPDATING" : isNsfw ? "FLAGGED 18+" : "FLAG 18+"}
                </span>
              </button>

              <button
                type="button"
                className="curate-mobile-action-btn curate-mobile-action-btn--remove"
                onClick={() => setShowForceRemoveModal(true)}
                disabled={forceRemoveLoading}
              >
                <span>🗑️ FORCE REMOVE</span>
                <span style={{ fontSize: "9px", opacity: 0.8 }}>DOUBLE TAP</span>
              </button>
            </div>
          )}

          {/* 4. Mobile Manual Override Section (Scrolls below meme card on mobile) */}
          <div style={{ display: overrideMode ? "block" : "none", width: "100%" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", background: "#1c1b1b", padding: "10px 12px", border: "1px solid #f4c300", boxShadow: "2px 2px 0px #f4c300" }}>
              <span style={{ fontSize: "14px", color: "#f4c300", fontFamily: "Anton", letterSpacing: "0.5px" }}>
                ✏️ MANUAL OVERRIDE MODE
              </span>
              <button
                type="button"
                onClick={() => setOverrideMode(false)}
                style={{
                  background: "#262626",
                  border: "1px solid #555",
                  color: "#ddd",
                  padding: "6px 10px",
                  fontSize: "11px",
                  cursor: "pointer",
                  fontFamily: "Anton"
                }}
              >
                BACK TO AI REVIEW
              </button>
            </div>

            <AiPreJudgePanel prediction={currentMeme?.ai_prediction ?? null} />

            {/* Layer 0: Editorial Judgment */}
            <EditorialButtons
              currentStatus={status}
              duplicateOf={duplicateOf}
              onSelectStatus={(s) => {
                setStatus(s);
                if (s === "excluded") {
                  handleApproveAndAdvance("manual", s);
                }
              }}
              onChangeDuplicateOf={setDuplicateOf}
            />

            {/* Layer 1: Categorization */}
            <CategorizationPanel
              topics={topics}
              tone={tone}
              mechanisms={mechanisms}
              note={note}
              onToggleTopic={handleToggleTopic}
              onSelectTone={handleSelectTone}
              onToggleMechanism={handleToggleMechanism}
              onChangeNote={setNote}
            />

            {/* Confirm & Save Button Row */}
            <div style={{ display: "flex", gap: "8px", marginTop: "12px", flexDirection: "column" }}>
              <button
                type="button"
                onClick={() => handleApproveAndAdvance("manual")}
                disabled={isSaving || !currentMeme}
                style={{
                  width: "100%",
                  background: "#34C759",
                  color: "#121212",
                  border: "2px solid #f4c300",
                  padding: "14px",
                  fontFamily: "Anton",
                  fontSize: "16px",
                  cursor: "pointer",
                  boxShadow: "3px 3px 0px #f4c300"
                }}
              >
                {isSaving ? "SAVING..." : "CONFIRM & ADVANCE ➔"}
              </button>

              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoStack.length === 0}
                  style={{
                    flex: 1,
                    background: "#262626",
                    border: "1px solid #444",
                    color: "#f4c300",
                    padding: "10px",
                    fontFamily: "Anton",
                    fontSize: "13px",
                    cursor: "pointer",
                    opacity: undoStack.length ? 1 : 0.4
                  }}
                >
                  UNDO
                </button>

                <button
                  type="button"
                  onClick={handleForceRemove}
                  disabled={isSaving || !currentMeme}
                  style={{
                    flex: 1,
                    background: "#380d0d",
                    border: "1px solid #FF3B30",
                    color: "#FF3B30",
                    padding: "10px",
                    fontFamily: "Anton",
                    fontSize: "13px",
                    cursor: "pointer",
                    boxShadow: "2px 2px 0px #FF3B30"
                  }}
                >
                  🗑️ FORCE REMOVE
                </button>
              </div>
            </div>
          </div>
        </main>
      ) : (
        <main className="curate-main-grid">
          {/* Left: Large Meme Stage */}
          <section className="curate-meme-card" style={{ position: "relative" }}>
            {renderAlreadyCuratedOverlay()}
            <div className="curate-meme-display">
              {loading && !currentMeme ? (
                <div style={{ color: "#888" }}>LOADING MEME...</div>
              ) : currentMeme ? (
                <img
                  key={currentMeme.id}
                  src={currentMeme.image_url || `/api/curate/media/proxy?id=${encodeURIComponent(currentMeme.id)}`}
                  alt={currentMeme.title}
                  className="curate-meme-img"
                  onError={(e) => {
                    const target = e.currentTarget;
                    const fallback = `/api/curate/media/proxy?id=${encodeURIComponent(currentMeme.id)}`;
                    if (target.src !== fallback && !target.src.includes("/api/curate/media/proxy")) {
                      target.src = fallback;
                    }
                  }}
                />
              ) : isAiJudge && (stats.unverified_drafts ?? 0) > 0 ? (
                <div style={{ textAlign: "center", color: "#fbbf24", maxWidth: "520px", padding: "16px" }}>
                  <h3 className="curate-anton" style={{ color: "#fbbf24", fontSize: "26px" }}>
                    ⚠️ {stats.unverified_drafts} UNVERIFIED DRAFTS IN D1
                  </h3>
                  <p style={{ fontSize: "13px", color: "#d4d4d8", lineHeight: 1.5 }}>
                    There are {stats.unverified_drafts} draft meme(s) in D1 missing verification hashes (<code>content_hash</code>). Run <strong>VERIFY INTAKE</strong> or <strong>Sync R2 Files</strong> in Admin / SuperAdmin to unlock them for AI Judge review.
                  </p>
                </div>
              ) : (
                <div style={{ textAlign: "center", color: "#888" }}>
                  <h3 className="curate-anton" style={{ color: "#34C759", fontSize: "28px" }}>
                    {filterQueue === "batch" ? "🎉 ALL DONE IN THIS BATCH!" : "ALL DONE IN THIS QUEUE!"}
                  </h3>
                  <p style={{ fontSize: "13px" }}>
                    {filterQueue === "batch"
                      ? "You have reviewed all eligible memes in this batch. Select another batch or queue above."
                      : "Switch queues or export your curated dataset."}
                  </p>
                </div>
              )}
            </div>

            {currentMeme && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "8px", borderTop: "1px solid #282828" }}>
                <div>
                  <div style={{ fontFamily: "monospace", fontSize: "11px", color: "#888" }}>ID: {currentMeme.id}</div>
                  <div style={{ fontSize: "14px", fontWeight: "bold", color: "#fff" }}>{currentMeme.title}</div>
                </div>
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      background: isNsfw ? "rgba(221, 0, 97, 0.2)" : "#1e1e1e",
                      border: `1px solid ${isNsfw ? "#dd0061" : "#444"}`,
                      borderRadius: "3px",
                      padding: "4px 8px",
                      cursor: "pointer",
                      userSelect: "none"
                    }}
                    title="Flag content as 18+ NSFW (client-gated, independent of exclude)"
                  >
                    <input
                      type="checkbox"
                      checked={isNsfw}
                      onChange={() => handleToggleNsfw()}
                      disabled={nsfwLoading}
                      style={{ accentColor: "#dd0061", cursor: "pointer" }}
                    />
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: "bold",
                        fontFamily: "Oswald, sans-serif",
                        color: isNsfw ? "#ff4d88" : "#aaa",
                        letterSpacing: "0.5px"
                      }}
                    >
                      🔞 NSFW {isNsfw ? "(18+)" : ""}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowForceRemoveModal(true)}
                    disabled={forceRemoveLoading}
                    style={{
                      background: "#1c1b1b",
                      border: "2px solid #dd0061",
                      color: "#dd0061",
                      padding: "4px 10px",
                      fontSize: "11px",
                      fontFamily: "Oswald, sans-serif",
                      fontWeight: "bold",
                      cursor: forceRemoveLoading ? "not-allowed" : "pointer",
                      boxShadow: "2px 2px 0px #dd0061",
                      letterSpacing: "0.5px"
                    }}
                    title="Permanently remove meme from storage & database (Shift+X)"
                  >
                    ⚡ FORCE REMOVE [SHIFT+X]
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowImageEditor(true)}
                    style={{
                      background: "#2b1055",
                      border: "2px solid #a855f7",
                      color: "#f3e8ff",
                      padding: "4px 10px",
                      fontSize: "11px",
                      fontFamily: "Oswald, sans-serif",
                      fontWeight: "bold",
                      cursor: "pointer",
                      boxShadow: "2px 2px 0px #a855f7",
                      letterSpacing: "0.5px"
                    }}
                    title="Edit / Redact Meme Image (Crop, Blur, Brush, Shapes, Text) [E]"
                  >
                    🎨 EDIT IMAGE [E]
                  </button>
                  <button
                    type="button"
                    onClick={handleNavigatePrev}
                    style={{ background: "#222", border: "1px solid #444", color: "#fff", padding: "4px 8px", fontSize: "11px", cursor: "pointer" }}
                    title="Previous Meme (Left Arrow)"
                  >
                    ← PREV
                  </button>
                  <button
                    type="button"
                    onClick={handleNavigateNext}
                    style={{ background: "#222", border: "1px solid #444", color: "#fff", padding: "4px 8px", fontSize: "11px", cursor: "pointer" }}
                    title="Next Meme (Right Arrow)"
                  >
                    NEXT →
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Right: Review Panel OR Override Mode */}
          <section style={{ display: "flex", flexDirection: "column" }}>
            {!overrideMode && currentMeme && (
              <AiReviewPanel
                j4={currentMeme.ai_judgements?.judge4}
                onEnterOverride={() => setOverrideMode(true)}
                onAdopt={(j, src) => handleApproveAndAdvance(src, j.corpus_status, j)}
                onForceRemove={handleForceRemove}
                isAiJudge={isAiJudge}
                judgeName={user?.display_name || "AI Judge"}
                onTestEvaluate={handleTestEvaluateCurrentMeme}
                isTesting={isSingleEvaluating}
                activeModel={aiConfig.model}
              />
            )}

            <div style={{ display: overrideMode ? "block" : "none" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px", background: "#1c1b1b", padding: "10px 14px", border: isAiJudge ? "1px solid #00f0ff" : "1px solid #f4c300", boxShadow: isAiJudge ? "2px 2px 0px #00f0ff" : "2px 2px 0px #f4c300" }}>
                <span style={{ fontSize: "15px", color: isAiJudge ? "#00f0ff" : "#f4c300", fontFamily: "Anton", letterSpacing: "0.5px" }}>
                  {isAiJudge ? "⚠️ ADMIN OVERRIDE FOR AI JUDGE" : "✏️ MANUAL OVERRIDE MODE"}
                </span>
                <button
                  type="button"
                  onClick={() => setOverrideMode(false)}
                  style={{
                    background: "#262626",
                    border: "1px solid #555",
                    color: "#ddd",
                    padding: "4px 10px",
                    fontSize: "12px",
                    cursor: "pointer",
                    fontFamily: "Anton"
                  }}
                >
                  BACK TO AI REVIEW [ESC]
                </button>
              </div>

              {isAiJudge && (
                <div style={{ background: "#1a1500", border: "1px solid #f4c300", color: "#f4c300", padding: "8px 12px", fontSize: "12px", marginBottom: "12px", lineHeight: "1.4" }}>
                  <strong>Admin Emergency Override:</strong> You are submitting a manual decision on behalf of {user?.display_name || "AI Judge"}. This will record your manual vote for this slot.
                </div>
              )}

              <AiPreJudgePanel prediction={currentMeme?.ai_prediction ?? null} />

              {/* Layer 0: Editorial Judgment */}
              <EditorialButtons
                currentStatus={status}
                duplicateOf={duplicateOf}
                onSelectStatus={(s) => {
                  setStatus(s);
                  if (s === "excluded") {
                    handleApproveAndAdvance("manual", s);
                  }
                }}
                onChangeDuplicateOf={setDuplicateOf}
              />

              {/* Layer 1: Multi-Dimensional Categorization (Topics, Tone, Mechanisms) */}
              <CategorizationPanel
                topics={topics}
                tone={tone}
                mechanisms={mechanisms}
                note={note}
                onToggleTopic={handleToggleTopic}
                onSelectTone={handleSelectTone}
                onToggleMechanism={handleToggleMechanism}
                onChangeNote={setNote}
              />

              {/* Confirm & Save Button Row */}
              <div style={{ display: "flex", gap: "10px", marginTop: "14px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => handleApproveAndAdvance("manual")}
                  disabled={isSaving || !currentMeme}
                  style={{
                    flex: "2 1 200px",
                    background: "#34C759",
                    color: "#121212",
                    border: "2px solid #f4c300",
                    padding: "12px",
                    fontFamily: "Anton",
                    fontSize: "17px",
                    cursor: "pointer",
                    boxShadow: "3px 3px 0px #f4c300"
                  }}
                >
                  {isSaving ? "SAVING..." : "CONFIRM & ADVANCE ➔ [ENTER / SPACE]"}
                </button>

                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoStack.length === 0}
                  style={{
                    flex: "1 1 100px",
                    background: "#262626",
                    border: "1px solid #444",
                    color: "#f4c300",
                    padding: "12px 14px",
                    fontFamily: "Anton",
                    fontSize: "14px",
                    cursor: "pointer",
                    opacity: undoStack.length ? 1 : 0.4
                  }}
                  title="Undo last action [Key: U / Ctrl+Z]"
                >
                  UNDO [U]
                </button>

                <button
                  type="button"
                  onClick={handleForceRemove}
                  disabled={isSaving || !currentMeme}
                  style={{
                    flex: "1 1 140px",
                    background: "#380d0d",
                    border: "1px solid #FF3B30",
                    color: "#FF3B30",
                    padding: "12px 14px",
                    fontFamily: "Anton",
                    fontSize: "14px",
                    cursor: "pointer",
                    boxShadow: "2px 2px 0px #FF3B30"
                  }}
                  title="Permanently remove invalid non-meme from R2 & DB [Key: Shift+Delete]"
                >
                  🗑️ FORCE REMOVE [SHIFT+DEL]
                </button>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* Keyboard Shortcuts Footer Strip */}
      <footer className="curate-shortcuts-footer">
        {isMobile ? (
          <>
            <span><span className="curate-hotkey-tag">← / →</span> ADOPT AI</span>
            <span><span className="curate-hotkey-tag">↑</span> OVERRIDE</span>
            <span><span className="curate-hotkey-tag">×2</span> FORCE REMOVE</span>
            <span><span className="curate-hotkey-tag">U</span> UNDO</span>
          </>
        ) : !overrideMode ? (
          <>
            <span><span className="curate-hotkey-tag">SPACE / ENTER</span> ADOPT AI</span>
            <span><span className="curate-hotkey-tag">O</span> OVERRIDE</span>
            <span><span className="curate-hotkey-tag">SHIFT+DEL</span> FORCE REMOVE</span>
            <span><span className="curate-hotkey-tag">CTRL+Z / U</span> UNDO</span>
            <span><span className="curate-hotkey-tag">←/→</span> PREV/NEXT</span>
            <span style={{ color: "#dd0061" }}><span className="curate-hotkey-tag" style={{ border: "1px solid #dd0061", color: "#dd0061" }}>SHIFT+X</span> FORCE REMOVE</span>
          </>
        ) : (
          <>
            <span><span className="curate-hotkey-tag">SPACE / ENTER</span> CONFIRM</span>
            <span><span className="curate-hotkey-tag">K,X,D,R</span> ACTION</span>
            <span><span className="curate-hotkey-tag">1-9,0,-,=</span> TOPICS (MAX 3)</span>
            <span><span className="curate-hotkey-tag">Q,W,E,A,S,F</span> TONE (1)</span>
            <span><span className="curate-hotkey-tag">Z,C,V,B,N,M,J,P,O</span> MECHANISMS</span>
            <span><span className="curate-hotkey-tag">ESC</span> AI REVIEW</span>
            <span><span className="curate-hotkey-tag">SHIFT+DEL</span> FORCE REMOVE</span>
            <span><span className="curate-hotkey-tag">CTRL+Z / U</span> UNDO</span>
            <span><span className="curate-hotkey-tag">←/→</span> PREV/NEXT</span>
            <span style={{ color: "#dd0061" }}><span className="curate-hotkey-tag" style={{ border: "1px solid #dd0061", color: "#dd0061" }}>SHIFT+X</span> FORCE REMOVE</span>
          </>
        )}
      </footer>

      {/* Floating Toast Notification */}
      {toast && (
        <div
          style={{
            position: "fixed",
            top: "16px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1100,
            padding: "10px 20px",
            background: toast.type === "success" ? "#34C759" : toast.type === "warning" ? "#FF9F0A" : "#FF3B30",
            color: "#121212",
            fontFamily: "Anton, sans-serif",
            fontSize: "15px",
            letterSpacing: "1px",
            boxShadow: "4px 4px 0px #000",
            border: "2px solid #000"
          }}
        >
          {toast.message}
        </div>
      )}

      {/* Stats & Export Modal */}
      {showStatsModal && <CurationStatsModal onClose={() => setShowStatsModal(false)} />}

      {/* Curation Failures Inspection Modal */}
      {showFailuresModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.85)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1050,
            padding: "20px"
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowFailuresModal(false);
          }}
        >
          <div
            style={{
              background: "#18181b",
              border: "2px solid #FF3B30",
              boxShadow: "6px 6px 0px #FF3B30",
              padding: "22px",
              maxWidth: "760px",
              width: "100%",
              maxHeight: "82vh",
              display: "flex",
              flexDirection: "column",
              gap: "12px"
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", borderBottom: "1px solid #333", paddingBottom: "10px" }}>
              <div>
                <div style={{ color: "#ff6b6b", fontFamily: "Anton, sans-serif", fontSize: "20px", letterSpacing: "0.8px" }}>
                  CURATION & INTAKE FAILURES ({failuresList.length})
                </div>
                <div style={{ fontSize: "11px", color: "#a1a1aa" }}>
                  {filterQueue === "batch" && selectedBatchId
                    ? `Filtered to batch: ${selectedBatchId}`
                    : "All failed AI evaluations, duplicates, and incomplete uploads still in Draft."}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                {failuresList.some((f) => f.can_retry_ai) && (
                  <button
                    type="button"
                    onClick={handleRetryAllFailures}
                    disabled={failureActionId !== null}
                    style={{
                      background: "#00f0ff",
                      color: "#111",
                      border: "none",
                      padding: "6px 12px",
                      fontFamily: "Anton, sans-serif",
                      fontSize: "12px",
                      cursor: "pointer"
                    }}
                  >
                    {failureActionId === "__all__" ? "RE-QUEUING..." : "↻ RETRY ALL AI FAILURES"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowFailuresModal(false)}
                  style={{
                    background: "#262626",
                    border: "1px solid #555",
                    color: "#fff",
                    padding: "6px 12px",
                    fontFamily: "Anton, sans-serif",
                    fontSize: "12px",
                    cursor: "pointer"
                  }}
                >
                  CLOSE
                </button>
              </div>
            </div>

            <div style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: "10px", paddingRight: "4px" }}>
              {failuresLoading ? (
                <div style={{ color: "#a1a1aa", padding: "24px", textAlign: "center", fontFamily: "monospace" }}>
                  Loading failure records...
                </div>
              ) : failuresList.length === 0 ? (
                <div style={{ color: "#34C759", padding: "24px", textAlign: "center", fontFamily: "monospace" }}>
                  No failures in the selected queue.
                </div>
              ) : (
                failuresList.map((item) => {
                  const badgeColor =
                    item.category === "ai_evaluation"
                      ? "#ff9f0a"
                      : item.category === "intake_duplicate"
                      ? "#f4c300"
                      : "#ff3b30";
                  const badgeLabel =
                    item.category === "ai_evaluation"
                      ? "AI ERROR"
                      : item.category === "intake_duplicate"
                      ? "DUPLICATE"
                      : item.category === "intake_upload_failed"
                      ? "UPLOAD FAILED"
                      : "UNVERIFIED";

                  return (
                    <div
                      key={item.meme_id}
                      style={{
                        display: "flex",
                        gap: "12px",
                        alignItems: "center",
                        background: "#121214",
                        border: "1px solid #2e2e34",
                        padding: "10px"
                      }}
                    >
                      <img
                        src={item.image_url}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        style={{
                          width: "64px",
                          height: "64px",
                          objectFit: "cover",
                          background: "#09090b",
                          border: "1px solid #333",
                          flexShrink: 0
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "4px" }}>
                          <span
                            style={{
                              fontSize: "10px",
                              fontWeight: "bold",
                              padding: "2px 6px",
                              background: `${badgeColor}22`,
                              color: badgeColor,
                              border: `1px solid ${badgeColor}`,
                              fontFamily: "monospace"
                            }}
                          >
                            {badgeLabel}
                          </span>
                          <span style={{ color: "#fff", fontSize: "13px", fontWeight: "bold" }}>
                            {item.title}
                          </span>
                          <span style={{ color: "#71717a", fontSize: "10px", fontFamily: "monospace" }}>
                            {item.meme_id}
                          </span>
                        </div>
                        <div style={{ fontSize: "12px", color: "#fca5a5", lineHeight: 1.4 }}>
                          {item.reason}
                        </div>
                        {item.batch_id && (
                          <div style={{ fontSize: "10px", color: "#71717a", fontFamily: "monospace", marginTop: "3px" }}>
                            Batch: {item.batch_name || item.batch_id}
                          </div>
                        )}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px", flexShrink: 0 }}>
                        {item.can_retry_ai && (
                          <button
                            type="button"
                            onClick={() => handleRetryFailure(item)}
                            disabled={failureActionId === item.meme_id}
                            style={{
                              background: "#00f0ff",
                              color: "#111",
                              border: "none",
                              padding: "5px 10px",
                              fontFamily: "Anton, sans-serif",
                              fontSize: "11px",
                              cursor: "pointer"
                            }}
                          >
                            {failureActionId === item.meme_id ? "..." : "↻ RETRY AI"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handlePurgeFailure(item)}
                          disabled={failureActionId === item.meme_id}
                          style={{
                            background: "#380d0d",
                            color: "#ff6b6b",
                            border: "1px solid #ff3b30",
                            padding: "5px 10px",
                            fontFamily: "Anton, sans-serif",
                            fontSize: "11px",
                            cursor: "pointer"
                          }}
                          title="Permanently delete this failed/duplicate draft from R2 & D1"
                        >
                          {failureActionId === item.meme_id ? "..." : "🗑️ PURGE"}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Force Remove Confirmation Modal */}
      {showForceRemoveModal && currentMeme && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.85)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "20px"
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !forceRemoveLoading) {
              setShowForceRemoveModal(false);
              setForceRemoveReason("");
            }
          }}
        >
          <div
            style={{
              background: "#1a1a1a",
              border: "2px solid #dd0061",
              boxShadow: "6px 6px 0px #dd0061",
              padding: "28px",
              maxWidth: "480px",
              width: "100%",
              textAlign: "center"
            }}
          >
            <div style={{ color: "#dd0061", fontFamily: "Anton, sans-serif", fontSize: "24px", letterSpacing: "1px", marginBottom: "8px" }}>
              PERMANENT FORCE REMOVE
            </div>

            <div
              style={{
                width: "140px",
                height: "140px",
                margin: "12px auto 16px auto",
                border: "2px solid #333",
                background: "#121212",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden"
              }}
            >
              <img
                src={currentMeme.image_url}
                alt={currentMeme.title}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            </div>

            <div style={{ marginBottom: "12px", fontSize: "12px" }}>
              <div style={{ color: "#8e8e93", fontFamily: "monospace", marginBottom: "4px" }}>
                ID: {currentMeme.id}
              </div>
              <div style={{ color: "#ffffff", fontWeight: 500, fontSize: "14px" }}>
                {currentMeme.title}
              </div>
            </div>

            <p style={{ fontSize: "13px", color: "#aaa", marginBottom: "16px", lineHeight: "1.5" }}>
              PERMANENTLY DELETE THIS MEME? It will be removed from R2 storage and hidden from the app immediately. This cannot be undone.
            </p>

            <input
              type="text"
              placeholder="Reason (optional, max 200 chars)"
              value={forceRemoveReason}
              onChange={(e) => setForceRemoveReason(e.target.value.slice(0, 200))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !forceRemoveLoading) {
                  e.preventDefault();
                  handleForceRemove();
                } else if (e.key === "Escape" && !forceRemoveLoading) {
                  e.preventDefault();
                  setShowForceRemoveModal(false);
                  setForceRemoveReason("");
                }
              }}
              disabled={forceRemoveLoading}
              style={{
                width: "100%",
                padding: "8px 12px",
                marginBottom: "16px",
                background: "#262626",
                border: "1px solid #444",
                color: "#ffffff",
                fontSize: "12px",
                fontFamily: "monospace",
                boxSizing: "border-box",
                opacity: forceRemoveLoading ? 0.5 : 1,
                outline: "none"
              }}
            />

            <div style={{ display: "flex", gap: "10px" }}>
              <button
                type="button"
                onClick={() => {
                  setShowForceRemoveModal(false);
                  setForceRemoveReason("");
                }}
                disabled={forceRemoveLoading}
                style={{
                  flex: 1,
                  padding: "10px 14px",
                  background: "#262626",
                  border: "1px solid #444",
                  color: "#888",
                  fontSize: "13px",
                  fontFamily: "Oswald, sans-serif",
                  cursor: forceRemoveLoading ? "not-allowed" : "pointer",
                  opacity: forceRemoveLoading ? 0.5 : 1
                }}
              >
                CANCEL (ESC)
              </button>
              <button
                type="button"
                onClick={handleForceRemove}
                disabled={forceRemoveLoading}
                style={{
                  flex: 1,
                  padding: "10px 14px",
                  background: "#dd0061",
                  border: "2px solid #dd0061",
                  color: "#000",
                  fontSize: "13px",
                  fontFamily: "Anton, sans-serif",
                  fontWeight: "bold",
                  letterSpacing: "0.5px",
                  cursor: forceRemoveLoading ? "not-allowed" : "pointer",
                  boxShadow: forceRemoveLoading ? "none" : "2px 2px 0px #ffffff",
                  opacity: forceRemoveLoading ? 0.7 : 1
                }}
              >
                {forceRemoveLoading ? "DELETING..." : "CONFIRM REMOVAL (ENTER)"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Editor Modal (Phase 6) */}
      {showImageEditor && currentMeme && (
        <Suspense
          fallback={
            <div
              style={{
                position: "fixed",
                inset: 0,
                background: "rgba(0,0,0,0.85)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#f4c300",
                fontFamily: "Anton",
                fontSize: "24px",
                zIndex: 9999
              }}
            >
              LOADING IMAGE EDITOR...
            </div>
          }
        >
          <ImageEditorModal
            meme={currentMeme}
            user={user || undefined}
            token={token || undefined}
            onClose={() => setShowImageEditor(false)}
            onSaveSuccess={handleEditorSaveSuccess}
          />
        </Suspense>
      )}

      {/* Account Settings Modal */}
      {showAccountModal && user && (
        <CurateAccountModal
          user={user}
          onClose={() => setShowAccountModal(false)}
          onAccountUpdated={(updated) => {
            setUser(updated);
            sessionStorage.setItem("curator_user", JSON.stringify(updated));
          }}
        />
      )}
    </div>
  );
}
