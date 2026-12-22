-- Keep the single timestamp, receipt, identity, consent and deduplication indexes.
-- Rollback is in scripts/rollback-040.sql. No event or audit rows are modified.
CREATE INDEX IF NOT EXISTS idx_meme_state_log_at ON meme_state_log(at);
CREATE INDEX IF NOT EXISTS idx_meme_purge_log_purged_at ON meme_purge_log(purged_at);
DROP INDEX IF EXISTS idx_android_events_timestamp_platform;
DROP INDEX IF EXISTS idx_android_events_timestamp_name;
DROP INDEX IF EXISTS idx_android_events_timestamp_category;
DROP INDEX IF EXISTS idx_android_events_timestamp_session;
