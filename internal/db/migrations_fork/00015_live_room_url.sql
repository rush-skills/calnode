-- +goose Up
-- The workspace's standing meeting room for open hours (docs/features/live-events.md,
-- "Open hours switch"): one fixed link, the same whoever hosts. The admin's Live events
-- page starts an open-hours session on this link; the API itself never reads it, so a
-- session created through the API keeps the link the caller gave it. Empty = none (a
-- session then gets a fresh link from the host's calendar, as before).
ALTER TABLE server_settings ADD COLUMN live_room_url TEXT NOT NULL DEFAULT '';
-- When an admin last cleared the room ("Create new link"), RFC3339 UTC; '' = never. The
-- room only fills itself from a session created at or after this, so a link from before
-- the reset is not taken back.
ALTER TABLE server_settings ADD COLUMN live_room_reset_at TEXT NOT NULL DEFAULT '';

-- +goose Down
-- SQLite cannot easily drop a column; left in place.
