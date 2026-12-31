import { cacheMode, guardedRead } from "./cacheBudget";
import type { Env } from "./d1r2";
import { getFcmAuth } from "./fcmAuth";
import { sendFcmMessage } from "../api/notifications/_fcm";
import {
  fetchPlayProductionRelease,
  type PlayProductionRelease,
} from "./playConsole";

export interface AndroidAppConfig {
  minVersionCode: number;
  latestVersionCode: number;
  latestVersionName: string;
  forceUpdate: boolean;
  title: string;
  message: string;
  storeUrl: string;
}

export interface PlaySyncSettings {
  packageName: string;
  autoSyncEnabled: boolean;
  autoEnforceMinVersion: boolean;
  autoNotifyEnabled: boolean;
  bufferHours: number;
  notifyTitle: string;
  notifyBody: string;
}

export interface PlaySyncState {
  pendingVersionCode: number | null;
  pendingVersionName: string | null;
  pendingObservedAt: string | null;
  playTrackStatus: string | null;
  playUserFraction: number | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  lastNotifiedVersionCode: number | null;
  lastNotifiedAt: string | null;
}

export interface AppConfigResponsePayload {
  android: AndroidAppConfig;
}

export interface AdminAppConfigRecord extends AppConfigResponsePayload {
  playSync: PlaySyncSettings;
  playState: PlaySyncState;
  updated_at: string | null;
  source: "d1" | "default";
}

export interface PlaySyncResult {
  success: boolean;
  action:
    | "disabled"
    | "no_release"
    | "baseline_recorded"
    | "staged_rollout"
    | "buffering"
    | "halted_cleared"
    | "up_to_date"
    | "notified"
    | "enforced_no_notify";
  dryRun: boolean;
  playRelease: PlayProductionRelease | null;
  buffer: {
    requiredHours: number;
    elapsedHours: number;
    remainingHours: number;
    readyAt: string | null;
  } | null;
  notification: {
    attempted: number;
    sent: number;
    stalePruned: number;
    skippedReason?: string;
  } | null;
  config: AdminAppConfigRecord;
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

export const DEFAULT_PLAY_SYNC_SETTINGS: PlaySyncSettings = {
  packageName: "com.meme.capsule",
  autoSyncEnabled: true,
  autoEnforceMinVersion: false,
  autoNotifyEnabled: true,
  bufferHours: 24,
  notifyTitle: "MEME CAPSULE UPDATE LIVE",
  notifyBody: "A fresh Meme Capsule update is live on Google Play. Tap to update!",
};

export const EMPTY_PLAY_SYNC_STATE: PlaySyncState = {
  pendingVersionCode: null,
  pendingVersionName: null,
  pendingObservedAt: null,
  playTrackStatus: null,
  playUserFraction: null,
  lastSyncedAt: null,
  lastSyncError: null,
  lastNotifiedVersionCode: null,
  lastNotifiedAt: null,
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
  package_name?: string | null;
  auto_sync_enabled?: number | boolean | null;
  auto_enforce_min_version?: number | boolean | null;
  auto_notify_enabled?: number | boolean | null;
  buffer_hours?: number | string | null;
  notify_title?: string | null;
  notify_body?: string | null;
  pending_version_code?: number | string | null;
  pending_version_name?: string | null;
  pending_observed_at?: string | null;
  play_track_status?: string | null;
  play_user_fraction?: number | string | null;
  last_synced_at?: string | null;
  last_sync_error?: string | null;
  last_notified_version_code?: number | string | null;
  last_notified_at?: string | null;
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

const PLAY_SYNC_MIGRATION_COLUMNS: Array<{ name: string; ddl: string }> = [
  { name: "package_name", ddl: "TEXT NOT NULL DEFAULT 'com.meme.capsule'" },
  { name: "auto_sync_enabled", ddl: "INTEGER NOT NULL DEFAULT 1" },
  { name: "auto_enforce_min_version", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { name: "auto_notify_enabled", ddl: "INTEGER NOT NULL DEFAULT 1" },
  { name: "buffer_hours", ddl: "INTEGER NOT NULL DEFAULT 24" },
  { name: "notify_title", ddl: "TEXT NOT NULL DEFAULT 'MEME CAPSULE UPDATE LIVE'" },
  { name: "notify_body", ddl: "TEXT NOT NULL DEFAULT 'A fresh Meme Capsule update is live on Google Play. Tap to update!'" },
  { name: "pending_version_code", ddl: "INTEGER" },
  { name: "pending_version_name", ddl: "TEXT" },
  { name: "pending_observed_at", ddl: "TEXT" },
  { name: "play_track_status", ddl: "TEXT" },
  { name: "play_user_fraction", ddl: "REAL" },
  { name: "last_synced_at", ddl: "TEXT" },
  { name: "last_sync_error", ddl: "TEXT" },
  { name: "last_notified_version_code", ddl: "INTEGER" },
  { name: "last_notified_at", ddl: "TEXT" },
];

function toPositiveInt(value: unknown, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isInteger(num) && num >= 1 ? num : fallback;
}

function toNullablePositiveInt(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isInteger(num) && num >= 1 ? num : null;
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

function toBool(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "number") return value !== 0;
  return Boolean(value);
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

function normalizePlaySyncSettings(row?: AppConfigD1Row | null): PlaySyncSettings {
  if (!row) return { ...DEFAULT_PLAY_SYNC_SETTINGS };
  const rawBuffer = Number(row.buffer_hours);
  const bufferHours = Number.isInteger(rawBuffer) && rawBuffer >= 0 && rawBuffer <= 168
    ? rawBuffer
    : DEFAULT_PLAY_SYNC_SETTINGS.bufferHours;
  return {
    packageName: toNonEmptyString(row.package_name, DEFAULT_PLAY_SYNC_SETTINGS.packageName),
    autoSyncEnabled: toBool(row.auto_sync_enabled, DEFAULT_PLAY_SYNC_SETTINGS.autoSyncEnabled),
    autoEnforceMinVersion: toBool(row.auto_enforce_min_version, DEFAULT_PLAY_SYNC_SETTINGS.autoEnforceMinVersion),
    autoNotifyEnabled: toBool(row.auto_notify_enabled, DEFAULT_PLAY_SYNC_SETTINGS.autoNotifyEnabled),
    bufferHours,
    notifyTitle: toNonEmptyString(row.notify_title, DEFAULT_PLAY_SYNC_SETTINGS.notifyTitle),
    notifyBody: toNonEmptyString(row.notify_body, DEFAULT_PLAY_SYNC_SETTINGS.notifyBody),
  };
}

function normalizePlaySyncState(row?: AppConfigD1Row | null): PlaySyncState {
  if (!row) return { ...EMPTY_PLAY_SYNC_STATE };
  const fraction = row.play_user_fraction === null || row.play_user_fraction === undefined
    ? null
    : Number(row.play_user_fraction);
  return {
    pendingVersionCode: toNullablePositiveInt(row.pending_version_code),
    pendingVersionName: row.pending_version_name ?? null,
    pendingObservedAt: row.pending_observed_at ?? null,
    playTrackStatus: row.play_track_status ?? null,
    playUserFraction: fraction !== null && Number.isFinite(fraction) ? fraction : null,
    lastSyncedAt: row.last_synced_at ?? null,
    lastSyncError: row.last_sync_error ?? null,
    lastNotifiedVersionCode: toNullablePositiveInt(row.last_notified_version_code),
    lastNotifiedAt: row.last_notified_at ?? null,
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

export function validatePlaySyncSettingsInput(
  input: unknown,
  fallback: PlaySyncSettings = DEFAULT_PLAY_SYNC_SETTINGS
): PlaySyncSettings {
  if (!input || typeof input !== "object") return { ...fallback };
  const raw = input as Record<string, unknown>;

  const packageName =
    raw.packageName !== undefined
      ? (typeof raw.packageName === "string" ? raw.packageName.trim() : "")
      : fallback.packageName;
  if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(packageName) || packageName.length > 120) {
    throw new AppConfigValidationError("packageName must be a valid Android application ID (e.g. com.meme.capsule).");
  }

  const autoSyncEnabled =
    raw.autoSyncEnabled !== undefined ? Boolean(raw.autoSyncEnabled) : fallback.autoSyncEnabled;
  const autoEnforceMinVersion =
    raw.autoEnforceMinVersion !== undefined
      ? Boolean(raw.autoEnforceMinVersion)
      : fallback.autoEnforceMinVersion;
  const autoNotifyEnabled =
    raw.autoNotifyEnabled !== undefined ? Boolean(raw.autoNotifyEnabled) : fallback.autoNotifyEnabled;

  const bufferHours =
    raw.bufferHours !== undefined ? Number(raw.bufferHours) : fallback.bufferHours;
  if (!Number.isInteger(bufferHours) || bufferHours < 0 || bufferHours > 168) {
    throw new AppConfigValidationError("bufferHours must be an integer between 0 and 168.");
  }

  const notifyTitle =
    raw.notifyTitle !== undefined
      ? (typeof raw.notifyTitle === "string" ? raw.notifyTitle.trim() : "")
      : fallback.notifyTitle;
  if (!notifyTitle || notifyTitle.length > 100) {
    throw new AppConfigValidationError("notifyTitle must be a non-empty string up to 100 characters.");
  }

  const notifyBody =
    raw.notifyBody !== undefined
      ? (typeof raw.notifyBody === "string" ? raw.notifyBody.trim() : "")
      : fallback.notifyBody;
  if (!notifyBody || notifyBody.length > 240) {
    throw new AppConfigValidationError("notifyBody must be a non-empty string up to 240 characters.");
  }

  return {
    packageName,
    autoSyncEnabled,
    autoEnforceMinVersion,
    autoNotifyEnabled,
    bufferHours,
    notifyTitle,
    notifyBody,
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

  // Zero Schema Drift guard: add Migration 045 columns cleanly if 045 hasn't been executed yet.
  const info = await db.prepare("PRAGMA table_info(app_config)").all<{ name: string }>();
  const existingCols = new Set((info.results || []).map((c) => c.name));
  const missing = PLAY_SYNC_MIGRATION_COLUMNS.filter((col) => !existingCols.has(col.name));
  for (const col of missing) {
    await db.prepare(`ALTER TABLE app_config ADD COLUMN ${col.name} ${col.ddl}`).run();
  }

  ensuredAppConfigDbs.add(db);
}

async function writePublicAppConfigCache(
  env: Partial<Env>,
  android: AndroidAppConfig
): Promise<void> {
  // Migration 049 invalidates in the config transaction. Warm lazily on demand.
  if (!env.ANALYTICS_KV || await cacheMode(env.DB) !== "legacy") return;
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

async function readPublicConfig(db: D1Database): Promise<AppConfigResponsePayload> {
  const row = await db.prepare(
    `SELECT min_version_code, latest_version_code, latest_version_name, force_update, title, message, store_url
     FROM app_config
     WHERE id = ?
     LIMIT 1`
  )
    .bind(ANDROID_CONFIG_ROW_ID)
    .first<AppConfigD1Row>();

  return {
    android: normalizeAndroidAppConfig(row),
  };
}

export async function getPublicAppConfig(env: Partial<Env>): Promise<AppConfigResponsePayload> {
  const kv = env.ANALYTICS_KV;
  const mode = kv ? await cacheMode(env.DB) : "bypass";
  if (kv && mode === "legacy") {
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
    const load = () => readPublicConfig(env.DB!);
    if (mode === "guarded") return await guardedRead(env, APP_CONFIG_KV_KEY, 3600, false, load);
    const payload = await load();

    if (kv && mode === "legacy") {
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

async function readAdminConfigRow(db: D1Database): Promise<AppConfigD1Row | null> {
  return db
    .prepare(
      `SELECT min_version_code, latest_version_code, latest_version_name, force_update, title, message, store_url, updated_at,
              package_name, auto_sync_enabled, auto_enforce_min_version, auto_notify_enabled, buffer_hours,
              notify_title, notify_body, pending_version_code, pending_version_name, pending_observed_at,
              play_track_status, play_user_fraction, last_synced_at, last_sync_error,
              last_notified_version_code, last_notified_at
       FROM app_config
       WHERE id = ?
       LIMIT 1`
    )
    .bind(ANDROID_CONFIG_ROW_ID)
    .first<AppConfigD1Row>();
}

function toAdminRecord(row: AppConfigD1Row | null): AdminAppConfigRecord {
  return {
    android: normalizeAndroidAppConfig(row),
    playSync: normalizePlaySyncSettings(row),
    playState: normalizePlaySyncState(row),
    updated_at: row?.updated_at ?? null,
    source: row ? "d1" : "default",
  };
}

export async function getAdminAppConfig(env: Env): Promise<AdminAppConfigRecord> {
  await ensureAppConfigTable(env.DB);
  const row = await readAdminConfigRow(env.DB);
  return toAdminRecord(row);
}

export async function saveAdminAppConfig(
  env: Env,
  androidInput: unknown,
  playSyncInput?: unknown
): Promise<AdminAppConfigRecord> {
  await ensureAppConfigTable(env.DB);
  const existing = await readAdminConfigRow(env.DB);
  const android = validateAndroidAppConfigInput(androidInput);
  const playSync = validatePlaySyncSettingsInput(
    playSyncInput,
    normalizePlaySyncSettings(existing)
  );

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
       package_name,
       auto_sync_enabled,
       auto_enforce_min_version,
       auto_notify_enabled,
       buffer_hours,
       notify_title,
       notify_body,
       updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       min_version_code = excluded.min_version_code,
       latest_version_code = excluded.latest_version_code,
       latest_version_name = excluded.latest_version_name,
       force_update = excluded.force_update,
       title = excluded.title,
       message = excluded.message,
       store_url = excluded.store_url,
       package_name = excluded.package_name,
       auto_sync_enabled = excluded.auto_sync_enabled,
       auto_enforce_min_version = excluded.auto_enforce_min_version,
       auto_notify_enabled = excluded.auto_notify_enabled,
       buffer_hours = excluded.buffer_hours,
       notify_title = excluded.notify_title,
       notify_body = excluded.notify_body,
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
      playSync.packageName,
      playSync.autoSyncEnabled ? 1 : 0,
      playSync.autoEnforceMinVersion ? 1 : 0,
      playSync.autoNotifyEnabled ? 1 : 0,
      playSync.bufferHours,
      playSync.notifyTitle,
      playSync.notifyBody,
      now
    )
    .run();

  await writePublicAppConfigCache(env, android);
  const savedRow = await readAdminConfigRow(env.DB);
  return toAdminRecord(savedRow);
}

/**
 * Reuses the existing FCM auth + sendFcmMessage transport and notification_tokens table
 * to broadcast a release announcement to active Android devices.
 */
async function dispatchReleaseUpdateFcm(
  env: Env,
  params: {
    title: string;
    body: string;
    versionCode: number;
    versionName: string;
    storeUrl: string;
  }
): Promise<{ attempted: number; sent: number; stalePruned: number }> {
  const auth = await getFcmAuth(env);
  const tokenRows = (
    await env.DB.prepare("SELECT token FROM notification_tokens WHERE is_active = 1").all<{
      token: string;
    }>()
  ).results || [];

  const tokens = tokenRows.map((r) => r.token).filter(Boolean);
  if (tokens.length === 0) {
    return { attempted: 0, sent: 0, stalePruned: 0 };
  }

  let sent = 0;
  const staleTokens: string[] = [];
  const batchSize = 20;

  for (let i = 0; i < tokens.length; i += batchSize) {
    const batch = tokens.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      batch.map((token) =>
        sendFcmMessage(env, auth.accessToken, {
          token,
          projectId: auth.projectId,
          title: params.title,
          body: params.body,
          data: {
            screen: "home",
            action: "update",
            store_url: params.storeUrl,
            version_code: String(params.versionCode),
            version_name: params.versionName,
          },
        })
      )
    );

    results.forEach((result, idx) => {
      if (result.status === "fulfilled") {
        if (result.value.success) {
          sent++;
        } else if (result.value.unregistered) {
          staleTokens.push(batch[idx]);
        }
      }
    });
  }

  if (staleTokens.length > 0) {
    for (let i = 0; i < staleTokens.length; i += 50) {
      const chunk = staleTokens.slice(i, i + 50);
      await env.DB.prepare(
        `UPDATE notification_tokens SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE token IN (${chunk
          .map(() => "?")
          .join(",")})`
      )
        .bind(...chunk)
        .run()
        .catch(() => undefined);
    }
  }

  return { attempted: tokens.length, sent, stalePruned: staleTokens.length };
}

export async function syncPlayConsoleRelease(
  env: Env,
  options: {
    dryRun?: boolean;
    force?: boolean;
    nowMs?: number;
    releaseOverride?: PlayProductionRelease | null;
  } = {}
): Promise<PlaySyncResult> {
  await ensureAppConfigTable(env.DB);
  const current = toAdminRecord(await readAdminConfigRow(env.DB));
  const dryRun = Boolean(options.dryRun);
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (!current.playSync.autoSyncEnabled && !options.force) {
    return {
      success: true,
      action: "disabled",
      dryRun,
      playRelease: null,
      buffer: null,
      notification: null,
      config: current,
    };
  }

  let playRelease: PlayProductionRelease | null;
  try {
    playRelease =
      options.releaseOverride !== undefined
        ? options.releaseOverride
        : await fetchPlayProductionRelease(env, current.playSync.packageName);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Play Console sync failed";
    if (!dryRun) {
      await env.DB.prepare(
        "UPDATE app_config SET last_synced_at = ?, last_sync_error = ? WHERE id = ?"
      )
        .bind(nowIso, errMsg.slice(0, 400), ANDROID_CONFIG_ROW_ID)
        .run();
    }
    throw err;
  }

  if (!playRelease) {
    if (!dryRun) {
      await env.DB.prepare(
        "UPDATE app_config SET last_synced_at = ?, last_sync_error = NULL, play_track_status = NULL, play_user_fraction = NULL WHERE id = ?"
      )
        .bind(nowIso, ANDROID_CONFIG_ROW_ID)
        .run();
    }
    const updated = dryRun ? current : toAdminRecord(await readAdminConfigRow(env.DB));
    return {
      success: true,
      action: "no_release",
      dryRun,
      playRelease: null,
      buffer: null,
      notification: null,
      config: updated,
    };
  }

  // Case 1: Release halted in Play Console -> cancel any pending buffer so no notification or bump goes out
  if (playRelease.status === "halted") {
    if (!dryRun) {
      await env.DB.prepare(
        `UPDATE app_config
         SET pending_version_code = NULL,
             pending_version_name = NULL,
             pending_observed_at = NULL,
             play_track_status = ?,
             play_user_fraction = ?,
             last_synced_at = ?,
             last_sync_error = NULL
         WHERE id = ?`
      )
        .bind(playRelease.status, playRelease.userFraction, nowIso, ANDROID_CONFIG_ROW_ID)
        .run();
    }
    const updated = dryRun ? current : toAdminRecord(await readAdminConfigRow(env.DB));
    return {
      success: true,
      action: "halted_cleared",
      dryRun,
      playRelease,
      buffer: null,
      notification: null,
      config: updated,
    };
  }

  // Case 2: Staged rollout (inProgress < 100%) -> optionally advertise latestVersionCode,
  // but NEVER start the 24h notification/minVersionCode timer until status === 'completed'
  if (playRelease.status === "inProgress") {
    const nextLatestCode = Math.max(current.android.latestVersionCode, playRelease.versionCode);
    const nextLatestName =
      playRelease.versionCode > current.android.latestVersionCode
        ? playRelease.versionName
        : current.android.latestVersionName;
    const latestChanged = nextLatestCode !== current.android.latestVersionCode;

    if (!dryRun) {
      await env.DB.prepare(
        `UPDATE app_config
         SET latest_version_code = ?,
             latest_version_name = ?,
             pending_version_code = NULL,
             pending_version_name = NULL,
             pending_observed_at = NULL,
             play_track_status = ?,
             play_user_fraction = ?,
             last_synced_at = ?,
             last_sync_error = NULL,
             updated_at = CASE WHEN ? = 1 THEN ? ELSE updated_at END
         WHERE id = ?`
      )
        .bind(
          nextLatestCode,
          nextLatestName,
          playRelease.status,
          playRelease.userFraction,
          nowIso,
          latestChanged ? 1 : 0,
          nowIso,
          ANDROID_CONFIG_ROW_ID
        )
        .run();

      if (latestChanged) {
        await writePublicAppConfigCache(env, {
          ...current.android,
          latestVersionCode: nextLatestCode,
          latestVersionName: nextLatestName,
        });
      }
    }

    const updated = dryRun ? current : toAdminRecord(await readAdminConfigRow(env.DB));
    return {
      success: true,
      action: "staged_rollout",
      dryRun,
      playRelease,
      buffer: null,
      notification: null,
      config: updated,
    };
  }

  // Ignore drafts cleanly
  if (playRelease.status !== "completed") {
    if (!dryRun) {
      await env.DB.prepare(
        "UPDATE app_config SET play_track_status = ?, play_user_fraction = ?, last_synced_at = ?, last_sync_error = NULL WHERE id = ?"
      )
        .bind(playRelease.status, playRelease.userFraction, nowIso, ANDROID_CONFIG_ROW_ID)
        .run();
    }
    const updated = dryRun ? current : toAdminRecord(await readAdminConfigRow(env.DB));
    return {
      success: true,
      action: "up_to_date",
      dryRun,
      playRelease,
      buffer: null,
      notification: null,
      config: updated,
    };
  }

  // Case 3: status === 'completed' (100% rolled out on Google Play)
  // First-time baseline guard: if lastNotifiedVersionCode is unset and Play already has <= latestVersionCode
  // (and it wasn't already placed into pending buffer), record baseline without notifying existing users.
  if (
    current.playState.lastNotifiedVersionCode === null &&
    current.playState.pendingVersionCode === null &&
    playRelease.versionCode <= current.android.latestVersionCode
  ) {
    if (!dryRun) {
      await env.DB.prepare(
        `UPDATE app_config
         SET last_notified_version_code = ?,
             play_track_status = ?,
             play_user_fraction = ?,
             last_synced_at = ?,
             last_sync_error = NULL
         WHERE id = ?`
      )
        .bind(
          playRelease.versionCode,
          playRelease.status,
          playRelease.userFraction,
          nowIso,
          ANDROID_CONFIG_ROW_ID
        )
        .run();
    }
    const updated = dryRun ? current : toAdminRecord(await readAdminConfigRow(env.DB));
    return {
      success: true,
      action: "baseline_recorded",
      dryRun,
      playRelease,
      buffer: null,
      notification: null,
      config: updated,
    };
  }

  // Update latestVersionCode immediately when a newer completed build is live on Google Play
  const nextLatestCode = Math.max(current.android.latestVersionCode, playRelease.versionCode);
  const nextLatestName =
    playRelease.versionCode > current.android.latestVersionCode
      ? playRelease.versionName
      : current.android.latestVersionName;
  const latestChanged = nextLatestCode !== current.android.latestVersionCode;

  if (!dryRun && latestChanged) {
    await env.DB.prepare(
      `UPDATE app_config
       SET latest_version_code = ?,
           latest_version_name = ?,
           updated_at = ?
       WHERE id = ?`
    )
      .bind(nextLatestCode, nextLatestName, nowIso, ANDROID_CONFIG_ROW_ID)
      .run();
    await writePublicAppConfigCache(env, {
      ...current.android,
      latestVersionCode: nextLatestCode,
      latestVersionName: nextLatestName,
    });
  }

  // Already notified for this versionCode (or higher)
  if (
    current.playState.lastNotifiedVersionCode !== null &&
    playRelease.versionCode <= current.playState.lastNotifiedVersionCode
  ) {
    if (!dryRun) {
      await env.DB.prepare(
        `UPDATE app_config
         SET pending_version_code = NULL,
             pending_version_name = NULL,
             pending_observed_at = NULL,
             play_track_status = ?,
             play_user_fraction = ?,
             last_synced_at = ?,
             last_sync_error = NULL
         WHERE id = ?`
      )
        .bind(playRelease.status, playRelease.userFraction, nowIso, ANDROID_CONFIG_ROW_ID)
        .run();
    }
    const updated = dryRun ? current : toAdminRecord(await readAdminConfigRow(env.DB));
    return {
      success: true,
      action: "up_to_date",
      dryRun,
      playRelease,
      buffer: null,
      notification: null,
      config: updated,
    };
  }

  // 24-hour crash-testing stability buffer check
  const requiredHours = current.playSync.bufferHours;
  const requiredMs = requiredHours * 3_600_000;
  const observedAtIso =
    current.playState.pendingVersionCode === playRelease.versionCode &&
    current.playState.pendingObservedAt
      ? current.playState.pendingObservedAt
      : nowIso;
  const observedAtMs = Date.parse(observedAtIso);
  const elapsedMs = Number.isFinite(observedAtMs) ? Math.max(0, nowMs - observedAtMs) : 0;
  const readyAtIso = Number.isFinite(observedAtMs)
    ? new Date(observedAtMs + requiredMs).toISOString()
    : null;
  const bufferInfo = {
    requiredHours,
    elapsedHours: Number((elapsedMs / 3_600_000).toFixed(2)),
    remainingHours: Number((Math.max(0, requiredMs - elapsedMs) / 3_600_000).toFixed(2)),
    readyAt: readyAtIso,
  };

  if (elapsedMs < requiredMs) {
    if (!dryRun) {
      await env.DB.prepare(
        `UPDATE app_config
         SET pending_version_code = ?,
             pending_version_name = ?,
             pending_observed_at = ?,
             play_track_status = ?,
             play_user_fraction = ?,
             last_synced_at = ?,
             last_sync_error = NULL
         WHERE id = ?`
      )
        .bind(
          playRelease.versionCode,
          playRelease.versionName,
          observedAtIso,
          playRelease.status,
          playRelease.userFraction,
          nowIso,
          ANDROID_CONFIG_ROW_ID
        )
        .run();
    }
    const updated = dryRun ? current : toAdminRecord(await readAdminConfigRow(env.DB));
    return {
      success: true,
      action: "buffering",
      dryRun,
      playRelease,
      buffer: bufferInfo,
      notification: null,
      config: updated,
    };
  }

  // Buffer window elapsed! Enforce minVersionCode (if opted in) and send FCM notification at most once.
  const nextMinCode = current.playSync.autoEnforceMinVersion
    ? Math.max(current.android.minVersionCode, playRelease.versionCode)
    : current.android.minVersionCode;

  if (dryRun) {
    return {
      success: true,
      action: current.playSync.autoNotifyEnabled ? "notified" : "enforced_no_notify",
      dryRun: true,
      playRelease,
      buffer: bufferInfo,
      notification: current.playSync.autoNotifyEnabled
        ? { attempted: 0, sent: 0, stalePruned: 0, skippedReason: "dry_run" }
        : null,
      config: current,
    };
  }

  const claimRes = await env.DB.prepare(
    `UPDATE app_config
     SET min_version_code = ?,
         latest_version_code = ?,
         latest_version_name = ?,
         pending_version_code = NULL,
         pending_version_name = NULL,
         pending_observed_at = NULL,
         play_track_status = ?,
         play_user_fraction = ?,
         last_synced_at = ?,
         last_sync_error = NULL,
         last_notified_version_code = ?,
         last_notified_at = ?,
         updated_at = ?
     WHERE id = ?
       AND (last_notified_version_code IS NULL OR last_notified_version_code < ?)`
  )
    .bind(
      nextMinCode,
      nextLatestCode,
      nextLatestName,
      playRelease.status,
      playRelease.userFraction,
      nowIso,
      playRelease.versionCode,
      nowIso,
      nowIso,
      ANDROID_CONFIG_ROW_ID,
      playRelease.versionCode
    )
    .run();

  const claimed = Boolean(claimRes.meta?.changes && claimRes.meta.changes > 0);
  if (nextMinCode !== current.android.minVersionCode || latestChanged) {
    await writePublicAppConfigCache(env, {
      ...current.android,
      minVersionCode: nextMinCode,
      latestVersionCode: nextLatestCode,
      latestVersionName: nextLatestName,
    });
  }

  let notificationSummary: PlaySyncResult["notification"] = null;
  if (claimed && current.playSync.autoNotifyEnabled) {
    try {
      const renderedTitle = current.playSync.notifyTitle.replace(/\{version\}/gi, playRelease.versionName);
      const renderedBody = current.playSync.notifyBody.replace(/\{version\}/gi, playRelease.versionName);
      notificationSummary = await dispatchReleaseUpdateFcm(env, {
        title: renderedTitle,
        body: renderedBody,
        versionCode: playRelease.versionCode,
        versionName: playRelease.versionName,
        storeUrl: current.android.storeUrl,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "FCM dispatch failed";
      // Roll back notification claim so it can retry cleanly if FCM auth failed before sending
      await env.DB.prepare(
        `UPDATE app_config
         SET last_notified_version_code = ?,
             last_notified_at = ?,
             last_sync_error = ?
         WHERE id = ? AND last_notified_version_code = ?`
      )
        .bind(
          current.playState.lastNotifiedVersionCode,
          current.playState.lastNotifiedAt,
          errMsg.slice(0, 400),
          ANDROID_CONFIG_ROW_ID,
          playRelease.versionCode
        )
        .run();
      throw err;
    }
  }

  const updated = toAdminRecord(await readAdminConfigRow(env.DB));
  return {
    success: true,
    action: claimed && current.playSync.autoNotifyEnabled ? "notified" : "enforced_no_notify",
    dryRun: false,
    playRelease,
    buffer: bufferInfo,
    notification: notificationSummary,
    config: updated,
  };
}
