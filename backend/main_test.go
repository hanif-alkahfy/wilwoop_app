package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWithCORS(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := withCORS(next, "https://wilwoop.vercel.app")

	t.Run("origin diizinkan", func(t *testing.T) {
		r := httptest.NewRequest(http.MethodGet, "/me", nil)
		r.Header.Set("Origin", "https://wilwoop.vercel.app")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, r)
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "https://wilwoop.vercel.app" {
			t.Fatalf("Allow-Origin = %q", got)
		}
		if got := rec.Header().Get("Access-Control-Allow-Credentials"); got != "true" {
			t.Fatalf("Allow-Credentials = %q", got)
		}
	})

	t.Run("preflight", func(t *testing.T) {
		r := httptest.NewRequest(http.MethodOptions, "/me/username", nil)
		r.Header.Set("Origin", "https://wilwoop.vercel.app")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, r)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d, mau 204", rec.Code)
		}
		if got := rec.Header().Get("Access-Control-Allow-Methods"); got == "" {
			t.Fatal("Allow-Methods kosong")
		}
		if got := rec.Header().Get("Access-Control-Allow-Headers"); got != "Content-Type, Authorization" {
			t.Fatalf("Allow-Headers = %q", got)
		}
	})

	t.Run("origin lain ditolak", func(t *testing.T) {
		r := httptest.NewRequest(http.MethodGet, "/me", nil)
		r.Header.Set("Origin", "https://jahat.example")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, r)
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
			t.Fatalf("Allow-Origin = %q, mau kosong", got)
		}
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, mau 200", rec.Code)
		}
	})
}

func TestOriginOf(t *testing.T) {
	cases := map[string]string{
		"https://wilwoop.vercel.app/": "https://wilwoop.vercel.app",
		"http://localhost:5173/":      "http://localhost:5173",
		"/":                           "",
		"":                            "",
	}
	for raw, want := range cases {
		if got := originOf(raw); got != want {
			t.Errorf("originOf(%q) = %q, mau %q", raw, got, want)
		}
	}
}
