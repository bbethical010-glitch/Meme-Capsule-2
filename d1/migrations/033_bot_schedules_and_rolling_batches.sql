-- Migration 033: Rolling 1,000-meme batch tracking, per-bot live schedule heartbeats,
-- and D1 free-tier read-optimization indexes across corpus and ingestion tables.

ALTER TABLE ingestion_batches ADD COLUMN batch_kind TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE ingestion_batches ADD COLUMN max_items INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE ingestion_batches ADD COLUMN batch_sealed INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_ingestion_batches_rolling_open
  ON ingestion_batches(batch_kind, batch_sealed, created_at, id);

CREATE TABLE IF NOT EXISTS bot_schedules (
  bot_key              TEXT PRIMARY KEY,
  display_name         TEXT NOT NULL,
  runner_platform      TEXT NOT NULL,
  enabled              INTEGER NOT NULL DEFAULT 1,
  cadence_seconds      INTEGER NOT NULL DEFAULT 900,
  threshold_trigger    INTEGER NOT NULL DEFAULT 0,
  status               TEXT NOT NULL DEFAULT 'idle'
                       CHECK (status IN ('idle', 'running', 'paused', 'error')),
  lease_owner          TEXT,
  lease_expires_at     TEXT,
  last_started_at      TEXT,
  last_finished_at     TEXT,
  next_run_at          TEXT,
  last_result          TEXT,
  last_error           TEXT,
  run_count            INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO bot_schedules (bot_key, display_name, runner_platform, enabled, cadence_seconds, threshold_trigger, status)
VALUES
  ('drive_collector', 'Drive Collector (Apps Script)', 'apps_script', 1, 900, 0, 'idle'),
  ('ai_curator', 'AI Judge Bot (GitHub Actions)', 'github_actions', 1, 1800, 100, 'idle');

-- High-impact read-reduction indexes for D1 Free Tier (precheck & AI queue queries)
CREATE INDEX IF NOT EXISTS idx_memes_source_link
  ON memes(source_link);
CREATE INDEX IF NOT EXISTS idx_memes_corpus_draft_queue
  ON memes(corpus_status, uploaded_at, id);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_orig_filename
  ON ingestion_jobs(original_filename);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_meme_id
  ON ingestion_jobs(meme_id);
CREATE INDEX IF NOT EXISTS idx_meme_purge_log_content_hash
  ON meme_purge_log(content_hash);
CREATE INDEX IF NOT EXISTS idx_ingestion_ai_eval_judge_state
  ON ingestion_ai_evaluations(judge_key, state, next_attempt_at);
