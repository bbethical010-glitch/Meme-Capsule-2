-- Reproduce the existing D1 report tables on clean databases. Reports deliberately
-- outlive the media they describe: no cascading foreign key to memes.
CREATE TABLE IF NOT EXISTS meme_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meme_id TEXT,
  meme_url TEXT NOT NULL,
  meme_title TEXT NOT NULL,
  author TEXT NOT NULL,
  source TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT,
  device_id TEXT NOT NULL,
  status TEXT DEFAULT 'pending',
  moderator_notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_meme_status ON meme_reports(meme_id, status);
CREATE INDEX IF NOT EXISTS idx_reports_created ON meme_reports(created_at DESC);

CREATE TABLE IF NOT EXISTS content_blacklist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  value TEXT NOT NULL UNIQUE,
  reason TEXT,
  banned_at INTEGER NOT NULL
);

-- Migration 029 owns the purge ledger. Only unfinished report deletions need this index.
CREATE INDEX IF NOT EXISTS idx_report_cleanup_path ON meme_purge_log(storage_path)
  WHERE actor = 'moderation_report' AND r2_deleted = 0;
