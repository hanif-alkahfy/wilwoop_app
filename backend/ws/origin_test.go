package ws

import (
	"net/http/httptest"
	"testing"
)

func TestWSToken(t *testing.T) {
	r := httptest.NewRequest("GET", "http://api.example/ws", nil)
	r.Header.Set("Sec-WebSocket-Protocol", "wilwoop, jwt.token.value")
	if got := wsToken(r); got != "jwt.token.value" {
		t.Fatalf("wsToken = %q", got)
	}
	if got := wsToken(httptest.NewRequest("GET", "http://api.example/ws", nil)); got != "" {
		t.Fatalf("tanpa header wsToken = %q", got)
	}
}

func TestOriginAllowed(t *testing.T) {
	h := &Hub{allowedOrigin: "https://wilwoop.vercel.app"}
	cases := []struct {
		name   string
		origin string
		host   string
		want   bool
	}{
		{"frontend", "https://wilwoop.vercel.app", "api.wilwoop.example", true},
		{"same origin", "https://api.wilwoop.example", "api.wilwoop.example", true},
		{"tanpa origin", "", "api.wilwoop.example", true},
		{"origin asing", "https://jahat.example", "api.wilwoop.example", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "http://"+c.host+"/ws", nil)
			if c.origin != "" {
				r.Header.Set("Origin", c.origin)
			}
			if got := h.originAllowed(r); got != c.want {
				t.Fatalf("originAllowed = %v, mau %v", got, c.want)
			}
		})
	}
}
