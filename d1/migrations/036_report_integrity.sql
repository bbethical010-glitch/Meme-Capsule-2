-- A hold affects delivery only. It cannot approve, exclude or alter votes.
CREATE TABLE IF NOT EXISTS moderation_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meme_id TEXT NOT NULL UNIQUE REFERENCES memes(id) ON DELETE CASCADE,
  report_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Deliberately survives removal of the target and expiration of purge receipts.
CREATE TABLE IF NOT EXISTS moderation_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id INTEGER NOT NULL,
  meme_id TEXT,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  previous_status TEXT,
  next_status TEXT,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_actions_report ON moderation_actions(report_id, id);
CREATE INDEX IF NOT EXISTS idx_actions_meme ON moderation_actions(meme_id, id);
CREATE INDEX IF NOT EXISTS idx_actions_delivery ON moderation_actions(id)
  WHERE action IN ('quarantine','restore','mark_nsfw','archive_meme','blacklist_meme');
CREATE TRIGGER IF NOT EXISTS moderation_actions_no_update
BEFORE UPDATE ON moderation_actions BEGIN
  SELECT RAISE(ABORT, 'Moderation history is append only');
END;
CREATE TRIGGER IF NOT EXISTS moderation_actions_no_delete
BEFORE DELETE ON moderation_actions BEGIN
  SELECT RAISE(ABORT, 'Moderation history is append only');
END;

-- next_attempt_at doubles as the expiry of a running lease. Times are Unix ms.
CREATE TABLE IF NOT EXISTS moderation_jobs (
  purge_id INTEGER PRIMARY KEY REFERENCES meme_purge_log(id) ON DELETE CASCADE,
  report_id INTEGER,
  object_version TEXT,
  public_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','completed','blocked')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moderation_due ON moderation_jobs(next_attempt_at)
  WHERE status IN ('pending','running');
CREATE INDEX IF NOT EXISTS idx_moderation_open ON moderation_jobs(purge_id)
  WHERE status <> 'completed';
CREATE INDEX IF NOT EXISTS idx_moderation_key ON memes(ltrim(storage_path, '/')) WHERE storage_path IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_moderation_url ON memes(image_url) WHERE image_url IS NOT NULL;

-- Older receipts have no trusted object version. Recovery can acknowledge an
-- absent object but must never automatically delete an unverified object.
INSERT OR IGNORE INTO moderation_jobs(purge_id, report_id, updated_at)
SELECT id, CASE WHEN json_valid(detail) THEN CAST(json_extract(detail, '$.report_id') AS INTEGER) END,
       unixepoch() * 1000
FROM meme_purge_log
WHERE actor = 'moderation_report' AND r2_deleted = 0 AND length(storage_path) > 0;
