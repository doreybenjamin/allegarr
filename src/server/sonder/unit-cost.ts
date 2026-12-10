/**
 * What a searched season or film weighs, as SQL on the unit aliased `u`: the releases launched from Completion when there are
 * some, else the lightest one found.
 */
export const UNIT_BYTES_SQL = `COALESCE((SELECT SUM(json_extract(g.release_json, '$.sizeBytes')) FROM sonder_choices g WHERE g.unit_id = u.id AND g.grabbed_at IS NOT NULL AND json_valid(g.release_json)), u.size_bytes)`;
