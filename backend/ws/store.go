package ws

import (
	"context"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"time"

	"wilwoop/auth"
	"wilwoop/httpx"
)

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

type Message struct {
	ID          int64      `json:"id"`
	SenderID    string     `json:"sender_id"`
	ReceiverID  string     `json:"receiver_id"`
	Body        string     `json:"body"`
	CreatedAt   time.Time  `json:"created_at"`
	DeliveredAt *time.Time `json:"delivered_at"`
	ReadAt      *time.Time `json:"read_at"`
}

type savedMessage struct {
	ID        int64
	Body      string
	CreatedAt time.Time
}

type conversationUser struct {
	ID          string  `json:"id"`
	Username    *string `json:"username"`
	DisplayName string  `json:"display_name"`
	AvatarURL   *string `json:"avatar_url"`
}

type lastMessage struct {
	ID        int64     `json:"id"`
	SenderID  string    `json:"sender_id"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"created_at"`
}

type conversationNote struct {
	Emoji     string    `json:"emoji"`
	Body      string    `json:"body"`
	ExpiresAt time.Time `json:"expires_at"`
}

type Conversation struct {
	User        conversationUser  `json:"user"`
	LastMessage *lastMessage      `json:"last_message"`
	Unread      int64             `json:"unread"`
	Note        *conversationNote `json:"note"`
}

func (h *Hub) areContacts(ctx context.Context, a, b string) (bool, error) {
	var ok bool
	err := h.pool.QueryRow(ctx,
		`select exists(select 1 from contacts where user_id = $1 and contact_id = $2)`, a, b).Scan(&ok)
	return ok, err
}

func (h *Hub) saveMessage(ctx context.Context, from, to, body string) (savedMessage, error) {
	var m savedMessage
	err := h.pool.QueryRow(ctx,
		`insert into messages (sender_id, receiver_id, body) values ($1, $2, $3)
		 returning id, body, created_at`, from, to, body).Scan(&m.ID, &m.Body, &m.CreatedAt)
	return m, err
}

func (h *Hub) markRead(ctx context.Context, reader, peer string, upTo int64) error {
	_, err := h.pool.Exec(ctx,
		`update messages set read_at = now(), delivered_at = coalesce(delivered_at, now())
		 where receiver_id = $1 and sender_id = $2 and id <= $3 and read_at is null`,
		reader, peer, upTo)
	return err
}

// markDelivered menandai pesan sampai upTo yang sudah sampai ke perangkat penerima.
// Mengembalikan true kalau ada baris yang berubah, supaya pengirim hanya diberi tahu sekali.
func (h *Hub) markDelivered(ctx context.Context, receiver, sender string, upTo int64) (bool, error) {
	tag, err := h.pool.Exec(ctx,
		`update messages set delivered_at = now()
		 where receiver_id = $1 and sender_id = $2 and id <= $3 and delivered_at is null`,
		receiver, sender, upTo)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (h *Hub) currentUser(w http.ResponseWriter, r *http.Request) (auth.User, bool) {
	u, err := h.auth.UserFromRequest(r)
	if err == nil {
		return u, true
	}
	if err == auth.ErrUnauthorized {
		httpx.WriteErr(w, http.StatusUnauthorized, "unauthorized", "belum login")
		return auth.User{}, false
	}
	slog.Error("ws: baca user", "err", err)
	httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca user")
	return auth.User{}, false
}

func (h *Hub) listMessages(w http.ResponseWriter, r *http.Request) {
	me, ok := h.currentUser(w, r)
	if !ok {
		return
	}
	peer := r.URL.Query().Get("with")
	if !uuidPattern.MatchString(peer) {
		httpx.WriteErr(w, http.StatusBadRequest, "peer_invalid", "parameter with harus user id")
		return
	}
	ctx := r.Context()
	if ok, err := h.areContacts(ctx, me.ID, peer); err != nil {
		slog.Error("ws: cek kontak", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal memeriksa kontak")
		return
	} else if !ok {
		httpx.WriteErr(w, http.StatusForbidden, "not_contact", "bukan kontak")
		return
	}

	var beforeID int64
	if s := r.URL.Query().Get("before_id"); s != "" {
		v, err := strconv.ParseInt(s, 10, 64)
		if err != nil || v < 0 {
			httpx.WriteErr(w, http.StatusBadRequest, "before_invalid", "before_id tidak valid")
			return
		}
		beforeID = v
	}
	limit := int64(50)
	if s := r.URL.Query().Get("limit"); s != "" {
		if v, err := strconv.ParseInt(s, 10, 64); err == nil && v > 0 && v <= 50 {
			limit = v
		}
	}

	rows, err := h.pool.Query(ctx,
		`select id, sender_id, receiver_id, body, created_at, delivered_at, read_at
		 from messages
		 where ((sender_id = $1 and receiver_id = $2) or (sender_id = $2 and receiver_id = $1))
		   and ($3 = 0 or id < $3)
		 order by id desc
		 limit $4`, me.ID, peer, beforeID, limit)
	if err != nil {
		slog.Error("ws: riwayat", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca riwayat")
		return
	}
	defer rows.Close()

	list := make([]Message, 0, limit)
	for rows.Next() {
		var m Message
		if err := rows.Scan(&m.ID, &m.SenderID, &m.ReceiverID, &m.Body, &m.CreatedAt, &m.DeliveredAt, &m.ReadAt); err != nil {
			slog.Error("ws: scan riwayat", "err", err)
			httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca riwayat")
			return
		}
		list = append(list, m)
	}
	if err := rows.Err(); err != nil {
		slog.Error("ws: rows riwayat", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca riwayat")
		return
	}
	// Riwayat terbaru sudah sampai di perangkat penerima: kabari pengirimnya.
	if len(list) > 0 {
		upTo := list[0].ID
		if changed, err := h.markDelivered(ctx, me.ID, peer, upTo); err != nil {
			slog.Error("ws: tandai diterima", "err", err)
		} else if changed {
			h.sendTo(peer, outbound{Type: "delivered", From: me.ID, Payload: readPayload{UpToID: upTo}})
		}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"messages": list})
}

func (h *Hub) listConversations(w http.ResponseWriter, r *http.Request) {
	me, ok := h.currentUser(w, r)
	if !ok {
		return
	}

	rows, err := h.pool.Query(r.Context(),
		`select u.id, u.username, u.display_name, u.avatar_url,
		        m.id, m.sender_id, m.body, m.created_at,
		        (select count(*) from messages x
		         where x.receiver_id = $1 and x.sender_id = u.id and x.read_at is null),
		        n.emoji, n.body, n.expires_at
		 from contacts c
		 join users u on u.id = c.contact_id
		 left join lateral (
		   select id, sender_id, body, created_at
		   from messages
		   where (sender_id = $1 and receiver_id = c.contact_id)
		      or (sender_id = c.contact_id and receiver_id = $1)
		   order by id desc
		   limit 1
		 ) m on true
		 left join profile_notes n
		   on n.user_id = u.id and n.expires_at > now()
		 where c.user_id = $1
		 order by coalesce(m.id, 0) desc, u.display_name`, me.ID)
	if err != nil {
		slog.Error("ws: conversations", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca percakapan")
		return
	}
	defer rows.Close()

	list := make([]Conversation, 0, 8)
	for rows.Next() {
		var cv Conversation
		var mID *int64
		var mSender, mBody *string
		var mAt *time.Time
		var nEmoji, nBody *string
		var nAt *time.Time
		if err := rows.Scan(&cv.User.ID, &cv.User.Username, &cv.User.DisplayName, &cv.User.AvatarURL,
			&mID, &mSender, &mBody, &mAt, &cv.Unread, &nEmoji, &nBody, &nAt); err != nil {
			slog.Error("ws: scan conversations", "err", err)
			httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca percakapan")
			return
		}
		if mID != nil && mSender != nil && mBody != nil && mAt != nil {
			cv.LastMessage = &lastMessage{ID: *mID, SenderID: *mSender, Body: *mBody, CreatedAt: *mAt}
		}
		if nEmoji != nil && nBody != nil && nAt != nil {
			cv.Note = &conversationNote{Emoji: *nEmoji, Body: *nBody, ExpiresAt: *nAt}
		}
		list = append(list, cv)
	}
	if err := rows.Err(); err != nil {
		slog.Error("ws: rows conversations", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca percakapan")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"conversations": list})
}
