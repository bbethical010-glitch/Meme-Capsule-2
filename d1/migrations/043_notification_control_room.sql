-- One-time additive upgrade. Apply after 023, 024, 026 (rotation) and 030.
-- Never use this migration as a switch to turn on production sends.
CREATE TABLE notification_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), paused INTEGER NOT NULL DEFAULT 1,
 stopped INTEGER NOT NULL DEFAULT 1, migrated INTEGER NOT NULL DEFAULT 0,
 revision INTEGER NOT NULL DEFAULT 1, checked_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO notification_settings(id,migrated)
 SELECT 1, CASE WHEN EXISTS(SELECT 1 FROM notification_content_files)
 OR EXISTS(SELECT 1 FROM notification_schedules) THEN 0 ELSE 1 END;

CREATE TABLE notification_collections (
 id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
 manual INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
 source_file TEXT UNIQUE REFERENCES notification_content_files(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO notification_collections(id,name,manual) VALUES
 ('morning','Morning',0),('afternoon','Afternoon',0),('night','Night',0),
 ('misc','Miscellaneous',0),('announcements','Announcements',1);

ALTER TABLE notification_messages ADD COLUMN collection_id TEXT REFERENCES notification_collections(id);
ALTER TABLE notification_messages ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notification_messages ADD COLUMN deep_link TEXT;
ALTER TABLE notification_messages ADD COLUMN expires_at INTEGER;
ALTER TABLE notification_messages ADD COLUMN source_index INTEGER;
UPDATE notification_messages SET collection_id='misc';
CREATE INDEX idx_nc_messages ON notification_messages(collection_id,archived,is_active,created_at);
CREATE INDEX idx_nc_exact ON notification_messages(title,body);
CREATE UNIQUE INDEX idx_nc_source ON notification_messages(collection_id,source_index) WHERE source_index IS NOT NULL;

ALTER TABLE notification_schedules ADD COLUMN name TEXT;
ALTER TABLE notification_schedules ADD COLUMN collection_id TEXT REFERENCES notification_collections(id);
ALTER TABLE notification_schedules ADD COLUMN fallback_collection TEXT REFERENCES notification_collections(id);
ALTER TABLE notification_schedules ADD COLUMN fallback_message TEXT REFERENCES notification_messages(id);
ALTER TABLE notification_schedules ADD COLUMN starts TEXT;
ALTER TABLE notification_schedules ADD COLUMN ends TEXT;
ALTER TABLE notification_schedules ADD COLUMN repeats INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notification_schedules ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_nc_enabled ON notification_schedules(archived,is_enabled,time_local);

-- Preserve order and consumption against stable IDs, independent of array indexes.
CREATE TABLE notification_cycles (
 schedule_id TEXT NOT NULL REFERENCES notification_schedules(id),
 collection_id TEXT NOT NULL REFERENCES notification_collections(id),
 cycle INTEGER NOT NULL, previous TEXT, initial_order TEXT,
 PRIMARY KEY(schedule_id,collection_id)
);
CREATE TABLE notification_usage (
 schedule_id TEXT NOT NULL, collection_id TEXT NOT NULL, message_id TEXT NOT NULL,
 cycle INTEGER NOT NULL, outcome TEXT NOT NULL, used_at INTEGER,
 PRIMARY KEY(schedule_id,collection_id,message_id)
);
CREATE INDEX idx_nc_usage ON notification_usage(message_id,outcome);
CREATE TABLE notification_dispatches (
 id TEXT PRIMARY KEY, schedule_id TEXT, occurrence TEXT, message_id TEXT, collection_id TEXT,
 cycle INTEGER, day TEXT NOT NULL, scheduled_at INTEGER NOT NULL, attempted_at INTEGER,
 deadline INTEGER NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
 title TEXT NOT NULL, body TEXT NOT NULL, screen TEXT NOT NULL, deep_link TEXT,
 audience TEXT NOT NULL, topic TEXT, attempts INTEGER NOT NULL DEFAULT 0,
 accepted INTEGER NOT NULL DEFAULT 0, attempted INTEGER NOT NULL DEFAULT 0,
 last_recipient INTEGER NOT NULL DEFAULT 0, max_recipient INTEGER NOT NULL DEFAULT 0,
 detail TEXT, uncertain INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL,
 UNIQUE(schedule_id,occurrence)
);
CREATE INDEX idx_nc_day ON notification_dispatches(day,kind,status);
CREATE INDEX idx_nc_recovery ON notification_dispatches(status,updated);
CREATE INDEX idx_nc_history ON notification_dispatches(scheduled_at DESC,id);
CREATE INDEX idx_nc_by_schedule ON notification_dispatches(schedule_id,scheduled_at DESC);
CREATE INDEX idx_nc_by_message ON notification_dispatches(message_id,scheduled_at DESC);
CREATE UNIQUE INDEX idx_nc_inflight ON notification_dispatches(schedule_id)
 WHERE status IN ('pending','dispatching');
-- The trigger executes inside the same serialized SQLite write as the reservation.
CREATE TRIGGER nc_limit BEFORE INSERT ON notification_dispatches
 WHEN NEW.kind IN ('routine','scheduled') AND NEW.status='pending' AND
 (SELECT count(*) FROM notification_dispatches WHERE day=NEW.day
  AND kind IN ('routine','scheduled','legacy') AND status NOT IN ('skipped','cancelled','expired')) >= 2
 BEGIN SELECT RAISE(ABORT,'Routine daily cap reached'); END;
CREATE TABLE notification_audit (
 id INTEGER PRIMARY KEY, action TEXT NOT NULL, entity TEXT NOT NULL, actor TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Include legacy runs in history and today's cap, never in the pending queue.
INSERT INTO notification_dispatches(id,schedule_id,occurrence,day,scheduled_at,attempted_at,deadline,
 kind,status,title,body,screen,audience,attempts,attempted,accepted,detail,updated)
 SELECT 'legacy:'||id,schedule_id,occurrence_key,date(started_at,'+330 minutes'),
 unixepoch(started_at)*1000,unixepoch(started_at)*1000,0,'legacy',
 CASE status WHEN 'sent' THEN 'accepted' WHEN 'failed' THEN 'failed'
 WHEN 'no_recipients' THEN 'skipped' ELSE 'unknown' END,
 coalesce(selected_title,'Historical copy unavailable'),coalesce(selected_body,''),'drop','legacy',1,
 total_attempted,total_sent,substr(error,1,300),unixepoch(started_at)*1000 FROM notification_delivery_runs;

-- An optimistic revision guard rolls back a whole D1 batch on stale edits.
CREATE TRIGGER nc_revision BEFORE UPDATE OF revision ON notification_settings
 WHEN NEW.revision <> OLD.revision+1
 BEGIN SELECT RAISE(ABORT,'Refresh before editing'); END;
CREATE INDEX idx_nc_active_tokens ON notification_tokens(is_active);

-- Existing schedules require a template FK. New collection schedules use a
-- non-deliverable sentinel instead of tying their lifecycle to a library item.
INSERT INTO notification_messages(id,title,body,is_active,archived)
 VALUES ('control:collection','Collection schedule','Selected at dispatch',0,1);
CREATE TRIGGER nc_manual_audit AFTER INSERT ON notification_dispatches
 WHEN NEW.kind IN ('routine','announcement','test')
 BEGIN INSERT INTO notification_audit(action,entity,actor) VALUES(NEW.kind,NEW.id,'admin'); END;
