-- Only before 042. After 042 retain all guards and use the audited restore procedure.
-- Suspend purge and intake writers and drain open jobs before rollback.
DROP TRIGGER IF EXISTS cleanup_guard_insert;
DROP TRIGGER IF EXISTS cleanup_guard_update;
DROP TRIGGER IF EXISTS cleanup_guard_evidence;
DROP TRIGGER IF EXISTS cleanup_guard_force_removal;
DROP INDEX IF EXISTS idx_pending_purge_path;
