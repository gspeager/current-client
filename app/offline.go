package app

import (
	"context"
	"os"
	"slices"
	"strconv"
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

// What Git connects for in the middle of other commands, kept from it while
// Offline is on: a partial clone's missing objects (Git 2.44), Git LFS's
// files at checkout and its uploads before a push, and the submodules a
// fetch, pull or push recurses into (config from the environment, Git 2.31).
var offlineEnv = sync.OnceValue(func() map[string]string {
	env := map[string]string{"GIT_NO_LAZY_FETCH": "1", "GIT_LFS_SKIP_SMUDGE": "1", "GIT_LFS_SKIP_PUSH": "1"}
	n, _ := strconv.Atoi(os.Getenv("GIT_CONFIG_COUNT"))
	for i, kv := range [][2]string{{"fetch.recurseSubmodules", "false"}, {"submodule.recurse", "false"}, {"push.recurseSubmodules", "no"}} {
		env["GIT_CONFIG_KEY_"+strconv.Itoa(n+i)] = kv[0]
		env["GIT_CONFIG_VALUE_"+strconv.Itoa(n+i)] = kv[1]
	}
	env["GIT_CONFIG_COUNT"] = strconv.Itoa(n + 3)
	return env
})

// ownEnv is what those were when the app started, to put back.
var ownEnv = sync.OnceValue(func() map[string]*string {
	own := map[string]*string{}
	for name := range offlineEnv() {
		if value, ok := os.LookupEnv(name); ok {
			own[name] = &value
		}
	}
	return own
})

// applyOffline sets the switch, with the policy over the user's choice.
func applyOffline(user bool) {
	on, _ := policy.Offline(user)
	own := ownEnv()
	offline.Store(on)
	for name, value := range offlineEnv() {
		switch {
		case on:
			os.Setenv(name, value)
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
