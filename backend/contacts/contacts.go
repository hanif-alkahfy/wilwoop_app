// Package contacts: permintaan kontak (by username) dan daftar kontak.
package contacts

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"wilwoop/auth"
	"wilwoop/httpx"
	"wilwoop/presence"
)

const (
	maxRequestsPerHour = 10
	requestWindow      = time.Hour
)

// Auth adalah bagian yang dipakai dari auth.Handler; dibuat interface supaya bisa dites tanpa JWT.
type Auth interface {
	UserFromRequest(r *http.Request) (auth.User, error)
}

// Notifier memberi tahu target saat ada undangan baru (dipenuhi ws.Hub).
type Notifier interface {
	ContactRequest(to string)
}

type Handler struct {
	pool     *pgxpool.Pool
	auth     Auth
	presence *presence.Tracker
	notifier Notifier
	now      func() time.Time

	mu      sync.Mutex
	windows map[string]*window // shortcut: in-memory, reset saat restart; cukup satu instance
}

type window struct {
	count int
	reset time.Time
}

func New(pool *pgxpool.Pool, a Auth, p *presence.Tracker, notifier Notifier) *Handler {
	return &Handler{
		pool:     pool,
		auth:     a,
		presence: p,
		notifier: notifier,
		now:      time.Now,
		windows:  map[string]*window{},
	}
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /contacts/request", h.request)
	mux.HandleFunc("GET /contacts/requests", h.inbox)
	mux.HandleFunc("POST /contacts/requests/{id}/accept", h.accept)
	mux.HandleFunc("POST /contacts/requests/{id}/reject", h.reject)
	mux.HandleFunc("GET /contacts", h.list)
}

// PublicUser adalah user lain sebagaimana dilihat dari daftar kontak/undangan.
type PublicUser struct {
	ID          string  `json:"id"`
	Username    *string `json:"username"`
	DisplayName string  `json:"display_name"`
	AvatarURL   *string `json:"avatar_url"`
}

type Contact struct {
	PublicUser
	Online bool `json:"online"`
}

type IncomingRequest struct {
	ID        int64      `json:"id"`
	From      PublicUser `json:"from"`
	CreatedAt time.Time  `json:"created_at"`
}

func (h *Handler) request(w http.ResponseWriter, r *http.Request) {
	me, ok := h.current(w, r)
	if !ok {
		return
	}
	if !h.allow(me.ID) {
		httpx.WriteErr(w, http.StatusTooManyRequests, "rate_limited", "terlalu banyak permintaan, coba lagi nanti")
		return
	}

	var body struct {
		Username string `json:"username"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil {
		httpx.WriteErr(w, http.StatusBadRequest, "body_invalid", `body harus JSON {"username":"..."}`)
		return
	}

	ctx := r.Context()
	tx, err := h.pool.Begin(ctx)
	if err != nil {
		h.dbErr(w, err)
		return
	}
	defer tx.Rollback(ctx)

	var target string
	err = tx.QueryRow(ctx, `select id from users where username = lower(trim($1))`, body.Username).Scan(&target)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.WriteErr(w, http.StatusNotFound, "user_not_found", "username tidak ditemukan")
		return
	}
	if err != nil {
		h.dbErr(w, err)
		return
	}
	if target == me.ID {
		httpx.WriteErr(w, http.StatusBadRequest, "self", "tidak bisa menambahkan diri sendiri")
		return
	}

	var isContact bool
	if err := tx.QueryRow(ctx,
		`select exists(select 1 from contacts where user_id = $1 and contact_id = $2)`,
		me.ID, target).Scan(&isContact); err != nil {
		h.dbErr(w, err)
		return
	}
	if isContact {
		httpx.WriteErr(w, http.StatusConflict, "already_contact", "sudah menjadi kontak")
		return
	}

	// Kalau lawan sudah lebih dulu mengirim permintaan, langsung diterima.
	var accepted bool
	err = tx.QueryRow(ctx,
		`update contact_requests set status = 'accepted'
		 where from_user_id = $2 and to_user_id = $1 and status = 'pending'
		 returning id`, me.ID, target).Scan(new(int64))
	switch {
	case err == nil:
		accepted = true
	case errors.Is(err, pgx.ErrNoRows):
		if _, err := tx.Exec(ctx,
			`insert into contact_requests (from_user_id, to_user_id) values ($1, $2)
			 on conflict do nothing`, me.ID, target); err != nil {
			h.dbErr(w, err)
			return
		}
	default:
		h.dbErr(w, err)
		return
	}

	if accepted {
		if _, err := tx.Exec(ctx,
			`insert into contacts (user_id, contact_id) values ($1, $2), ($2, $1)
			 on conflict do nothing`, me.ID, target); err != nil {
			h.dbErr(w, err)
			return
		}
	}
	if err := tx.Commit(ctx); err != nil {
		h.dbErr(w, err)
		return
	}

	status := "pending"
	if accepted {
		status = "accepted"
	} else if h.notifier != nil {
		h.notifier.ContactRequest(target)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": status})
}

func (h *Handler) inbox(w http.ResponseWriter, r *http.Request) {
	me, ok := h.current(w, r)
	if !ok {
		return
	}

	rows, err := h.pool.Query(r.Context(),
		`select r.id, u.id, u.username, u.display_name, u.avatar_url, r.created_at
		 from contact_requests r
		 join users u on u.id = r.from_user_id
		 where r.to_user_id = $1 and r.status = 'pending'
		 order by r.created_at desc`, me.ID)
	if err != nil {
		h.dbErr(w, err)
		return
	}
	defer rows.Close()

	list := make([]IncomingRequest, 0, 4)
	for rows.Next() {
		var it IncomingRequest
		if err := rows.Scan(&it.ID, &it.From.ID, &it.From.Username, &it.From.DisplayName, &it.From.AvatarURL, &it.CreatedAt); err != nil {
			h.dbErr(w, err)
			return
		}
		list = append(list, it)
	}
	if err := rows.Err(); err != nil {
		h.dbErr(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"requests": list})
}

func (h *Handler) accept(w http.ResponseWriter, r *http.Request) {
	me, ok := h.current(w, r)
	if !ok {
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}

	ctx := r.Context()
	tx, err := h.pool.Begin(ctx)
	if err != nil {
		h.dbErr(w, err)
		return
	}
	defer tx.Rollback(ctx)

	var from string
	err = tx.QueryRow(ctx,
		`update contact_requests set status = 'accepted'
		 where id = $1 and to_user_id = $2 and status = 'pending'
		 returning from_user_id`, id, me.ID).Scan(&from)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.WriteErr(w, http.StatusNotFound, "not_found", "undangan tidak ada atau sudah diproses")
		return
	}
	if err != nil {
		h.dbErr(w, err)
		return
	}
	if _, err := tx.Exec(ctx,
		`insert into contacts (user_id, contact_id) values ($1, $2), ($2, $1)
		 on conflict do nothing`, me.ID, from); err != nil {
		h.dbErr(w, err)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		h.dbErr(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "accepted"})
}

func (h *Handler) reject(w http.ResponseWriter, r *http.Request) {
	me, ok := h.current(w, r)
	if !ok {
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}

	tag, err := h.pool.Exec(r.Context(),
		`update contact_requests set status = 'rejected'
		 where id = $1 and to_user_id = $2 and status = 'pending'`, id, me.ID)
	if err != nil {
		h.dbErr(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.WriteErr(w, http.StatusNotFound, "not_found", "undangan tidak ada atau sudah diproses")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "rejected"})
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	me, ok := h.current(w, r)
	if !ok {
		return
	}

	rows, err := h.pool.Query(r.Context(),
		`select u.id, u.username, u.display_name, u.avatar_url
		 from contacts c
		 join users u on u.id = c.contact_id
		 where c.user_id = $1
		 order by u.display_name`, me.ID)
	if err != nil {
		h.dbErr(w, err)
		return
	}
	defer rows.Close()

	list := make([]Contact, 0, 8)
	for rows.Next() {
		var c Contact
		if err := rows.Scan(&c.ID, &c.Username, &c.DisplayName, &c.AvatarURL); err != nil {
			h.dbErr(w, err)
			return
		}
		c.Online = h.presence.Online(c.ID)
		list = append(list, c)
	}
	if err := rows.Err(); err != nil {
		h.dbErr(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"contacts": list})
}

func (h *Handler) current(w http.ResponseWriter, r *http.Request) (auth.User, bool) {
	u, err := h.auth.UserFromRequest(r)
	if err == nil {
		return u, true
	}
	if errors.Is(err, auth.ErrUnauthorized) {
		httpx.WriteErr(w, http.StatusUnauthorized, "unauthorized", "belum login")
		return auth.User{}, false
	}
	h.dbErr(w, err)
	return auth.User{}, false
}

// allow: batas permintaan kontak per user per jam.
func (h *Handler) allow(userID string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()

	now := h.now()
	w, ok := h.windows[userID]
	if !ok || now.After(w.reset) {
		h.windows[userID] = &window{count: 1, reset: now.Add(requestWindow)}
		return true
	}
	if w.count >= maxRequestsPerHour {
		return false
	}
	w.count++
	return true
}

func pathID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		httpx.WriteErr(w, http.StatusBadRequest, "id_invalid", "id undangan tidak valid")
		return 0, false
	}
	return id, true
}

func (h *Handler) dbErr(w http.ResponseWriter, err error) {
	slog.Error("contacts: database", "err", err)
	httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal memproses permintaan")
}
