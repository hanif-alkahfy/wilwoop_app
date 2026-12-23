// Package ws: hub WebSocket untuk chat, presence, dan (nanti) signaling panggilan.
package ws

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5/pgxpool"

	"wilwoop/auth"
	"wilwoop/httpx"
	"wilwoop/presence"
)

const (
	// SDP offer/answer Chrome bisa ~5 KB, jadi batas frame jauh di atas chat biasa.
	frameLimit      = 64 * 1024
	writeTimeout    = 10 * time.Second
	readTimeout     = 60 * time.Second
	pingInterval    = 30 * time.Second
	sendBuffer      = 32
	maxFramesPerMin = 30
)

// Auth bagian yang dipakai dari auth.Handler; interface supaya bisa dites tanpa JWT.
type Auth interface {
	UserFromRequest(r *http.Request) (auth.User, error)
	UserFromToken(ctx context.Context, token string) (auth.User, error)
}

type Hub struct {
	auth          Auth
	pool          *pgxpool.Pool
	presence      *presence.Tracker
	allowedOrigin string // origin frontend (FRONTEND_URL) untuk WebSocket lintas-origin

	mu    sync.RWMutex
	conns map[string]map[*client]struct{}

	callMu      sync.Mutex
	calls       map[string]*call
	callTimeout time.Duration
	callMinute  time.Duration
	callGrace   time.Duration
}

func New(a Auth, p *presence.Tracker, pool *pgxpool.Pool, allowedOrigin string) *Hub {
	return &Hub{
		auth:          a,
		pool:          pool,
		presence:      p,
		allowedOrigin: allowedOrigin,
		conns:         map[string]map[*client]struct{}{},
		calls:         map[string]*call{},
		callTimeout:   30 * time.Second,
		callMinute:    time.Minute,
		callGrace:     30 * time.Second,
	}
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  frameLimit,
	WriteBufferSize: frameLimit,
}

func (h *Hub) originAllowed(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true // klien non-browser / tes
	}
	if h.allowedOrigin != "" && origin == h.allowedOrigin {
		return true
	}
	u, err := url.Parse(origin)
	return err == nil && u.Host == r.Host
}

func (h *Hub) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /ws", h.serveWS)
	mux.HandleFunc("GET /messages", h.listMessages)
	mux.HandleFunc("GET /conversations", h.listConversations)
	mux.HandleFunc("GET /calls", h.listCalls)
}

// wsToken mengambil JWT dari Sec-WebSocket-Protocol: "wilwoop, <jwt>".
func wsToken(r *http.Request) string {
	for _, part := range strings.Split(r.Header.Get("Sec-WebSocket-Protocol"), ",") {
		if p := strings.TrimSpace(part); p != "" && p != "wilwoop" {
			return p
		}
	}
	return ""
}

func (h *Hub) serveWS(w http.ResponseWriter, r *http.Request) {
	var u auth.User
	var err error
	if token := wsToken(r); token != "" {
		u, err = h.auth.UserFromToken(r.Context(), token)
	} else {
		u, err = h.auth.UserFromRequest(r)
	}
	if err != nil {
		if err == auth.ErrUnauthorized {
			httpx.WriteErr(w, http.StatusUnauthorized, "unauthorized", "belum login")
			return
		}
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca user")
		return
	}
	if !u.HasUsername() {
		httpx.WriteErr(w, http.StatusForbidden, "no_username", "pilih username dulu")
		return
	}

	up := upgrader
	up.CheckOrigin = h.originAllowed
	up.Subprotocols = []string{"wilwoop"}
	conn, err := up.Upgrade(w, r, nil)
	if err != nil {
		return // upgrader sudah menulis respons
	}

	c := &client{
		hub:  h,
		user: u,
		conn: conn,
		send: make(chan []byte, sendBuffer),
	}

	h.add(c)
	h.presence.Connect(u.ID)
	go h.broadcastPresence(u.ID, true)
	slog.Info("ws connect", "user", u.ID, "online_total", h.onlineCount())

	go c.writePump()
	c.readPump()

	h.remove(c)
	h.dropCall(u.ID)
	h.presence.Disconnect(u.ID)
	if !h.presence.Online(u.ID) {
		go h.broadcastPresence(u.ID, false)
	}
	slog.Info("ws disconnect", "user", u.ID)
}

func (h *Hub) add(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.conns[c.user.ID] == nil {
		h.conns[c.user.ID] = map[*client]struct{}{}
	}
	h.conns[c.user.ID][c] = struct{}{}
}

func (h *Hub) remove(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.conns[c.user.ID], c)
	if len(h.conns[c.user.ID]) == 0 {
		delete(h.conns, c.user.ID)
	}
	close(c.send)
}

func (h *Hub) onlineCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.conns)
}

// sendTo mengirim frame ke semua koneksi user; user offline = frame hilang (klien tarik riwayat).
func (h *Hub) sendTo(userID string, frame outbound) {
	b, err := json.Marshal(frame)
	if err != nil {
		slog.Error("marshal frame", "err", err)
		return
	}

	h.mu.RLock()
	targets := make([]*client, 0, len(h.conns[userID]))
	for c := range h.conns[userID] {
		targets = append(targets, c)
	}
	h.mu.RUnlock()

	for _, c := range targets {
		select {
		case c.send <- b:
		default: // klien lambat: putuskan, biar reconnect lalu tarik riwayat
			c.conn.Close()
		}
	}
}

func (h *Hub) sendErr(c *client, code, msg string) {
	h.sendTo(c.user.ID, outbound{Type: "error", Payload: errorPayload{Code: code, Message: msg}})
}

func (h *Hub) broadcastPresence(userID string, online bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	rows, err := h.pool.Query(ctx, `select contact_id from contacts where user_id = $1`, userID)
	if err != nil {
		slog.Error("query kontak untuk presence", "err", err)
		return
	}
	defer rows.Close()

	for rows.Next() {
		var peer string
		if err := rows.Scan(&peer); err != nil {
			slog.Error("scan kontak", "err", err)
			return
		}
		h.sendTo(peer, outbound{Type: "presence", Payload: presencePayload{UserID: userID, Online: online}})
	}
}
