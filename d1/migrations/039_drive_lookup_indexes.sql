-- Additive. Existing equality lookups still use the original binary indexes.
CREATE INDEX IF NOT EXISTS idx_drive_source_prefix ON memes(source_link COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_drive_filename_prefix ON ingestion_jobs(original_filename COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_drive_uploaded_md5 ON drive_file_ledger(lower(md5_checksum), status)
  WHERE status IN ('uploaded', 'relocated');

-- YYYY-MM-DD_HH-MM-SS_UTC is 23 characters. The parser verifies the slide.
CREATE INDEX IF NOT EXISTS idx_drive_source_timestamp
  ON memes(substr(lower(source_link), instr(lower(source_link), '_utc') - 19, 23))
  WHERE instr(lower(source_link), '_utc') >= 20;
