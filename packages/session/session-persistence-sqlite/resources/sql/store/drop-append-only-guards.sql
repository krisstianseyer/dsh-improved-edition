-- Drop the append-only triggers for the duration of one Session deletion
-- transaction; the caller restores them from the definitions it captured.
DROP TRIGGER events_no_update;
DROP TRIGGER events_no_delete;
DROP TRIGGER paths_no_delete;
