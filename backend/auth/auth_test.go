package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"wilwoop/db"
	"wilwoop/env"
)

func testHandler(t *testing.T) *Handler {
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

	h, err := New(pool, Config{
		ClientID:     "123.apps.googleusercontent.com",
		ClientSecret: "rahasia-uji",
		RedirectURL:  "http://localhost:8080/auth/google/callback",
		RedirectURLs: []string{"http://192.168.1.228:5173/auth/google/callback"},
		JWTSecret:    []byte("0123456789abcdef0123456789abcdef"),
		FrontendURL:  "http://localhost:5173/",
	})
	if err != nil {
		t.Fatalf("new handler: %v", err)
	}
	return h
}

func randomStateOrFail(t *testing.T) string {
	t.Helper()
	s, err := randomState()
	if err != nil {
		t.Fatalf("state: %v", err)
	}
	return s
}

func TestRedirectSesuaiHost(t *testing.T) {
	h := testHandler(t)

	cases := []struct {
		host         string
		wantRedirect string
		wantFrontend string
	}{
		{"192.168.1.228:5173", "http://192.168.1.228:5173/auth/google/callback", "http://192.168.1.228:5173/"},
		{"localhost:5173", "http://localhost:8080/auth/google/callback", "http://localhost:5173/"},
		{"192.168.1.228:8080", "http://localhost:8080/auth/google/callback", "http://localhost:5173/"},
	}
	for _, c := range cases {
		r := httptest.NewRequest(http.MethodGet, "http://"+c.host+"/auth/google", nil)
		if got := h.redirectFor(r); got != c.wantRedirect {
			t.Errorf("host %s: redirect %q, mau %q", c.host, got, c.wantRedirect)
		}
		if got := h.frontendURL(r); got != c.wantFrontend {
			t.Errorf("host %s: frontend %q, mau %q", c.host, got, c.wantFrontend)
		}
	}
}

func TestStartSetCookieState(t *testing.T) {
	h := testHandler(t)
	mux := http.NewServeMux()
	h.Register(mux)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/auth/google", nil))

	if rec.Code != http.StatusFound {
		t.Fatalf("status = %d, mau %d", rec.Code, http.StatusFound)
	}
	loc := rec.Header().Get("Location")
	if !strings.Contains(loc, "accounts.google.com") || !strings.Contains(loc, "state=") {
		t.Fatalf("redirect tidak ke Google dengan state: %s", loc)
	}

	var state *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == stateCookie {
			state = c
		}
	}
	if state == nil || len(state.Value) != 64 || !state.HttpOnly {
		t.Fatalf("cookie state tidak sesuai: %+v", state)
	}
}

func TestCallbackStateTidakValid(t *testing.T) {
	h := testHandler(t)
	mux := http.NewServeMux()
	h.Register(mux)

	cases := []struct {
		name   string
		cookie string
		query  string
	}{
		{"tanpa cookie", "", "?state=abc&code=x"},
		{"state beda", "abc", "?state=xyz&code=x"},
		{"state kosong", "", "?code=x"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/auth/google/callback"+c.query, nil)
			if c.cookie != "" {
				req.AddCookie(&http.Cookie{Name: stateCookie, Value: c.cookie})
			}
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, mau 400", rec.Code)
			}
		})
	}
}

func TestUsernameProblem(t *testing.T) {
	valid := []string{"hanif", "hanif_1", "a234", "user_name_20chars"}
	for _, u := range valid {
		if msg := usernameProblem(u); msg != "" {
			t.Errorf("%q harusnya valid, dapat: %s", u, msg)
		}
	}
	invalid := []string{"", "ab", "Hanif", "hanif!", "a23456789012345678901", "admin", "ws", "pak budi"}
	for _, u := range invalid {
		if msg := usernameProblem(u); msg == "" {
			t.Errorf("%q harusnya ditolak", u)
		}
	}
}

func TestNormalizeUsername(t *testing.T) {
	if got := normalizeUsername("  UJI_Hanif_2 "); got != "uji_hanif_2" {
		t.Fatalf("normalize = %q", got)
	}
}

func TestSessionRoundTrip(t *testing.T) {
	secret := []byte("0123456789abcdef0123456789abcdef")
	tok, err := signSession(secret, "user-1", time.Now())
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	sub, err := parseSession(secret, tok)
	if err != nil || sub != "user-1" {
		t.Fatalf("parse: sub=%q err=%v", sub, err)
	}
	if _, err := parseSession([]byte("secret-lain-0123456789abcdef0000"), tok); err == nil {
		t.Fatal("token dengan secret lain harusnya ditolak")
	}
}

func TestUpsertUserBaruLaluUpdate(t *testing.T) {
	h := testHandler(t)
	ctx := context.Background()
	sub := "g-test-" + randomStateOrFail(t)
	t.Cleanup(func() {
		h.pool.Exec(ctx, `delete from users where google_id = $1`, sub)
	})

	u1, err := h.upsertGoogleUser(ctx, googleUser{Sub: sub, Email: "a@test.local", Name: "Nama Awal", Picture: "http://p/1"})
	if err != nil {
		t.Fatalf("upsert baru: %v", err)
	}
	if u1.HasUsername() {
		t.Fatal("user baru harusnya belum punya username")
	}

	u2, err := h.upsertGoogleUser(ctx, googleUser{Sub: sub, Email: "a@test.local", Name: "Nama Baru", Picture: ""})
	if err != nil {
		t.Fatalf("upsert ulang: %v", err)
	}
	if u2.ID != u1.ID {
		t.Fatalf("google_id sama harusnya user sama: %s vs %s", u1.ID, u2.ID)
	}
	if u2.DisplayName != "Nama Awal" || u2.AvatarURL != nil {
		t.Fatalf("nama tidak boleh ditimpa Google, avatar ikut update: %+v", u2)
	}
}

func TestSetNamaDanTidakDitimpaGoogle(t *testing.T) {
	h := testHandler(t)
	ctx := context.Background()
	sub := "g-nama-" + randomStateOrFail(t)
	t.Cleanup(func() {
		h.pool.Exec(ctx, `delete from users where google_id = $1`, sub)
	})

	u, err := h.upsertGoogleUser(ctx, googleUser{Sub: sub, Email: "nama@test.local", Name: "Nama Google"})
	if err != nil {
		t.Fatalf("upsert: %v", err)
	}

	token, err := signSession(h.cfg.JWTSecret, u.ID, time.Now())
	if err != nil {
		t.Fatalf("session: %v", err)
	}

	mux := http.NewServeMux()
	h.Register(mux)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/me/name", strings.NewReader(`{"display_name":"  Nama Pilihan  "}`))
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("set nama status %d: %s", rec.Code, rec.Body.String())
	}
	var me meResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &me); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if me.DisplayName != "Nama Pilihan" {
		t.Fatalf("nama = %q, mau 'Nama Pilihan'", me.DisplayName)
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/me/name", strings.NewReader(`{"display_name":"   "}`))
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("nama kosong harus 400, dapat %d", rec.Code)
	}

	// login Google berikutnya tidak boleh menimpa nama pilihan.
	again, err := h.upsertGoogleUser(ctx, googleUser{Sub: sub, Email: "nama@test.local", Name: "Nama Google Lagi"})
	if err != nil {
		t.Fatalf("upsert ulang: %v", err)
	}
	if again.DisplayName != "Nama Pilihan" {
		t.Fatalf("nama ditimpa Google: %q", again.DisplayName)
	}
}

func TestMeTanpaCookie(t *testing.T) {
	h := testHandler(t)
	mux := http.NewServeMux()
	h.Register(mux)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/me", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, mau 401", rec.Code)
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body["error"] != "unauthorized" {
		t.Fatalf("body error tidak sesuai: %s", rec.Body.String())
	}
}
