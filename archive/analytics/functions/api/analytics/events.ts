import type { PagesFunction } from "../../../../../functions/_shared/pages";
import { json, type Env as BaseEnv } from "../../../../../functions/_shared/d1r2";
import { FUTURE_EVENT_TOLERANCE_MINUTES, LIVE_PROPERTY_KEYS } from "../../_shared/liveAnalytics";
import { consumeMemoryRateLimit } from "../../../../../functions/_shared/rateLimitMemory";

type Env = BaseEnv & {
  ANALYTICS_APP_TOKEN?: string;
  ANALYTICS_APP_TOKEN_PREVIOUS?: string;
  ANALYTICS_MAX_EVENTS_PER_INSTALL_HOUR?: string;
};

const EVENT_NAMES = new Set([
  "app_open", "app_background", "session_start", "session_end", "meme_view",
  "meme_like", "meme_share", "meme_save", "meme_scroll", "category_click",
  "onboarding_complete", "profile_open", "subscription_click", "screen_view",
  "feed_refresh", "meme_reported", "ad_impression", "ad_reward_viewed",
  "retention_checkin"
]);

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const UUID_RE = /^[0-9a-f-]{16,64}$/i;
const MAX_BATCH_SIZE = 200;
const MAX_EVENT_BYTES = 8_192;
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_SECONDS = 10 * 60;
const RATE_LIMIT_PER_IP = 1200;
const RATE_LIMIT_PER_TOKEN = 600;
const MAX_INSTALL_EVENTS_PER_HOUR = 1500;
const MAX_SCALAR_PROPERTY_LENGTH = 128;

type RateLimitResult = {
  allowed: boolean;
  retryAfterSeconds: number;
};

type AndroidEvent = {
  schema_version: 1;
  event_id: string;
  event_name: string;
  user_hash: string;
  session_id: string;
  timestamp_utc: string;
  platform: "android";
  app_version: string;
  os_version?: string;
  country?: string;
  meme_id?: string;
  category?: string;
  source_channel?: string;
  screen_name?: string;
  properties?: Record<string, unknown>;
  consent_status: "granted";
  consent_version?: string;
};

type EventRequest = { events: AndroidEvent[] };

function validateEvent(event: AndroidEvent, index: number): string | null {
  if (!event || typeof event !== "object") return `events[${index}] must be an object.`;
  if (event.schema_version !== 1) return `events[${index}].schema_version must be 1.`;
  if (!event.event_id || !UUID_RE.test(event.event_id)) return `events[${index}].event_id is invalid.`;
  if (!event.event_name || !EVENT_NAMES.has(event.event_name)) return `events[${index}].event_name is not supported.`;
  if (!event.user_hash || !HEX_64_RE.test(event.user_hash)) return `events[${index}].user_hash must be SHA-256.`;
  if (!event.session_id || !UUID_RE.test(event.session_id)) return `events[${index}].session_id is invalid.`;
  if (event.platform !== "android") return `events[${index}].platform must be android.`;
  if (!event.app_version || !/^[0-9A-Za-z.+_-]{1,32}$/.test(event.app_version)) return `events[${index}].app_version is invalid.`;
  if (event.consent_status !== "granted") return `events[${index}] requires granted consent.`;
  if (event.consent_version !== undefined &&
      (typeof event.consent_version !== "string" || !/^[a-zA-Z0-9._-]{1,32}$/.test(event.consent_version))) {
    return `events[${index}].consent_version is invalid.`;
  }
  for (const [field, value] of Object.entries({
    os_version: event.os_version,
    country: event.country,
    meme_id: event.meme_id,
    category: event.category,
    source_channel: event.source_channel,
    screen_name: event.screen_name
  })) {
    if (value !== undefined && (typeof value !== "string" || value.length > 128)) {
      return `events[${index}].${field} is invalid.`;
    }
  }

  const timestamp = Date.parse(event.timestamp_utc);
  if (!Number.isFinite(timestamp) || Date.now() - timestamp > MAX_CLOCK_SKEW_MS) {
    return `events[${index}].timestamp_utc is invalid or outside the allowed clock window.`;
  }

  if (event.properties !== undefined) {
    if (!event.properties || typeof event.properties !== "object" || Array.isArray(event.properties)) {
      return `events[${index}].properties must be an object.`;
    }
    for (const [key, value] of Object.entries(event.properties)) {
      if (!LIVE_PROPERTY_KEYS.has(key)) return `events[${index}].properties contains an unsupported key.`;
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
        return `events[${index}].properties values must be scalar.`;
      }
      if (typeof value === "string" && value.length > MAX_SCALAR_PROPERTY_LENGTH) {
        return `events[${index}].properties value is too long.`;
      }
    }
    const serializedProperties = JSON.stringify(event.properties);
    if (serializedProperties.length > MAX_EVENT_BYTES) {
      return `events[${index}].properties is too large.`;
    }
  }
  return null;
}

const getClientIp = (request: Request) =>
  request.headers.get("CF-Connecting-IP") || "unknown";

const digest = async (value: string): Promise<string> => {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const constantTimeEqual = (left: string, right: string): boolean => {
  const size = Math.max(left.length, right.length);
  let difference = left.length ^ right.length;
  for (let index = 0; index < size; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
};

const consumeRateLimit = (
  key: string,
  limit: number
): RateLimitResult => {
  const res = consumeMemoryRateLimit(`analytics:${key}`, limit, RATE_LIMIT_WINDOW_SECONDS);
  return {
    allowed: res.allowed,
    retryAfterSeconds: res.retryAfterSeconds,
  };
};

// Only abnormal / failure counters write to KV; healthy 'accepted' totals are read from D1 android_live_minute
const recordMetric = async (
  kv: KVNamespace | undefined,
  metric: "rejected" | "unauthorized" | "unauthorized_missing_token" | "unauthorized_unknown_token" | "rate_limited" | "quota" | "future_timestamp" | "rollup_failed"
) => {
  if (!kv) return;
  try {
    const bucket = Math.floor(Date.now() / 3600000);
    const key = `analytics:metric:${bucket}:${metric}`;
    const current = Number.parseInt(await kv.get(key) || "0", 10);
    await kv.put(key, String((Number.isFinite(current) ? current : 0) + 1), {
      expirationTtl: 8 * 24 * 60 * 60
    });
  } catch (error) {
    console.error("Analytics metric write failed:", error instanceof Error ? error.message : "unknown error");
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.ANALYTICS_APP_TOKEN) {
      await recordMetric(env.ANALYTICS_KV, "unauthorized_missing_token");
      return json({ error: "Analytics app ingestion is not configured." }, { status: 503 });
    }
    if (!request.headers.get("Content-Type")?.toLowerCase().includes("application/json")) {
      await recordMetric(env.ANALYTICS_KV, "rejected");
      return json({ error: "Content-Type must be application/json." }, { status: 415 });
    }
    const suppliedToken = request.headers.get("X-Analytics-App-Token") || "";
    const tokenAccepted = constantTimeEqual(suppliedToken, env.ANALYTICS_APP_TOKEN)
      || Boolean(env.ANALYTICS_APP_TOKEN_PREVIOUS && constantTimeEqual(suppliedToken, env.ANALYTICS_APP_TOKEN_PREVIOUS));
    if (!tokenAccepted) {
      await recordMetric(env.ANALYTICS_KV, "unauthorized_unknown_token");
      return json({ error: "Unauthorized analytics client." }, { status: 401 });
    }

    const contentLength = Number.parseInt(request.headers.get("Content-Length") || "", 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
      await recordMetric(env.ANALYTICS_KV, "rejected");
      return json({ error: "Analytics request body is too large." }, { status: 413 });
    }

    const tokenKey = await digest(suppliedToken);
    const ipKey = await digest(getClientIp(request));
    const ipLimit = consumeRateLimit(`ip:${ipKey}`, RATE_LIMIT_PER_IP);
    const tokenLimit = consumeRateLimit(`token:${tokenKey}`, RATE_LIMIT_PER_TOKEN);
    if (!ipLimit.allowed || !tokenLimit.allowed) {
      await recordMetric(env.ANALYTICS_KV, "rate_limited");
      const retryAfterSeconds = Math.max(ipLimit.retryAfterSeconds, tokenLimit.retryAfterSeconds);
      return json(
        { error: "Analytics ingestion rate limit exceeded." },
        { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
      );
    }

    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      await recordMetric(env.ANALYTICS_KV, "rejected");
      return json({ error: "Analytics request body is too large." }, { status: 413 });
    }

    let body: EventRequest;
    try {
      body = JSON.parse(rawBody) as EventRequest;
    } catch {
      await recordMetric(env.ANALYTICS_KV, "rejected");
      return json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    if (!body || !Array.isArray(body.events) || body.events.length === 0 || body.events.length > MAX_BATCH_SIZE) {
      await recordMetric(env.ANALYTICS_KV, "rejected");
      return json({ error: `events must contain 1-${MAX_BATCH_SIZE} items.` }, { status: 400 });
    }

    for (let index = 0; index < body.events.length; index += 1) {
      const error = validateEvent(body.events[index], index);
      if (error) {
        await recordMetric(env.ANALYTICS_KV, "rejected");
        return json({ error }, { status: 400 });
      }
    }

    const receivedAt = new Date().toISOString();
    const maxInstallEvents = Number.parseInt(env.ANALYTICS_MAX_EVENTS_PER_INSTALL_HOUR || "", 10) || MAX_INSTALL_EVENTS_PER_HOUR;
    // One entry per event ID, preserving the first occurrence in the request.
    const seen = new Set<string>();
    const unique = body.events.filter(event => {
      if (seen.has(event.event_id)) return false;
      seen.add(event.event_id);
      return true;
    });
    const cutoff = new Date(Date.parse(receivedAt) - 3600_000).toISOString();
    const latest = Date.parse(receivedAt) + FUTURE_EVENT_TOLERANCE_MINUTES * 60_000;
    const rows = JSON.stringify(unique.map(event => [
      event.event_id, event.user_hash, event.app_version, event.event_name,
      Date.parse(event.timestamp_utc) <= latest ? new Date(event.timestamp_utc).toISOString().slice(0, 16) : null
    ]));
    // Both rollups see the same pre-insert event IDs inside the D1 transaction.
    // Each event lookup uses the unique index, including lost-response replays.
    const fresh = `
      WITH fresh AS (
        SELECT value AS item FROM json_each(?)
        WHERE NOT EXISTS (
          SELECT 1 FROM android_analytics_events WHERE event_id = json_extract(value, '$[0]')
        )
      )`;
    // The NOT NULL constraint in 021 aborts the entire batch on overflow.
    // This serializes quota admission with the raw writes, even across isolates.
    const reserve = env.DB.prepare(`${fresh}
      INSERT INTO android_live_presence (user_hash, first_seen_at, last_seen_at, app_version, window_start, window_events)
      SELECT json_extract(item, '$[1]'), ?, ?, json_extract(item, '$[2]'), ?,
             CASE WHEN COUNT(*) <= ? THEN COUNT(*) END
      FROM fresh WHERE 1 GROUP BY json_extract(item, '$[1]')
      ON CONFLICT(user_hash) DO UPDATE SET
        last_seen_at = MAX(last_seen_at, excluded.last_seen_at),
        app_version = CASE WHEN excluded.last_seen_at >= last_seen_at THEN excluded.app_version ELSE app_version END,
        window_start = CASE WHEN julianday(window_start) >= julianday(?) THEN window_start ELSE excluded.window_start END,
        window_events = CASE
          WHEN julianday(window_start) < julianday(?) THEN excluded.window_events
          WHEN window_events + excluded.window_events <= ? THEN window_events + excluded.window_events
        END
    `).bind(rows, receivedAt, receivedAt, receivedAt, maxInstallEvents, cutoff, cutoff, maxInstallEvents);
    const minutes = env.DB.prepare(`${fresh}
      INSERT INTO android_live_minute (minute_utc, event_name, event_count)
      SELECT json_extract(item, '$[4]'), json_extract(item, '$[3]'), COUNT(*)
      FROM fresh WHERE json_extract(item, '$[4]') IS NOT NULL GROUP BY 1, 2
      ON CONFLICT(minute_utc, event_name) DO UPDATE SET event_count = event_count + excluded.event_count
    `).bind(rows);
    const statements = unique.map((event) => env.DB.prepare(`
      INSERT INTO android_analytics_events (
        schema_version, event_id, event_name, user_hash, session_id, timestamp_utc, platform,
        app_version, os_version, country, meme_id, category, source_channel,
        screen_name, properties_json, consent_status, consent_version, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(event_id) DO NOTHING
    `).bind(
      event.schema_version,
      event.event_id,
      event.event_name,
      event.user_hash,
      event.session_id,
      new Date(event.timestamp_utc).toISOString(),
      event.platform,
      event.app_version,
      event.os_version || null,
      event.country || null,
      event.meme_id || null,
      event.category || null,
      event.source_channel || null,
      event.screen_name || null,
      JSON.stringify(event.properties || {}),
      event.consent_status,
      event.consent_version || "v1",
      receivedAt
    ));

    let results: D1Result[];
    try {
      results = await env.DB.batch([reserve, minutes, ...statements]);
    } catch (error) {
      if (!/NOT NULL constraint failed: android_live_presence\.window_events/i.test(String(error))) throw error;
      await recordMetric(env.ANALYTICS_KV, "quota");
      return json({ error: "Analytics install event quota exceeded." }, {
        status: 429, headers: { "Retry-After": "3600" }
      });
    }
    const accepted = results.slice(2).reduce((count, result) => count + result.meta.changes, 0);
    if (unique.some((event, i) => Date.parse(event.timestamp_utc) > latest && results[i + 2].meta.changes)) {
      await recordMetric(env.ANALYTICS_KV, "future_timestamp");
    }
    return json({ success: true, accepted, rejected: body.events.length - accepted, message: "events processed" });
  } catch (error) {
    console.error("Android analytics ingestion error:", error instanceof Error ? error.message : error);
    await recordMetric(env.ANALYTICS_KV, "rejected");
    return json({ error: "Analytics ingestion failed." }, { status: 500 });
  }
};
