-- Read-only post-migration check for the report desk, public delivery and purge.
-- Expected result: zero rows. Any error means the check is inconclusive.
-- This verifies names and the unique ban key, not all constraints or migration history.
WITH required(table_name, columns_csv) AS (
  VALUES
  ('memes','id,title,status,category,is_active,corpus_status,random_key,is_nsfw,nsfw_flagged_by,storage_path,image_url,content_hash,uploaded_at,media_type,rarity'),
  ('meme_reports','id,meme_id,meme_url,meme_title,author,source,reason,details,device_id,status,moderator_notes,created_at,updated_at'),
  ('content_blacklist','type,value,reason,banned_at'),
  ('meme_purge_log','id,meme_id,actor,reason,detail,storage_path,content_hash,r2_deleted,purged_at'),
  ('moderation_actions','id,report_id,meme_id,actor,action,note,previous_status,next_status,created_at'),
  ('moderation_holds','id,meme_id,report_id,created_at'),
  ('moderation_jobs','purge_id,report_id,object_version,public_url,status,attempts,next_attempt_at,last_error,updated_at'),
  ('meme_curation_final','meme_id,corpus_status'),
  ('meme_curation','meme_id,user_id,corpus_status,updated_at,reviewed_at'),
  ('ai_curation_predictions','meme_id'), ('ai_judge_processed','meme_id'),
  ('ai_cat_decisions','meme_id'), ('cat_decisions','meme_id'), ('cat_consensus','meme_id'),
  ('meme_force_removals','meme_id'), ('meme_events','meme_id'), ('meme_analytics','meme_id'),
  ('meme_daily_stats','meme_id'), ('android_analytics_events','meme_id'), ('analytics_events','meme_id'),
  ('ingestion_jobs','meme_id'), ('ingestion_ai_evaluations','meme_id'),
  ('media_operations','meme_id'), ('curation_legacy_later_votes','meme_id'), ('meme_state_log','meme_id')
), objects(kind, object_name) AS (
  VALUES ('trigger','moderation_actions_no_delete'), ('trigger','moderation_actions_no_update'),
  ('index','idx_actions_report'), ('index','idx_actions_meme'), ('index','idx_actions_delivery'),
  ('index','idx_reports_status_time'), ('index','idx_reports_meme_time'),
  ('index','idx_reports_device_created'), ('index','idx_reports_created'),
  ('index','idx_reports_meme_status'), ('index','idx_report_cleanup_path'),
  ('index','idx_moderation_due'), ('index','idx_moderation_open'),
  ('index','idx_moderation_key'), ('index','idx_moderation_url')
)
SELECT 'missing table or column' AS problem, r.table_name || '.' || field.value AS item
FROM required r, json_each('["' || replace(r.columns_csv,',','","') || '"]') field
WHERE NOT EXISTS (SELECT 1 FROM pragma_table_info(r.table_name) c WHERE c.name = field.value)
UNION ALL
SELECT 'missing ' || kind, object_name FROM objects o
WHERE NOT EXISTS (SELECT 1 FROM sqlite_master m WHERE m.type = o.kind AND m.name = o.object_name)
UNION ALL
SELECT 'missing unique key', 'content_blacklist.value'
WHERE NOT EXISTS (
  SELECT 1 FROM pragma_index_list('content_blacklist') i
  WHERE i."unique" = 1 AND i.partial = 0
    AND (SELECT count(*) FROM pragma_index_info(i.name)) = 1
    AND EXISTS (SELECT 1 FROM pragma_index_info(i.name) col WHERE col.name = 'value')
);
