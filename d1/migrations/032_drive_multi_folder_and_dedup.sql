-- Migration 032: Multi-folder Google Drive source support & safe duplicate audit metadata

ALTER TABLE drive_ingestion_config ADD COLUMN extra_folder_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE drive_ingestion_config ADD COLUMN scan_subfolders INTEGER NOT NULL DEFAULT 1;

ALTER TABLE drive_file_ledger ADD COLUMN match_confidence TEXT;
ALTER TABLE drive_file_ledger ADD COLUMN match_reason TEXT;
ALTER TABLE drive_file_ledger ADD COLUMN matched_meme_id TEXT;

CREATE INDEX IF NOT EXISTS idx_drive_file_ledger_md5 ON drive_file_ledger(md5_checksum);
CREATE INDEX IF NOT EXISTS idx_drive_file_ledger_matched_meme ON drive_file_ledger(matched_meme_id);
