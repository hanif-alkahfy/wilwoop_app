package ws

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type historyResponse struct {
	Calls []callHistoryItem `json:"calls"`
}

func TestRiwayatPanggilanMasukDanKeluar(t *testing.T) {
	pool, srv, _ := newTestHub(t)
	a := mkUser(t, pool, "na")
	b := mkUser(t, pool, "nb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": b.ID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("offer: %v", err)
	}
	readUntil(t, cb, "offer")
	if err := cb.WriteJSON(map[string]any{
		"type": "answer", "to": a.ID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("answer: %v", err)
	}
	readUntil(t, ca, "answer")
	if err := ca.WriteJSON(map[string]any{
		"type": "call-end", "to": b.ID, "payload": map[string]any{"reason": "hangup"},
	}); err != nil {
		t.Fatalf("call-end: %v", err)
	}
	readUntil(t, cb, "call-end")

	rec := doGet(t, srv, b, "/calls")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var rb historyResponse
	decodeBody(t, rec, &rb)
	if len(rb.Calls) != 1 {
		t.Fatalf("penerima harusnya punya 1 riwayat, ada %d", len(rb.Calls))
	}
	if rb.Calls[0].Status != "incoming" || rb.Calls[0].User.ID != a.ID {
		t.Fatalf("riwayat penerima salah: %+v", rb.Calls[0])
	}

	rec = doGet(t, srv, a, "/calls")
	var ra historyResponse
	decodeBody(t, rec, &ra)
	if len(ra.Calls) != 1 || ra.Calls[0].Status != "outgoing" || ra.Calls[0].User.ID != b.ID {
		t.Fatalf("riwayat pemanggil salah: %+v", ra.Calls)
	}
}

func TestRiwayatPanggilanTidakDijawab(t *testing.T) {
	pool, srv, hub := newTestHub(t)
	hub.callTimeout = 250 * time.Millisecond

	a := mkUser(t, pool, "ma")
	b := mkUser(t, pool, "mb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": b.ID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("offer: %v", err)
	}
	readUntil(t, cb, "offer")
	readUntil(t, cb, "call-end")

	var rb historyResponse
	decodeBody(t, doGet(t, srv, b, "/calls"), &rb)
	if len(rb.Calls) != 1 || rb.Calls[0].Status != "missed" {
		t.Fatalf("penerima harusnya missed: %+v", rb.Calls)
	}

	var ra historyResponse
	decodeBody(t, doGet(t, srv, a, "/calls"), &ra)
	if len(ra.Calls) != 1 || ra.Calls[0].Status != "outgoing" {
		t.Fatalf("pemanggil harusnya outgoing: %+v", ra.Calls)
	}
}

func TestRiwayatPanggilanTanpaLogin(t *testing.T) {
	_, srv, _ := newTestHub(t)
	req, err := http.NewRequest(http.MethodGet, srv.URL+"/calls", nil)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	rec := httptest.NewRecorder()
	srv.Config.Handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status %d, mau 401", rec.Code)
	}
}
