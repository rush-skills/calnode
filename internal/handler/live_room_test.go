package handler_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/calnode/calnode/internal/handler"
)

func liveRoomReq(h *handler.Handler, key, method, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	fn := h.GetLiveRoomSettings
	switch method {
	case http.MethodPatch:
		fn = h.PatchLiveRoomSettings
	case http.MethodPost:
		fn = h.AdoptLiveRoom
	}
	h.RequireAuth(fn)(rec, authReq(method, "/v1/settings/live-room", body, key))
	return rec
}

// The standing open-hours room: an admin sets and clears it, every member can read it
// (they all join the same room), and only an http(s) link is stored.
func TestLiveRoomSettings(t *testing.T) {
	h, db, adminKey, _ := setupWorkspaceWithDB(t)
	memberKey := seedLiveMember(t, db, "member", "member@example.com", false)

	rec := liveRoomReq(h, adminKey, http.MethodGet, "")
	mustStatus(t, rec, http.StatusOK, "get before set")
	if got := liveBody(t, rec)["room_url"]; got != "" {
		t.Fatalf("room_url before set = %v; want empty", got)
	}

	rec = liveRoomReq(h, adminKey, http.MethodPatch, `{"room_url":"  https://meet.google.com/abc-defg-hij "}`)
	mustStatus(t, rec, http.StatusOK, "admin set")
	if got := liveBody(t, rec)["room_url"]; got != "https://meet.google.com/abc-defg-hij" {
		t.Fatalf("room_url after set = %v; want the trimmed link", got)
	}

	rec = liveRoomReq(h, memberKey, http.MethodGet, "")
	mustStatus(t, rec, http.StatusOK, "member get")
	if got := liveBody(t, rec)["room_url"]; got != "https://meet.google.com/abc-defg-hij" {
		t.Fatalf("member reads room_url = %v", got)
	}

	mustStatus(t, liveRoomReq(h, memberKey, http.MethodPatch, `{"room_url":"https://meet.example.com/x"}`),
		http.StatusForbidden, "member set")
	mustStatus(t, liveRoomReq(h, adminKey, http.MethodPatch, `{"room_url":"javascript:alert(1)"}`),
		http.StatusBadRequest, "non-http link")

	// An omitted field keeps the link; "" clears it.
	rec = liveRoomReq(h, adminKey, http.MethodPatch, `{}`)
	mustStatus(t, rec, http.StatusOK, "empty patch")
	if got := liveBody(t, rec)["room_url"]; got != "https://meet.google.com/abc-defg-hij" {
		t.Fatalf("room_url after empty patch = %v; want unchanged", got)
	}
	rec = liveRoomReq(h, adminKey, http.MethodPatch, `{"room_url":""}`)
	mustStatus(t, rec, http.StatusOK, "clear")
	if got := liveBody(t, rec)["room_url"]; got != "" {
		t.Fatalf("room_url after clear = %v; want empty", got)
	}
}

// The room fills itself: the first open-hours session started with no link has one minted
// by the host's calendar, and adopting that session keeps the link as the room. Only such
// a session qualifies, and a room that is set is never replaced this way.
func TestLiveRoomAdopt(t *testing.T) {
	h, db, adminKey, adminID := setupWorkspaceWithDB(t)
	connectLiveCalendar(t, h, db, adminID)
	memberKey := seedLiveMember(t, db, "member", "member@example.com", false)
	create := func(key, body string) string {
		t.Helper()
		rec := liveReq(h, key, http.MethodPost, "/v1/live-events", "", body)
		mustStatus(t, rec, http.StatusCreated, "create "+body)
		return liveBody(t, rec)["id"].(string)
	}
	adopt := func(key, id string) *httptest.ResponseRecorder {
		return liveRoomReq(h, key, http.MethodPost, `{"live_event_id":"`+id+`"}`)
	}

	webinar := create(adminKey, `{"title":"Webinar: x","kind":"webinar","start_now":true}`)
	mustStatus(t, adopt(adminKey, webinar), http.StatusConflict, "another kind")
	typed := create(adminKey, `{"title":"Open hours","join_url":"https://x.example/typed","start_now":true}`)
	mustStatus(t, adopt(adminKey, typed), http.StatusConflict, "a typed link")
	scheduled := create(adminKey, `{"title":"Open hours","scheduled_start_at":"2030-01-01T10:00:00Z"}`)
	mustStatus(t, adopt(adminKey, scheduled), http.StatusConflict, "not live")
	mustStatus(t, adopt(adminKey, "nope"), http.StatusNotFound, "unknown session")

	minted := create(adminKey, `{"title":"Open hours","start_now":true}`)
	mustStatus(t, adopt(memberKey, minted), http.StatusForbidden, "someone else's session")
	rec := adopt(adminKey, minted)
	mustStatus(t, rec, http.StatusOK, "adopt")
	if got := liveBody(t, rec)["room_url"]; got != "https://meet.google.com/abc-defg-hij" {
		t.Fatalf("room_url after adopt = %v; want the minted link", got)
	}

	// A set room stays: adopting again answers with the room, unchanged.
	mustStatus(t, liveRoomReq(h, adminKey, http.MethodPatch, `{"room_url":"https://meet.google.com/kept"}`), http.StatusOK, "admin set")
	rec = adopt(adminKey, minted)
	mustStatus(t, rec, http.StatusOK, "adopt with a room set")
	if got := liveBody(t, rec)["room_url"]; got != "https://meet.google.com/kept" {
		t.Fatalf("room_url after second adopt = %v; want the set room kept", got)
	}
}
