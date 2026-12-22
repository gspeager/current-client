package app

import (
	"reflect"
	"testing"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/internal/gittest"
)

func TestEachAcceptedProposalCanBeUndone(t *testing.T) {
	repo := recoverRepo(t)
	both := func(content string) {
		write(t, repo, "a.txt", content)
		write(t, repo, "b.txt", content)
		gittest.Run(t, repo, "add", ".")
		gittest.Run(t, repo, "commit", "-q", "-m", content)
	}
	gittest.Run(t, repo, "switch", "-qc", "feature")
	both("c\nb\n")
	gittest.Run(t, repo, "switch", "-q", "main")
	both("b\nc\n")
	if _, err := gitexec.RunIn(t.Context(), repo, "merge", "feature"); err == nil {
		t.Fatal("the merge didn't conflict")
	}

	s := new(ConflictService)
	paths := []string{"a.txt", "b.txt"}
	for i, path := range paths {
		file, err := s.GetConflictFile(repo, path)
		if err != nil {
			t.Fatal(err)
		}
		if err := s.AcceptProposals(repo, []AcceptedFileInfo{{Path: path, Version: file.Version, Parts: []int{0}}}); err != nil {
			t.Fatal(err)
		}
		if taken := snapshots(t, repo); len(taken) != i+1 {
			t.Errorf("%d snapshots after %d", len(taken), i+1)
		}
	}
	for _, path := range []string{"b.txt", "a.txt"} {
		info, err := s.GetProposals(t.Context(), repo, paths)
		if err != nil || !reflect.DeepEqual(info.UndoablePaths, []string{path}) {
			t.Fatalf("undoable = %q, %v; want %s", info.UndoablePaths, err, path)
		}
		if left, err := s.UndoAccepted(repo, info.UndoID); err != nil || len(left) > 0 {
			t.Fatalf("left %q, %v", left, err)
		}
		// A second click, before what's left was read.
		if _, err := s.UndoAccepted(repo, info.UndoID); err == nil {
			t.Error("undone twice")
		}
	}
	if got := gittest.Output(t, repo, "diff", "--name-only", "--diff-filter=U"); got != "a.txt\nb.txt" {
		t.Errorf("conflicted: %q", got)
	}
}
