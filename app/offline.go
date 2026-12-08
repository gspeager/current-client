package app

import (
	"context"
	"os"
	"slices"
	"sync"
	"sync/atomic"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/hostlink"
	"github.com/gspeager/current-client/internal/ledger"
	"github.com/gspeager/current-client/internal/policy"
)

var (
	offline    atomic.Bool
	errOffline = &ledger.Blocked{Message: "Offline is on. Turn it off in Settings → Network to connect."}
)

// What Git fetches in the middle of other commands: a partial clone's missing
// objects (Git 2.44), and Git LFS's files at checkout, which stay pointers.
var (
	offlineEnv = []string{"GIT_NO_LAZY_FETCH", "GIT_LFS_SKIP_SMUDGE"}
	ownEnv     = sync.OnceValue(func() map[string]*string {
		own := map[string]*string{}
		for _, name := range offlineEnv {
			if value, ok := os.LookupEnv(name); ok {
				own[name] = &value
			}
		}
		return own
	})
)

// applyOffline sets the switch, with the policy over the user's choice.
func applyOffline(user bool) {
	on, _ := policy.Offline(user)
	own := ownEnv()
	offline.Store(on)
	for _, name := range offlineEnv {
		switch {
		case on:
			os.Setenv(name, "1")
		case own[name] != nil:
			os.Setenv(name, *own[name])
		default:
			os.Unsetenv(name)
		}
	}
}

// A remote on disk makes no connection, so it's left alone.
func refuseOfflineGit(ctx context.Context, cmd gitexec.Command) error {
	if !offline.Load() {
		return nil
	}
	addresses, network := ledger.Reaches(ctx, cmd)
	if !network || len(addresses) > 0 && !slices.ContainsFunc(addresses, func(a string) bool { return !hostlink.OnDisk(a) }) {
		return nil
	}
	return errOffline
}

func init() {
	gitexec.AddGate(refuseOfflineGit)
}
