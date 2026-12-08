import type { Env } from "./d1r2";
import { parseMemeFilename } from "./driveConfig";

export type DuplicateConfidence = "confirmed" | "uncertain" | "none";
export type DuplicateAuditCategory =
  | "confirmed_duplicate"
  | "uncertain_manual_review"
  | "genuinely_new"
  | "invalid_or_error";

export interface DuplicateMatchDecision {
  category: DuplicateAuditCategory;
  confidence: DuplicateConfidence;
  reasonCode: string;
  reasonText: string;
  matchedMemeId: string | null;
  matchedField: string | null;
  inReferenceList: boolean;
}

export interface CorpusLookupIndex {
  byHash: Map<string, { memeId: string | null; source: "memes" | "ingestion_jobs" | "meme_purge_log" | "drive_file_ledger" }>;
  byMd5: Map<string, { memeId: string | null; driveFileId: string; status: string }>;
  byExactFilename: Map<string, { memeId: string; matchedField: string }>;
  byShortcodeSlide: Map<string, Array<{ memeId: string; label: string }>>;
  byRawShortcode: Map<string, Array<{ memeId: string; slide: string | null; label: string }>>;
  byTimestampKey: Map<string, Array<{ memeId: string; label: string }>>;
  byLedgerFileId: Map<string, { status: string; sha256: string | null; memeId: string | null }>;
}

const IMAGE_EXT_REGEX = /\.(jpe?g|png|gif|webp|avif|bmp|heic)$/i;

function normalizeBasename(raw: string | null | undefined): string {
  if (!raw) return "";
  const s = String(raw).trim();
  const slash = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return (slash >= 0 ? s.slice(slash + 1) : s).toLowerCase();
}

function stripStoragePrefix(base: string): string {
  // Handle ingestion keys shaped like "<16hex>-<origFilename>" or "<16hex>-<uuid>-<origFilename>"
  return base
    .replace(/^[a-f0-9]{16}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}-/i, "")
    .replace(/^[a-f0-9]{16}-/i, "");
}

function isAmbiguousTimestampName(raw: string): boolean {
  return parseMemeFilename(raw).kind === "ts_only";
}

function addEntry<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

function indexFilenameCandidate(
  index: CorpusLookupIndex,
  rawName: string | null | undefined,
  memeId: string,
  matchedField: string
) {
  if (!rawName) return;
  const cleaned = stripStoragePrefix(normalizeBasename(rawName));
  if (!cleaned) return;
  const parsed = parseMemeFilename(cleaned);
  if (!parsed.lowerBase) return;

  // Never treat bare timestamp strings (2026-07-16_17-57-49_UTC.jpg) as globally exact filename duplicates
  if (parsed.kind !== "ts_only") {
    if (!index.byExactFilename.has(parsed.lowerBase)) {
      index.byExactFilename.set(parsed.lowerBase, { memeId, matchedField });
    }
    if (parsed.stemNoExt && !index.byExactFilename.has(parsed.stemNoExt)) {
      index.byExactFilename.set(parsed.stemNoExt, { memeId, matchedField });
    }
  }

  if (parsed.shortcodeSlideKey) {
    addEntry(index.byShortcodeSlide, parsed.shortcodeSlideKey, { memeId, label: cleaned });
  }
  if (parsed.shortcode) {
    addEntry(index.byRawShortcode, parsed.shortcode.toLowerCase(), {
      memeId,
      slide: parsed.slide,
      label: cleaned,
    });
  }
  if (parsed.timestampKey) {
    addEntry(index.byTimestampKey, parsed.timestampKey, { memeId, label: cleaned });
  }
}

export async function loadCorpusLookupIndex(db: D1Database): Promise<CorpusLookupIndex> {
  const index: CorpusLookupIndex = {
    byHash: new Map(),
    byMd5: new Map(),
    byExactFilename: new Map(),
    byShortcodeSlide: new Map(),
    byRawShortcode: new Map(),
    byTimestampKey: new Map(),
    byLedgerFileId: new Map(),
  };

  const [memesRes, jobsRes, purgeRes, ledgerRes] = await Promise.all([
    db.prepare(
      "SELECT id, title, source_link, storage_path, content_hash FROM memes"
    ).all<{
      id: string;
      title: string | null;
      source_link: string | null;
      storage_path: string | null;
      content_hash: string | null;
    }>().catch(() => ({ results: [] })),
    db.prepare(
      "SELECT job_id, meme_id, original_filename, storage_path, content_hash, upload_state FROM ingestion_jobs WHERE meme_id IS NOT NULL OR content_hash IS NOT NULL"
    ).all<{
      job_id: string;
      meme_id: string | null;
      original_filename: string | null;
      storage_path: string | null;
      content_hash: string | null;
      upload_state: string | null;
    }>().catch(() => ({ results: [] })),
    db.prepare(
      "SELECT meme_id, storage_path, content_hash FROM meme_purge_log WHERE content_hash IS NOT NULL OR storage_path IS NOT NULL"
    ).all<{
      meme_id: string | null;
      storage_path: string | null;
      content_hash: string | null;
    }>().catch(() => ({ results: [] })),
    db.prepare(
      "SELECT drive_file_id, md5_checksum, sha256, status, meme_id FROM drive_file_ledger"
    ).all<{
      drive_file_id: string;
      md5_checksum: string | null;
      sha256: string | null;
      status: string;
      meme_id: string | null;
    }>().catch(() => ({ results: [] })),
  ]);

  for (const row of memesRes.results || []) {
    if (row.content_hash) {
      index.byHash.set(row.content_hash.toLowerCase(), { memeId: row.id, source: "memes" });
    }
    indexFilenameCandidate(index, row.source_link, row.id, "memes.source_link");
    indexFilenameCandidate(index, row.storage_path, row.id, "memes.storage_path");
  }

  for (const job of jobsRes.results || []) {
    const refId = job.meme_id || job.job_id;
    if (job.content_hash && !index.byHash.has(job.content_hash.toLowerCase())) {
      index.byHash.set(job.content_hash.toLowerCase(), { memeId: refId, source: "ingestion_jobs" });
    }
    if (job.meme_id) {
      indexFilenameCandidate(index, job.original_filename, job.meme_id, "ingestion_jobs.original_filename");
      indexFilenameCandidate(index, job.storage_path, job.meme_id, "ingestion_jobs.storage_path");
    }
  }

  for (const purged of purgeRes.results || []) {
    if (purged.content_hash && !index.byHash.has(purged.content_hash.toLowerCase())) {
      index.byHash.set(purged.content_hash.toLowerCase(), { memeId: purged.meme_id, source: "meme_purge_log" });
    }
  }

  for (const led of ledgerRes.results || []) {
    index.byLedgerFileId.set(led.drive_file_id, {
      status: led.status,
      sha256: led.sha256,
      memeId: led.meme_id,
    });
    if (led.md5_checksum && (led.status === "uploaded" || led.status === "relocated")) {
      index.byMd5.set(led.md5_checksum.toLowerCase(), {
        memeId: led.meme_id,
        driveFileId: led.drive_file_id,
        status: led.status,
      });
    }
    if (led.sha256 && (led.status === "uploaded" || led.status === "relocated") && !index.byHash.has(led.sha256.toLowerCase())) {
      index.byHash.set(led.sha256.toLowerCase(), { memeId: led.meme_id, source: "drive_file_ledger" });
    }
  }

  return index;
}

function chunkList<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
  return chunks;
}

/**
 * Targeted indexed corpus lookup (~99% fewer D1 row reads than full-table scan).
 * Used for real-time precheck & bounded Drive pulses so D1 Free Tier stays ultra-low even at 20,000+ memes.
 */
export async function loadTargetedCorpusLookupIndex(
  db: D1Database,
  candidates: Array<{
    driveFileId?: string;
    fileName: string;
    md5Checksum?: string | null;
    sha256?: string | null;
  }>
): Promise<CorpusLookupIndex> {
  const index: CorpusLookupIndex = {
    byHash: new Map(),
    byMd5: new Map(),
    byExactFilename: new Map(),
    byShortcodeSlide: new Map(),
    byRawShortcode: new Map(),
    byTimestampKey: new Map(),
    byLedgerFileId: new Map(),
  };

  if (!candidates || candidates.length === 0) return index;

  const fileIds = new Set<string>();
  const md5s = new Set<string>();
  const hashes = new Set<string>();
  const exactSourceNames = new Set<string>();
  const shortcodes = new Set<string>();

  for (const c of candidates) {
    if (c.driveFileId) fileIds.add(c.driveFileId.trim());
    if (c.md5Checksum) md5s.add(c.md5Checksum.trim().toLowerCase());
    if (c.sha256) hashes.add(c.sha256.trim().toLowerCase());
    const parsed = parseMemeFilename(c.fileName);
    if (c.fileName) {
      exactSourceNames.add(c.fileName.trim());
      exactSourceNames.add(parsed.lowerBase);
    }
    if (parsed.shortcode) shortcodes.add(parsed.shortcode);
  }

  // 1. Check drive_file_ledger by drive_file_id and md5_checksum
  for (const chunk of chunkList(Array.from(fileIds), 40)) {
    const ph = chunk.map(() => "?").join(",");
    const res = await db
      .prepare(`SELECT drive_file_id, md5_checksum, sha256, status, meme_id FROM drive_file_ledger WHERE drive_file_id IN (${ph})`)
      .bind(...chunk)
      .all<{ drive_file_id: string; md5_checksum: string | null; sha256: string | null; status: string; meme_id: string | null }>()
      .catch(() => ({ results: [] }));
    for (const led of res.results || []) {
      index.byLedgerFileId.set(led.drive_file_id, { status: led.status, sha256: led.sha256, memeId: led.meme_id });
      if (led.sha256) hashes.add(led.sha256.toLowerCase());
      if (led.md5_checksum && (led.status === "uploaded" || led.status === "relocated")) {
        index.byMd5.set(led.md5_checksum.toLowerCase(), { memeId: led.meme_id, driveFileId: led.drive_file_id, status: led.status });
      }
      if (led.sha256 && (led.status === "uploaded" || led.status === "relocated")) {
        index.byHash.set(led.sha256.toLowerCase(), { memeId: led.meme_id, source: "drive_file_ledger" });
      }
    }
  }

  for (const chunk of chunkList(Array.from(md5s), 40)) {
    const ph = chunk.map(() => "?").join(",");
    const res = await db
      .prepare(
        `SELECT drive_file_id, md5_checksum, sha256, status, meme_id FROM drive_file_ledger WHERE LOWER(md5_checksum) IN (${ph}) AND status IN ('uploaded', 'relocated')`
      )
      .bind(...chunk)
      .all<{ drive_file_id: string; md5_checksum: string | null; sha256: string | null; status: string; meme_id: string | null }>()
      .catch(() => ({ results: [] }));
    for (const led of res.results || []) {
      if (led.md5_checksum) {
        index.byMd5.set(led.md5_checksum.toLowerCase(), { memeId: led.meme_id, driveFileId: led.drive_file_id, status: led.status });
      }
    }
  }

  // 2. Check SHA-256 hashes across memes, ingestion_jobs, and meme_purge_log
  for (const chunk of chunkList(Array.from(hashes), 40)) {
    const ph = chunk.map(() => "?").join(",");
    const [mRes, jRes, pRes] = await Promise.all([
      db.prepare(`SELECT id, content_hash FROM memes WHERE content_hash IN (${ph})`).bind(...chunk).all<{ id: string; content_hash: string }>().catch(() => ({ results: [] })),
      db.prepare(`SELECT job_id, meme_id, content_hash FROM ingestion_jobs WHERE content_hash IN (${ph})`).bind(...chunk).all<{ job_id: string; meme_id: string | null; content_hash: string }>().catch(() => ({ results: [] })),
      db.prepare(`SELECT meme_id, content_hash FROM meme_purge_log WHERE content_hash IN (${ph})`).bind(...chunk).all<{ meme_id: string | null; content_hash: string }>().catch(() => ({ results: [] })),
    ]);
    for (const r of mRes.results || []) index.byHash.set(r.content_hash.toLowerCase(), { memeId: r.id, source: "memes" });
    for (const r of jRes.results || []) {
      const k = r.content_hash.toLowerCase();
      if (!index.byHash.has(k)) index.byHash.set(k, { memeId: r.meme_id || r.job_id, source: "ingestion_jobs" });
    }
    for (const r of pRes.results || []) {
      const k = r.content_hash.toLowerCase();
      if (!index.byHash.has(k)) index.byHash.set(k, { memeId: r.meme_id, source: "meme_purge_log" });
    }
  }

  // 3. Indexed exact filename lookups across memes.source_link & ingestion_jobs.original_filename
  const nameVariants = new Set<string>();
  for (const n of exactSourceNames) {
    if (!n) continue;
    nameVariants.add(n);
    nameVariants.add(n.toLowerCase());
  }
  for (const chunk of chunkList(Array.from(nameVariants), 40)) {
    const ph = chunk.map(() => "?").join(",");
    const [mNames, jNames] = await Promise.all([
      db.prepare(`SELECT id, source_link, storage_path, content_hash FROM memes WHERE source_link IN (${ph})`).bind(...chunk).all<{ id: string; source_link: string | null; storage_path: string | null; content_hash: string | null }>().catch(() => ({ results: [] })),
      db.prepare(`SELECT meme_id, original_filename, storage_path, content_hash FROM ingestion_jobs WHERE original_filename IN (${ph}) AND meme_id IS NOT NULL`).bind(...chunk).all<{ meme_id: string; original_filename: string | null; storage_path: string | null; content_hash: string | null }>().catch(() => ({ results: [] })),
    ]);
    for (const r of mNames.results || []) {
      if (r.content_hash) index.byHash.set(r.content_hash.toLowerCase(), { memeId: r.id, source: "memes" });
      indexFilenameCandidate(index, r.source_link, r.id, "memes.source_link");
      indexFilenameCandidate(index, r.storage_path, r.id, "memes.storage_path");
    }
    for (const j of jNames.results || []) {
      if (j.content_hash && !index.byHash.has(j.content_hash.toLowerCase())) {
        index.byHash.set(j.content_hash.toLowerCase(), { memeId: j.meme_id, source: "ingestion_jobs" });
      }
      indexFilenameCandidate(index, j.original_filename, j.meme_id, "ingestion_jobs.original_filename");
      indexFilenameCandidate(index, j.storage_path, j.meme_id, "ingestion_jobs.storage_path");
    }
  }

  // 4. Targeted prefix LIKE lookups for structured shortcodes (handles case/extension variations while staying bounded)
  for (const sc of Array.from(shortcodes).slice(0, 25)) {
    const pattern = `${sc}%`;
    const [mSc, jSc] = await Promise.all([
      db.prepare("SELECT id, source_link, storage_path FROM memes WHERE source_link LIKE ? LIMIT 10").bind(pattern).all<{ id: string; source_link: string | null; storage_path: string | null }>().catch(() => ({ results: [] })),
      db.prepare("SELECT meme_id, original_filename, storage_path FROM ingestion_jobs WHERE original_filename LIKE ? AND meme_id IS NOT NULL LIMIT 10").bind(pattern).all<{ meme_id: string; original_filename: string | null; storage_path: string | null }>().catch(() => ({ results: [] })),
    ]);
    for (const r of mSc.results || []) {
      indexFilenameCandidate(index, r.source_link, r.id, "memes.source_link");
      indexFilenameCandidate(index, r.storage_path, r.id, "memes.storage_path");
    }
    for (const j of jSc.results || []) {
      indexFilenameCandidate(index, j.original_filename, j.meme_id, "ingestion_jobs.original_filename");
      indexFilenameCandidate(index, j.storage_path, j.meme_id, "ingestion_jobs.storage_path");
    }
  }

  // 5. Bounded lookup for timestamp-only filenames so timestamp collisions remain flagged uncertain
  const tsOnlyKeys = Array.from(
    new Set(
      candidates
        .map((c) => parseMemeFilename(c.fileName))
        .filter((p) => p.kind === "ts_only" && p.timestampKey)
        .map((p) => p.timestampKey!)
    )
  ).slice(0, 15);
  for (const tsKey of tsOnlyKeys) {
    const mTs = await db
      .prepare("SELECT id, source_link FROM memes WHERE source_link LIKE ? LIMIT 3")
      .bind(`%${tsKey}%`)
      .all<{ id: string; source_link: string | null }>()
      .catch(() => ({ results: [] }));
    for (const r of mTs.results || []) {
      indexFilenameCandidate(index, r.source_link, r.id, "memes.source_link");
    }
  }

  return index;
}

export function buildReferenceLookup(referenceFilenames: string[] | undefined): {
  exactLowerSet: Set<string>;
  stemSet: Set<string>;
} {
  const exactLowerSet = new Set<string>();
  const stemSet = new Set<string>();
  for (const raw of referenceFilenames || []) {
    const parsed = parseMemeFilename(raw);
    if (!parsed.lowerBase) continue;
    exactLowerSet.add(parsed.lowerBase);
    if (parsed.kind !== "ts_only" && parsed.stemNoExt) {
      stemSet.add(parsed.stemNoExt);
    }
  }
  return { exactLowerSet, stemSet };
}

export function classifyDriveCandidate(
  input: {
    fileName: string;
    mimeType?: string | null;
    md5Checksum?: string | null;
    sha256?: string | null;
    driveFileId?: string;
  },
  index: CorpusLookupIndex,
  refLookup?: { exactLowerSet: Set<string>; stemSet: Set<string> }
): DuplicateMatchDecision {
  const parsed = parseMemeFilename(input.fileName);
  const inReferenceList = Boolean(
    refLookup &&
      (refLookup.exactLowerSet.has(parsed.lowerBase) ||
        (parsed.kind !== "ts_only" && refLookup.stemSet.has(parsed.stemNoExt)))
  );

  // Validate image type first when mimeType is provided
  if (input.mimeType && !input.mimeType.startsWith("image/") && !IMAGE_EXT_REGEX.test(parsed.lowerBase)) {
    return {
      category: "invalid_or_error",
      confidence: "none",
      reasonCode: "unsupported_mime",
      reasonText: `Non-image file (${input.mimeType})`,
      matchedMemeId: null,
      matchedField: null,
      inReferenceList,
    };
  }

  // 1. Cryptographic SHA-256 (strongest proof across active memes, jobs, purge log, ledger)
  const cachedLedger = input.driveFileId ? index.byLedgerFileId.get(input.driveFileId) : undefined;
  const effectiveSha = (input.sha256 || cachedLedger?.sha256 || "").trim().toLowerCase();
  if (effectiveSha) {
    const hit = index.byHash.get(effectiveSha);
    if (hit) {
      const isPurged = hit.source === "meme_purge_log";
      return {
        category: "confirmed_duplicate",
        confidence: "confirmed",
        reasonCode: isPurged ? "previously_purged_sha256" : "exact_sha256",
        reasonText: isPurged
          ? `Exact SHA-256 match against purged meme (${hit.memeId || "purged"}).`
          : `Exact SHA-256 image match in ${hit.source} (${hit.memeId || "existing"}).`,
        matchedMemeId: hit.memeId,
        matchedField: `${hit.source}.content_hash`,
        inReferenceList,
      };
    }
  }

  // 2. Drive MD5 checksum against previously uploaded/relocated Drive ledger entries
  if (input.md5Checksum) {
    const md5Hit = index.byMd5.get(input.md5Checksum.toLowerCase());
    if (md5Hit) {
      return {
        category: "confirmed_duplicate",
        confidence: "confirmed",
        reasonCode: "exact_md5_drive_ledger",
        reasonText: `Exact Drive MD5 match with previously ingested file (${md5Hit.memeId || md5Hit.driveFileId}).`,
        matchedMemeId: md5Hit.memeId,
        matchedField: "drive_file_ledger.md5_checksum",
        inReferenceList,
      };
    }
  }

  // 3. Timestamp-only filenames (e.g. 2026-07-16_17-57-49_UTC.jpg) never auto-skip by name alone
  if (isAmbiguousTimestampName(input.fileName)) {
    const tsMatches = parsed.timestampKey ? index.byTimestampKey.get(parsed.timestampKey) : undefined;
    if ((tsMatches && tsMatches.length > 0) || inReferenceList) {
      return {
        category: "uncertain_manual_review",
        confidence: "uncertain",
        reasonCode: "ambiguous_timestamp_filename",
        reasonText: tsMatches?.length
          ? `Timestamp-only filename matches ${tsMatches[0].label} (${tsMatches[0].memeId}) — verify file bytes before moving.`
          : "Timestamp-only filename appears in reference .txt list without shortcode — verify bytes first.",
        matchedMemeId: tsMatches?.[0]?.memeId || null,
        matchedField: tsMatches?.length ? "timestamp_partial" : "reference_txt",
        inReferenceList,
      };
    }
    return {
      category: "genuinely_new",
      confidence: "none",
      reasonCode: "new_timestamp_file",
      reasonText: "No DB or reference match found (byte SHA-256 will still be checked on intake).",
      matchedMemeId: null,
      matchedField: null,
      inReferenceList: false,
    };
  }

  // 4. Exact normalized filename match (for shortcode/named files)
  if (parsed.kind === "shortcode_ts" || parsed.kind === "shortcode_only") {
    const exactMatch =
      index.byExactFilename.get(parsed.lowerBase) ||
      (parsed.stemNoExt ? index.byExactFilename.get(parsed.stemNoExt) : undefined);

    if (exactMatch) {
      return {
        category: "confirmed_duplicate",
        confidence: "confirmed",
        reasonCode: "exact_filename_d1",
        reasonText: `Exact filename match in ${exactMatch.matchedField} (${exactMatch.memeId}).`,
        matchedMemeId: exactMatch.memeId,
        matchedField: exactMatch.matchedField,
        inReferenceList,
      };
    }

    // 5. Strict Shortcode + Carousel Slide match (distinguishes _1 from _2!)
    if (parsed.shortcodeSlideKey) {
      const slideHits = index.byShortcodeSlide.get(parsed.shortcodeSlideKey);
      if (slideHits && slideHits.length > 0) {
        return {
          category: "confirmed_duplicate",
          confidence: "confirmed",
          reasonCode: "shortcode_slide_d1",
          reasonText: `Matched shortcode + slide [${parsed.shortcode}${parsed.slide ? ` #${parsed.slide}` : ""}] (${slideHits[0].memeId}).`,
          matchedMemeId: slideHits[0].memeId,
          matchedField: "shortcode_slide",
          inReferenceList,
        };
      }
    }

    // 6. Check partial shortcode variant collision (e.g. non-slide vs slide post)
    if (parsed.shortcode && !parsed.slide) {
      const rawHits = index.byRawShortcode.get(parsed.shortcode.toLowerCase());
      if (rawHits && rawHits.length > 0) {
        return {
          category: "uncertain_manual_review",
          confidence: "uncertain",
          reasonCode: "partial_shortcode_mismatch",
          reasonText: `Shortcode [${parsed.shortcode}] matches carousel variant ${rawHits[0].label} — verify manually.`,
          matchedMemeId: rawHits[0].memeId,
          matchedField: "shortcode_partial",
          inReferenceList,
        };
      }
    }
  } else if (parsed.lowerBase && parsed.stemNoExt.length >= 12) {
    // Non-generic descriptive filenames matched strictly by exact full basename in D1
    const exactOther = index.byExactFilename.get(parsed.lowerBase);
    if (exactOther) {
      return {
        category: "confirmed_duplicate",
        confidence: "confirmed",
        reasonCode: "exact_filename_d1",
        reasonText: `Exact filename match in ${exactOther.matchedField} (${exactOther.memeId}).`,
        matchedMemeId: exactOther.memeId,
        matchedField: exactOther.matchedField,
        inReferenceList,
      };
    }
  }

  // 7. Listed in user reference .txt list, but NOT confirmed in D1 memes / purge_log yet!
  if (inReferenceList) {
    return {
      category: "uncertain_manual_review",
      confidence: "uncertain",
      reasonCode: "in_reference_txt_not_in_d1",
      reasonText: "Listed in uploaded .txt reference, but no matching filename/hash exists in live D1 or purge log — run byte hash-check or review before moving.",
      matchedMemeId: null,
      matchedField: "reference_txt",
      inReferenceList: true,
    };
  }

  return {
    category: "genuinely_new",
    confidence: "none",
    reasonCode: "new_candidate",
    reasonText: "Not found in D1 corpus, purge log, or reference list.",
    matchedMemeId: null,
    matchedField: null,
    inReferenceList: false,
  };
}

export interface OfflineReferenceAuditItem {
  file_name: string;
  category: DuplicateAuditCategory;
  reason_code: string;
  reason: string;
  matched_meme_id: string | null;
}

export async function auditReferenceFilenameList(
  db: D1Database,
  referenceFilenames: string[]
) {
  const index = await loadCorpusLookupIndex(db);
  const cleaned = referenceFilenames.map((s) => String(s || "").trim()).filter(Boolean);

  const items: OfflineReferenceAuditItem[] = [];
  let confirmed = 0;
  let uncertain = 0;
  let unverifiedNew = 0;

  for (const fileName of cleaned) {
    // Pass undefined for refLookup so we evaluate which .txt entries actually exist in D1 vs uncertain vs missing
    const decision = classifyDriveCandidate({ fileName }, index, undefined);
    const parsed = parseMemeFilename(fileName);
    if (decision.category === "confirmed_duplicate") {
      confirmed++;
      items.push({
        file_name: fileName,
        category: decision.category,
        reason_code: decision.reasonCode,
        reason: decision.reasonText,
        matched_meme_id: decision.matchedMemeId,
      });
    } else if (decision.category === "uncertain_manual_review" || parsed.kind === "ts_only") {
      uncertain++;
      items.push({
        file_name: fileName,
        category: "uncertain_manual_review",
        reason_code: decision.category === "uncertain_manual_review" ? decision.reasonCode : "ambiguous_timestamp_filename",
        reason:
          decision.category === "uncertain_manual_review"
            ? decision.reasonText
            : "Timestamp-only filename has no shortcode — cannot confirm by name alone without byte hash-check.",
        matched_meme_id: decision.matchedMemeId,
      });
    } else {
      unverifiedNew++;
      items.push({
        file_name: fileName,
        category: decision.category,
        reason_code: decision.reasonCode,
        reason: decision.reasonText,
        matched_meme_id: decision.matchedMemeId,
      });
    }
  }

  return {
    total_lines: cleaned.length,
    confirmed_in_db: confirmed,
    uncertain_manual_review: uncertain,
    uncertain_manual_review_count: uncertain,
    not_found_in_db: unverifiedNew,
    uncertain_samples: items.filter((i) => i.category === "uncertain_manual_review").slice(0, 60),
    not_found_samples: items.filter((i) => i.category === "genuinely_new").slice(0, 60),
    confirmed_samples: items.filter((i) => i.category === "confirmed_duplicate").slice(0, 30),
  };
}
