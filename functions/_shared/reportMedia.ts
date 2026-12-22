import { json, type Env } from "./d1r2";
import { computeSha256 } from "./intake";

type Media = { storage_path: string | null; image_url: string | null };
type Review = Media & {
  meme_id: string;
  content_hash: string | null;
  updated_at: number;
  hold_id: number | null;
};

export type ReviewedObject = { key: string; url: string; version: string };

function webUrl(value: string) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function publicBase(env: Env) {
  const base = webUrl(env.R2_PUBLIC_URL || "");
  if (!base || base.search || base.hash) return null;
  return base.href.replace(/\/+$/, "") + "/";
}

// Match the public catalog's precedence even when deletion is unsafe.
export function canonicalUrl(env: Env, meme: Media) {
  if (meme.image_url) return webUrl(meme.image_url)?.href ?? null;
  const base = publicBase(env);
  const key = meme.storage_path?.replace(/^\/+/, "");
  return base && key ? webUrl(base + key)?.href ?? null : null;
}

export function verifiedObjectUrl(env: Env, key: string) {
  const base = publicBase(env);
  if (!base || !key || key.startsWith("/") || /[?#\\\x00-\x1f]/.test(key)) return null;
  const url = webUrl(base + key);
  // Reject traversal, escaped separators and keys changed by URL normalization.
  if (!url || !url.href.startsWith(base)) return null;
  try {
    return decodeURIComponent(url.href.slice(base.length)) === key ? base + key : null;
  } catch {
    return null;
  }
}

// null means ambiguous. An external URL with no storage path is catalog-only.
export function targetFor(env: Env, meme: Media) {
  const base = publicBase(env);
  const preview = canonicalUrl(env, meme);
  if (!base || !preview) return null;
  let key = meme.storage_path?.replace(/^\/+/, "");
  if (!key) {
    if (meme.storage_path) return null;
    if (!preview.startsWith(base)) return { preview, object: null };
    try {
      key = decodeURIComponent(preview.slice(base.length));
    } catch {
      return null;
    }
  }
  const url = verifiedObjectUrl(env, key);
  if (!url || new URL(url).href !== preview) return null;
  return { preview, object: { key, url } };
}

function fingerprint(id: string, row: Review, preview: string, version: string | null) {
  return computeSha256(new TextEncoder().encode(JSON.stringify([
    id, row.meme_id, row.updated_at, row.hold_id, row.storage_path, row.image_url, row.content_hash, preview, version
  ])));
}

const unavailable = () => json({ error: "Cannot verify the stored media. Check storage and retry." }, { status: 503 });
const ambiguous = () => json({ error: "Cannot match the public preview to storage. Check the media URLs." }, { status: 409 });

// GET returns the bytes and revision from the same R2 read. Never fetch an
// arbitrary external URL on the server or issue an R2 request per list row.
export async function openReview(env: Env, id: string) {
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
    return json({ error: "Invalid report id." }, { status: 400 });
  }
  const row = await env.DB.prepare(
    `SELECT r.meme_id, r.updated_at, h.id AS hold_id, m.storage_path, m.image_url, m.content_hash
     FROM meme_reports r JOIN memes m ON m.id = r.meme_id
     LEFT JOIN moderation_holds h ON h.meme_id = r.meme_id WHERE r.id = ?`
  ).bind(id).first<Review>();
  if (!row) return json({ error: "Report target unavailable." }, { status: 404 });
  const target = targetFor(env, row);
  if (!target) return ambiguous();
  if (target.object && !env.MEMES_BUCKET) return unavailable();
  const object = target.object ? await env.MEMES_BUCKET.get(target.object.key).catch(() => null) : null;
  if (target.object && !object?.version) return unavailable();
  return new Response(object?.body ?? null, {
    status: object ? 200 : 204,
    headers: {
      "X-Report-Review": await fingerprint(id, row, target.preview, object?.version ?? null),
      "Content-Type": "application/octet-stream",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export async function verifyReview(env: Env, id: string, row: Review, revision: unknown):
  Promise<ReviewedObject | null | Response> {
  const target = targetFor(env, row);
  if (!target) return ambiguous();
  const changed = () => json({ error: "Media or decision changed. Refresh and review again." }, { status: 409 });
  if (typeof revision !== "string" || !/^[0-9a-f]{64}$/.test(revision)) return changed();
  if (target.object && !env.MEMES_BUCKET) return unavailable();
  const object = target.object ? await env.MEMES_BUCKET.head(target.object.key).catch(() => null) : null;
  if (target.object && !object?.version) return unavailable();
  if (revision !== await fingerprint(id, row, target.preview, object?.version ?? null)) return changed();
  return object && target.object ? { ...target.object, version: object.version } : null;
}
