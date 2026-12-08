package gitexec

import (
	"context"
	"sync"
)

type Observer func(ctx context.Context, cmd Command, result Result, err error)

var observers struct {
	mu   sync.RWMutex
	next int
	fns  map[int]Observer
}

// AddObserver has fn called after every command an executor runs, with the
// arguments it was given, on the caller's goroutine. Each observer added is
// called until its remove is.
func AddObserver(fn Observer) (remove func()) {
	observers.mu.Lock()
	defer observers.mu.Unlock()
	if observers.fns == nil {
		observers.fns = map[int]Observer{}
	}
	id := observers.next
	observers.next++
	observers.fns[id] = fn
	return func() {
		observers.mu.Lock()
		defer observers.mu.Unlock()
		delete(observers.fns, id)
	}
}

func notify(ctx context.Context, cmd Command, result Result, err error) {
	observers.mu.RLock()
	fns := make([]Observer, 0, len(observers.fns))
	for _, fn := range observers.fns {
		fns = append(fns, fn)
	}
	observers.mu.RUnlock()
	for _, fn := range fns {
		fn(ctx, cmd, result, err)
	}
}
