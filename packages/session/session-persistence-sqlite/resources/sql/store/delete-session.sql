-- Remove one Session row; its Segments and path rows go separately.
DELETE FROM sessions WHERE session_id = ?;
