-- Remove the ancestry rows of one Segment owned exclusively by a deleted
-- Session; paths of surviving Sessions never name such a Segment.
DELETE FROM segment_paths WHERE segment_id = ?;
