package profiles

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"wilwoop/auth"
	"wilwoop/db"
	"wilwoop/env"
)

type fakeAuth struct{ u auth.User }

func (f *fakeAuth) UserFromRequest(*http.Request) (auth.User, error) {
	if f.u.ID == "" {
		return auth.User{}, auth.ErrUnauthorized
	}
	return f.u, nil
}

func newTest(t *testing.T) (*fakeAuth, *http.ServeMux, *pgxpool.Pool) {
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

	fa := &fakeAuth{}
	h := New(pool, fa, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return fa, mux, pool
}

func mkUser(t *testing.T, pool *pgxpool.Pool, name string) auth.User {
	t.Helper()
	username := name + strconv.FormatInt(time.Now().UnixNano()%1_000_000_000, 10)
	var id string
	err := pool.QueryRow(context.Background(),
		`insert into users (username, google_id, email, display_name)
		 values ($1, $2, $3, $4) returning id`,
		username, "g-"+username, username+"@test.local", "Nama "+name).Scan(&id)
	if err != nil {
		t.Fatalf("buat user %q: %v", username, err)
	}
	t.Cleanup(func() {
		pool.Exec(context.Background(), `delete from users where id = $1`, id)
	})
	return auth.User{ID: id, Username: &username, DisplayName: "Nama " + name}
}

func do(t *testing.T, mux *http.ServeMux, fa *fakeAuth, as auth.User, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	fa.u = as
	var req *http.Request
	if body == "" {
		req = httptest.NewRequest(method, path, nil)
	} else {
		req = httptest.NewRequest(method, path, bytes.NewBufferString(body))
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

type profileResponse struct {
	User publicUser `json:"user"`
	Note *note      `json:"note"`
}

func TestNoteFlow(t *testing.T) {
	fa, mux, pool := newTest(t)
	a := mkUser(t, pool, "pa")
	b := mkUser(t, pool, "pb")

	// Bukan kontak: profil b tidak boleh terlihat oleh a.
	if rec := do(t, mux, fa, a, http.MethodGet, "/profiles/"+b.ID, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("non-kontak status = %d, mau 404", rec.Code)
	}

	if _, err := pool.Exec(context.Background(),
		`insert into contacts (user_id, contact_id) values ($1, $2), ($2, $1)`,
		a.ID, b.ID); err != nil {
		t.Fatalf("jadikan kontak: %v", err)
	}

	// Pemilik mengisi note.
	rec := do(t, mux, fa, b, http.MethodPut, "/me/note", `{"emoji":"😀","body":"halo dunia"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("put note status = %d body=%s", rec.Code, rec.Body.String())
	}

	// Kontak melihat note.
	rec = do(t, mux, fa, a, http.MethodGet, "/profiles/"+b.ID, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("get profil status = %d body=%s", rec.Code, rec.Body.String())
	}
	var got profileResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode profil: %v", err)
	}
	if got.Note == nil || got.Note.Emoji != "😀" || got.Note.Body != "halo dunia" {
		t.Fatalf("note tidak sesuai: %+v", got.Note)
	}
	if got.User.ID != b.ID || got.User.DisplayName != b.DisplayName {
		t.Fatalf("user tidak sesuai: %+v", got.User)
	}

	// Note kedaluwarsa tidak ditampilkan.
	if _, err := pool.Exec(context.Background(),
		`update profile_notes set expires_at = now() - interval '1 hour' where user_id = $1`, b.ID); err != nil {
		t.Fatalf("expire note: %v", err)
	}
	rec = do(t, mux, fa, a, http.MethodGet, "/profiles/"+b.ID, "")
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode profil: %v", err)
	}
	if got.Note != nil {
		t.Fatalf("note kedaluwarsa masih tampil: %+v", got.Note)
	}

	// Validasi body kosong.
	if rec := do(t, mux, fa, b, http.MethodPut, "/me/note", `{"emoji":"😀","body":"   "}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("note kosong status = %d, mau 400", rec.Code)
	}

	// Durasi custom 4 jam.
	rec = do(t, mux, fa, b, http.MethodPut, "/me/note", `{"emoji":"🔥","body":"empat jam","hours":4}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("put note 4 jam status = %d body=%s", rec.Code, rec.Body.String())
	}
	var n4 note
	if err := json.Unmarshal(rec.Body.Bytes(), &n4); err != nil {
		t.Fatalf("decode note 4 jam: %v", err)
	}
	if d := time.Until(n4.ExpiresAt); d > 4*time.Hour+time.Minute || d < 4*time.Hour-time.Minute {
		t.Fatalf("expires_at tidak sekitar 4 jam: %v", d)
	}

	// Hapus note.
	if rec := do(t, mux, fa, b, http.MethodDelete, "/me/note", ""); rec.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, mau 204", rec.Code)
	}
}
