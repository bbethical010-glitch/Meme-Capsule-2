-- Migration 026: Non-repeating scheduled content rotation with repetition telemetry
CREATE TABLE IF NOT EXISTS notification_content_rotation_state (
  schedule_id TEXT PRIMARY KEY REFERENCES notification_schedules(id) ON DELETE CASCADE,
  content_file_id TEXT NOT NULL REFERENCES notification_content_files(id) ON DELETE CASCADE,
  order_json TEXT NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0,
  cycle INTEGER NOT NULL DEFAULT 1,
  last_entry_index INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_notification_rotation_content_file
  ON notification_content_rotation_state (content_file_id);

ALTER TABLE notification_delivery_runs ADD COLUMN content_file_id TEXT;
ALTER TABLE notification_delivery_runs ADD COLUMN selected_entry_index INTEGER;
ALTER TABLE notification_delivery_runs ADD COLUMN selected_entry_cycle INTEGER;
ALTER TABLE notification_delivery_runs ADD COLUMN selected_entry_position INTEGER;
ALTER TABLE notification_delivery_runs ADD COLUMN total_content_entries INTEGER;
ALTER TABLE notification_delivery_runs ADD COLUMN selection_order INTEGER;
ALTER TABLE notification_delivery_runs ADD COLUMN is_repeat INTEGER;
ALTER TABLE notification_delivery_runs ADD COLUMN repeat_gap_occurrences INTEGER;
