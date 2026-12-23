-- Additive Play Console auto-sync, 24h crash-testing stability buffer,
-- and once-per-version FCM notification tracking for app_config.

ALTER TABLE app_config ADD COLUMN package_name TEXT NOT NULL DEFAULT 'com.meme.capsule';
ALTER TABLE app_config ADD COLUMN auto_sync_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE app_config ADD COLUMN auto_enforce_min_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE app_config ADD COLUMN auto_notify_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE app_config ADD COLUMN buffer_hours INTEGER NOT NULL DEFAULT 24;
ALTER TABLE app_config ADD COLUMN notify_title TEXT NOT NULL DEFAULT 'MEME CAPSULE UPDATE LIVE';
ALTER TABLE app_config ADD COLUMN notify_body TEXT NOT NULL DEFAULT 'A fresh Meme Capsule update is live on Google Play. Tap to update!';
ALTER TABLE app_config ADD COLUMN pending_version_code INTEGER;
ALTER TABLE app_config ADD COLUMN pending_version_name TEXT;
ALTER TABLE app_config ADD COLUMN pending_observed_at TEXT;
ALTER TABLE app_config ADD COLUMN play_track_status TEXT;
ALTER TABLE app_config ADD COLUMN play_user_fraction REAL;
ALTER TABLE app_config ADD COLUMN last_synced_at TEXT;
ALTER TABLE app_config ADD COLUMN last_sync_error TEXT;
ALTER TABLE app_config ADD COLUMN last_notified_version_code INTEGER;
ALTER TABLE app_config ADD COLUMN last_notified_at TEXT;
