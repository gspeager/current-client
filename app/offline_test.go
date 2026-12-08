package app

import (
	"context"
	"os"
	"testing"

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
