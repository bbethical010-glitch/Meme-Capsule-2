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

// D1 counts each batch as one invocation call. A failed or incomplete
// duplicate lookup must stop intake before a file can be copied or moved.
const LOOKUP_BATCH_SIZE = 40;
async function runLookups(db: D1Database, statements: D1PreparedStatement[]) {
  const rows: Record<string, unknown>[][] = [];
  for (const batch of chunkList(statements, LOOKUP_BATCH_SIZE)) {
    const results = await db.batch<Record<string, unknown>>(batch);
    if (results.length !== batch.length || results.some(r => !r.success || !Array.isArray(r.results))) {
      throw new Error("Incomplete Drive duplicate lookup");
    }
    for (const result of results) rows.push(result.results);
  }
  return rows;
}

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
  const timestamps = new Set<string>();

  for (const c of candidates) {
    if (c.driveFileId) fileIds.add(c.driveFileId.trim());
    if (c.md5Checksum) md5s.add(c.md5Checksum.trim().toLowerCase());
    if (c.sha256) hashes.add(c.sha256.trim().toLowerCase());
    const parsed = parseMemeFilename(c.fileName);
    if (c.fileName) {
      exactSourceNames.add(c.fileName.trim());
      exactSourceNames.add(c.fileName.trim().toLowerCase());
      exactSourceNames.add(parsed.lowerBase);
    }
    if (parsed.shortcode) shortcodes.add(parsed.shortcode.toLowerCase());
    if (parsed.kind === "ts_only" && parsed.timestampKey) timestamps.add(parsed.timestampKey);
  }

  // Ledger matches can supply SHA-256 values needed in the second phase.
  const placeholders = (values: string[]) => values.map(() => "?").join(",");
  const ledgerColumns = "SELECT drive_file_id, md5_checksum, sha256, status, meme_id FROM drive_file_ledger";
  const idChunks = chunkList([...fileIds], 90);
  const ledger = await runLookups(db, [
    ...idChunks.map(ids => db.prepare(
      `${ledgerColumns} WHERE drive_file_id IN (${placeholders(ids)})`
    ).bind(...ids)),
    ...chunkList([...md5s], 90).map(keys => db.prepare(
      `${ledgerColumns} WHERE lower(md5_checksum) IN (${placeholders(keys)}) AND status IN ('uploaded', 'relocated')`
    ).bind(...keys)),
  ]);
  type LedgerRow = { drive_file_id: string; md5_checksum: string | null; sha256: string | null; status: string; meme_id: string | null };
  for (const [position, rows] of ledger.entries()) {
    for (const led of rows as LedgerRow[]) {
      if (position < idChunks.length) {
        index.byLedgerFileId.set(led.drive_file_id, { status: led.status, sha256: led.sha256, memeId: led.meme_id });
        if (led.sha256) hashes.add(led.sha256.toLowerCase());
      }
      if (led.md5_checksum && (led.status === "uploaded" || led.status === "relocated")) {
        index.byMd5.set(led.md5_checksum.toLowerCase(), {
          memeId: led.meme_id, driveFileId: led.drive_file_id, status: led.status,
        });
      }
    }
  }

  // Keep the original precedence (live meme, intake job, purge log).
  type Hit = { meme_id: string | null; content_hash?: string | null; filename?: string | null };
  type Lookup = { statement: D1PreparedStatement; source: "memes" | "ingestion_jobs" | "meme_purge_log" };
  const lookups: Lookup[] = [];
  for (const keys of chunkList([...hashes], 90)) {
    const predicate = `WHERE content_hash IN (${placeholders(keys)})`;
    lookups.push(
      { source: "memes", statement: db.prepare(`SELECT id AS meme_id, content_hash FROM memes ${predicate}`).bind(...keys) },
      { source: "ingestion_jobs", statement: db.prepare(`SELECT COALESCE(meme_id, job_id) AS meme_id, content_hash FROM ingestion_jobs ${predicate}`).bind(...keys) },
      { source: "meme_purge_log", statement: db.prepare(`SELECT meme_id, content_hash FROM meme_purge_log ${predicate}`).bind(...keys) },
    );
  }

  const byName = (predicate: string, values: string[]) => {
    lookups.push(
      { source: "memes", statement: db.prepare(
        `SELECT id AS meme_id, source_link AS filename, content_hash FROM memes WHERE source_link ${predicate}`
      ).bind(...values) },
      { source: "ingestion_jobs", statement: db.prepare(
        `SELECT meme_id, original_filename AS filename, content_hash FROM ingestion_jobs
         WHERE meme_id IS NOT NULL AND original_filename ${predicate}`
      ).bind(...values) },
    );
  };
  for (const names of chunkList([...exactSourceNames], 90)) {
    byName(`IN (${placeholders(names)})`, names);
  }
  // Use the NOCASE indexes from 039. Equal filenames (including case
  // variants) have the same slide key. Hash lookups are independent above.
  const pageSize = 64;
  const prefixes = new Map<number, string>();
  function prefixPage(source: "memes" | "ingestion_jobs", code: string, after?: string) {
    const column = source === "memes" ? "source_link" : "original_filename";
    const id = source === "memes" ? "id" : "meme_id";
    // The parser limits codes to lowercase ASCII letters, digits, _ and -.
    // Increment the last character for the exclusive end of this prefix.
    // Using a single lower bound makes SQLite seek past prior pages instead
    // of re-reading the entire LIKE range and filtering by the cursor.
    const end = code.slice(0, -1) + String.fromCharCode(code.charCodeAt(code.length - 1) + 1);
    return db.prepare(`
      SELECT ${id} AS meme_id, ${column} AS filename, content_hash FROM ${source}
      WHERE ${id} IS NOT NULL AND ${column} COLLATE NOCASE ${after ? ">" : ">="} ?
        AND ${column} COLLATE NOCASE < ?
      ORDER BY ${column} COLLATE NOCASE LIMIT ${pageSize}
    `).bind(after ?? code, end);
  }
  for (const code of shortcodes) {
    for (const source of ["memes", "ingestion_jobs"] as const) {
      prefixes.set(lookups.length, code);
      lookups.push({ source, statement: prefixPage(source, code) });
    }
  }
  const timestampStart = lookups.length;
  const timestampBases = new Set([...timestamps].map(key => key.slice(0, 23)));
  for (const keys of chunkList([...timestampBases], 90)) {
    lookups.push({ source: "memes", statement: db.prepare(`
      SELECT id AS meme_id, source_link AS filename FROM memes
      WHERE instr(lower(source_link), '_utc') >= 20
        AND substr(lower(source_link), instr(lower(source_link), '_utc') - 19, 23)
          IN (${placeholders(keys)})
    `).bind(...keys) });
  }

  const matches = await runLookups(db, lookups.map(l => l.statement));
  // Continue full pages in batches. Never classify a truncated lookup as new.
  // Reserve a bounded number of extra D1 calls for unusually broad prefixes.
  let pending = [...prefixes.keys()].filter(i => matches[i].length === pageSize);
  let remainingCalls = 8;
  while (pending.length) {
    remainingCalls -= Math.ceil(pending.length / LOOKUP_BATCH_SIZE);
    if (remainingCalls < 0) throw new Error("Drive duplicate lookup exceeded prefix page budget");
    const pages = await runLookups(db, pending.map(i => {
      const last = matches[i][matches[i].length - 1].filename;
      const source = lookups[i].source;
      if (source === "meme_purge_log" || typeof last !== "string" || !last) throw new Error("Invalid Drive prefix cursor");
      return prefixPage(source, prefixes.get(i)!, last);
    }));
    pending = pending.filter((i, page) => {
      matches[i].push(...pages[page]);
      return pages[page].length === pageSize;
    });
  }
  for (const [position, rows] of matches.entries()) {
    const { source } = lookups[position];
    for (const row of rows as Hit[]) {
      if (row.content_hash && !index.byHash.has(row.content_hash.toLowerCase())) {
        index.byHash.set(row.content_hash.toLowerCase(), { memeId: row.meme_id, source });
      }
      if (row.filename && row.meme_id) {
        // The expression index groups all carousel slides for the same second.
        if (position >= timestampStart && !timestamps.has(parseMemeFilename(row.filename).timestampKey ?? "")) continue;
        indexFilenameCandidate(index, row.filename, row.meme_id,
          source === "memes" ? "memes.source_link" : "ingestion_jobs.original_filename");
      }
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
