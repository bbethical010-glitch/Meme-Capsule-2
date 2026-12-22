-- One-time follow-up to 041. Stop writers and verify the exact 011 shape first.
-- Keep the original FK-backed table intact. Its two delete guards follow the
-- rename. New records must outlive the meme and the account that removed it.
ALTER TABLE meme_force_removals RENAME TO meme_force_removals_legacy;
CREATE TRIGGER legacy_force_frozen_insert BEFORE INSERT ON meme_force_removals_legacy
BEGIN SELECT RAISE(ABORT, 'Protected judge evidence'); END;
CREATE TRIGGER legacy_force_frozen_update BEFORE UPDATE ON meme_force_removals_legacy
BEGIN SELECT RAISE(ABORT, 'Protected judge evidence'); END;

CREATE TABLE meme_force_removals (
  id TEXT PRIMARY KEY DEFAULT ('frm-' || hex(randomblob(6))),
  meme_id TEXT NOT NULL UNIQUE,
  title TEXT,
  image_url TEXT,
  storage_path TEXT,
  r2_key TEXT,
  removed_by TEXT NOT NULL,
  removed_by_name TEXT,
  reason TEXT,
  r2_deleted INTEGER NOT NULL DEFAULT 0,
  r2_error TEXT,
  removed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  r2_deleted_at TEXT
);
INSERT INTO meme_force_removals
  SELECT id, meme_id, title, image_url, storage_path, r2_key, removed_by,
         removed_by_name, reason, r2_deleted, r2_error, removed_at, r2_deleted_at
  FROM meme_force_removals_legacy ORDER BY rowid;
CREATE INDEX idx_force_history_at ON meme_force_removals(removed_at);
CREATE INDEX idx_force_history_actor ON meme_force_removals(removed_by);

CREATE TRIGGER force_history_no_delete BEFORE DELETE ON meme_force_removals
BEGIN SELECT RAISE(ABORT, 'Protected judge evidence'); END;
CREATE TRIGGER force_history_identity BEFORE UPDATE OF
  id, meme_id, title, image_url, storage_path, r2_key, removed_by, removed_by_name, reason, removed_at
ON meme_force_removals
BEGIN SELECT RAISE(ABORT, 'Protected judge evidence'); END;
CREATE TRIGGER force_history_parent BEFORE DELETE ON memes
WHEN EXISTS (SELECT 1 FROM meme_force_removals WHERE meme_id = OLD.id)
BEGIN SELECT RAISE(ABORT, 'Protected judge evidence'); END;

CREATE TRIGGER force_receipt_no_delete BEFORE DELETE ON meme_purge_log
WHEN OLD.reason LIKE 'force_remove:%'
BEGIN SELECT RAISE(ABORT, 'Protected force removal receipt'); END;
CREATE TRIGGER force_receipt_identity BEFORE UPDATE OF
  id, meme_id, storage_path, content_hash, reason, actor, detail, purged_at ON meme_purge_log
WHEN OLD.reason LIKE 'force_remove:%'
BEGIN SELECT RAISE(ABORT, 'Protected force removal receipt'); END;
CREATE TRIGGER force_receipt_ack AFTER UPDATE OF r2_deleted ON meme_purge_log
WHEN NEW.reason LIKE 'force_remove:%' AND NEW.r2_deleted = 1 AND OLD.r2_deleted = 0
BEGIN
  UPDATE meme_force_removals SET r2_deleted = 1, r2_deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE meme_id = NEW.meme_id AND r2_deleted = 0 AND removed_at = NEW.purged_at;
END;
