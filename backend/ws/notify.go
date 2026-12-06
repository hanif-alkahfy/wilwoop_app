package ws

import (
	"context"
	"log/slog"
	"time"
)

type notePayload struct {
	Note *conversationNote `json:"note"`
}

// NoteChanged memberi tahu kontak yang online bahwa note user berubah.
func (h *Hub) NoteChanged(userID, emoji, body string, expiresAt time.Time) {
	h.notifyNote(userID, &conversationNote{Emoji: emoji, Body: body, ExpiresAt: expiresAt})
}

// NoteDeleted memberi tahu kontak bahwa note user dihapus.
func (h *Hub) NoteDeleted(userID string) {
	h.notifyNote(userID, nil)
}

func (h *Hub) notifyNote(userID string, n *conversationNote) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	rows, err := h.pool.Query(ctx,
		`select contact_id from contacts where user_id = $1`, userID)
	if err != nil {
		slog.Error("ws: kontak untuk notifikasi note", "err", err)
		return
	}
	defer rows.Close()

	frame := outbound{Type: "note", From: userID, Payload: notePayload{Note: n}}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			slog.Error("ws: scan kontak notifikasi note", "err", err)
			return
		}
		h.sendTo(id, frame)
	}
}

// ContactRequest memberi tahu target bahwa ada undangan kontak baru.
func (h *Hub) ContactRequest(to string) {
	h.sendTo(to, outbound{Type: "contact-request"})
}
