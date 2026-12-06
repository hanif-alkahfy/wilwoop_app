// Package profiles: detail profil kontak dan notes 24 jam.
package profiles

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"wilwoop/auth"
	"wilwoop/httpx"
)

const maxNoteRunes = 80

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// Auth adalah bagian auth.Handler yang dipakai; interface supaya bisa dites tanpa JWT.
type Auth interface {
	UserFromRequest(r *http.Request) (auth.User, error)
}

// Notifier memberi tahu kontak saat note berubah (dipenuhi ws.Hub).
type Notifier interface {
	NoteChanged(userID, emoji, body string, expiresAt time.Time)
	NoteDeleted(userID string)
}

type Handler struct {
	pool     *pgxpool.Pool
	auth     Auth
	notifier Notifier
	now      func() time.Time
}

func New(pool *pgxpool.Pool, a Auth, notifier Notifier) *Handler {
	return &Handler{pool: pool, auth: a, notifier: notifier, now: time.Now}
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /profiles/{id}", h.get)
	mux.HandleFunc("PUT /me/note", h.putNote)
	mux.HandleFunc("DELETE /me/note", h.deleteNote)
}

type publicUser struct {
	ID          string  `json:"id"`
	Username    *string `json:"username"`
	DisplayName string  `json:"display_name"`
	AvatarURL   *string `json:"avatar_url"`
}

type note struct {
	Emoji     string    `json:"emoji"`
	Body      string    `json:"body"`
	ExpiresAt time.Time `json:"expires_at"`
}

// get mengembalikan profil kontak + note aktifnya. Hanya diri sendiri atau kontak.
func (h *Handler) get(w http.ResponseWriter, r *http.Request) {
	me, ok := h.current(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if !uuidPattern.MatchString(id) {
		httpx.WriteErr(w, http.StatusNotFound, "not_found", "profil tidak ditemukan")
		return
	}
	ctx := r.Context()

	if id != me.ID {
		var isContact bool
		if err := h.pool.QueryRow(ctx,
			`select exists(select 1 from contacts where user_id = $1 and contact_id = $2)`,
			me.ID, id).Scan(&isContact); err != nil {
			h.dbErr(w, err)
			return
		}
		if !isContact {
			httpx.WriteErr(w, http.StatusNotFound, "not_found", "profil tidak ditemukan")
			return
		}
	}

	var u publicUser
	err := h.pool.QueryRow(ctx,
		`select id, username, display_name, avatar_url from users where id = $1`, id).
		Scan(&u.ID, &u.Username, &u.DisplayName, &u.AvatarURL)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.WriteErr(w, http.StatusNotFound, "not_found", "profil tidak ditemukan")
			return
		}
		h.dbErr(w, err)
		return
	}

	var n *note
	var got note
	err = h.pool.QueryRow(ctx,
		`select emoji, body, expires_at from profile_notes
		 where user_id = $1 and expires_at > now()`, id).
		Scan(&got.Emoji, &got.Body, &got.ExpiresAt)
	switch {
	case err == nil:
		n = &got
	case !errors.Is(err, pgx.ErrNoRows):
		h.dbErr(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"user": u, "note": n})
}

// putNote menyimpan/mengganti note sendiri; berlaku 24 jam.
func (h *Handler) putNote(w http.ResponseWriter, r *http.Request) {
	me, ok := h.current(w, r)
	if !ok {
		return
	}

	var body struct {
		Emoji string `json:"emoji"`
		Body  string `json:"body"`
		Hours int    `json:"hours"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil {
		httpx.WriteErr(w, http.StatusBadRequest, "body_invalid", `body harus JSON {"emoji":"...","body":"...","hours":n}`)
		return
	}
	hours := body.Hours
	if hours == 0 {
		hours = 24
	}
	if hours < 1 || hours > 168 {
		httpx.WriteErr(w, http.StatusBadRequest, "hours_invalid", "durasi notes harus 1-168 jam")
		return
	}
	emoji := strings.TrimSpace(body.Emoji)
	text := strings.TrimSpace(body.Body)
	switch n := utf8.RuneCountInString(text); {
	case emoji == "" || utf8.RuneCountInString(emoji) > 8:
		httpx.WriteErr(w, http.StatusBadRequest, "emoji_invalid", "emoji wajib diisi")
		return
	case n == 0:
		httpx.WriteErr(w, http.StatusBadRequest, "note_empty", "note tidak boleh kosong")
		return
	case n > maxNoteRunes:
		httpx.WriteErr(w, http.StatusBadRequest, "note_too_long", "note maksimal 80 karakter")
		return
	}

	expires := h.now().Add(time.Duration(hours) * time.Hour)
	var res note
	err := h.pool.QueryRow(r.Context(),
		`insert into profile_notes (user_id, emoji, body, expires_at)
		 values ($1, $2, $3, $4)
		 on conflict (user_id) do update
		   set emoji = excluded.emoji, body = excluded.body,
		       created_at = now(), expires_at = excluded.expires_at
		 returning emoji, body, expires_at`,
		me.ID, emoji, text, expires).
		Scan(&res.Emoji, &res.Body, &res.ExpiresAt)
	if err != nil {
		h.dbErr(w, err)
		return
	}
	if h.notifier != nil {
		h.notifier.NoteChanged(me.ID, res.Emoji, res.Body, res.ExpiresAt)
	}
	httpx.WriteJSON(w, http.StatusOK, res)
}

func (h *Handler) deleteNote(w http.ResponseWriter, r *http.Request) {
	me, ok := h.current(w, r)
	if !ok {
		return
	}
	if _, err := h.pool.Exec(r.Context(),
		`delete from profile_notes where user_id = $1`, me.ID); err != nil {
		h.dbErr(w, err)
		return
	}
	if h.notifier != nil {
		h.notifier.NoteDeleted(me.ID)
	}
	w.WriteHeader(http.StatusNoContent)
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

func (h *Handler) dbErr(w http.ResponseWriter, err error) {
	slog.Error("profiles: database", "err", err)
	httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal memproses permintaan")
}
