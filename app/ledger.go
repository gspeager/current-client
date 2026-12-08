package app

import (
	"context"
	"time"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/internal/ledger"
)

var connections = &ledger.Ledger{}

type automaticKey struct{}

// automatic marks what ctx starts as the app's own doing, such as the fetch
// timer, rather than something clicked.
func automatic(ctx context.Context) context.Context {
	return context.WithValue(ctx, automaticKey{}, true)
}

func record(ctx context.Context, e ledger.Entry) {
	e.At = time.Now()
	e.Automatic, _ = ctx.Value(automaticKey{}).(bool)
	connections.Add(e)
}

func init() {
	gitexec.AddObserver(func(ctx context.Context, cmd gitexec.Command, result gitexec.Result, err error) {
		if e, ok := ledger.GitEntry(ctx, cmd, result, err); ok {
			record(ctx, e)
		}
	})
}

// Connections lists this session's connections, newest first. They are
// kept in memory and gone when the app quits.
func (s *PlatformService) Connections() []ledger.Entry {
	return connections.Entries()
}
