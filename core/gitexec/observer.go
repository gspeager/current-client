package gitexec

import (
	"context"
	"sync/atomic"
)

type Observer func(ctx context.Context, cmd Command, result Result, err error)

var observer atomic.Pointer[Observer]

// SetObserver has fn called after every command an executor runs, with the
// arguments it was given; nil stops it. fn runs on the caller's goroutine.
func SetObserver(fn Observer) {
	if fn == nil {
		observer.Store(nil)
		return
	}
	observer.Store(&fn)
}

func notify(ctx context.Context, cmd Command, result Result, err error) {
	if fn := observer.Load(); fn != nil {
		(*fn)(ctx, cmd, result, err)
	}
}
