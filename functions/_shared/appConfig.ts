import type { Env } from "./d1r2";

export interface AndroidAppConfig {
  minVersionCode: number;
  latestVersionCode: number;
  latestVersionName: string;
  forceUpdate: boolean;
  title: string;
  message: string;
  storeUrl: string;
}

export interface AppConfigResponsePayload {
  android: AndroidAppConfig;
}

export interface AdminAppConfigRecord extends AppConfigResponsePayload {
  updated_at: string | null;
  source: "d1" | "default";
}

export const APP_CONFIG_KV_KEY = "public:app_config:v1";
const APP_CONFIG_KV_TTL_SECONDS = 300;
const ANDROID_CONFIG_ROW_ID = "android";

export const DEFAULT_ANDROID_APP_CONFIG: AndroidAppConfig = {
  minVersionCode: 31,
  latestVersionCode: 31,
  latestVersionName: "3.9",
  forceUpdate: false,
  title: "UPDATE REQUIRED",
  message: "A required update is live on Google Play. Please update Meme Capsule to continue.",
  storeUrl: "https://play.google.com/store/apps/details?id=com.meme.capsule",
};

type AppConfigD1Row = {
  id?: string;
  min_version_code?: number | string | null;
  latest_version_code?: number | string | null;
  latest_version_name?: string | null;
  force_update?: number | boolean | null;
  title?: string | null;
  message?: string | null;
  store_url?: string | null;
  updated_at?: string | null;
};

export class AppConfigValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "AppConfigValidationError";
    this.status = status;
  }
}

const ensuredAppConfigDbs = new WeakSet<D1Database>();

function toPositiveInt(value: unknown, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isInteger(num) && num >= 1 ? num : fallback;
}

function toNonEmptyString(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function toSafeStoreUrl(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (/^(https:\/\/|market:\/\/)/i.test(trimmed)) return trimmed;
  return fallback;
}

export function normalizeAndroidAppConfig(raw?: Partial<AndroidAppConfig> & AppConfigD1Row | null): AndroidAppConfig {
  if (!raw) return { ...DEFAULT_ANDROID_APP_CONFIG };
  const minVersionCode = toPositiveInt(
    raw.minVersionCode ?? raw.min_version_code,
    DEFAULT_ANDROID_APP_CONFIG.minVersionCode
  );
  const rawLatest = toPositiveInt(
    raw.latestVersionCode ?? raw.latest_version_code,
    DEFAULT_ANDROID_APP_CONFIG.latestVersionCode
  );
  const latestVersionCode = Math.max(minVersionCode, rawLatest);
  const forceRaw = raw.forceUpdate !== undefined ? raw.forceUpdate : raw.force_update;

  return {
    minVersionCode,
    latestVersionCode,
    latestVersionName: toNonEmptyString(
      raw.latestVersionName ?? raw.latest_version_name,
      DEFAULT_ANDROID_APP_CONFIG.latestVersionName
    ),
    forceUpdate: Boolean(typeof forceRaw === "number" ? forceRaw !== 0 : forceRaw),
    title: toNonEmptyString(raw.title, DEFAULT_ANDROID_APP_CONFIG.title),
    message: toNonEmptyString(raw.message, DEFAULT_ANDROID_APP_CONFIG.message),
    storeUrl: toSafeStoreUrl(raw.storeUrl ?? raw.store_url, DEFAULT_ANDROID_APP_CONFIG.storeUrl),
  };
}

export function validateAndroidAppConfigInput(input: unknown): AndroidAppConfig {
  if (!input || typeof input !== "object") {
    throw new AppConfigValidationError("Request body must be a JSON object.");
  }

  const raw = input as Record<string, unknown>;
  const minVersionCode = Number(raw.minVersionCode);
  const latestVersionCode = Number(raw.latestVersionCode);

  if (!Number.isInteger(minVersionCode) || minVersionCode < 1 || minVersionCode > 999_999) {
    throw new AppConfigValidationError("minVersionCode must be an integer between 1 and 999999.");
  }
  if (!Number.isInteger(latestVersionCode) || latestVersionCode < 1 || latestVersionCode > 999_999) {
    throw new AppConfigValidationError("latestVersionCode must be an integer between 1 and 999999.");
  }
  if (latestVersionCode < minVersionCode) {
    throw new AppConfigValidationError("latestVersionCode must be greater than or equal to minVersionCode.");
  }

  const latestVersionName = typeof raw.latestVersionName === "string" ? raw.latestVersionName.trim() : "";
  if (!latestVersionName || latestVersionName.length > 32) {
    throw new AppConfigValidationError("latestVersionName must be a non-empty string up to 32 characters.");
  }

  if (typeof raw.forceUpdate !== "boolean") {
    throw new AppConfigValidationError("forceUpdate must be a boolean.");
  }

  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title || title.length > 120) {
    throw new AppConfigValidationError("title must be a non-empty string up to 120 characters.");
  }

  const message = typeof raw.message === "string" ? raw.message.trim() : "";
  if (!message || message.length > 500) {
    throw new AppConfigValidationError("message must be a non-empty string up to 500 characters.");
  }

  const storeUrl = typeof raw.storeUrl === "string" ? raw.storeUrl.trim() : "";
  if (!storeUrl || storeUrl.length > 300 || !/^(https:\/\/|market:\/\/)/i.test(storeUrl)) {
    throw new AppConfigValidationError("storeUrl must be a valid https:// or market:// URL up to 300 characters.");
  }

  return {
    minVersionCode,
    latestVersionCode,
    latestVersionName,
    forceUpdate: raw.forceUpdate,
    title,
    message,
    storeUrl,
  };
}

export async function ensureAppConfigTable(db: D1Database): Promise<void> {
  if (ensuredAppConfigDbs.has(db)) return;

  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS app_config (
        id TEXT PRIMARY KEY,
        min_version_code INTEGER NOT NULL DEFAULT 31,
        latest_version_code INTEGER NOT NULL DEFAULT 31,
        latest_version_name TEXT NOT NULL DEFAULT '3.9',
        force_update INTEGER NOT NULL DEFAULT 0,
        title TEXT NOT NULL DEFAULT 'UPDATE REQUIRED',
        message TEXT NOT NULL DEFAULT 'A required update is live on Google Play. Please update Meme Capsule to continue.',
        store_url TEXT NOT NULL DEFAULT 'https://play.google.com/store/apps/details?id=com.meme.capsule',
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )
    `),
    db.prepare(`
      INSERT OR IGNORE INTO app_config (
        id,
        min_version_code,
        latest_version_code,
        latest_version_name,
        force_update,
        title,
        message,
        store_url
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      ANDROID_CONFIG_ROW_ID,
      DEFAULT_ANDROID_APP_CONFIG.minVersionCode,
      DEFAULT_ANDROID_APP_CONFIG.latestVersionCode,
      DEFAULT_ANDROID_APP_CONFIG.latestVersionName,
      DEFAULT_ANDROID_APP_CONFIG.forceUpdate ? 1 : 0,
      DEFAULT_ANDROID_APP_CONFIG.title,
      DEFAULT_ANDROID_APP_CONFIG.message,
      DEFAULT_ANDROID_APP_CONFIG.storeUrl
    ),
  ]);

  ensuredAppConfigDbs.add(db);
}

/**
 * Public read path for GET /api/app-config.
 * Checks KV first (0 D1 reads when warm), falls back to D1 app_config if present,
 * and safely returns DEFAULT_ANDROID_APP_CONFIG if D1 is unmigrated or unavailable.
 */
export async function getPublicAppConfig(env: Partial<Env>): Promise<AppConfigResponsePayload> {
  const kv = env.ANALYTICS_KV;
  if (kv) {
    try {
      const cachedRaw = await kv.get(APP_CONFIG_KV_KEY, "text");
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as { android?: Partial<AndroidAppConfig> };
        if (parsed && parsed.android && typeof parsed.android === "object") {
          return { android: normalizeAndroidAppConfig(parsed.android) };
        }
      }
    } catch {
      // Cache read/parse errors fall through safely to D1 / default
    }
  }

  if (!env.DB) {
    return { android: { ...DEFAULT_ANDROID_APP_CONFIG } };
  }

  try {
    const row = await env.DB.prepare(
      `SELECT min_version_code, latest_version_code, latest_version_name, force_update, title, message, store_url
       FROM app_config
       WHERE id = ?
       LIMIT 1`
    )
      .bind(ANDROID_CONFIG_ROW_ID)
      .first<AppConfigD1Row>();

    const payload: AppConfigResponsePayload = {
      android: normalizeAndroidAppConfig(row),
    };

    if (kv) {
      try {
        await kv.put(APP_CONFIG_KV_KEY, JSON.stringify(payload), {
          expirationTtl: APP_CONFIG_KV_TTL_SECONDS,
        });
      } catch {
        // Non-fatal KV write error
      }
    }

    return payload;
  } catch {
    // Zero Schema Drift protection: if app_config table does not exist yet or D1 fails,
    // fail open to safe defaults so existing users are never blocked.
    return { android: { ...DEFAULT_ANDROID_APP_CONFIG } };
  }
}

export async function getAdminAppConfig(env: Env): Promise<AdminAppConfigRecord> {
  await ensureAppConfigTable(env.DB);
  const row = await env.DB.prepare(
    `SELECT min_version_code, latest_version_code, latest_version_name, force_update, title, message, store_url, updated_at
     FROM app_config
     WHERE id = ?
     LIMIT 1`
  )
    .bind(ANDROID_CONFIG_ROW_ID)
    .first<AppConfigD1Row>();

  return {
    android: normalizeAndroidAppConfig(row),
    updated_at: row?.updated_at ?? null,
    source: row ? "d1" : "default",
  };
}

export async function saveAdminAppConfig(
  env: Env,
  input: unknown
): Promise<AdminAppConfigRecord> {
  const android = validateAndroidAppConfigInput(input);
  await ensureAppConfigTable(env.DB);

  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO app_config (
       id,
       min_version_code,
       latest_version_code,
       latest_version_name,
       force_update,
       title,
       message,
       store_url,
       updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       min_version_code = excluded.min_version_code,
       latest_version_code = excluded.latest_version_code,
       latest_version_name = excluded.latest_version_name,
       force_update = excluded.force_update,
       title = excluded.title,
       message = excluded.message,
       store_url = excluded.store_url,
       updated_at = excluded.updated_at`
  )
    .bind(
      ANDROID_CONFIG_ROW_ID,
      android.minVersionCode,
      android.latestVersionCode,
      android.latestVersionName,
      android.forceUpdate ? 1 : 0,
      android.title,
      android.message,
      android.storeUrl,
      now
    )
    .run();

  if (env.ANALYTICS_KV) {
    const cachePayload: AppConfigResponsePayload = { android };
    try {
      await env.ANALYTICS_KV.put(APP_CONFIG_KV_KEY, JSON.stringify(cachePayload), {
        expirationTtl: APP_CONFIG_KV_TTL_SECONDS,
      });
    } catch {
      try {
        await env.ANALYTICS_KV.delete(APP_CONFIG_KV_KEY);
      } catch {
        // Non-fatal
      }
    }
  }

  return {
    android,
    updated_at: now,
    source: "d1",
  };
}
