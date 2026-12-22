-- Only for reversing 040. Rebuilding event indexes consumes storage and writes.
CREATE INDEX IF NOT EXISTS idx_android_events_timestamp_platform
  ON android_analytics_events(timestamp_utc, platform);

CREATE INDEX IF NOT EXISTS idx_android_events_timestamp_name
  ON android_analytics_events(timestamp_utc, event_name);

CREATE INDEX IF NOT EXISTS idx_android_events_timestamp_category
  ON android_analytics_events(timestamp_utc, category);

CREATE INDEX IF NOT EXISTS idx_android_events_timestamp_session
  ON android_analytics_events(timestamp_utc, session_id);

DROP INDEX IF EXISTS idx_meme_state_log_at;
DROP INDEX IF EXISTS idx_meme_purge_log_purged_at;
