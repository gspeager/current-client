// Package ledger keeps, in memory only, every connection the app made or
// asked Git to make this session. Nothing is written to disk.
package ledger

import (
	"sync"
	"time"
)

const (
	Host = "host"
	Git  = "git"
	App  = "app"
)

type Entry struct {
	At          time.Time `json:"at"`
	Kind        string    `json:"kind"`
	Destination string    `json:"destination"`
	Action      string    `json:"action"`
	Outcome     string    `json:"outcome"`
	Automatic   bool      `json:"automatic"`
}

// Limit is the most entries kept; the oldest go first.
const Limit = 1000

type Ledger struct {
	mu      sync.Mutex
	entries []Entry
}

func (l *Ledger) Add(e Entry) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.entries = append(l.entries, e)
	if len(l.entries) > Limit {
		l.entries = append([]Entry(nil), l.entries[len(l.entries)-Limit:]...)
	}
}

// Entries are newest first.
func (l *Ledger) Entries() []Entry {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]Entry, len(l.entries))
	for i, e := range l.entries {
		out[len(out)-1-i] = e
	}
	return out
}
