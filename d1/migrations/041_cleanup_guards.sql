-- Requires 036. Fence the interval between the final ownership check and
-- the R2 delete, including retries. Only open jobs participate in the check.
CREATE INDEX IF NOT EXISTS idx_pending_purge_path ON meme_purge_log(storage_path)
  WHERE r2_deleted = 0 AND storage_path IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS cleanup_guard_insert
BEFORE INSERT ON memes
WHEN EXISTS (
  SELECT 1 FROM moderation_jobs j JOIN meme_purge_log p ON p.id = j.purge_id
  WHERE j.status <> 'completed' AND p.r2_deleted = 0 AND (
    p.storage_path = ltrim(NEW.storage_path, '/')
    OR NEW.image_url = j.public_url
    OR substr(NEW.image_url, 1, length(j.public_url) + 1) IN (j.public_url || '?', j.public_url || '#')
    OR NEW.image_url = replace(j.public_url, ' ', '%20')
    OR substr(NEW.image_url, 1, length(replace(j.public_url, ' ', '%20')) + 1)
       IN (replace(j.public_url, ' ', '%20') || '?', replace(j.public_url, ' ', '%20') || '#')
  )
)
BEGIN
  SELECT RAISE(ABORT, 'Media cleanup pending');
END;

CREATE TRIGGER IF NOT EXISTS cleanup_guard_update
BEFORE UPDATE OF storage_path, image_url ON memes
WHEN EXISTS (
  SELECT 1 FROM moderation_jobs j JOIN meme_purge_log p ON p.id = j.purge_id
  WHERE j.status <> 'completed' AND p.r2_deleted = 0 AND (
    p.storage_path = ltrim(NEW.storage_path, '/')
    OR NEW.image_url = j.public_url
    OR substr(NEW.image_url, 1, length(j.public_url) + 1) IN (j.public_url || '?', j.public_url || '#')
    OR NEW.image_url = replace(j.public_url, ' ', '%20')
    OR substr(NEW.image_url, 1, length(replace(j.public_url, ' ', '%20')) + 1)
       IN (replace(j.public_url, ' ', '%20') || '?', replace(j.public_url, ' ', '%20') || '#')
  )
)
BEGIN
  SELECT RAISE(ABORT, 'Media cleanup pending');
END;

-- Preserve the original judge record, including on installations without FK enforcement.
CREATE TRIGGER IF NOT EXISTS cleanup_guard_evidence
BEFORE DELETE ON memes
WHEN EXISTS (SELECT 1 FROM meme_force_removals WHERE meme_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'Protected judge evidence');
END;

CREATE TRIGGER IF NOT EXISTS cleanup_guard_force_removal
BEFORE DELETE ON meme_force_removals
BEGIN
  SELECT RAISE(ABORT, 'Protected judge evidence');
END;
