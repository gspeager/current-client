package app

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestPushPreviewShowsAPlainPushOnlyWhileSettingsAskForEveryPush(t *testing.T) {
	useTempSettings(t)
	remote := t.TempDir() + "/remote.git"
	gittest.Run(t, "", "init", "--bare", "-b", "main", remote)
	repo := gittest.InitRepo(t)
	gittest.Run(t, repo, "remote", "add", "origin", remote)
	gittest.CommitFile(t, repo, "a.txt", "a", "first")
	gittest.Run(t, repo, "push", "-u", "origin", "main")
	gittest.CommitFile(t, repo, "b.txt", "b", "second")
	remotes, settings := &RemoteService{}, &SettingsService{}

	show := func(kind, remote, branch string) bool {
		t.Helper()
		info, err := remotes.PreviewPush(context.Background(), repo, kind, remote, branch)
		if err != nil {
			t.Fatal(err)
		}
		return info.Show
	}
	if !show("push", "", "") {
		t.Fatal("a plain push isn't previewed by default")
	}
	if err := settings.SetPreviewEveryPush(false); err != nil {
		t.Fatal(err)
	}
	if show("push", "", "") {
		t.Fatal("a plain fast-forward push is still previewed")
	}
	hook := filepath.Join(repo, ".git", "hooks", "pre-push")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if !show("push", "", "") {
		t.Fatal("a push that runs a pre-push hook isn't previewed")
	}
	if err := os.Remove(hook); err != nil {
		t.Fatal(err)
	}
	gittest.Run(t, repo, "switch", "-c", "feature")
	if !show("set-upstream", "origin", "feature") {
		t.Fatal("a new branch isn't previewed")
	}
}
