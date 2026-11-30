package ws

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"wilwoop/httpx"
)

type callHistoryUser struct {
	ID          string  `json:"id"`
	Username    *string `json:"username"`
	DisplayName string  `json:"display_name"`
	AvatarURL   *string `json:"avatar_url"`
}

type callHistoryItem struct {
	ID        int64           `json:"id"`
	User      callHistoryUser `json:"user"`
	Status    string          `json:"status"` // incoming | outgoing | missed
	StartedAt time.Time       `json:"started_at"`
}

// recordCallStart menyimpan awal panggilan; id 0 berarti gagal dicatat (panggilan tetap jalan).
func (h *Hub) recordCallStart(caller, callee string) int64 {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	var id int64
	err := h.pool.QueryRow(ctx,
		`insert into calls (caller_id, callee_id) values ($1, $2) returning id`, caller, callee).Scan(&id)
	if err != nil {
		slog.Error("catat panggilan", "err", err)
		return 0
	}
	return id
}

func (h *Hub) recordCallAnswered(id int64) {
	if id == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if _, err := h.pool.Exec(ctx, `update calls set answered_at = now() where id = $1`, id); err != nil {
		slog.Error("catat panggilan dijawab", "err", err)
	}
}

func (h *Hub) recordCallEnded(id int64, reason string) {
	if id == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if _, err := h.pool.Exec(ctx,
		`update calls set ended_at = now(), end_reason = $2 where id = $1`, id, reason); err != nil {
		slog.Error("catat panggilan selesai", "err", err)
	}
}

func (h *Hub) listCalls(w http.ResponseWriter, r *http.Request) {
	me, ok := h.currentUser(w, r)
	if !ok {
		return
	}

	rows, err := h.pool.Query(r.Context(),
		`select c.id, c.started_at, c.answered_at, c.caller_id,
		        u.id, u.username, u.display_name, u.avatar_url
		 from calls c
		 join users u on u.id = case when c.caller_id = $1 then c.callee_id else c.caller_id end
		 where c.caller_id = $1 or c.callee_id = $1
		 order by c.started_at desc
		 limit 50`, me.ID)
	if err != nil {
		slog.Error("ws: riwayat panggilan", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca riwayat panggilan")
		return
	}
	defer rows.Close()

	list := make([]callHistoryItem, 0, 8)
	for rows.Next() {
		var it callHistoryItem
		var answeredAt *time.Time
		var callerID string
		if err := rows.Scan(&it.ID, &it.StartedAt, &answeredAt, &callerID,
			&it.User.ID, &it.User.Username, &it.User.DisplayName, &it.User.AvatarURL); err != nil {
			slog.Error("ws: scan riwayat panggilan", "err", err)
			httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca riwayat panggilan")
			return
		}
		switch {
		case callerID == me.ID:
			it.Status = "outgoing"
		case answeredAt != nil:
			it.Status = "incoming"
		default:
			it.Status = "missed"
		}
		list = append(list, it)
	}
	if err := rows.Err(); err != nil {
		slog.Error("ws: rows riwayat panggilan", "err", err)
		httpx.WriteErr(w, http.StatusInternalServerError, "db", "gagal membaca riwayat panggilan")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"calls": list})
}
