-- The parent of one Segment, used to walk a deleted Session's exclusive chain.
SELECT parent_id FROM segments WHERE segment_id = ?;
