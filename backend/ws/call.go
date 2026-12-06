package ws

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"
)

type call struct {
	caller    string
	callee    string
	timer     *time.Timer
	autoTimer *time.Timer
	autoGen   int64
	id        int64
}

func (c *call) other(userID string) string {
	if c.caller == userID {
		return c.callee
	}
	return c.caller
}

func (c *call) involves(userID, peer string) bool {
	return (c.caller == userID && c.callee == peer) || (c.caller == peer && c.callee == userID)
}

type callPayload struct {
	Reason string `json:"reason,omitempty"`
}

type callTimerPayload struct {
	Seconds int `json:"seconds"`
}

// handleCall menangani offer/answer/ice-candidate/call-end dari satu klien.
func (c *client) handleCall(f inbound) {
	if f.To == "" || f.To == c.user.ID || !uuidPattern.MatchString(f.To) {
		c.hub.sendErr(c, "invalid", "penerima panggilan tidak valid")
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	ok, err := c.hub.areContacts(ctx, c.user.ID, f.To)
	if err != nil {
		slog.Error("cek kontak panggilan", "err", err)
		c.hub.sendErr(c, "db", "gagal memeriksa kontak")
		return
	}
	if !ok {
		c.hub.sendErr(c, "not_contact", "hanya bisa menelepon kontak")
		return
	}

	switch f.Type {
	case "offer":
		c.hub.startCall(c, f)
	case "answer", "ice-candidate", "call-camera":
		c.hub.relayCall(c, f)
	case "call-end":
		reason := "hangup"
		var p callPayload
		if err := json.Unmarshal(f.Payload, &p); err == nil && p.Reason == "reject" {
			reason = "reject"
		}
		c.hub.endCall(c.user.ID, f.To, reason)
	case "call-timer":
		c.hub.setCallTimer(c, f)
	case "call-timer-cancel":
		c.hub.cancelCallTimer(c, f)
	}
}

// setCallTimer memasang timer auto-end dan memberi tahu kedua pihak.
func (h *Hub) setCallTimer(c *client, f inbound) {
	var p struct {
		Minutes int `json:"minutes"`
	}
	if err := json.Unmarshal(f.Payload, &p); err != nil || p.Minutes < 1 || p.Minutes > 1440 {
		h.sendErr(c, "invalid", "durasi timer harus 1-1440 menit")
		return
	}

	h.callMu.Lock()
	cl := h.calls[c.user.ID]
	if cl == nil || !cl.involves(c.user.ID, f.To) {
		h.callMu.Unlock()
		h.sendErr(c, "no_call", "tidak ada panggilan aktif")
		return
	}
	if cl.autoTimer != nil {
		cl.autoTimer.Stop()
	}
	cl.autoGen++
	gen := cl.autoGen
	cl.autoTimer = time.AfterFunc(time.Duration(p.Minutes)*h.callMinute, func() {
		h.expireCallTimer(cl, gen)
	})
	caller, callee := cl.caller, cl.callee
	h.callMu.Unlock()

	frame := outbound{Type: "call-timer-set", Payload: callTimerPayload{Seconds: p.Minutes * 60}}
	h.sendTo(caller, frame)
	h.sendTo(callee, frame)
}

// expireCallTimer memberi masa konfirmasi; kalau tidak dibatalkan, panggilan diputus.
func (h *Hub) expireCallTimer(cl *call, gen int64) {
	h.callMu.Lock()
	if h.calls[cl.caller] != cl || cl.autoGen != gen {
		h.callMu.Unlock()
		return
	}
	cl.autoTimer = time.AfterFunc(h.callGrace, func() {
		h.endCallTimer(cl, gen)
	})
	caller, callee := cl.caller, cl.callee
	h.callMu.Unlock()

	frame := outbound{Type: "call-timer-expired", Payload: callTimerPayload{Seconds: int(h.callGrace / time.Second)}}
	h.sendTo(caller, frame)
	h.sendTo(callee, frame)
}

func (h *Hub) endCallTimer(cl *call, gen int64) {
	h.callMu.Lock()
	ok := h.calls[cl.caller] == cl && cl.autoGen == gen
	h.callMu.Unlock()
	if ok {
		h.endCall(cl.caller, cl.callee, "timer")
	}
}

// cancelCallTimer membatalkan auto-end untuk kedua pihak.
func (h *Hub) cancelCallTimer(c *client, f inbound) {
	h.callMu.Lock()
	cl := h.calls[c.user.ID]
	if cl == nil || !cl.involves(c.user.ID, f.To) {
		h.callMu.Unlock()
		h.sendErr(c, "no_call", "tidak ada panggilan aktif")
		return
	}
	if cl.autoTimer != nil {
		cl.autoTimer.Stop()
	}
	cl.autoGen++
	caller, callee := cl.caller, cl.callee
	h.callMu.Unlock()

	h.sendTo(caller, outbound{Type: "call-timer-clear"})
	h.sendTo(callee, outbound{Type: "call-timer-clear"})
}

func (h *Hub) startCall(c *client, f inbound) {
	if !h.online(f.To) {
		h.sendTo(c.user.ID, outbound{Type: "call-unavailable", To: f.To, Payload: callPayload{Reason: "offline"}})
		return
	}

	h.callMu.Lock()
	_, busyMine := h.calls[c.user.ID]
	_, busyPeer := h.calls[f.To]
	if busyMine || busyPeer {
		h.callMu.Unlock()
		h.sendTo(c.user.ID, outbound{Type: "call-unavailable", To: f.To, Payload: callPayload{Reason: "busy"}})
		return
	}
	cl := &call{caller: c.user.ID, callee: f.To}
	h.calls[c.user.ID] = cl
	h.calls[f.To] = cl
	cl.timer = time.AfterFunc(h.callTimeout, func() {
		h.endCall(cl.caller, cl.callee, "timeout")
	})
	h.callMu.Unlock()

	cl.id = h.recordCallStart(c.user.ID, f.To)

	h.sendTo(f.To, outbound{Type: "offer", From: c.user.ID, Payload: f.Payload})
}

func (h *Hub) relayCall(c *client, f inbound) {
	h.callMu.Lock()
	cl := h.calls[c.user.ID]
	if cl == nil || !cl.involves(c.user.ID, f.To) {
		h.callMu.Unlock()
		h.sendErr(c, "no_call", "tidak ada panggilan aktif")
		return
	}
	if f.Type == "answer" && cl.timer != nil {
		cl.timer.Stop()
	}
	id := cl.id
	h.callMu.Unlock()

	if f.Type == "answer" {
		h.recordCallAnswered(id)
	}

	h.sendTo(f.To, outbound{Type: f.Type, From: c.user.ID, Payload: f.Payload})
}

// endCall menutup panggilan aktif antara a dan b lalu memberi tahu keduanya.
func (h *Hub) endCall(a, b, reason string) {
	h.callMu.Lock()
	cl := h.calls[a]
	if cl == nil || !cl.involves(a, b) {
		h.callMu.Unlock()
		return
	}
	if cl.timer != nil {
		cl.timer.Stop()
	}
	if cl.autoTimer != nil {
		cl.autoTimer.Stop()
	}
	id := cl.id
	delete(h.calls, cl.caller)
	delete(h.calls, cl.callee)
	h.callMu.Unlock()

	h.recordCallEnded(id, reason)

	h.sendTo(cl.caller, outbound{Type: "call-end", From: cl.callee, Payload: callPayload{Reason: reason}})
	h.sendTo(cl.callee, outbound{Type: "call-end", From: cl.caller, Payload: callPayload{Reason: reason}})
}

// dropCall dipanggil saat koneksi user putus: lawan diberi tahu kalau sedang menelepon.
func (h *Hub) dropCall(userID string) {
	h.callMu.Lock()
	cl := h.calls[userID]
	if cl == nil {
		h.callMu.Unlock()
		return
	}
	if cl.timer != nil {
		cl.timer.Stop()
	}
	if cl.autoTimer != nil {
		cl.autoTimer.Stop()
	}
	id := cl.id
	delete(h.calls, cl.caller)
	delete(h.calls, cl.callee)
	peer := cl.other(userID)
	h.callMu.Unlock()

	h.recordCallEnded(id, "disconnected")

	h.sendTo(peer, outbound{Type: "call-end", From: userID, Payload: callPayload{Reason: "disconnected"}})
}

func (h *Hub) online(userID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.conns[userID]) > 0
}
