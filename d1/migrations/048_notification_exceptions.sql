-- Additive. No existing schedule, rotation, dispatch or activation state is changed.
CREATE TABLE notification_exceptions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('special','pause','skip','replace')),
  schedule_id TEXT REFERENCES notification_schedules(id),
  from_day TEXT NOT NULL,
  through_day TEXT NOT NULL CHECK(through_day >= from_day),
  time_local TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  CHECK((kind='special') = (schedule_id IS NULL))
);
CREATE UNIQUE INDEX nc_special_day ON notification_exceptions(from_day) WHERE kind='special';
CREATE UNIQUE INDEX nc_pause ON notification_exceptions(schedule_id) WHERE kind='pause';
CREATE UNIQUE INDEX nc_occurrence ON notification_exceptions(schedule_id,from_day,time_local)
  WHERE kind IN ('skip','replace');
CREATE INDEX nc_upcoming ON notification_exceptions(through_day);

-- Keep one routine slot for today's event until it is reserved. Authorized
-- announcements and test sends retain their separate existing permissions.
CREATE TRIGGER nc_special_capacity BEFORE INSERT ON notification_dispatches
WHEN NEW.kind='routine' AND NEW.status='pending'
 AND EXISTS (SELECT 1 FROM notification_exceptions WHERE kind='special' AND from_day=NEW.day)
 AND NOT EXISTS (SELECT 1 FROM notification_dispatches WHERE id='special:'||NEW.day)
 AND EXISTS (SELECT 1 FROM notification_dispatches WHERE day=NEW.day
   AND kind IN ('routine','scheduled','legacy') AND status NOT IN ('skipped','cancelled','expired'))
BEGIN
 SELECT RAISE(ABORT,'Reserved for special date');
END;
