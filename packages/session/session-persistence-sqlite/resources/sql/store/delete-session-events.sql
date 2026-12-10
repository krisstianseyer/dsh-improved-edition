-- Remove every event stored by one Segment of a Session being deleted.
DELETE FROM events WHERE segment_id = ?;
