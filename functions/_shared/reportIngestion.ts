import { sha256Hex } from "./ingestion";

const MAX_BODY_BYTES = 8 * 1024;
const HOUR = 60 * 60 * 1000;
export const DUPLICATE_WINDOW = 24 * HOUR;
const MAX_REPORTS_PER_HOUR = 10;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DEVICE_HASH = /^[0-9a-f]{64}$/;

// Include labels from older mobile releases. The desk uses "NSFW" for its flag action.
export const reportReasons = new Map([
  ["nsfw", "NSFW"],
  ["inappropriate / nsfw content", "NSFW"],
  ["hate speech", "Hate Speech"],
  ["harassment", "Harassment"],
  ["hate speech / harassment", "Hate Speech / Harassment"],
  ["violent or dangerous content", "Violent or Dangerous Content"],
  ["copyright", "Copyright"],
  ["copyright infringement", "Copyright"],
  ["offensive author / username", "Offensive Author / Username"],
  ["other violation", "Other"],
  ["other", "Other"]
]);

export class ReportInputError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly field?: string
  ) {
    super(message);
  }
}

async function readPayload(request: Request): Promise<Record<string, unknown>> {
  const type = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new ReportInputError("Expected application/json.", 415);
  const length = request.headers.get("Content-Length");
  if (length !== null && !/^\d+$/.test(length)) throw new ReportInputError("Invalid content length.");
  const tooLarge = new ReportInputError("Report exceeds 8192 bytes.", 413);
  if (Number(length) > MAX_BODY_BYTES) throw tooLarge;
  if (!request.body) throw new ReportInputError("Missing report body.");

  // Content-Length may be absent. Never buffer an unbounded request via request.json().
  const reader = request.body.getReader();
  const buffer = new Uint8Array(MAX_BODY_BYTES);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > buffer.length) {
        void reader.cancel().catch(() => {});
        throw tooLarge;
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
    const data: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)));
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ReportInputError) throw error;
  } finally {
    reader.releaseLock();
  }
  throw new ReportInputError("Expected a valid JSON object.");
}

export async function parseReport(request: Request) {
  const input = await readPayload(request);
  function field(name: string, max: number, required = false) {
    const value = input[name];
    if (value == null && !required) return null;
    if (typeof value !== "string") throw new ReportInputError("Expected a string.", 400, name);
    const text = value.trim();
    if (
      (!text && required) ||
      text.length > max ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text) ||
      (name !== "details" && /[\t\r\n]/.test(text))
    ) {
      throw new ReportInputError("Invalid or oversized field.", 400, name);
    }
    return text || null;
  }

  const memeId = field("meme_id", 128);
  const rawUrl = field("meme_url", 500, true)!;
  let url: URL;
  try {
    if (!/^https?:\/\/[^/\\\s]/i.test(rawUrl) || rawUrl.includes("\\")) throw new Error();
    url = new URL(rawUrl);
    if (url.username || url.password) throw new Error();
    url.hash = "";
    if (url.href.length > 500) throw new Error();
  } catch {
    throw new ReportInputError("Expected an absolute HTTP(S) URL without credentials.", 400, "meme_url");
  }
  const reason = reportReasons.get(field("reason", 100, true)!.toLowerCase().replace(/\s+/g, " "));
  if (!reason) throw new ReportInputError("Unsupported report reason.", 400, "reason");
  const device = field("device_id", 64, true)!.toLowerCase();
  if (!DEVICE_HASH.test(device) && !UUID_V4.test(device)) {
    throw new ReportInputError("Expected a SHA-256 device identifier.", 400, "device_id");
  }
  // Client clocks can be wrong or offline. Accept legacy event times but never store or order by them.
  if (input.timestamp != null && (!Number.isSafeInteger(input.timestamp) || Number(input.timestamp) < 0)) {
    throw new ReportInputError("Expected a nonnegative integer timestamp.", 400, "timestamp");
  }

  return {
    memeId,
    url: url.href,
    reason,
    title: field("meme_title", 150) ?? "UNTITLED",
    author: field("author", 100, true)!,
    source: field("source", 50) ?? "Meme Capsule",
    details: field("details", 300),
    deviceId: DEVICE_HASH.test(device) ? device : await sha256Hex(new TextEncoder().encode(device))
  };
}

// Both subqueries use idx_reports_device_created (037). Old clients could set
// created_at in the future. Ignore those impossible timestamps in the guards.
const duplicateQuery = (aliases: string[]) => `
  SELECT id FROM meme_reports
  WHERE device_id = ? AND created_at > ? AND created_at <= updated_at
    AND meme_id IS ? AND (meme_id IS NOT NULL OR meme_url = ?)
    AND lower(trim(reason)) IN (${aliases.map(() => "?").join(", ")})
  ORDER BY created_at DESC LIMIT 1`;
const quota = `
  SELECT created_at FROM meme_reports
  WHERE device_id = ? AND created_at > ? AND created_at <= updated_at
  ORDER BY created_at DESC LIMIT 1 OFFSET ?`;

export async function recordReport(db: D1Database, report: Awaited<ReturnType<typeof parseReport>>, now: number) {
  const { memeId, url, title, author, source, reason, details, deviceId } = report;
  // Match older labels already in the queue without rewriting submitted evidence.
  const aliases = [...reportReasons].filter(([, canonical]) => canonical === reason).map(([alias]) => alias);
  const duplicate = duplicateQuery(aliases);
  const conditions = [
    deviceId,
    now - DUPLICATE_WINDOW,
    memeId,
    url,
    ...aliases,
    deviceId,
    now - HOUR,
    MAX_REPORTS_PER_HOUR - 1
  ];
  // Check both conditions inside the write statement. Two isolates cannot both
  // admit the same retry or consume the final available slot.
  const created = await db
    .prepare(
      `
    INSERT INTO meme_reports
      (meme_id, meme_url, meme_title, author, source, reason, details, device_id, status, created_at, updated_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?
    WHERE NOT EXISTS (${duplicate}) AND NOT EXISTS (${quota})
    RETURNING id
  `
    )
    .bind(memeId, url, title, author, source, reason, details, deviceId, now, now, ...conditions)
    .first<{ id: number }>();
  if (created) return { reportId: created.id, duplicate: false };

  // Only rejected inserts need a second lookup. Retries get their original ID
  // even when the device quota is full. Never reopen or rewrite the first report.
  const prior = await db
    .prepare(`SELECT (${duplicate}) AS id, (${quota}) AS limited_at`)
    .bind(...conditions)
    .first<{ id: number | null; limited_at: number | null }>();
  if (prior?.id != null) return { reportId: prior.id, duplicate: true };
  if (prior?.limited_at != null)
    return { retryAfter: Math.max(1, Math.ceil((prior.limited_at + HOUR - now) / 1000)) };
  throw new Error("Report write not confirmed");
}
