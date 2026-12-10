-- The append-only triggers that forbid event and path removal, captured so one
-- Session deletion transaction can drop them and restore their exact text.
SELECT name, sql FROM sqlite_master
WHERE type = 'trigger' AND name IN ('events_no_update', 'events_no_delete', 'paths_no_delete')
ORDER BY name;
