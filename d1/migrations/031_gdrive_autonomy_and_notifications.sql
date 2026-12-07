-- Migration 031: Autonomous Google Drive Ingestion Ledger, Config, and Admin Notifications
-- Supports unattended multi-bot Google Drive -> R2 -> Draft -> AI Judge -> Archive automation
-- without overwriting historical corpus or changing existing intake invariants.

CREATE TABLE IF NOT EXISTS drive_ingestion_config (
  id                        TEXT PRIMARY KEY DEFAULT 'default',
  folder_id                 TEXT,
  uploaded_folder_name      TEXT NOT NULL DEFAULT '_Uploaded_Memes',
  skipped_folder_name       TEXT NOT NULL DEFAULT '_Duplicates_Skipped',
  uploaded_folder_id        TEXT,
  skipped_folder_id         TEXT,
  duplicate_action          TEXT NOT NULL DEFAULT 'move_to_skipped'
                            CHECK (duplicate_action IN ('move_to_skipped', 'leave_in_folder')),
  enabled                   INTEGER NOT NULL DEFAULT 1,
  cadence_minutes           INTEGER NOT NULL DEFAULT 15,
  ai_auto_review            INTEGER NOT NULL DEFAULT 1,
  ai_fallback_enabled       INTEGER NOT NULL DEFAULT 1,
  encrypted_service_account TEXT,
  lease_owner               TEXT,
  lease_expires_at          TEXT,
  last_run_at               TEXT,
  last_run_status           TEXT,
  last_run_summary          TEXT,
  updated_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO drive_ingestion_config (id) VALUES ('default');

CREATE TABLE IF NOT EXISTS drive_file_ledger (
  drive_file_id    TEXT PRIMARY KEY,
  folder_id        TEXT NOT NULL,
  file_name        TEXT NOT NULL,
  shortcode        TEXT,
  md5_checksum     TEXT,
  sha256           TEXT,
  byte_size        INTEGER,
  mime_type        TEXT,
  status           TEXT NOT NULL
                   CHECK (status IN ('discovered', 'uploaded', 'relocated', 'duplicate', 'rejected', 'error')),
  meme_id          TEXT,
  job_id           TEXT,
  batch_id         TEXT,
  relocated_folder TEXT,
  error_message    TEXT,
  attempts         INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_drive_ledger_shortcode ON drive_file_ledger(shortcode);
CREATE INDEX IF NOT EXISTS idx_drive_ledger_sha256 ON drive_file_ledger(sha256);
CREATE INDEX IF NOT EXISTS idx_drive_ledger_status ON drive_file_ledger(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS admin_notifications (
  id           TEXT PRIMARY KEY,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  read_at      TEXT,
  severity     TEXT NOT NULL DEFAULT 'info'
               CHECK (severity IN ('success', 'info', 'warning', 'error', 'fatal')),
  category     TEXT NOT NULL,
  title        TEXT NOT NULL,
  message      TEXT NOT NULL,
  batch_id     TEXT,
  details_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_notifications_created ON admin_notifications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_unread ON admin_notifications(read_at, created_at DESC);
