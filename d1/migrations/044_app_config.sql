-- Remote Android App Version Gate configuration (v3.9 / versionCode 31 baseline)
-- Enables updating minVersionCode / latestVersionCode / forceUpdate from D1 or /admin
-- without redeploying Cloudflare Pages Functions.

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
);

INSERT OR IGNORE INTO app_config (
  id,
  min_version_code,
  latest_version_code,
  latest_version_name,
  force_update,
  title,
  message,
  store_url
) VALUES (
  'android',
  31,
  31,
  '3.9',
  0,
  'UPDATE REQUIRED',
  'A required update is live on Google Play. Please update Meme Capsule to continue.',
  'https://play.google.com/store/apps/details?id=com.meme.capsule'
);
