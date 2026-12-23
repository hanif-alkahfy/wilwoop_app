package ws

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5/pgxpool"

	"wilwoop/auth"
	"wilwoop/db"
	"wilwoop/env"
	"wilwoop/presence"
)

// fakeAuth: cookie session berisi user id (di produksi berisi JWT).
type fakeAuth struct {
	pool *pgxpool.Pool
}

func (f *fakeAuth) UserFromRequest(r *http.Request) (auth.User, error) {
	c, err := r.Cookie("session")
	if err != nil || c.Value == "" {
		return auth.User{}, auth.ErrUnauthorized
	}
	return f.UserFromToken(r.Context(), c.Value)
}

func (f *fakeAuth) UserFromToken(ctx context.Context, token string) (auth.User, error) {
	var u auth.User
	var username string
	err := f.pool.QueryRow(ctx,
		`select id, username, display_name from users where id = $1`, token).
		Scan(&u.ID, &username, &u.DisplayName)
	if err != nil {
		return auth.User{}, auth.ErrUnauthorized
	}
	u.Username = &username
	return u, nil
}

func newTestHub(t *testing.T) (*pgxpool.Pool, *httptest.Server, *Hub) {
	t.Helper()
	env.Load("../../.env", "../.env", ".env")
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		t.Skip("DATABASE_URL tidak diset dan .env tidak ditemukan")
	}

	ctx := context.Background()
	pool, err := db.Open(ctx, dsn)
	if err != nil {
		t.Fatalf("koneksi: %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrasi: %v", err)
	}
	t.Cleanup(pool.Close)

	hub := New(&fakeAuth{pool: pool}, presence.New(), pool, "")
	mux := http.NewServeMux()
	hub.Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return pool, srv, hub
}

func newTest(t *testing.T) (*pgxpool.Pool, *httptest.Server) {
	t.Helper()
	pool, srv, _ := newTestHub(t)
	return pool, srv
}

func mkUser(t *testing.T, pool *pgxpool.Pool, name string) auth.User {
	t.Helper()
	username := name + strconv.FormatInt(time.Now().UnixNano()%1_000_000_000, 10)
	var id string
	if err := pool.QueryRow(context.Background(),
		`insert into users (username, google_id, email, display_name)
		 values ($1,$2,$3,$4) returning id`,
		username, "g-"+username, username+"@test.local", "Nama "+name).Scan(&id); err != nil {
		t.Fatalf("buat user: %v", err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), `delete from users where id = $1`, id)
	})
	return auth.User{ID: id, Username: &username, DisplayName: "Nama " + name}
}

func makeContacts(t *testing.T, pool *pgxpool.Pool, a, b auth.User) {
	t.Helper()
	if _, err := pool.Exec(context.Background(),
		`insert into contacts (user_id, contact_id) values ($1,$2),($2,$1) on conflict do nothing`,
		a.ID, b.ID); err != nil {
		t.Fatalf("buat kontak: %v", err)
	}
}

func dial(t *testing.T, srv *httptest.Server, u auth.User) *websocket.Conn {
	t.Helper()
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws"
	h := http.Header{"Cookie": {"session=" + u.ID}}
	c, _, err := websocket.DefaultDialer.Dial(url, h)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	t.Cleanup(func() { c.Close() })
	return c
}

func readUntil(t *testing.T, c *websocket.Conn, typ string) map[string]any {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		_, data, err := c.ReadMessage()
		if err != nil {
			t.Fatalf("baca frame %q: %v", typ, err)
		}
		var f map[string]any
		if err := json.Unmarshal(data, &f); err != nil {
			t.Fatalf("frame bukan JSON: %s", data)
		}
		if f["type"] == typ {
			return f
		}
	}
}

func TestNotifikasiNoteRealtime(t *testing.T) {
	pool, srv, hub := newTestHub(t)
	a := mkUser(t, pool, "na")
	b := mkUser(t, pool, "nb")
	makeContacts(t, pool, a, b)

	cb := dial(t, srv, b)

	hub.NoteChanged(a.ID, "🔥", "sibuk", time.Now().Add(time.Hour))
	frame := readUntil(t, cb, "note")
	if frame["from"] != a.ID {
		t.Fatalf("from note salah: %+v", frame)
	}
	n, ok := framePayload(t, frame)["note"].(map[string]any)
	if !ok || n["emoji"] != "🔥" || n["body"] != "sibuk" {
		t.Fatalf("payload note salah: %+v", frame)
	}

	hub.NoteDeleted(a.ID)
	frame = readUntil(t, cb, "note")
	if framePayload(t, frame)["note"] != nil {
		t.Fatalf("note yang dihapus harus null: %+v", frame)
	}
}

func TestChatAntarKontak(t *testing.T) {
	pool, srv := newTest(t)
	a := mkUser(t, pool, "wa")
	b := mkUser(t, pool, "wb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	if err := ca.WriteJSON(map[string]any{
		"type": "chat", "to": b.ID,
		"payload": map[string]any{"client_msg_id": "tmp-1", "body": "halo b"},
	}); err != nil {
		t.Fatalf("kirim: %v", err)
	}

	fb := readUntil(t, cb, "chat")
	pb, _ := fb["payload"].(map[string]any)
	if pb["body"] != "halo b" || fb["from"] != a.ID {
		t.Fatalf("frame penerima tidak sesuai: %+v", fb)
	}

	fa := readUntil(t, ca, "chat")
	pa, _ := fa["payload"].(map[string]any)
	if pa["client_msg_id"] != "tmp-1" {
		t.Fatalf("echo harus membawa client_msg_id: %+v", fa)
	}
	if pa["id"] == nil || pa["id"].(float64) <= 0 {
		t.Fatalf("echo harus membawa id dari database: %+v", fa)
	}

	rec := doGet(t, srv, a, "/messages?with="+b.ID)
	var hist struct {
		Messages []Message `json:"messages"`
	}
	decodeBody(t, rec, &hist)
	if len(hist.Messages) != 1 || hist.Messages[0].Body != "halo b" {
		t.Fatalf("riwayat tidak sesuai: %+v", hist.Messages)
	}

	if _, err := pool.Exec(context.Background(),
		`insert into profile_notes (user_id, emoji, body, expires_at)
		 values ($1, '🔥', 'sibuk', now() + interval '1 hour')`, a.ID); err != nil {
		t.Fatalf("insert note: %v", err)
	}

	rec = doGet(t, srv, b, "/conversations")
	var convs struct {
		Conversations []Conversation `json:"conversations"`
	}
	decodeBody(t, rec, &convs)
	if len(convs.Conversations) != 1 || convs.Conversations[0].Unread != 1 {
		t.Fatalf("unread harus 1: %+v", convs.Conversations)
	}
	if convs.Conversations[0].Note == nil || convs.Conversations[0].Note.Emoji != "🔥" {
		t.Fatalf("note percakapan tidak ikut: %+v", convs.Conversations[0])
	}
}

func TestReadReceipt(t *testing.T) {
	pool, srv := newTest(t)
	a := mkUser(t, pool, "xa")
	b := mkUser(t, pool, "xb")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	cb := dial(t, srv, b)

	if err := ca.WriteJSON(map[string]any{
		"type": "chat", "to": b.ID, "payload": map[string]any{"client_msg_id": "t1", "body": "dibaca?"},
	}); err != nil {
		t.Fatalf("kirim: %v", err)
	}
	fa := readUntil(t, ca, "chat")
	msgID := int64(fa["payload"].(map[string]any)["id"].(float64))

	if err := cb.WriteJSON(map[string]any{
		"type": "read", "to": a.ID, "payload": map[string]any{"up_to_id": msgID},
	}); err != nil {
		t.Fatalf("kirim read: %v", err)
	}

	fr := readUntil(t, ca, "read")
	if fr["from"] != b.ID {
		t.Fatalf("read receipt dari user salah: %+v", fr)
	}

	var readAt *time.Time
	if err := pool.QueryRow(context.Background(),
		`select read_at from messages where id = $1`, msgID).Scan(&readAt); err != nil {
		t.Fatalf("baca db: %v", err)
	}
	if readAt == nil {
		t.Fatal("read_at harusnya terisi")
	}
}

func TestDeliveredReceipt(t *testing.T) {
	pool, srv := newTest(t)
	a := mkUser(t, pool, "da")
	b := mkUser(t, pool, "db")
	makeContacts(t, pool, a, b)

	ca := dial(t, srv, a)
	dial(t, srv, b) // penerima online: frame masuk perangkatnya

	if err := ca.WriteJSON(map[string]any{
		"type": "chat", "to": b.ID, "payload": map[string]any{"client_msg_id": "d1", "body": "sampai?"},
	}); err != nil {
		t.Fatalf("kirim: %v", err)
	}
	fa := readUntil(t, ca, "chat")
	msgID := int64(fa["payload"].(map[string]any)["id"].(float64))

	fd := readUntil(t, ca, "delivered")
	if fd["from"] != b.ID {
		t.Fatalf("delivered dari user salah: %+v", fd)
	}
	if upTo := int64(fd["payload"].(map[string]any)["up_to_id"].(float64)); upTo != msgID {
		t.Fatalf("up_to_id = %d, mau %d", upTo, msgID)
	}

	var deliveredAt *time.Time
	if err := pool.QueryRow(context.Background(),
		`select delivered_at from messages where id = $1`, msgID).Scan(&deliveredAt); err != nil {
		t.Fatalf("baca db: %v", err)
	}
	if deliveredAt == nil {
		t.Fatal("delivered_at harusnya terisi")
	}

	rec := doGet(t, srv, a, "/messages?with="+b.ID)
	var hist struct {
		Messages []Message `json:"messages"`
	}
	decodeBody(t, rec, &hist)
	if len(hist.Messages) != 1 || hist.Messages[0].DeliveredAt == nil {
		t.Fatalf("riwayat harus membawa delivered_at: %+v", hist.Messages)
	}
}

func TestPesanKeNonKontakDitolak(t *testing.T) {
	pool, srv := newTest(t)
	a := mkUser(t, pool, "ya")
	z := mkUser(t, pool, "yz") // bukan kontak

	ca := dial(t, srv, a)

	if err := ca.WriteJSON(map[string]any{
		"type": "chat", "to": z.ID, "payload": map[string]any{"body": "boleh?"},
	}); err != nil {
		t.Fatalf("kirim: %v", err)
	}

	fe := readUntil(t, ca, "error")
	pe, _ := fe["payload"].(map[string]any)
	if pe["code"] != "not_contact" {
		t.Fatalf("kode error = %v, mau not_contact", pe["code"])
	}

	var count int
	if err := pool.QueryRow(context.Background(),
		`select count(*) from messages where sender_id = $1 and receiver_id = $2`, a.ID, z.ID).Scan(&count); err != nil {
		t.Fatalf("hitung: %v", err)
	}
	if count != 0 {
		t.Fatalf("pesan ke non-kontak tidak boleh tersimpan, ada %d", count)
	}
}

func TestRiwayatNonKontakDitolak(t *testing.T) {
	pool, srv := newTest(t)
	a := mkUser(t, pool, "za")
	z := mkUser(t, pool, "zz")

	rec := doGet(t, srv, a, "/messages?with="+z.ID)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, mau 403", rec.Code)
	}
}

func TestWSTanpaLogin(t *testing.T) {
	_, srv := newTest(t)
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws"
	if _, resp, err := websocket.DefaultDialer.Dial(url, nil); err == nil {
		t.Fatal("dial tanpa cookie harusnya gagal")
	} else if resp != nil && resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status = %d, mau 401", resp.StatusCode)
	}
}

func doGet(t *testing.T, srv *httptest.Server, u auth.User, path string) *httptest.ResponseRecorder {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, srv.URL+path, nil)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	req.AddCookie(&http.Cookie{Name: "session", Value: u.ID})
	rec := httptest.NewRecorder()
	srv.Config.Handler.ServeHTTP(rec, req)
	return rec
}

func decodeBody(t *testing.T, rec *httptest.ResponseRecorder, v any) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
}
