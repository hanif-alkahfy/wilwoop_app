package ws

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"

	"wilwoop/auth"
)

type errorPayload struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type presencePayload struct {
	UserID string `json:"user_id"`
	Online bool   `json:"online"`
}

type chatPayload struct {
	ID          int64     `json:"id"`
	ClientMsgID string    `json:"client_msg_id,omitempty"`
	Body        string    `json:"body"`
	CreatedAt   time.Time `json:"created_at"`
}

type readPayload struct {
	UpToID int64 `json:"up_to_id"`
}

// outbound adalah frame server -> klien.
type outbound struct {
	Type    string `json:"type"`
	From    string `json:"from,omitempty"`
	To      string `json:"to,omitempty"`
	Payload any    `json:"payload"`
}

// inbound adalah frame klien -> server.
type inbound struct {
	Type    string          `json:"type"`
	To      string          `json:"to"`
	Payload json.RawMessage `json:"payload"`
}

type client struct {
	hub  *Hub
	user auth.User
	conn *websocket.Conn
	send chan []byte

	count int
	reset time.Time
}

func (c *client) readPump() {
	c.conn.SetReadLimit(frameLimit)
	c.conn.SetReadDeadline(time.Now().Add(readTimeout))
	c.conn.SetPongHandler(func(string) error {
		return c.conn.SetReadDeadline(time.Now().Add(readTimeout))
	})

	for {
		_, data, err := c.conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseNormalClosure, websocket.CloseGoingAway) {
				slog.Info("ws read", "user", c.user.ID, "err", err)
			}
			return
		}
		if !c.allow() {
			c.hub.sendErr(c, "rate_limited", "terlalu banyak pesan, pelan-pelan")
			return
		}
		c.handle(data)
	}
}

func (c *client) writePump() {
	ticker := time.NewTicker(pingInterval)
	defer ticker.Stop()

	for {
		select {
		case b, ok := <-c.send:
			c.conn.SetWriteDeadline(time.Now().Add(writeTimeout))
			if !ok {
				c.conn.WriteMessage(websocket.CloseMessage, nil)
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, b); err != nil {
				return
			}
		case <-ticker.C:
			c.conn.SetWriteDeadline(time.Now().Add(writeTimeout))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

// allow: batas frame masuk per koneksi per menit.
func (c *client) allow() bool {
	now := time.Now()
	if now.After(c.reset) {
		c.count = 0
		c.reset = now.Add(time.Minute)
	}
	c.count++
	return c.count <= maxFramesPerMin
}

func (c *client) handle(data []byte) {
	var f inbound
	if err := json.Unmarshal(data, &f); err != nil {
		c.hub.sendErr(c, "invalid", "frame bukan JSON")
		return
	}

	switch f.Type {
	case "chat":
		c.handleChat(f)
	case "read":
		c.handleRead(f)
	case "offer", "answer", "ice-candidate", "call-end", "call-timer", "call-timer-cancel", "call-camera":
		c.handleCall(f)
	default:
		c.hub.sendErr(c, "unknown_type", "tipe frame tidak dikenal: "+f.Type)
	}
}

func (c *client) handleChat(f inbound) {
	var p struct {
		ClientMsgID string `json:"client_msg_id"`
		Body        string `json:"body"`
	}
	if err := json.Unmarshal(f.Payload, &p); err != nil {
		c.hub.sendErr(c, "invalid", `payload chat harus {"body":"..."}`)
		return
	}
	if n := utf8.RuneCountInString(p.Body); n < 1 || n > 4000 {
		c.hub.sendErr(c, "invalid", "pesan harus 1-4000 karakter")
		return
	}
	if f.To == "" || f.To == c.user.ID {
		c.hub.sendErr(c, "invalid", "penerima tidak valid")
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	ok, err := c.hub.areContacts(ctx, c.user.ID, f.To)
	if err != nil {
		slog.Error("cek kontak", "err", err)
		c.hub.sendErr(c, "db", "gagal memeriksa kontak")
		return
	}
	if !ok {
		c.hub.sendErr(c, "not_contact", "hanya bisa mengirim ke kontak")
		return
	}

	m, err := c.hub.saveMessage(ctx, c.user.ID, f.To, p.Body)
	if err != nil {
		slog.Error("simpan pesan", "err", err)
		c.hub.sendErr(c, "db", "gagal menyimpan pesan")
		return
	}

	c.hub.sendTo(f.To, outbound{Type: "chat", From: c.user.ID, Payload: chatPayload{
		ID: m.ID, Body: m.Body, CreatedAt: m.CreatedAt,
	}})
	// echo ke pengirim (semua tab) supaya id asli menggantikan pesan optimistis
	c.hub.sendTo(c.user.ID, outbound{Type: "chat", From: c.user.ID, Payload: chatPayload{
		ID: m.ID, ClientMsgID: p.ClientMsgID, Body: m.Body, CreatedAt: m.CreatedAt,
	}})
	// Penerima online: frame sudah masuk antrean kirim ke perangkatnya.
	if delivered := c.hub.online(f.To); delivered {
		if changed, err := c.hub.markDelivered(ctx, f.To, c.user.ID, m.ID); err != nil {
			slog.Error("tandai diterima", "err", err)
		} else if changed {
			c.hub.sendTo(c.user.ID, outbound{Type: "delivered", From: f.To, Payload: readPayload{UpToID: m.ID}})
		}
	}
}

func (c *client) handleRead(f inbound) {
	var p readPayload
	if err := json.Unmarshal(f.Payload, &p); err != nil || p.UpToID <= 0 {
		c.hub.sendErr(c, "invalid", `payload read harus {"up_to_id": angka}`)
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	ok, err := c.hub.areContacts(ctx, c.user.ID, f.To)
	if err != nil {
		slog.Error("cek kontak", "err", err)
		c.hub.sendErr(c, "db", "gagal memeriksa kontak")
		return
	}
	if !ok {
		c.hub.sendErr(c, "not_contact", "hanya bisa ke kontak")
		return
	}

	if err := c.hub.markRead(ctx, c.user.ID, f.To, p.UpToID); err != nil {
		slog.Error("tandai dibaca", "err", err)
		c.hub.sendErr(c, "db", "gagal menandai dibaca")
		return
	}
	c.hub.sendTo(f.To, outbound{Type: "read", From: c.user.ID, Payload: readPayload{UpToID: p.UpToID}})
}
