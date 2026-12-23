package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestSessionCookieSameSite(t *testing.T) {
	secret := []byte("0123456789abcdef0123456789abcdef")
	for _, tc := range []struct {
		secure bool
		want   http.SameSite
	}{
		{true, http.SameSiteNoneMode},
		{false, http.SameSiteLaxMode},
	} {
		h := &Handler{cfg: Config{JWTSecret: secret, CookieSecure: tc.secure}, now: time.Now}
		rec := httptest.NewRecorder()
		if err := h.setSession(rec, User{ID: "u1"}); err != nil {
			t.Fatalf("setSession: %v", err)
		}
		cookies := rec.Result().Cookies()
		if len(cookies) != 1 {
			t.Fatalf("jumlah cookie = %d, mau 1", len(cookies))
		}
		c := cookies[0]
		if c.SameSite != tc.want || c.Secure != tc.secure || !c.HttpOnly {
			t.Fatalf("secure=%v: cookie = %+v", tc.secure, c)
		}
	}
}
