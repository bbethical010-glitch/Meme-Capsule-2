/**
 * Meme Capsule — Autonomous Google Drive Collector & Sync Bridge (Google Apps Script)
 *
 * Runs directly under the Drive owner's Gmail account:
 * - Zero Firebase / Zero Google Cloud Console / Zero Service Account 403 errors
 * - Strict anti-overlap via LockService + Cloudflare D1 lease (`drive_collector`)
 * - Resource-optimized: sends filename precheck BEFORE downloading/transferring bytes
 * - Assigns uploaded memes into rolling 1,000-meme batches (`drive-bridge`)
 * - Moves files ONLY after D1 + R2 confirmation
 * - Nudges GitHub Actions AI Curator workflow immediately when Drafts reach threshold (e.g. 100)
 *
 * Setup: Fill Project Settings -> Script Properties with:
 *   MC_BASE_URL       = https://meme-capsule-eww.pages.dev
 *   MC_BRIDGE_TOKEN   = <your ADMIN_API_TOKEN or APPS_SCRIPT_BRIDGE_TOKEN>
 *   DRIVE_FOLDER_IDS  = <comma-separated main + optional extra Drive folder IDs>
 *   UPLOADED_FOLDER   = _Uploaded_Memes
 *   SKIPPED_FOLDER    = _Duplicates_Skipped
 *   GITHUB_REPO       = editorav010-dev/Meme-Capsule          (optional: immediate AI wake-up)
 *   GITHUB_PAT        = <fine-grained PAT actions:write>       (optional: immediate AI wake-up)
 */

var MAX_PRECHECK_PER_RUN = 80;
var MAX_UPLOADS_PER_RUN = 35;
var TIME_BUDGET_MS = 260000; // 4m 20s safe ceiling below Google's 6-min execution limit
var CADENCE_SECONDS = 900;   // 15 minutes

function getConfig_() {
  var props = PropertiesService.getScriptProperties();
  var baseUrl = (props.getProperty("MC_BASE_URL") || "https://meme-capsule-eww.pages.dev").replace(/\/+$/, "");
  var token = (props.getProperty("MC_BRIDGE_TOKEN") || "").trim();
  var folderIds = (props.getProperty("DRIVE_FOLDER_IDS") || "")
    .split(/[\s,;]+/)
    .map(function (s) { return s.trim(); })
    .filter(Boolean);
  var uploadedName = (props.getProperty("UPLOADED_FOLDER") || "_Uploaded_Memes").trim();
  var skippedName = (props.getProperty("SKIPPED_FOLDER") || "_Duplicates_Skipped").trim();
  var scanSubfolders = (props.getProperty("SCAN_SUBFOLDERS") || "true").toLowerCase() !== "false";
  var ghRepo = (props.getProperty("GITHUB_REPO") || "").trim();
  var ghPat = (props.getProperty("GITHUB_PAT") || "").trim();

  if (!token) throw new Error("Missing Script Property: MC_BRIDGE_TOKEN");
  if (!folderIds.length) throw new Error("Missing Script Property: DRIVE_FOLDER_IDS");

  return {
    baseUrl: baseUrl,
    token: token,
    folderIds: folderIds,
    primaryFolderId: folderIds[0],
    uploadedName: uploadedName,
    skippedName: skippedName,
    scanSubfolders: scanSubfolders,
    ghRepo: ghRepo,
    ghPat: ghPat,
  };
}

function callJsonApi_(cfg, path, method, body) {
  var options = {
    method: method || "POST",
    muteHttpExceptions: true,
    headers: {
      Authorization: "Bearer " + cfg.token,
      "Content-Type": "application/json",
    },
  };
  if (body !== undefined) {
    options.payload = JSON.stringify(body);
  }
  var res = UrlFetchApp.fetch(cfg.baseUrl + path, options);
  var code = res.getResponseCode();
  var text = res.getContentText() || "{}";
  var data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = { raw: text };
  }
  return { status: code, data: data };
}

function sha256Hex_(bytes) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes);
  var out = "";
  for (var i = 0; i < digest.length; i++) {
    var b = (digest[i] + 256) % 256;
    out += (b < 16 ? "0" : "") + b.toString(16);
  }
  return out;
}

function resolveFileObj_(entry) {
  if (entry.file) return entry.file;
  entry.file = DriveApp.getFileById(entry.drive_file_id);
  return entry.file;
}

function uploadFileBinary_(cfg, fileObj, parentFolderId, optMd5) {
  var blob = fileObj.getBlob();
  var fileBytes = blob.getBytes();
  var sha256 = sha256Hex_(fileBytes);

  // For files > 512 KiB, verify SHA-256 against Cloudflare BEFORE transmitting full multipart binary payload
  if (fileBytes.length > 524288) {
    var byteCheck = callJsonApi_(cfg, "/api/admin/ingestion/drive-bridge", "POST", {
      action: "precheck",
      candidates: [{
        drive_file_id: fileObj.getId(),
        parent_folder_id: parentFolderId,
        file_name: fileObj.getName(),
        md5_checksum: optMd5 || null,
        sha256: sha256,
        mime_type: blob.getContentType() || null,
      }],
    });
    if (byteCheck.status === 200 && byteCheck.data && byteCheck.data.decisions && byteCheck.data.decisions[0]) {
      var d0 = byteCheck.data.decisions[0];
      if (d0.action === "skip_confirmed_dup") {
        return { status: 200, data: { success: true, ok: false, duplicate: true, action: "move_skipped", reason: "duplicate" } };
      }
      if (d0.action === "recover_relocate" || d0.action === "already_relocated") {
        return { status: 200, data: { success: true, ok: true, action: "move_uploaded" } };
      }
    }
  }

  var boundary = "----MCBridge" + Utilities.getUuid().replace(/-/g, "");
  var fields = {
    action: "upload_one",
    drive_file_id: fileObj.getId(),
    parent_folder_id: parentFolderId,
    file_name: fileObj.getName(),
    md5_checksum: optMd5 || "",
  };

  var prefix = "";
  for (var key in fields) {
    if (!fields[key]) continue;
    prefix +=
      "--" + boundary + "\r\n" +
      'Content-Disposition: form-data; name="' + key + '"\r\n\r\n' +
      fields[key] + "\r\n";
  }
  prefix +=
    "--" + boundary + "\r\n" +
    'Content-Disposition: form-data; name="file"; filename="' +
    fileObj.getName().replace(/"/g, "") +
    '"\r\n' +
    "Content-Type: " + (blob.getContentType() || "application/octet-stream") + "\r\n\r\n";

  var payloadBytes = Utilities.newBlob(prefix).getBytes()
    .concat(fileBytes)
    .concat(Utilities.newBlob("\r\n--" + boundary + "--\r\n").getBytes());

  var res = UrlFetchApp.fetch(cfg.baseUrl + "/api/admin/ingestion/drive-bridge", {
    method: "POST",
    muteHttpExceptions: true,
    contentType: "multipart/form-data; boundary=" + boundary,
    payload: payloadBytes,
    headers: {
      Authorization: "Bearer " + cfg.token,
    },
  });

  var text = res.getContentText() || "{}";
  try {
    return { status: res.getResponseCode(), data: JSON.parse(text) };
  } catch (e) {
    return { status: res.getResponseCode(), data: { error: text } };
  }
}

function isIgnoredSubfolder_(name, cfg) {
  var norm = String(name || "").trim().toLowerCase();
  if (!norm) return true;
  if (norm.indexOf("_") === 0 || norm.indexOf("already_uploaded") === 0) return true;
  return norm === cfg.uploadedName.toLowerCase() || norm === cfg.skippedName.toLowerCase();
}

function getOrCreateSubfolder_(parentFolder, name) {
  var it = parentFolder.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parentFolder.createFolder(name);
}

/**
 * Fast Drive REST v3 listing (1 HTTP call per folder, returns md5Checksum with 0 file byte downloads).
 * Falls back cleanly to DriveApp iterators if REST query fails for any permission/quota reason.
 */
function listPendingViaDriveRest_(cfg, maxToCollect) {
  var oauthToken = ScriptApp.getOAuthToken();
  var queue = cfg.folderIds.slice();
  var queued = {};
  for (var i = 0; i < queue.length; i++) queued[queue[i]] = true;

  var seenFiles = {};
  var candidates = [];

  for (var idx = 0; idx < queue.length && candidates.length < maxToCollect; idx++) {
    var folderId = queue[idx];
    var pageToken = null;
    do {
      var q = "'" + folderId.replace(/'/g, "\\'") + "' in parents and trashed = false";
      var url = "https://www.googleapis.com/drive/v3/files?q=" + encodeURIComponent(q) +
        "&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true" +
        "&fields=" + encodeURIComponent("nextPageToken,files(id,name,mimeType,md5Checksum,size)");
      if (pageToken) {
        url += "&pageToken=" + encodeURIComponent(pageToken);
      }

      var res = UrlFetchApp.fetch(url, {
        method: "GET",
        muteHttpExceptions: true,
        headers: { Authorization: "Bearer " + oauthToken },
      });
      if (res.getResponseCode() !== 200) {
        throw new Error("Drive REST v3 HTTP " + res.getResponseCode() + ": " + res.getContentText());
      }
      var body = JSON.parse(res.getContentText() || "{}");
      var items = body.files || [];
      for (var j = 0; j < items.length; j++) {
        var f = items[j];
        var mime = String(f.mimeType || "").toLowerCase();
        if (mime === "application/vnd.google-apps.folder") {
          if (cfg.scanSubfolders && idx === 0 && !isIgnoredSubfolder_(f.name, cfg) && !queued[f.id]) {
            queued[f.id] = true;
            queue.push(f.id);
          }
          continue;
        }
        if (mime.indexOf("image/") !== 0) continue;
        if (seenFiles[f.id]) continue;
        seenFiles[f.id] = true;
        candidates.push({
          file: null,
          parentFolderId: folderId,
          drive_file_id: f.id,
          file_name: f.name,
          mime_type: mime,
          md5_checksum: f.md5Checksum || null,
        });
        if (candidates.length >= maxToCollect) break;
      }
      pageToken = body.nextPageToken || null;
    } while (pageToken && candidates.length < maxToCollect);
  }

  return candidates;
}

function listPendingViaDriveApp_(cfg, maxToCollect) {
  var queue = cfg.folderIds.slice();
  var queued = {};
  for (var i = 0; i < queue.length; i++) queued[queue[i]] = true;

  var seenFiles = {};
  var candidates = [];

  for (var idx = 0; idx < queue.length; idx++) {
    var folderId = queue[idx];
    var folder;
    try {
      folder = DriveApp.getFolderById(folderId);
    } catch (e) {
      Logger.log("Skipping inaccessible folder " + folderId + ": " + e);
      continue;
    }

    if (cfg.scanSubfolders && idx === 0) {
      var subs = folder.getFolders();
      while (subs.hasNext()) {
        var sf = subs.next();
        if (!isIgnoredSubfolder_(sf.getName(), cfg) && !queued[sf.getId()]) {
          queued[sf.getId()] = true;
          queue.push(sf.getId());
        }
      }
    }

    var files = folder.getFiles();
    while (files.hasNext() && candidates.length < maxToCollect) {
      var file = files.next();
      if (file.isTrashed()) continue;
      var mime = String(file.getMimeType() || "").toLowerCase();
      if (mime.indexOf("image/") !== 0) continue;
      if (seenFiles[file.getId()]) continue;
      seenFiles[file.getId()] = true;
      candidates.push({
        file: file,
        parentFolderId: folderId,
        drive_file_id: file.getId(),
        file_name: file.getName(),
        mime_type: mime,
        md5_checksum: null,
      });
    }
  }

  return candidates;
}

function listPendingImages_(cfg, maxToCollect) {
  try {
    return listPendingViaDriveRest_(cfg, maxToCollect);
  } catch (restErr) {
    Logger.log("Drive REST v3 listing unavailable (" + restErr + "); falling back to DriveApp iterator.");
    return listPendingViaDriveApp_(cfg, maxToCollect);
  }
}

function triggerGitHubAiCurator_(cfg) {
  if (cfg.ghRepo && cfg.ghPat) {
    try {
      var url = "https://api.github.com/repos/" + cfg.ghRepo + "/actions/workflows/autonomous-curator.yml/dispatches";
      var res = UrlFetchApp.fetch(url, {
        method: "POST",
        muteHttpExceptions: true,
        contentType: "application/json",
        headers: {
          Authorization: "Bearer " + cfg.ghPat,
          Accept: "application/vnd.github+json",
          "User-Agent": "MemeCapsule-AppsScript",
        },
        payload: JSON.stringify({ ref: "main", inputs: { mode: "ai_only", max_pulses: "20" } }),
      });
      Logger.log("Threshold wake-up GitHub Dispatch HTTP " + res.getResponseCode());
      return res.getResponseCode() >= 200 && res.getResponseCode() < 300;
    } catch (e) {
      Logger.log("Direct GitHub dispatch error: " + e);
    }
  }
  // Fallback: try server-side dispatch if GITHUB_DISPATCH_TOKEN is configured in Cloudflare
  var fallback = callJsonApi_(cfg, "/api/admin/ingestion/bot-status", "POST", {
    action: "dispatch_github",
    mode: "ai_only",
  });
  return fallback.status >= 200 && fallback.status < 300;
}

/**
 * Main Scheduled Function (Run every 15 minutes via Apps Script Trigger).
 */
function runDriveSyncPulse() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    Logger.log("Skipped: previous Apps Script lock still active.");
    return;
  }

  var cfg = getConfig_();
  var owner = "gas-" + Utilities.getUuid().slice(0, 8);
  var startMs = Date.now();
  var acquiredLease = false;
  var uploadedCount = 0;
  var duplicateCount = 0;
  var recoveredCount = 0;
  var errorCount = 0;
  var finalError = null;
  var pendingConfirmations = [];
  var touchedBatchIds = {};

  function flushConfirmations_() {
    if (!pendingConfirmations.length) return;
    var batchIds = Object.keys(touchedBatchIds);
    var copy = pendingConfirmations.slice();
    pendingConfirmations = [];
    touchedBatchIds = {};
    for (var idx = 0; idx < copy.length; idx += 50) {
      var chunk = copy.slice(idx, idx + 50);
      callJsonApi_(cfg, "/api/admin/ingestion/drive-bridge", "POST", {
        action: "confirm_relocated_batch",
        items: chunk,
        batch_ids: idx === 0 ? batchIds : [],
      });
    }
  }

  try {
    // 0. Zero-D1-read preflight check via KV cache BEFORE touching leases or Drive!
    var preflight = callJsonApi_(cfg, "/api/admin/ingestion/bot-status?check_only=1&bot_key=drive_collector", "GET");
    if (
      preflight.status === 423 ||
      (preflight.data && (preflight.data.paused || preflight.data.drive_collector_enabled === false))
    ) {
      Logger.log("Skipped: Bot 1 (Drive Collector) is paused in Admin Control (0 D1 reads/writes used).");
      return;
    }

    // 1. Acquire strict non-overlapping D1 lease
    var leaseRes = callJsonApi_(cfg, "/api/admin/ingestion/bot-status", "POST", {
      action: "acquire_lease",
      bot_key: "drive_collector",
      owner: owner,
      ttl_seconds: 360,
    });
    if (leaseRes.status === 423 || (leaseRes.data && leaseRes.data.paused)) {
      Logger.log("Skipped: Drive collector paused in Admin Control.");
      return;
    }
    if (leaseRes.status === 409 || (leaseRes.data && leaseRes.data.busy)) {
      Logger.log("Skipped: Cloudflare reports another Drive collector job is currently running.");
      return;
    }
    if (leaseRes.status !== 200) {
      throw new Error("acquire_lease failed HTTP " + leaseRes.status + ": " + JSON.stringify(leaseRes.data));
    }
    acquiredLease = true;

    // 2. Discover candidate images (skip Cloudflare precheck completely if empty -> 0 wasted DB reads!)
    var candidates = listPendingImages_(cfg, MAX_PRECHECK_PER_RUN);
    if (candidates.length === 0) {
      Logger.log("Drive folders are empty (0 pending images).");
      return;
    }

    var primaryFolder = DriveApp.getFolderById(cfg.primaryFolderId);
    var uploadedFolder = getOrCreateSubfolder_(primaryFolder, cfg.uploadedName);
    var skippedFolder = getOrCreateSubfolder_(primaryFolder, cfg.skippedName);

    // 3. Lightweight filename + md5Checksum precheck before downloading/sending any binary data
    var preRes = callJsonApi_(cfg, "/api/admin/ingestion/drive-bridge", "POST", {
      action: "precheck",
      candidates: candidates.map(function (c) {
        return {
          drive_file_id: c.drive_file_id,
          parent_folder_id: c.parentFolderId,
          file_name: c.file_name,
          mime_type: c.mime_type,
          md5_checksum: c.md5_checksum || null,
        };
      }),
    });

    if (preRes.status === 423 || (preRes.data && preRes.data.paused)) {
      Logger.log("Stopped: paused mid-run in Admin Control.");
      return;
    }
    if (preRes.status !== 200 || !preRes.data || !preRes.data.success) {
      throw new Error("Precheck failed (HTTP " + preRes.status + "): " + JSON.stringify(preRes.data));
    }

    var byId = {};
    for (var k = 0; k < candidates.length; k++) byId[candidates[k].drive_file_id] = candidates[k];

    var uploadsAttempted = 0;
    var decisions = preRes.data.decisions || [];

    for (var d = 0; d < decisions.length; d++) {
      if (Date.now() - startMs > TIME_BUDGET_MS) {
        Logger.log("Time budget reached safely; remaining files deferred to next run.");
        break;
      }

      var item = decisions[d];
      var entry = byId[item.drive_file_id];
      if (!entry) continue;

      if (item.action === "recover_relocate" || item.action === "already_relocated") {
        resolveFileObj_(entry).moveTo(uploadedFolder);
        pendingConfirmations.push({
          drive_file_id: entry.drive_file_id,
          relocated_folder: cfg.uploadedName,
          status: "relocated",
        });
        recoveredCount++;
        continue;
      }

      if (item.action === "skip_confirmed_dup" || item.action === "invalid") {
        resolveFileObj_(entry).moveTo(skippedFolder);
        pendingConfirmations.push({
          drive_file_id: entry.drive_file_id,
          relocated_folder: cfg.skippedName,
          status: item.action === "invalid" ? "rejected" : "duplicate",
        });
        duplicateCount++;
        continue;
      }

      if (item.action === "upload_bytes") {
        if (uploadsAttempted >= MAX_UPLOADS_PER_RUN) continue;
        uploadsAttempted++;

        var upRes = uploadFileBinary_(cfg, resolveFileObj_(entry), entry.parentFolderId, entry.md5_checksum);
        if (upRes.status === 423 || (upRes.data && upRes.data.paused)) {
          Logger.log("Stopped mid-loop: Drive Collector was paused in Admin Control.");
          break;
        }
        if (upRes.data && upRes.data.action === "move_uploaded") {
          resolveFileObj_(entry).moveTo(uploadedFolder);
          if (upRes.data.batch_id) touchedBatchIds[upRes.data.batch_id] = true;
          pendingConfirmations.push({
            drive_file_id: entry.drive_file_id,
            relocated_folder: cfg.uploadedName,
            status: "relocated",
            batch_id: upRes.data.batch_id || undefined,
          });
          uploadedCount++;
        } else if (upRes.data && upRes.data.action === "move_skipped") {
          resolveFileObj_(entry).moveTo(skippedFolder);
          pendingConfirmations.push({
            drive_file_id: entry.drive_file_id,
            relocated_folder: cfg.skippedName,
            status: upRes.data.reason === "duplicate" || upRes.data.reason === "previously_purged" ? "duplicate" : "rejected",
          });
          duplicateCount++;
        } else {
          errorCount++;
          var errMsg = (upRes.data && upRes.data.error) || ("HTTP " + upRes.status);
          Logger.log("Error on " + entry.file_name + ": " + errMsg);
          callJsonApi_(cfg, "/api/admin/ingestion/drive-bridge", "POST", {
            action: "report_error",
            drive_file_id: entry.drive_file_id,
            error_message: errMsg,
          });
        }
      }
    }

    // Batch-confirm all Drive moves & refresh rolling batch status in ONE HTTP call
    flushConfirmations_();

    // 4. Threshold wake-up: only nudge AI Curator if Bot 2 is enabled and Drafts >= threshold
    if (uploadedCount > 0 || (preRes.data && preRes.data.should_trigger_ai)) {
      var postStatus = callJsonApi_(cfg, "/api/admin/ingestion/bot-status?check_only=1&bot_key=ai_curator", "GET");
      if (
        postStatus.status === 200 &&
        postStatus.data &&
        postStatus.data.should_trigger_ai &&
        postStatus.data.ai_curator_enabled !== false
      ) {
        Logger.log("Draft threshold reached (" + postStatus.data.drafts_awaiting_ai + "). Triggering AI Curator...");
        triggerGitHubAiCurator_(cfg);
      }
    }
  } catch (err) {
    finalError = err && err.message ? err.message : String(err);
    errorCount++;
    Logger.log("Apps Script run failed: " + finalError);
  } finally {
    try {
      flushConfirmations_();
      if (acquiredLease) {
        callJsonApi_(cfg, "/api/admin/ingestion/bot-status", "POST", {
          action: "heartbeat",
          bot_key: "drive_collector",
          owner: owner,
          phase: finalError ? "error" : "finished",
          cadence_seconds: CADENCE_SECONDS,
          result_text:
            "+" + uploadedCount + " uploaded, " +
            duplicateCount + " dups skipped" +
            (recoveredCount ? ", " + recoveredCount + " recovered" : "") +
            (errorCount ? ", " + errorCount + " errors" : ""),
          error_text: finalError,
        });
      }
    } catch (hbErr) {
      Logger.log("Heartbeat release warning: " + hbErr);
    }
    lock.releaseLock();
  }
}

/**
 * Read-only safety test: Run this manually inside script.google.com first.
 * Prints counts of duplicates vs new files WITHOUT moving or uploading anything.
 */
function dryRunDuplicateAudit() {
  var cfg = getConfig_();
  var candidates = listPendingImages_(cfg, 100);
  Logger.log("Found " + candidates.length + " pending images in Drive.");
  if (candidates.length === 0) return;

  var res = callJsonApi_(cfg, "/api/admin/ingestion/drive-bridge", "POST", {
    action: "precheck",
    candidates: candidates.map(function (c) {
      return {
        drive_file_id: c.drive_file_id,
        parent_folder_id: c.parentFolderId,
        file_name: c.file_name,
        mime_type: c.mime_type,
        md5_checksum: c.md5_checksum || null,
      };
    }),
  });
  var counts = { recover_relocate: 0, already_relocated: 0, skip_confirmed_dup: 0, upload_bytes: 0, invalid: 0 };
  var list = (res.data && res.data.decisions) || [];
  for (var i = 0; i < list.length; i++) {
    counts[list[i].action] = (counts[list[i].action] || 0) + 1;
  }
  Logger.log("Dry-run precheck breakdown: " + JSON.stringify(counts));
  Logger.log("Open Rolling Batch: " + JSON.stringify(res.data && res.data.open_rolling_batch));
}

/**
 * One-time helper: deletes old triggers for this function and schedules a clean 15-minute clock.
 */
function installEvery15MinTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "runDriveSyncPulse") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger("runDriveSyncPulse").timeBased().everyMinutes(15).create();
  Logger.log("Installed 15-minute trigger for runDriveSyncPulse().");
}
