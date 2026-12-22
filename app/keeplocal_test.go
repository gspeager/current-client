//go:build !nohost

package app

import (
	"context"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/internal/gittest"
)

func TestNothingSendsABranchKeptLocal(t *testing.T) {
	ctx := context.Background()
	repo, remote := recoverRepo(t), t.TempDir()
	gittest.Run(t, remote, "init", "-q", "--bare", "-b", "main")
	gittest.Run(t, repo, "remote", "add", "origin", remote)
	gittest.Run(t, repo, "push", "-q", "-u", "origin", "main")
	stacks, branches := &StackService{}, &BranchService{}
	if err := stacks.NewLayer(repo, "bottom", "main"); err != nil {
		t.Fatal(err)
	}
	gittest.CommitFile(t, repo, "bottom.txt", "bottom\n", "bottom")
	if err := stacks.NewLayer(repo, "secret", "bottom"); err != nil {
		t.Fatal(err)
	}
	gittest.CommitFile(t, repo, "secret.txt", "one\n", "secret")
	gittest.Run(t, repo, "push", "-q", "-u", "origin", "secret")
	gittest.CommitFile(t, repo, "secret.txt", "two\n", "more")
	gittest.Run(t, repo, "tag", "v1")
	if err := branches.SetKeepLocal(repo, "secret", true); err != nil {
		t.Fatal(err)
	}
	refs := func() string { return gittest.Run(t, remote, "for-each-ref") }
	before := refs()

	remotes, tags := &RemoteService{}, &TagService{}
	sends := map[string]func() error{
		"push": func() error { _, err := remotes.Push(ctx, repo, nil); return err },
		"push and set upstream": func() error {
			_, err := remotes.PushSetUpstream(ctx, repo, "origin", "secret", nil)
			return err
		},
		"force-push": func() error { return remotes.ForcePush(ctx, repo, "", nil) },
		"push tags":  func() error { return remotes.PushTags(ctx, repo, "origin", nil) },
		"push a tag": func() error { return tags.PushTag(ctx, repo, "origin", "v1", nil) },
		"push all":   func() error { return stacks.PushAll(ctx, repo, "bottom", "origin", nil) },
		"create a change": func() error {
			_, err := (&HostService{}).CreateChange(repo, "secret", NewChangeInput{Target: "main", Title: "t"})
			return err
		},
		"the host's form": func() error { _, err := remotes.CreateChangeLink(repo, "secret"); return err },
	}
	for name, send := range sends {
		if err := send(); err == nil || !strings.Contains(err.Error(), "secret is kept local") {
			t.Errorf("%s: %v", name, err)
		}
	}
	if after := refs(); after != before {
		t.Errorf("the remote had\n%s\nand has\n%s", before, after)
	}

	if status, err := branches.CurrentBranchStatus(repo); err != nil || !status.KeptLocal {
		t.Errorf("status = %+v, %v", status, err)
	}
	if err := branches.SetKeepLocal(repo, "secret", false); err != nil {
		t.Fatal(err)
	}
	if err := stacks.PushAll(ctx, repo, "bottom", "origin", nil); err != nil {
		t.Errorf("allowed again: %v", err)
	}
	if tip, _ := git.ResolveCommit(ctx, repo, "secret"); !strings.Contains(refs(), tip) {
		t.Error("allowed again, but not pushed")
	}
}

func TestAStackOnABranchKeptLocalIsntPushed(t *testing.T) {
	repo, remote := recoverRepo(t), t.TempDir()
	gittest.Run(t, remote, "init", "-q", "--bare", "-b", "main")
	gittest.Run(t, repo, "remote", "add", "origin", remote)
	gittest.Run(t, repo, "switch", "-q", "-c", "secret")
	gittest.CommitFile(t, repo, "secret.txt", "one\n", "secret")
	if err := (&BranchService{}).SetKeepLocal(repo, "secret", true); err != nil {
		t.Fatal(err)
	}
	stacks := &StackService{}
	if err := stacks.NewLayer(repo, "top", "secret"); err != nil {
		t.Fatal(err)
	}
	gittest.CommitFile(t, repo, "top.txt", "top\n", "top")
	err := stacks.PushAll(context.Background(), repo, "top", "origin", nil)
	if err == nil || !strings.Contains(err.Error(), "secret is kept local") || gittest.Run(t, remote, "for-each-ref") != "" {
		t.Errorf("push all: %v", err)
	}

	// With nothing of its own left to send, the mark stops nothing above it.
	gittest.Run(t, repo, "push", "-q", "origin", "secret")
	if err := stacks.PushAll(context.Background(), repo, "top", "origin", nil); err != nil {
		t.Errorf("on a kept branch already pushed: %v", err)
	}
	if held, err := (&BranchService{}).KeptLocalIn(context.Background(), repo, askStack, "origin", []string{"top"}); err != nil || len(held) != 0 {
		t.Errorf("asked about %v, %v", held, err)
	}
}

func TestRestoringADeletedBranchKeepsItLocal(t *testing.T) {
	repo := recoverRepo(t)
	branches := &BranchService{}
	for _, name := range []string{"secret", "plain"} {
		if err := branches.CreateBranch(repo, name); err != nil {
			t.Fatal(err)
		}
	}
	if err := branches.SetKeepLocal(repo, "secret", true); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"secret", "plain"} {
		tip, err := branches.DeleteBranch(repo, name, true)
		if err != nil {
			t.Fatal(err)
		}
		if err := branches.CreateBranchAt(repo, name, tip); err != nil {
			t.Fatal(err)
		}
	}
	if kept, err := git.KeptLocal(context.Background(), repo); err != nil || len(kept) != 1 || kept[0] != "secret" {
		t.Errorf("kept local after restoring both: %v, %v", kept, err)
	}
}
