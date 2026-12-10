-- Whether any Session path other than the one identified by the second
-- argument reaches the Segment, so a deletion must keep it.
SELECT 1 FROM segment_paths WHERE member_id = ? AND segment_id != ? LIMIT 1;
