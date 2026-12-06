package ws

import (
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

type payloadMap = map[string]any

func framePayload(t *testing.T, f map[string]any) payloadMap {
	t.Helper()
	p, ok := f["payload"].(map[string]any)
	if !ok {
		t.Fatalf("frame tanpa payload objek: %+v", f)
	}
	return p
}

func TestRelayOfferAnswerIce(t *testing.T) {
	pool, srv, _ := newTestHub(t)
	a := mkUser(t, pool, "va")
	b := mkUser(t, pool, "vb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": b.ID, "payload": map[string]any{"sdp": "v=0 offer"},
	}); err != nil {
		t.Fatalf("kirim offer: %v", err)
	}
	offer := readUntil(t, cb, "offer")
	if offer["from"] != a.ID || framePayload(t, offer)["sdp"] != "v=0 offer" {
		t.Fatalf("offer tidak diteruskan dengan benar: %+v", offer)
	}

	if err := cb.WriteJSON(map[string]any{
		"type": "answer", "to": a.ID, "payload": map[string]any{"sdp": "v=0 answer"},
	}); err != nil {
		t.Fatalf("kirim answer: %v", err)
	}
	answer := readUntil(t, ca, "answer")
	if answer["from"] != b.ID || framePayload(t, answer)["sdp"] != "v=0 answer" {
		t.Fatalf("answer tidak diteruskan: %+v", answer)
	}

	ice := map[string]any{"candidate": "candidate:1 1 udp 1 127.0.0.1 5000 typ host"}
	if err := ca.WriteJSON(map[string]any{"type": "ice-candidate", "to": b.ID, "payload": ice}); err != nil {
		t.Fatalf("kirim ice: %v", err)
	}
	got := readUntil(t, cb, "ice-candidate")
	if framePayload(t, got)["candidate"] != ice["candidate"] {
		t.Fatalf("ice-candidate tidak diteruskan: %+v", got)
	}

	if err := ca.WriteJSON(map[string]any{
		"type": "call-camera", "to": b.ID, "payload": map[string]any{"on": false},
	}); err != nil {
		t.Fatalf("kirim call-camera: %v", err)
	}
	cam := readUntil(t, cb, "call-camera")
	if framePayload(t, cam)["on"] != false {
		t.Fatalf("call-camera tidak diteruskan: %+v", cam)
	}

	if err := ca.WriteJSON(map[string]any{
		"type": "call-end", "to": b.ID, "payload": map[string]any{"reason": "hangup"},
	}); err != nil {
		t.Fatalf("kirim call-end: %v", err)
	}
	end := readUntil(t, cb, "call-end")
	if framePayload(t, end)["reason"] != "hangup" {
		t.Fatalf("alasan call-end salah: %+v", end)
	}
}

func TestOfferSdpBesarDiteruskan(t *testing.T) {
	pool, srv, _ := newTestHub(t)
	a := mkUser(t, pool, "ua")
	b := mkUser(t, pool, "ub")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	// SDP Chrome bisa ~5 KB; batas frame dulu 4 KB dan memutus koneksi saat menelepon.
	sdp := "v=0\r\n" + strings.Repeat("a=fmtp:111 x-google-start-bitrate=800\r\n", 200)
	if len(sdp) < 5000 {
		t.Fatalf("sdp uji terlalu pendek: %d", len(sdp))
	}
	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": b.ID, "payload": map[string]any{"sdp": sdp},
	}); err != nil {
		t.Fatalf("kirim offer besar: %v", err)
	}
	got := readUntil(t, cb, "offer")
	if framePayload(t, got)["sdp"] != sdp {
		t.Fatalf("sdp besar tidak diteruskan utuh (len %d)", len(framePayload(t, got)["sdp"].(string)))
	}
}

func TestPanggilanBusy(t *testing.T) {
	pool, srv, _ := newTestHub(t)
	a := mkUser(t, pool, "oa")
	b := mkUser(t, pool, "ob")
	c := mkUser(t, pool, "oc")
	makeContacts(t, pool, a, b)
	makeContacts(t, pool, c, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)
	cc := dial(t, srv, c)

	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": b.ID, "payload": map[string]any{"sdp": "v=0 a"},
	}); err != nil {
		t.Fatalf("offer a: %v", err)
	}
	readUntil(t, cb, "offer")

	if err := cc.WriteJSON(map[string]any{
		"type": "offer", "to": b.ID, "payload": map[string]any{"sdp": "v=0 c"},
	}); err != nil {
		t.Fatalf("offer c: %v", err)
	}
	got := readUntil(t, cc, "call-unavailable")
	if framePayload(t, got)["reason"] != "busy" {
		t.Fatalf("harusnya busy: %+v", got)
	}
}

func TestPanggilanKeOffline(t *testing.T) {
	pool, srv, _ := newTestHub(t)
	a := mkUser(t, pool, "pa")
	b := mkUser(t, pool, "pb") // tidak connect
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": b.ID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("offer: %v", err)
	}
	got := readUntil(t, ca, "call-unavailable")
	if framePayload(t, got)["reason"] != "offline" {
		t.Fatalf("harusnya offline: %+v", got)
	}
	if got["to"] != b.ID {
		t.Fatalf("frame harus menyebut penerima: %+v", got)
	}
}

func TestPanggilanTimeout(t *testing.T) {
	pool, srv, hub := newTestHub(t)
	hub.callTimeout = 300 * time.Millisecond

	a := mkUser(t, pool, "qa")
	b := mkUser(t, pool, "qb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": b.ID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("offer: %v", err)
	}
	readUntil(t, cb, "offer")

	gotB := readUntil(t, cb, "call-end")
	if framePayload(t, gotB)["reason"] != "timeout" {
		t.Fatalf("penerima harus dapat timeout: %+v", gotB)
	}
	gotA := readUntil(t, ca, "call-end")
	if framePayload(t, gotA)["reason"] != "timeout" {
		t.Fatalf("pemanggil harus dapat timeout: %+v", gotA)
	}
}

func TestTimerAutoEnd(t *testing.T) {
	pool, srv, hub := newTestHub(t)
	hub.callMinute = 50 * time.Millisecond
	hub.callGrace = 100 * time.Millisecond

	a := mkUser(t, pool, "tma")
	b := mkUser(t, pool, "tmb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	startAnsweredCall(t, ca, cb, a.ID, b.ID)

	if err := ca.WriteJSON(map[string]any{
		"type": "call-timer", "to": b.ID, "payload": map[string]any{"minutes": 2},
	}); err != nil {
		t.Fatalf("set timer: %v", err)
	}
	if got := readUntil(t, cb, "call-timer-set"); framePayload(t, got)["seconds"] != float64(120) {
		t.Fatalf("durasi timer salah: %+v", got)
	}
	readUntil(t, ca, "call-timer-set")

	readUntil(t, cb, "call-timer-expired")
	readUntil(t, ca, "call-timer-expired")

	if got := readUntil(t, cb, "call-end"); framePayload(t, got)["reason"] != "timer" {
		t.Fatalf("penerima harus dapat call-end timer: %+v", got)
	}
	if got := readUntil(t, ca, "call-end"); framePayload(t, got)["reason"] != "timer" {
		t.Fatalf("pemanggil harus dapat call-end timer: %+v", got)
	}
}

func TestTimerDibatalkan(t *testing.T) {
	pool, srv, hub := newTestHub(t)
	hub.callMinute = 50 * time.Millisecond
	hub.callGrace = 150 * time.Millisecond

	a := mkUser(t, pool, "tca")
	b := mkUser(t, pool, "tcb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	startAnsweredCall(t, ca, cb, a.ID, b.ID)

	if err := ca.WriteJSON(map[string]any{
		"type": "call-timer", "to": b.ID, "payload": map[string]any{"minutes": 1},
	}); err != nil {
		t.Fatalf("set timer: %v", err)
	}
	readUntil(t, ca, "call-timer-set")
	readUntil(t, cb, "call-timer-set")
	readUntil(t, ca, "call-timer-expired")
	readUntil(t, cb, "call-timer-expired")

	if err := cb.WriteJSON(map[string]any{
		"type": "call-timer-cancel", "to": a.ID,
	}); err != nil {
		t.Fatalf("batalkan timer: %v", err)
	}
	readUntil(t, ca, "call-timer-clear")
	readUntil(t, cb, "call-timer-clear")

	// Tidak boleh ada call-end setelah masa tenggang lewat.
	cb.SetReadDeadline(time.Now().Add(2 * hub.callGrace))
	if _, _, err := cb.ReadMessage(); err == nil {
		t.Fatal("panggilan tidak boleh berakhir setelah timer dibatalkan")
	}
}

// startAnsweredCall membuka panggilan a->b lalu menjawabnya, sehingga state aktif.
func startAnsweredCall(t *testing.T, ca, cb *websocket.Conn, aID, bID string) {
	t.Helper()
	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": bID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("offer: %v", err)
	}
	readUntil(t, cb, "offer")
	if err := cb.WriteJSON(map[string]any{
		"type": "answer", "to": aID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("answer: %v", err)
	}
	readUntil(t, ca, "answer")
}

func TestPanggilanPutusSaatTerhubung(t *testing.T) {
	pool, srv, _ := newTestHub(t)
	a := mkUser(t, pool, "ra")
	b := mkUser(t, pool, "rb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": b.ID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("offer: %v", err)
	}
	readUntil(t, cb, "offer")

	ca.Close()

	got := readUntil(t, cb, "call-end")
	if framePayload(t, got)["reason"] != "disconnected" {
		t.Fatalf("harusnya disconnected: %+v", got)
	}
}

func TestPanggilanKeNonKontakDitolak(t *testing.T) {
	pool, srv, _ := newTestHub(t)
	a := mkUser(t, pool, "sa")
	z := mkUser(t, pool, "sz")
	dial(t, srv, z)

	ca := dial(t, srv, a)
	if err := ca.WriteJSON(map[string]any{
		"type": "offer", "to": z.ID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("offer: %v", err)
	}
	got := readUntil(t, ca, "error")
	if framePayload(t, got)["code"] != "not_contact" {
		t.Fatalf("harusnya not_contact: %+v", got)
	}
}

func TestAnswerTanpaPanggilan(t *testing.T) {
	pool, srv, _ := newTestHub(t)
	a := mkUser(t, pool, "ta")
	b := mkUser(t, pool, "tb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	dial(t, srv, b)

	if err := ca.WriteJSON(map[string]any{
		"type": "answer", "to": b.ID, "payload": map[string]any{"sdp": "v=0"},
	}); err != nil {
		t.Fatalf("answer: %v", err)
	}
	got := readUntil(t, ca, "error")
	if framePayload(t, got)["code"] != "no_call" {
		t.Fatalf("harusnya no_call: %+v", got)
	}
}
