-- Additive-only indexes for getCorpusSummary() (Consolidated Queries C and E).
-- Strictly preserves all existing tables, columns, rows, and historical migrations.

-- 1. Covering index for draft/archive corpus_status scans & grouped ID ordering without TEMP B-TREE
CREATE INDEX IF NOT EXISTS idx_memes_corpus_id
  ON memes(corpus_status, id);

-- 2. Covering index for per-meme AI evaluation checks (prevents full judge4+state scans)
CREATE INDEX IF NOT EXISTS idx_ingestion_ai_meme_judge_state
  ON ingestion_ai_evaluations(meme_id, judge_key, state);
