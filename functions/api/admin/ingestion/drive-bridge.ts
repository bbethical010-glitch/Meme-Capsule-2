/**
 * POST /api/admin/ingestion/drive-bridge
 *
 * Resource-optimized Google Apps Script <-> Cloudflare Edge Bridge:
 * - Zero Google Cloud Console / Zero Service Account JWT needed on Apps Script side.
 * - Enforces strict size, magic-byte MIME, SHA-256 duplicate + meme_purge_log protection,
 *   targeted indexed D1 lookups (~99% fewer reads), rolling 1,000-meme batch assignment,
 *   and single-writer intakeMeme() guarantees.
 */

import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import {
  INGESTION_MAX_FILE_BYTES,
  boundError,
  hasIngestionSchema,
  refreshBatchStatus,
  sanitizeFileName,
} from "../../../_shared/ingestion";
import {
  ALLOWED_MEDIA,
  computeSha256,
  detectMediaMime,
  intakeMeme,
  isExtensionSupported,
} from "../../../_shared/intake";
import {
  ensureDriveAutomationTables,
  extractStructuredShortcode,
  getAutomationPauseState,
  writePipelineLog,
} from "../../../_shared/driveConfig";
import {
  classifyDriveCandidate,
  loadTargetedCorpusLookupIndex,
} from "../../../_shared/driveDedup";
import {
  claimRollingBatchSlot,
  getActiveRollingBatchSummary,
  getDraftsAwaitingAiCount,
  releaseRollingBatchSlot,
} from "../../../_shared/rollingBatch";

const MIME_BY_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/bmp": ".bmp",
  "image/heic": ".heic",
};

function unavailableLookup() {
  return json({ error: "Drive duplicate check unavailable. Retry the same files." }, { status: 503 });
}

async function isBridgeAuthorized(request: Request, env: Env): Promise<boolean> {
  const adminErr = requireAdmin(request, env);
  if (!adminErr) return true;

  const authHeader = request.headers.get("Authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const bridgeHeader = request.headers.get("X-Bridge-Token") || "";
  const secrets = [env.APPS_SCRIPT_BRIDGE_TOKEN, env.DRIVE_WORKER_TOKEN, env.ADMIN_API_TOKEN].filter(
    (v): v is string => Boolean(v && v.trim())
  );
  if (secrets.some((s) => bearer === s || bridgeHeader === s)) {
    return true;
  }

  const session = await validateSession(request, env);
  return Boolean(session && session.role === "superadmin");
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await isBridgeAuthorized(request, env))) {
    return json({ error: "Unauthorized Drive bridge request." }, { status: 401 });
  }
  const pauseState = await getAutomationPauseState(env);
  if (!pauseState.drive_collector_enabled) {
    return json(
      {
        success: false,
        paused: true,
        skipped_paused: true,
        error: "Drive Collector is paused in Admin Control. Click Resume to process Drive files.",
      },
      { status: 423 }
    );
  }
  if (!(await hasIngestionSchema(env.DB))) {
    return json({ error: "Migration 025 schema is not initialized." }, { status: 503 });
  }
  await ensureDriveAutomationTables(env.DB);

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();

  // -----------------------------------------------------------------
  // Binary Upload Path: multipart/form-data (`action=upload_one`)
  // -----------------------------------------------------------------
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    const getField = (k: string) => {
      const v = form?.get(k);
      return typeof v === "string" ? v.trim() : "";
    };

    const action = getField("action") || "upload_one";
    if (action !== "upload_one") {
      return json({ error: "Unsupported multipart action." }, { status: 400 });
    }

    const driveFileId = getField("drive_file_id");
    const parentFolderId = getField("parent_folder_id") || "drive_root";
    const origName = getField("file_name") || "drive-meme.jpg";
    const md5Checksum = getField("md5_checksum") || null;

    if (!driveFileId) {
      return json({ error: "drive_file_id is required." }, { status: 400 });
    }

    // 1. Idempotency check BEFORE parsing/uploading bytes again
    const existingLedger = await env.DB.prepare(
      "SELECT status, meme_id, job_id, batch_id FROM drive_file_ledger WHERE drive_file_id = ?"
    )
      .bind(driveFileId)
      .first<{ status: string; meme_id: string | null; job_id: string | null; batch_id: string | null }>()
      .catch(() => null);

    if (existingLedger && (existingLedger.status === "uploaded" || existingLedger.status === "relocated")) {
      return json({
        success: true,
        ok: true,
        already_ingested: true,
        action: existingLedger.status === "relocated" ? "already_relocated" : "move_uploaded",
        meme_id: existingLedger.meme_id,
        job_id: existingLedger.job_id,
        batch_id: existingLedger.batch_id,
      });
    }

    const existingJob = await env.DB.prepare(
      "SELECT job_id, meme_id, batch_id FROM ingestion_jobs WHERE idempotency_key = ? AND upload_state = 'uploaded' LIMIT 1"
    )
      .bind(`gdrive-${driveFileId}`)
      .first<{ job_id: string; meme_id: string; batch_id: string }>()
      .catch(() => null);

    if (existingJob) {
      return json({
        success: true,
        ok: true,
        already_ingested: true,
        action: "move_uploaded",
        meme_id: existingJob.meme_id,
        job_id: existingJob.job_id,
        batch_id: existingJob.batch_id,
      });
    }

    const fileVal = form?.get("file") as { name?: string; type?: string; arrayBuffer?: () => Promise<ArrayBuffer> } | string | null;
    if (!fileVal || typeof fileVal === "string" || typeof fileVal.arrayBuffer !== "function") {
      return json({ error: "Missing binary image file." }, { status: 400 });
    }

    const bytes = new Uint8Array(await fileVal.arrayBuffer());
    const nowIso = new Date().toISOString();
    const shortcode = extractStructuredShortcode(origName);

    if (bytes.byteLength < 1 || bytes.byteLength > INGESTION_MAX_FILE_BYTES) {
      await env.DB.prepare(`
        INSERT INTO drive_file_ledger (
          drive_file_id, folder_id, file_name, shortcode, md5_checksum, byte_size, status, error_message, attempts, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'rejected', ?, 1, ?)
        ON CONFLICT(drive_file_id) DO UPDATE SET status = 'rejected', error_message = excluded.error_message, attempts = drive_file_ledger.attempts + 1, updated_at = excluded.updated_at
      `)
        .bind(driveFileId, parentFolderId, origName, shortcode, md5Checksum, bytes.byteLength, `File size (${bytes.byteLength}B) outside allowed 1B-20MiB window.`, nowIso)
        .run()
        .catch(() => undefined);
      return json({ success: false, ok: false, action: "move_skipped", reason: "size_invalid" }, { status: 400 });
    }

    const sniffedMime = detectMediaMime(bytes);
    if (!sniffedMime || !sniffedMime.startsWith("image/")) {
      await env.DB.prepare(`
        INSERT INTO drive_file_ledger (
          drive_file_id, folder_id, file_name, shortcode, md5_checksum, byte_size, status, error_message, attempts, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'rejected', ?, 1, ?)
        ON CONFLICT(drive_file_id) DO UPDATE SET status = 'rejected', error_message = excluded.error_message, attempts = drive_file_ledger.attempts + 1, updated_at = excluded.updated_at
      `)
        .bind(driveFileId, parentFolderId, origName, shortcode, md5Checksum, bytes.byteLength, `Unsupported or spoofed image signature (${sniffedMime || "unknown"}).`, nowIso)
        .run()
        .catch(() => undefined);
      return json({ success: false, ok: false, action: "move_skipped", reason: "unsupported_mime" }, { status: 400 });
    }

    const cleanBase = sanitizeFileName(origName);
    const dotIdx = cleanBase.lastIndexOf(".");
    const declaredExt = dotIdx !== -1 ? cleanBase.slice(dotIdx).toLowerCase() : "";
    const declaredExtMime = declaredExt ? ALLOWED_MEDIA[declaredExt] : undefined;
    const isCompatibleExt =
      !declaredExt ||
      declaredExtMime === sniffedMime ||
      ((declaredExt === ".heic" || declaredExt === ".heif") && sniffedMime === "image/heic");

    if (!isCompatibleExt && declaredExtMime && !declaredExtMime.startsWith("image/")) {
      return json({ success: false, ok: false, action: "move_skipped", reason: "mime_extension_mismatch" }, { status: 400 });
    }

    const r2Ext = MIME_BY_EXT[sniffedMime] || ".jpg";
    const originalSafeName = isExtensionSupported(cleanBase)
      ? cleanBase
      : `${cleanBase}${r2Ext}`;
    const r2SafeFilename = isCompatibleExt && isExtensionSupported(cleanBase)
      ? cleanBase
      : `${cleanBase.replace(/\.[a-z0-9]{2,5}$/i, "") || "meme"}${r2Ext}`;

    const sha256 = await computeSha256(bytes);

    // 2. Cryptographic duplicate & purge check BEFORE allocating rolling batch slot or writing R2!
    // Saves 100% R2 writes & batch slot rollbacks for byte duplicates.
    const targetedIdx = await loadTargetedCorpusLookupIndex(env.DB, [
      { driveFileId, fileName: origName, md5Checksum, sha256 },
    ]).catch(() => null);
    if (!targetedIdx) return unavailableLookup();
    const byteDecision = classifyDriveCandidate(
      { fileName: origName, mimeType: sniffedMime, md5Checksum, sha256, driveFileId },
      targetedIdx
    );

    if (byteDecision.category === "confirmed_duplicate") {
      await env.DB.prepare(`
        INSERT INTO drive_file_ledger (
          drive_file_id, folder_id, file_name, shortcode, md5_checksum, sha256, byte_size, mime_type,
          status, error_message, match_confidence, match_reason, matched_meme_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'duplicate', ?, 'confirmed', ?, ?, ?)
        ON CONFLICT(drive_file_id) DO UPDATE SET
          sha256 = excluded.sha256, status = 'duplicate', error_message = excluded.error_message,
          match_confidence = excluded.match_confidence, match_reason = excluded.match_reason,
          matched_meme_id = excluded.matched_meme_id, updated_at = excluded.updated_at
      `)
        .bind(
          driveFileId,
          parentFolderId,
          origName,
          shortcode,
          md5Checksum,
          sha256,
          bytes.byteLength,
          sniffedMime,
          byteDecision.reasonText,
          byteDecision.reasonCode,
          byteDecision.matchedMemeId,
          nowIso
        )
        .run()
        .catch(() => undefined);

      return json({
        success: true,
        ok: false,
        duplicate: true,
        action: "move_skipped",
        reason: byteDecision.reasonText,
        reason_code: byteDecision.reasonCode,
        matched_meme_id: byteDecision.matchedMemeId,
      });
    }

    // 3. Verified unique image -> Claim atomic rolling batch slot (1..1,000), write R2, call unified intakeMeme()
    const slot = await claimRollingBatchSlot(env.DB, "apps-script-bridge", bytes.byteLength);
    const r2Path = `ingestion/${slot.batchId}/${sha256.slice(0, 16)}-${crypto.randomUUID()}-${r2SafeFilename}`;
    let didCreateMeme = false;

    try {
      const putObj = await env.MEMES_BUCKET.put(r2Path, bytes, {
        httpMetadata: { contentType: sniffedMime },
      });
      if (putObj === null || (putObj && typeof putObj.size === "number" && putObj.size !== bytes.byteLength)) {
        throw new Error(`R2 upload integrity mismatch for ${r2Path}`);
      }

      const titleBase = origName.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "Drive Meme";
      const titleWithCode = shortcode && !titleBase.includes(shortcode) ? `[${shortcode}] ${titleBase}` : titleBase;

      const intake = await intakeMeme(env, {
        storagePath: r2Path,
        source: "google_drive",
        batchId: slot.batchId,
        originalFilename: originalSafeName,
        title: titleWithCode.slice(0, 140),
        clientHash: sha256,
        preverifiedBytes: bytes,
        actor: "apps-script-bridge",
        idempotencyKey: `gdrive-${driveFileId}`,
        initialJobState: "queued",
        inputMethod: "google-drive",
        createPendingAiEval: true,
        rejectPreviouslyPurged: true,
      });

      if (!intake.ok) {
        await releaseRollingBatchSlot(env.DB, slot.batchId, bytes.byteLength);
        await env.MEMES_BUCKET.delete(r2Path).catch(() => undefined);

        const isDup = intake.rejectReason === "duplicate" || intake.rejectReason === "previously_purged";
        await env.DB.prepare(`
          INSERT INTO drive_file_ledger (
            drive_file_id, folder_id, file_name, shortcode, md5_checksum, sha256, byte_size, mime_type,
            status, error_message, match_confidence, match_reason, matched_meme_id, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(drive_file_id) DO UPDATE SET
            sha256 = excluded.sha256, status = excluded.status, error_message = excluded.error_message,
            match_confidence = excluded.match_confidence, match_reason = excluded.match_reason,
            matched_meme_id = excluded.matched_meme_id, updated_at = excluded.updated_at
        `)
          .bind(
            driveFileId,
            parentFolderId,
            origName,
            shortcode,
            md5Checksum,
            sha256,
            bytes.byteLength,
            sniffedMime,
            isDup ? "duplicate" : "rejected",
            `Intake rejected (${intake.rejectReason || "invalid"})`,
            isDup ? "confirmed" : "none",
            intake.rejectReason || "rejected",
            intake.matchedMemeId || null,
            nowIso
          )
          .run()
          .catch(() => undefined);

        return json({
          success: true,
          ok: false,
          duplicate: isDup,
          action: "move_skipped",
          reason: intake.rejectReason || "rejected",
          matched_meme_id: intake.matchedMemeId || null,
        });
      }

      didCreateMeme = true;
      if (slot.sealed) {
        await refreshBatchStatus(env.DB, slot.batchId).catch(() => undefined);
      }

      await env.DB.prepare(`
        INSERT INTO drive_file_ledger (
          drive_file_id, folder_id, file_name, shortcode, md5_checksum, sha256, byte_size, mime_type,
          status, meme_id, job_id, batch_id, match_confidence, match_reason, matched_meme_id, error_message, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'uploaded', ?, ?, ?, 'none', 'ingested_new', ?, NULL, ?)
        ON CONFLICT(drive_file_id) DO UPDATE SET
          sha256 = excluded.sha256, status = 'uploaded', meme_id = excluded.meme_id,
          job_id = excluded.job_id, batch_id = excluded.batch_id, error_message = NULL,
          updated_at = excluded.updated_at
      `)
        .bind(
          driveFileId,
          parentFolderId,
          origName,
          shortcode,
          md5Checksum,
          sha256,
          bytes.byteLength,
          sniffedMime,
          intake.memeId || null,
          intake.jobId || null,
          slot.batchId,
          intake.memeId || null,
          nowIso
        )
        .run()
        .catch(() => undefined);

      return json({
        success: true,
        ok: true,
        action: "move_uploaded",
        meme_id: intake.memeId,
        job_id: intake.jobId,
        mime_type: sniffedMime,
        batch_id: slot.batchId,
        batch_label: slot.batchLabel,
        slot_number: slot.slotNumber,
        max_items: slot.maxItems,
        batch_sealed: slot.sealed,
      });
    } catch (err) {
      if (!didCreateMeme) {
        await releaseRollingBatchSlot(env.DB, slot.batchId, bytes.byteLength);
        await env.MEMES_BUCKET.delete(r2Path).catch(() => undefined);
      }
      const errMsg = boundError(err, "Bridge upload failed");
      await env.DB.prepare(`
        INSERT INTO drive_file_ledger (
          drive_file_id, folder_id, file_name, shortcode, md5_checksum, status, error_message, attempts, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'error', ?, 1, ?)
        ON CONFLICT(drive_file_id) DO UPDATE SET
          status = 'error', error_message = excluded.error_message, attempts = drive_file_ledger.attempts + 1, updated_at = excluded.updated_at
      `)
        .bind(driveFileId, parentFolderId, origName, shortcode, md5Checksum, errMsg.slice(0, 300), nowIso)
        .run()
        .catch(() => undefined);

      await writePipelineLog(env, {
        workflow: "gdrive_ingestion",
        severity: "error",
        actor: "apps-script-bridge",
        itemId: driveFileId,
        message: `Bridge upload error on ${origName}: ${errMsg}`,
      });
      return json({ success: false, ok: false, action: "retry_later", error: errMsg }, { status: 500 });
    }
  }

  // -----------------------------------------------------------------
  // JSON Actions (`precheck` | `confirm_relocated` | `confirm_relocated_batch` | `report_error`)
  // -----------------------------------------------------------------
  let body: {
    action?: "precheck" | "confirm_relocated" | "confirm_relocated_batch" | "report_error";
    candidates?: Array<{
      drive_file_id: string;
      parent_folder_id?: string;
      file_name: string;
      md5_checksum?: string | null;
      sha256?: string | null;
      mime_type?: string | null;
    }>;
    items?: Array<{
      drive_file_id: string;
      relocated_folder?: string;
      status?: "relocated" | "duplicate" | "rejected";
      batch_id?: string | null;
    }>;
    batch_ids?: string[];
    drive_file_id?: string;
    relocated_folder?: string;
    error_message?: string;
  } = {};

  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const nowIso = new Date().toISOString();

  if (body.action === "precheck") {
    const rawCandidates = (body.candidates || []).slice(0, 100);
    const [corpusIdx, draftsAwaitingAi, openBatch, aiBotRow] = await Promise.all([
      loadTargetedCorpusLookupIndex(
        env.DB,
        rawCandidates.map((c) => ({
          driveFileId: c.drive_file_id,
          fileName: c.file_name,
          md5Checksum: c.md5_checksum || null,
          sha256: c.sha256 || null,
        }))
      ).catch(() => null),
      getDraftsAwaitingAiCount(env),
      getActiveRollingBatchSummary(env.DB),
      env.DB.prepare("SELECT enabled, status, lease_expires_at, threshold_trigger FROM bot_schedules WHERE bot_key = 'ai_curator'")
        .first<{ enabled: number; status: string; lease_expires_at: string | null; threshold_trigger: number }>()
        .catch(() => null),
    ]);

    if (!corpusIdx) return unavailableLookup();
    const decisions = rawCandidates.map((c) => {
      const ledgerHit = corpusIdx.byLedgerFileId.get(c.drive_file_id);
      if (ledgerHit?.status === "relocated") {
        return {
          drive_file_id: c.drive_file_id,
          action: "already_relocated" as const,
          reason: "Already uploaded and relocated earlier.",
          matched_meme_id: ledgerHit.memeId,
        };
      }
      if (ledgerHit?.status === "uploaded") {
        return {
          drive_file_id: c.drive_file_id,
          action: "recover_relocate" as const,
          reason: "Already in R2 & Draft corpus — move Drive file cleanly without re-uploading.",
          matched_meme_id: ledgerHit.memeId,
        };
      }

      const match = classifyDriveCandidate(
        {
          driveFileId: c.drive_file_id,
          fileName: c.file_name,
          md5Checksum: c.md5_checksum || null,
          sha256: c.sha256 || null,
          mimeType: c.mime_type || null,
        },
        corpusIdx
      );

      if (match.category === "confirmed_duplicate") {
        return {
          drive_file_id: c.drive_file_id,
          action: "skip_confirmed_dup" as const,
          reason: match.reasonText,
          matched_meme_id: match.matchedMemeId,
        };
      }
      if (match.category === "invalid_or_error") {
        return {
          drive_file_id: c.drive_file_id,
          action: "invalid" as const,
          reason: match.reasonText,
          matched_meme_id: null,
        };
      }

      return {
        drive_file_id: c.drive_file_id,
        action: "upload_bytes" as const,
        reason: match.reasonText,
        matched_meme_id: match.matchedMemeId,
      };
    });

    const aiThreshold = Number(aiBotRow?.threshold_trigger ?? 100);
    const aiEnabled = aiBotRow ? Number(aiBotRow.enabled) !== 0 : false;
    const aiBusy = Boolean(
      aiBotRow &&
        aiBotRow.status === "running" &&
        aiBotRow.lease_expires_at &&
        Date.parse(aiBotRow.lease_expires_at) > Date.now()
    );
    return json({
      success: true,
      decisions,
      drafts_awaiting_ai: draftsAwaitingAi,
      ai_threshold: aiThreshold,
      ai_curator_enabled: aiEnabled,
      should_trigger_ai: aiEnabled && !aiBusy && aiThreshold > 0 && draftsAwaitingAi >= aiThreshold,
      open_rolling_batch: openBatch,
    });
  }

  if (body.action === "confirm_relocated_batch") {
    const items = (body.items || []).slice(0, 60).filter((it) => it && it.drive_file_id);
    if (items.length > 0) {
      const stmts = items.map((it) => {
        const dest = (it.relocated_folder || "_Uploaded_Memes").slice(0, 80);
        const nextStatus = it.status === "duplicate" || it.status === "rejected" ? it.status : "relocated";
        return env.DB.prepare(
          "UPDATE drive_file_ledger SET status = ?, relocated_folder = ?, error_message = NULL, updated_at = ? WHERE drive_file_id = ?"
        ).bind(nextStatus, dest, nowIso, it.drive_file_id);
      });
      for (let i = 0; i < stmts.length; i += 25) {
        await env.DB.batch(stmts.slice(i, i + 25)).catch(() => undefined);
      }
    }
    const batchIdsToRefresh = new Set<string>(
      (body.batch_ids || []).filter((id): id is string => Boolean(id && id.trim()))
    );
    for (const it of items) {
      if (it.batch_id) batchIdsToRefresh.add(it.batch_id);
    }
    await Promise.all(
      Array.from(batchIdsToRefresh).map((bId) => refreshBatchStatus(env.DB, bId).catch(() => undefined))
    );
    return json({ success: true, confirmed_count: items.length });
  }

  if (body.action === "confirm_relocated" && body.drive_file_id) {
    const dest = (body.relocated_folder || "_Uploaded_Memes").slice(0, 80);
    await env.DB.prepare(
      "UPDATE drive_file_ledger SET status = 'relocated', relocated_folder = ?, error_message = NULL, updated_at = ? WHERE drive_file_id = ?"
    )
      .bind(dest, nowIso, body.drive_file_id)
      .run()
      .catch(() => undefined);
    return json({ success: true, drive_file_id: body.drive_file_id, status: "relocated", relocated_folder: dest });
  }

  if (body.action === "report_error" && body.drive_file_id) {
    const msg = boundError(body.error_message || "Apps Script transfer failed");
    await env.DB.prepare(
      "UPDATE drive_file_ledger SET status = 'error', error_message = ?, attempts = attempts + 1, updated_at = ? WHERE drive_file_id = ?"
    )
      .bind(msg.slice(0, 300), nowIso, body.drive_file_id)
      .run()
      .catch(() => undefined);
    return json({ success: true });
  }

  return json({ error: "Unsupported bridge action." }, { status: 400 });
};
