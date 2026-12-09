package gitexec

import (
	"context"
	"sync"
)

type Observer func(ctx context.Context, cmd Command, result Result, err error)

// Gate is asked before each command an executor runs. An error refuses the
// command: Git isn't started, observers see the error, and Run returns it
// (wrapped, for errors.Is and errors.As) while RunChecked returns it as is.
type Gate func(ctx context.Context, cmd Command) error

type registry[T any] struct {
	mu   sync.RWMutex
	next int
	fns  map[int]T
}

func (r *registry[T]) add(fn T) (remove func()) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.fns == nil {
		r.fns = map[int]T{}
	}
	id := r.next
	r.next++
	r.fns[id] = fn
	return func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		delete(r.fns, id)
	}
}

func (r *registry[T]) all() []T {
	r.mu.RLock()
	defer r.mu.RUnlock()
	fns := make([]T, 0, len(r.fns))
	for _, fn := range r.fns {
		fns = append(fns, fn)
	}
	return fns
}

var (
	observers registry[Observer]
	gates     registry[Gate]
)

// AddObserver has fn called after every command an executor runs, with the
// arguments it was given, on the caller's goroutine. Each observer added is
// called until its remove is.
func AddObserver(fn Observer) (remove func()) {
	return observers.add(fn)
}

// AddGate has fn asked before every command an executor runs, until its
// remove is called.
func AddGate(fn Gate) (remove func()) {
	return gates.add(fn)
}

func notify(ctx context.Context, cmd Command, result Result, err error) {
	for _, fn := range observers.all() {
		fn(ctx, cmd, result, err)
	}
}

func refused(ctx context.Context, cmd Command) error {
	for _, fn := range gates.all() {
		if err := fn(ctx, cmd); err != nil {
			return err
		}
	}
	return nil
}

type refusal struct{ error }

func (r refusal) Unwrap() error { return r.error }
