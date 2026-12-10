-- Remove the cold payload record of one Segment of a Session being deleted.
DELETE FROM cold_segments WHERE segment_id = ?;
