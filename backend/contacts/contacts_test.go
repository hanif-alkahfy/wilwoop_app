package contacts

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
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
	"wilwoop/presence"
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
	h := New(pool, fa, presence.New(), nil)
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

func requestContact(t *testing.T, mux *http.ServeMux, fa *fakeAuth, as auth.User, username string) *httptest.ResponseRecorder {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"username": username})
	return do(t, mux, fa, as, http.MethodPost, "/contacts/request", string(body))
}

type fakeNotifier struct {
	to []string
}

func (f *fakeNotifier) ContactRequest(to string) {
	f.to = append(f.to, to)
}

func TestNotifikasiUndangan(t *testing.T) {
	fa, _, pool := newTest(t)
	a := mkUser(t, pool, "na")
	b := mkUser(t, pool, "nb")

	fn := &fakeNotifier{}
	h := New(pool, fa, presence.New(), fn)
	mux := http.NewServeMux()
	h.Register(mux)

	if rec := requestContact(t, mux, fa, a, *b.Username); rec.Code != http.StatusOK {
		t.Fatalf("request status = %d body=%s", rec.Code, rec.Body.String())
	}
	if len(fn.to) != 1 || fn.to[0] != b.ID {
		t.Fatalf("notifikasi undangan tidak dikirim ke target: %+v", fn.to)
	}
}

func TestAlurUndangTerima(t *testing.T) {
	fa, mux, pool := newTest(t)
	a := mkUser(t, pool, "ca")
	b := mkUser(t, pool, "cb")

	rec := requestContact(t, mux, fa, a, *b.Username)
	if rec.Code != http.StatusOK {
		t.Fatalf("request status = %d body=%s", rec.Code, rec.Body.String())
	}
	if got := decode[map[string]string](t, rec)["status"]; got != "pending" {
		t.Fatalf("status = %q, mau pending", got)
	}

	rec = do(t, mux, fa, b, http.MethodGet, "/contacts/requests", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("inbox status = %d", rec.Code)
	}
	inbox := decode[struct {
		Requests []IncomingRequest `json:"requests"`
	}](t, rec)
	if len(inbox.Requests) != 1 || inbox.Requests[0].From.ID != a.ID {
		t.Fatalf("inbox tidak sesuai: %+v", inbox.Requests)
	}
	reqID := inbox.Requests[0].ID

	rec = do(t, mux, fa, b, http.MethodPost, fmt.Sprintf("/contacts/requests/%d/accept", reqID), "")
	if rec.Code != http.StatusOK {
		t.Fatalf("accept status = %d body=%s", rec.Code, rec.Body.String())
	}

	for _, u := range []struct {
		name string
		as   auth.User
		want string
	}{{"a", a, b.ID}, {"b", b, a.ID}} {
		rec = do(t, mux, fa, u.as, http.MethodGet, "/contacts", "")
		list := decode[struct {
			Contacts []Contact `json:"contacts"`
		}](t, rec)
		if len(list.Contacts) != 1 || list.Contacts[0].ID != u.want {
			t.Fatalf("%s: daftar kontak tidak sesuai: %+v", u.name, list.Contacts)
		}
	}

	rec = requestContact(t, mux, fa, a, *b.Username)
	if rec.Code != http.StatusConflict {
		t.Fatalf("request ulang status = %d, mau 409", rec.Code)
	}

	rec = do(t, mux, fa, b, http.MethodGet, "/contacts/requests", "")
	if got := decode[struct {
		Requests []IncomingRequest `json:"requests"`
	}](t, rec); len(got.Requests) != 0 {
		t.Fatalf("inbox harusnya kosong: %+v", got.Requests)
	}
}

func TestRequestBalikOtomatisDiterima(t *testing.T) {
	fa, mux, pool := newTest(t)
	a := mkUser(t, pool, "da")
	b := mkUser(t, pool, "db")

	if rec := requestContact(t, mux, fa, a, *b.Username); rec.Code != http.StatusOK {
		t.Fatalf("request a->b: %d", rec.Code)
	}
	rec := requestContact(t, mux, fa, b, *a.Username)
	if rec.Code != http.StatusOK {
		t.Fatalf("request b->a: %d body=%s", rec.Code, rec.Body.String())
	}
	if got := decode[map[string]string](t, rec)["status"]; got != "accepted" {
		t.Fatalf("status = %q, mau accepted", got)
	}

	rec = do(t, mux, fa, a, http.MethodGet, "/contacts", "")
	list := decode[struct {
		Contacts []Contact `json:"contacts"`
	}](t, rec)
	if len(list.Contacts) != 1 || list.Contacts[0].ID != b.ID {
		t.Fatalf("a harusnya punya b sebagai kontak: %+v", list.Contacts)
	}
}

func TestUndangDiriSendiriDitolak(t *testing.T) {
	fa, mux, pool := newTest(t)
	a := mkUser(t, pool, "ea")

	rec := requestContact(t, mux, fa, a, *a.Username)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, mau 400", rec.Code)
	}
	if got := decode[map[string]string](t, rec)["error"]; got != "self" {
		t.Fatalf("error = %q, mau self", got)
	}
}

func TestUsernameTidakAda(t *testing.T) {
	fa, mux, pool := newTest(t)
	a := mkUser(t, pool, "fa")

	rec := requestContact(t, mux, fa, a, "tidak_ada_xyz")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, mau 404", rec.Code)
	}
}

func TestTolakLaluBolehUndangLagi(t *testing.T) {
	fa, mux, pool := newTest(t)
	a := mkUser(t, pool, "ga")
	b := mkUser(t, pool, "gb")

	if rec := requestContact(t, mux, fa, a, *b.Username); rec.Code != http.StatusOK {
		t.Fatalf("request: %d", rec.Code)
	}
	rec := do(t, mux, fa, b, http.MethodGet, "/contacts/requests", "")
	inbox := decode[struct {
		Requests []IncomingRequest `json:"requests"`
	}](t, rec)

	rec = do(t, mux, fa, b, http.MethodPost, fmt.Sprintf("/contacts/requests/%d/reject", inbox.Requests[0].ID), "")
	if rec.Code != http.StatusOK {
		t.Fatalf("reject: %d body=%s", rec.Code, rec.Body.String())
	}

	rec = do(t, mux, fa, a, http.MethodGet, "/contacts", "")
	if got := decode[struct {
		Contacts []Contact `json:"contacts"`
	}](t, rec); len(got.Contacts) != 0 {
		t.Fatalf("setelah ditolak tidak boleh jadi kontak: %+v", got.Contacts)
	}

	rec = requestContact(t, mux, fa, a, *b.Username)
	if rec.Code != http.StatusOK {
		t.Fatalf("undang ulang setelah ditolak harusnya boleh: %d body=%s", rec.Code, rec.Body.String())
	}
}

func TestOrangLainTidakBisaAccept(t *testing.T) {
	fa, mux, pool := newTest(t)
	a := mkUser(t, pool, "ha")
	b := mkUser(t, pool, "hb")
	c := mkUser(t, pool, "hc")

	if rec := requestContact(t, mux, fa, a, *b.Username); rec.Code != http.StatusOK {
		t.Fatalf("request: %d", rec.Code)
	}
	rec := do(t, mux, fa, b, http.MethodGet, "/contacts/requests", "")
	inbox := decode[struct {
		Requests []IncomingRequest `json:"requests"`
	}](t, rec)

	rec = do(t, mux, fa, c, http.MethodPost, fmt.Sprintf("/contacts/requests/%d/accept", inbox.Requests[0].ID), "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("c tidak boleh accept milik b: status %d", rec.Code)
	}
}

func TestRateLimit(t *testing.T) {
	fa, mux, pool := newTest(t)
	a := mkUser(t, pool, "ia")

	for i := 1; i <= maxRequestsPerHour; i++ {
		if rec := requestContact(t, mux, fa, a, "tidak_ada_xyz"); rec.Code != http.StatusNotFound {
			t.Fatalf("percobaan %d: status %d, mau 404", i, rec.Code)
		}
	}
	rec := requestContact(t, mux, fa, a, "tidak_ada_xyz")
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("percobaan ke-%d harusnya 429, dapat %d", maxRequestsPerHour+1, rec.Code)
	}
}

func TestTanpaLogin(t *testing.T) {
	fa, mux, _ := newTest(t)
	rec := do(t, mux, fa, auth.User{}, http.MethodGet, "/contacts", "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, mau 401", rec.Code)
	}
}

func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode body %q: %v", rec.Body.String(), err)
	}
	return v
}
