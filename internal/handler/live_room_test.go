package handler_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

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

	// "Create new link" clears the room, and a link from before that is not taken back:
	// not a session that already existed, and not a series occurrence.
	mustStatus(t, liveRoomReq(h, adminKey, http.MethodPatch, `{"room_url":""}`), http.StatusOK, "clear")
	if _, err := db.Exec(`UPDATE live_events SET created_at = '2020-01-01T00:00:00Z' WHERE id = ?`, minted); err != nil {
		t.Fatal(err)
	}
	mustStatus(t, adopt(adminKey, minted), http.StatusConflict, "a session from before the reset")
	fresh := create(adminKey, `{"title":"Open hours","start_now":true}`)
	rec = seriesReq(h, adminKey, http.MethodPost, "", fmt.Sprintf(`{"title":"Open hours","kind":"office_hours",
		"timezone":"UTC","weekdays":[0,1,2,3,4,5,6],"start_time":"23:30","duration_minutes":30,"start_date":%q}`,
		time.Now().UTC().Format("2006-01-02")))
	mustStatus(t, rec, http.StatusCreated, "create series")
	seriesID := liveBody(t, rec)["series"].(map[string]any)["id"]
	if _, err := db.Exec(`UPDATE live_events SET series_id = ?, occurrence_date = '2020-01-01' WHERE id = ?`, seriesID, fresh); err != nil {
		t.Fatal(err)
	}
	mustStatus(t, adopt(adminKey, fresh), http.StatusConflict, "a series occurrence")
	if _, err := db.Exec(`UPDATE live_events SET series_id = NULL, occurrence_date = NULL WHERE id = ?`, fresh); err != nil {
		t.Fatal(err)
	}
	rec = adopt(adminKey, fresh)
	mustStatus(t, rec, http.StatusOK, "a one-off session created after the reset")
	if got := liveBody(t, rec)["room_url"]; got == "" {
		t.Fatalf("room_url after adopting the new session is empty; want its minted link")
	}

	// A set room stays: adopting again answers with the room, unchanged.
	mustStatus(t, liveRoomReq(h, adminKey, http.MethodPatch, `{"room_url":"https://meet.google.com/kept"}`), http.StatusOK, "admin set")
	rec = adopt(adminKey, fresh)
	mustStatus(t, rec, http.StatusOK, "adopt with a room set")
	if got := liveBody(t, rec)["room_url"]; got != "https://meet.google.com/kept" {
		t.Fatalf("room_url after second adopt = %v; want the set room kept", got)
	}
}
