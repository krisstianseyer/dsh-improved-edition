-- Remove one Segment owned exclusively by a deleted Session, children first.
DELETE FROM segments WHERE segment_id = ?;
