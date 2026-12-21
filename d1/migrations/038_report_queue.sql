-- Ordinary report pages use (created_at, id) as a stable tie-breaker.
-- Keep the existing creation-time index for unfiltered pages.
CREATE INDEX IF NOT EXISTS idx_reports_status_time
  ON meme_reports(status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_reports_meme_time
  ON meme_reports(meme_id, created_at DESC, id DESC);
