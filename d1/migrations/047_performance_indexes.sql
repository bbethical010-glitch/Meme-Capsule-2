-- Additive, idempotent performance indexes for hot delivery, curation,
-- admin vault, moderation, categorisation, and analytics queries.
-- Strictly preserves all existing tables, columns, rows, and historical migrations.

-- 1. Delivery & Admin Vault filtering/sorting on memes
CREATE INDEX IF NOT EXISTS idx_memes_active_nsfw_random
  ON memes(is_active, is_nsfw, random_key, id);

CREATE INDEX IF NOT EXISTS idx_memes_corpus_nsfw_uploaded
  ON memes(corpus_status, is_nsfw, uploaded_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_memes_nsfw_uploaded
  ON memes(is_nsfw, uploaded_at DESC, id);

-- 2. meme_analytics ranking & engagement covering indexes
CREATE INDEX IF NOT EXISTS idx_analytics_likes
  ON meme_analytics(like_count DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_shares
  ON meme_analytics(share_count DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_downloads
  ON meme_analytics(download_count DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_avg_time
  ON meme_analytics(avg_time_on_meme_ms DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_skip
  ON meme_analytics(skip_rate DESC, skip_count DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_views_engagement
  ON meme_analytics(view_count, engagement_score DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_views_last_seen
  ON meme_analytics(view_count, last_seen_at);

-- 3. meme_events composite indexes
CREATE INDEX IF NOT EXISTS idx_meme_events_meme_type_ts
  ON meme_events(meme_id, event_type, timestamp);

CREATE INDEX IF NOT EXISTS idx_meme_events_type_ts
  ON meme_events(event_type, timestamp);

-- 4. meme_reports duplicate-check lookup
CREATE INDEX IF NOT EXISTS idx_reports_device_meme_url_created
  ON meme_reports(device_id, meme_id, meme_url, created_at DESC);

-- 5. Categorisation judge & superadmin overview indexes
CREATE INDEX IF NOT EXISTS idx_cat_decisions_user_skipped
  ON cat_decisions(user_id, skipped);

CREATE INDEX IF NOT EXISTS idx_cat_decisions_decided_at
  ON cat_decisions(decided_at DESC);

CREATE INDEX IF NOT EXISTS idx_cat_consensus_resolved
  ON cat_consensus(is_resolved, final_category);

CREATE INDEX IF NOT EXISTS idx_cat_consensus_disagree
  ON cat_consensus(judge_count, final_category, confidence_score);
