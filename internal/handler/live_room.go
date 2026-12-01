package handler

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

// fork: the standing room for open hours (docs/features/live-events.md, "Open hours
// switch"). It is one workspace-wide link that the admin's Live events page puts on the
// open-hours session it starts, so the room is the same whoever hosts. Nothing else reads
// it: a session created through the API keeps whatever join_url the caller sent.
//
// The room fills itself: while it is empty, the page starts a session with no link, the
// host's calendar mints one, and the page hands that session to AdoptLiveRoom, which
// keeps the minted link as the room. An admin clears it to get a new link the same way;
// the clear is stamped (live_room_reset_at) so a link from before it is not taken back.

// liveRoomURL returns the stored standing room link, or "" when none is set.
func (h *Handler) liveRoomURL(ctx context.Context) (string, error) {
	var raw string
	err := h.db.QueryRowContext(ctx,
		`SELECT COALESCE(live_room_url, '') FROM server_settings WHERE id = 1`).Scan(&raw)
	return raw, err
}

// GetLiveRoomSettings handles GET /v1/settings/live-room. Any member may read it: the
// link is what every host joins, and it is published on the live page while a session
// is on anyway.
func (h *Handler) GetLiveRoomSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := userFromContext(r.Context()); !ok {
		h.writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	room, err := h.liveRoomURL(r.Context())
	if err != nil {
		h.logger.ErrorContext(r.Context(), "live room settings: load", "error", err)
		h.writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"room_url": room})
}

// PatchLiveRoomSettings handles PATCH /v1/settings/live-room (admin). room_url is a
// pointer so an omitted field keeps the stored link while "" clears it.
func (h *Handler) PatchLiveRoomSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	if h.demoMode {
		h.writeError(w, http.StatusServiceUnavailable, "not available in the demo")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var req struct {
		RoomURL *string `json:"room_url"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		h.writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.RoomURL != nil {
		room := strings.TrimSpace(*req.RoomURL)
		if room != "" && !validJoinURL(room) {
			h.writeError(w, http.StatusBadRequest, "room_url must be an http(s) URL")
			return
		}
		if err := h.storeLiveRoom(r.Context(), room); err != nil {
			h.logger.ErrorContext(r.Context(), "live room settings: update", "error", err)
			h.writeError(w, http.StatusInternalServerError, "internal error")
			return
		}
	}
	h.GetLiveRoomSettings(w, r)
}

// storeLiveRoom saves the room link. Clearing it is the admin asking for a new link, so
// the moment is stamped: AdoptLiveRoom then takes only a session created from here on.
func (h *Handler) storeLiveRoom(ctx context.Context, room string) error {
	if room != "" {
		_, err := h.db.ExecContext(ctx,
			`UPDATE server_settings SET live_room_url = ?, updated_at = datetime('now') WHERE id = 1`, room)
		return err
	}
	_, err := h.db.ExecContext(ctx, `
		UPDATE server_settings SET live_room_url = '', live_room_reset_at = ?, updated_at = datetime('now')
		WHERE id = 1`, liveTime(time.Now()))
	return err
}

// AdoptLiveRoom handles POST /v1/settings/live-room/adopt: keep the link of a live
// open-hours session as the standing room. Anyone who may manage that session may call
// it, because it can only ever store a link Calnode minted itself and only while no room
// is set. A room that is already set is returned unchanged: when two hosts flip the
// switch at once the first link is the room, and the second session stays on the link it
// was started with.
func (h *Handler) AdoptLiveRoom(w http.ResponseWriter, r *http.Request) {
	user, ok := userFromContext(r.Context())
	if !ok {
		h.writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if h.demoMode {
		h.writeError(w, http.StatusServiceUnavailable, "not available in the demo")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	var req struct {
		LiveEventID string `json:"live_event_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		h.writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	ev, ok := h.liveRoomCandidate(w, r, user, req.LiveEventID)
	if !ok {
		return
	}
	var resetAt string
	if err := h.db.QueryRowContext(r.Context(),
		`SELECT COALESCE(live_room_reset_at, '') FROM server_settings WHERE id = 1`).Scan(&resetAt); err != nil {
		h.logger.ErrorContext(r.Context(), "live room settings: load reset", "error", err)
		h.writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	if !adoptableLiveRoom(ev, resetAt) {
		h.writeError(w, http.StatusConflict, "only a live one-off open-hours session with a link Calnode created since the room was last cleared can become the room")
		return
	}
	if _, err := h.db.ExecContext(r.Context(), `
		UPDATE server_settings SET live_room_url = ?, updated_at = datetime('now')
		WHERE id = 1 AND COALESCE(live_room_url, '') = ''`, ev.JoinURL); err != nil {
		h.logger.ErrorContext(r.Context(), "live room settings: adopt", "error", err, "live_event_id", ev.ID)
		h.writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	h.GetLiveRoomSettings(w, r)
}

// liveRoomCandidate loads the session an adopt names and answers as the live-events
// routes do (loadManagedLiveEvent): 404 for no such session, 403 for one the caller may
// not manage, and a logged 500 for anything else, so a database error is not mistaken
// for a missing session.
func (h *Handler) liveRoomCandidate(w http.ResponseWriter, r *http.Request, user AuthUser, id string) (*liveEvent, bool) {
	ev, err := h.loadLiveEvent(r.Context(), id)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		h.writeError(w, http.StatusNotFound, "live event not found")
	case err != nil:
		h.logger.ErrorContext(r.Context(), "live room settings: load session", "error", err, "live_event_id", id)
		h.writeError(w, http.StatusInternalServerError, "internal error")
	case !canManageLiveEvent(user, ev):
		h.writeError(w, http.StatusForbidden, "only the creator, the host or an admin can manage this live event")
	default:
		return ev, true
	}
	return nil, false
}

// adoptableLiveRoom: the session is open hours, is on, and its link is one the host's
// calendar provider made for this session after the room was last cleared (resetAt, ""
// = never). That rules out the two links that are older than a reset: a series
// occurrence's, which the whole series shares or which was made when the occurrence was
// created weeks ahead, and a one-off session's from before the reset. Both timestamps
// are liveTime strings (RFC3339 UTC, whole seconds), which compare as text.
func adoptableLiveRoom(ev *liveEvent, resetAt string) bool {
	if ev.Kind != liveEventKindOfficeHours || ev.Status != liveStatusLive {
		return false
	}
	if ev.JoinURL == "" || !ev.JoinURLMinted {
		return false
	}
	return ev.SeriesID == nil && ev.CreatedAt >= resetAt
}
