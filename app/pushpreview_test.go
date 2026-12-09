package app

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/git"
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

func TestPushPreviewListsSecretsInWhatGoesAndWhatAForcePushDrops(t *testing.T) {
	useTempSettings(t)
	// Split so it isn't a token in the source.
	token := "gh" + "p_" + "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3hI6"
	remote := t.TempDir() + "/remote.git"
	gittest.Run(t, "", "init", "--bare", "-b", "main", remote)
	repo := gittest.InitRepo(t)
	gittest.Run(t, repo, "remote", "add", "origin", remote)
	gittest.CommitFile(t, repo, "a.txt", "a", "first")
	gittest.CommitFile(t, repo, "pushed.env", "TOKEN="+token+"\n", "pushed key")
	gittest.Run(t, repo, "push", "-q", "-u", "origin", "main")
	gittest.Run(t, repo, "reset", "-q", "--hard", "HEAD~1")
	gittest.CommitFile(t, repo, "b.env", "x\nTOKEN="+strings.Replace(token, "aB3", "zZ9", 1)+"\n", "add key")
	added := strings.TrimSpace(gittest.Run(t, repo, "rev-parse", "HEAD"))
	gittest.CommitFile(t, repo, "b.env", "x\n", "remove key")
	remotes := &RemoteService{}

	info, err := remotes.PreviewPush(context.Background(), repo, "force", "", "")
	if err != nil {
		t.Fatal(err)
	}
	sent, pushed := info.Secrets.Found, info.PushedSecrets.Found
	if len(sent) != 1 || sent[0].Commit != added || sent[0].Path != "b.env" || sent[0].Line != 2 {
		t.Fatalf("secrets = %+v", sent)
	}
	if len(pushed) != 1 || pushed[0].Path != "pushed.env" {
		t.Fatalf("pushed secrets = %+v", pushed)
	}
	for _, s := range append(sent, pushed...) {
		if strings.Contains(s.Message, token) {
			t.Fatalf("not masked: %q", s.Message)
		}
	}

	if err := new(SettingsService).SetRiskRulesOff([]string{"secret"}); err != nil {
		t.Fatal(err)
	}
	if info, _ := remotes.PreviewPush(context.Background(), repo, "force", "", ""); info.Secrets.Count+info.PushedSecrets.Count != 0 {
		t.Fatalf("looked for secrets with the rule off: %+v", info)
	}
}

func TestPushGraphDrawsWhatLeavesBesideWhatGoesAndEndsAtTheBase(t *testing.T) {
	p := git.PushPreview{
		Commits: []git.PushCommit{{SHA: "new2", Parents: []string{"new1"}}, {SHA: "new1", Parents: []string{"base"}}},
		Dropped: []git.PushDropped{{Commit: git.PushCommit{SHA: "old1", Parents: []string{"base"}}}},
		Base:    []git.PushCommit{{SHA: "base", Parents: []string{"root"}}},
	}
	nodes := pushGraph(p)
	lanes := make([]int, len(nodes))
	for i, n := range nodes {
		lanes[i] = n.Lane
	}
	if !slices.Equal(lanes, []int{0, 0, 1, 0}) || !slices.Equal(nodes[3].ConvergingLanes, []int{1}) || len(nodes[3].ParentLanes) != 0 {
		t.Fatalf("graph = %+v", nodes)
	}
}

func TestPushGraphJoinsABaseCommitToItsParentWhenBothAreBase(t *testing.T) {
	p := git.PushPreview{
		Commits: []git.PushCommit{{SHA: "new1", Parents: []string{"main2"}}},
		Dropped: []git.PushDropped{{Commit: git.PushCommit{SHA: "old1", Parents: []string{"main1"}}}},
		Base:    []git.PushCommit{{SHA: "main2", Parents: []string{"main1"}}, {SHA: "main1", Parents: []string{"root"}}},
	}
	nodes := pushGraph(p)
	if !slices.Equal(nodes[2].ParentLanes, []int{0}) || nodes[3].Lane != 0 || !slices.Equal(nodes[3].ConvergingLanes, []int{1}) || len(nodes[3].ParentLanes) != 0 {
		t.Fatalf("graph = %+v", nodes)
	}
}
