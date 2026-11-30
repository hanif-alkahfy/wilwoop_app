// Package presence melacak siapa yang sedang punya koneksi WebSocket.
package presence

import "sync"

type Tracker struct {
	mu     sync.Mutex
	counts map[string]int
}

func New() *Tracker {
	return &Tracker{counts: map[string]int{}}
}

// Connect dipanggil setiap koneksi WebSocket baru dibuka.
func (t *Tracker) Connect(userID string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.counts[userID]++
}

// Disconnect dipanggil saat koneksi ditutup.
func (t *Tracker) Disconnect(userID string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.counts[userID] <= 1 {
		delete(t.counts, userID) // shortcut: peta tumbuh selama user online, cukup untuk satu instance
		return
	}
	t.counts[userID]--
}

func (t *Tracker) Online(userID string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.counts[userID] > 0
}
