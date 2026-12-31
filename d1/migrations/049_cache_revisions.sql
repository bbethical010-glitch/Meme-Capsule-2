-- Apply after 048. Only disposable cache metadata is stored here.
-- A NULL token is dirty. Multiple mutations between readers cost one row
-- change per scope. The next reader claims a new, unique token.
CREATE TABLE cache_revisions (
  scope TEXT PRIMARY KEY,
  token TEXT
) WITHOUT ROWID;
INSERT INTO cache_revisions(scope) VALUES ('delivery'),('curation'),('app');

-- Shared across Pages and Workers. Reads are leased in blocks, writes singly.
CREATE TABLE cache_kv_budget (
  component TEXT PRIMARY KEY,
  day TEXT NOT NULL DEFAULT '',
  reads INTEGER NOT NULL DEFAULT 0,
  writes INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
INSERT INTO cache_kv_budget(component) VALUES ('catalog'),('daily'),('app'),('bots');

-- Tie eligibility and vote invalidation to the same transaction as the
-- mutation. A failed operation rolls back its invalidation as well.
CREATE TRIGGER cache_meme_update AFTER UPDATE OF
  corpus_status,is_active,status,is_nsfw,category,image_url,storage_path,title,rarity,uploaded_at,tags,
  source_link,curation_status,media_type,input_method,share_text,rights_note,nsfw_flagged_by
ON memes BEGIN
  UPDATE cache_revisions SET token=NULL WHERE token IS NOT NULL
    AND (scope='curation' OR (scope='delivery' AND (OLD.corpus_status='active' OR NEW.corpus_status='active')));
END;
CREATE TRIGGER cache_meme_insert AFTER INSERT ON memes BEGIN
  UPDATE cache_revisions SET token=NULL WHERE token IS NOT NULL
    AND (scope='curation' OR (scope='delivery' AND NEW.corpus_status='active'));
END;
CREATE TRIGGER cache_meme_delete AFTER DELETE ON memes BEGIN
  UPDATE cache_revisions SET token=NULL WHERE token IS NOT NULL
    AND (scope='curation' OR (scope='delivery' AND OLD.corpus_status='active'));
END;

CREATE TRIGGER cache_vote_insert AFTER INSERT ON meme_curation BEGIN
  UPDATE cache_revisions SET token=NULL WHERE scope='curation' AND token IS NOT NULL;
END;
CREATE TRIGGER cache_vote_update AFTER UPDATE ON meme_curation BEGIN
  UPDATE cache_revisions SET token=NULL WHERE scope='curation' AND token IS NOT NULL;
END;
CREATE TRIGGER cache_vote_delete AFTER DELETE ON meme_curation BEGIN
  UPDATE cache_revisions SET token=NULL WHERE scope='curation' AND token IS NOT NULL;
END;

CREATE TRIGGER cache_final_insert AFTER INSERT ON meme_curation_final BEGIN
  UPDATE cache_revisions SET token=NULL WHERE scope IN ('delivery','curation') AND token IS NOT NULL;
END;
CREATE TRIGGER cache_final_update AFTER UPDATE ON meme_curation_final BEGIN
  UPDATE cache_revisions SET token=NULL WHERE scope IN ('delivery','curation') AND token IS NOT NULL;
END;
CREATE TRIGGER cache_final_delete AFTER DELETE ON meme_curation_final BEGIN
  UPDATE cache_revisions SET token=NULL WHERE scope IN ('delivery','curation') AND token IS NOT NULL;
END;

CREATE TRIGGER cache_app_update AFTER UPDATE OF min_version_code,latest_version_code,
  latest_version_name,force_update,title,message,store_url ON app_config
WHEN OLD.min_version_code IS NOT NEW.min_version_code OR OLD.latest_version_code IS NOT NEW.latest_version_code
  OR OLD.latest_version_name IS NOT NEW.latest_version_name OR OLD.force_update IS NOT NEW.force_update
  OR OLD.title IS NOT NEW.title OR OLD.message IS NOT NEW.message OR OLD.store_url IS NOT NEW.store_url
BEGIN
  UPDATE cache_revisions SET token=NULL WHERE scope='app' AND token IS NOT NULL;
END;
CREATE TRIGGER cache_app_insert AFTER INSERT ON app_config BEGIN
  UPDATE cache_revisions SET token=NULL WHERE scope='app' AND token IS NOT NULL;
END;
CREATE TRIGGER cache_app_delete AFTER DELETE ON app_config BEGIN
  UPDATE cache_revisions SET token=NULL WHERE scope='app' AND token IS NOT NULL;
END;

-- Readers require this last marker before trusting trigger-backed revisions.
INSERT INTO cache_revisions(scope,token) VALUES ('ready','049');
