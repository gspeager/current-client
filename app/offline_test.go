package app

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/internal/gittest"
	"github.com/gspeager/current-client/internal/policy"
)

func TestOfflineRefusesTheNetworkButNotARemoteOnDisk(t *testing.T) {
	useTempSettings(t)
	before, hadBefore := os.LookupEnv("GIT_NO_LAZY_FETCH")
	remote := gittest.InitRepo(t)
	gittest.CommitFile(t, remote, "a.txt", "a", "first")
	repo := gittest.InitRepo(t)
	gittest.Run(t, repo, "remote", "add", "disk", remote)
	gittest.Run(t, repo, "remote", "add", "web", "https://git.example.com/a.git")
	settings, remotes := &SettingsService{}, &RemoteService{}

	if err := settings.SetOffline(true); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { settings.SetOffline(false) })
	if err := remotes.Fetch(context.Background(), repo, "web", nil); err != errOffline {
		t.Fatalf("fetch over https: %v", err)
	}
	if got := (&PlatformService{}).Connections()[0]; got.Destination != "https://git.example.com/a.git" || got.Outcome != "Blocked" {
		t.Fatalf("connection = %+v", got)
	}
	if err := remotes.Fetch(context.Background(), repo, "disk", nil); err != nil {
		t.Fatalf("fetch from disk: %v", err)
	}
	if _, err := (&UpdateService{}).Check(context.Background()); err != errOffline {
		t.Fatalf("update check: %v", err)
	}
	if os.Getenv("GIT_NO_LAZY_FETCH") != "1" {
		t.Fatal("lazy fetch left on")
	}

	if err := settings.SetOffline(false); err != nil {
		t.Fatal(err)
	}
	if after, hadAfter := os.LookupEnv("GIT_NO_LAZY_FETCH"); after != before || hadAfter != hadBefore {
		t.Fatalf("GIT_NO_LAZY_FETCH = %q, %v; was %q, %v", after, hadAfter, before, hadBefore)
	}
	if got, _ := settings.GetSettings(); got.Offline || offline.Load() {
		t.Fatal("still offline")
	}
}

func TestOfflineChecksTheAddressesGitWouldUse(t *testing.T) {
	useTempSettings(t)
	disk := gittest.InitRepo(t)
	gittest.CommitFile(t, disk, "a.txt", "a", "first")
	if err := (&SettingsService{}).SetOffline(true); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { (&SettingsService{}).SetOffline(false) })

	sole := gittest.InitRepo(t)
	gittest.Run(t, sole, "remote", "add", "web", "https://git.example.com/a.git")
	if err := (&RemoteService{}).Pull(context.Background(), sole, nil); err == nil || err.Error() != errOffline.Message {
		t.Fatalf("pull from the only remote, not called origin: %v", err)
	}

	two := gittest.InitRepo(t)
	gittest.Run(t, two, "remote", "add", "origin", disk)
	gittest.Run(t, two, "config", "--add", "remote.origin.pushurl", "https://git.example.com/a.git")
	gittest.Run(t, two, "config", "--add", "remote.origin.pushurl", disk)
	if err := refuseOfflineGit(context.Background(), gitexec.Command{Dir: two, Args: []string{"push", "origin", "main"}}); err != errOffline {
		t.Fatalf("push to an https push URL and a path: %v", err)
	}
	if err := refuseOfflineGit(context.Background(), gitexec.Command{Dir: two, Args: []string{"fetch", "origin"}}); err != nil {
		t.Fatalf("fetch from a path: %v", err)
	}
	if err := refuseOfflineGit(context.Background(), gitexec.Command{Dir: two, Args: []string{"ls-remote", "--get-url", "origin"}}); err != nil {
		t.Fatalf("ls-remote --get-url: %v", err)
	}

	gittest.Run(t, two, "config", "fetch.recurseSubmodules", "true")
	if got := gittest.Run(t, two, "config", "fetch.recurseSubmodules"); strings.TrimSpace(got) != "false" {
		t.Fatalf("fetch.recurseSubmodules = %q while offline", got)
	}
}

func TestAPolicyKeepsOfflineOn(t *testing.T) {
	useTempSettings(t)
	if err := os.WriteFile(policy.Path(), []byte(`{"offline": {"enabled": true}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := policy.Load(); err != nil {
		t.Fatal(err)
	}
	applyOffline(false)
	t.Cleanup(func() { policy.SetPath(""); applyOffline(false) })

	settings := &SettingsService{}
	if err := settings.SetOffline(false); err == nil {
		t.Fatal("turned off against the policy")
	}
	if got, _ := settings.GetSettings(); !got.Offline || !got.OfflineManaged || !offline.Load() {
		t.Fatalf("settings = %v, %v; offline %v", got.Offline, got.OfflineManaged, offline.Load())
	}
}
