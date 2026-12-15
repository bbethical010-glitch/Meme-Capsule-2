-- Additive-only optimization indexes for Meme Capsule Cloudflare Free-Tier efficiency
-- Strictly preserves all existing data, columns, tables, and historical migrations.

-- 1. Targeted R2 sync lookups (eliminates full-table loadKnownPaths scan in sync-r2.ts)
CREATE INDEX IF NOT EXISTS idx_memes_storage_path
  ON memes(storage_path)
  WHERE storage_path IS NOT NULL;

-- 2. Partial index for Admin Vault NSFW counter without scanning entire corpus
CREATE INDEX IF NOT EXISTS idx_memes_is_nsfw
  ON memes(is_nsfw)
  WHERE is_nsfw = 1;

-- 3. Covering index for public random delivery eliminating TEMP B-TREE sort
CREATE INDEX IF NOT EXISTS idx_memes_delivery_random
  ON memes(corpus_status, is_active, status, is_nsfw, random_key, id);

-- 4. Covering index for consolidated per-judge vote counts & curate/stats
CREATE INDEX IF NOT EXISTS idx_curation_user_status_meme
  ON meme_curation(user_id, corpus_status, meme_id);

-- 5. Covering index for archive unvoted queue_left anti-joins
CREATE INDEX IF NOT EXISTS idx_curation_meme_user_status
  ON meme_curation(meme_id, user_id, corpus_status);
