-- Bound duplicate checks and rolling quotas to one device's recent reports.
-- No raw IP, rate counter table, or per-request KV writes.
CREATE INDEX IF NOT EXISTS idx_reports_device_created
  ON meme_reports(device_id, created_at DESC);
