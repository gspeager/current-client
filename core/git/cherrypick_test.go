package git

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestCherryPickAppliesCleanCommit(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "base.txt", "v1", "base")
	gittest.Run(t, dir, "checkout", "-q", "-b", "feature")
	gittest.CommitFile(t, dir, "feature.txt", "v1", "feature commit")
	featureSHA := gittest.Run(t, dir, "rev-parse", "feature")
	gittest.Run(t, dir, "checkout", "-q", "main")

	if err := CherryPick(context.Background(), dir, featureSHA); err != nil {
		t.Fatalf("CherryPick: %v", err)
	}

	if _, err := os.Stat(filepath.Join(dir, "feature.txt")); err != nil {
		t.Fatalf("feature.txt missing after cherry-pick: %v", err)
	}
	subject := gittest.Run(t, dir, "log", "-1", "--pretty=%s")
	if subject != "feature commit" {
		t.Fatalf("last commit subject = %q, want %q", subject, "feature commit")
	}
}

func TestCherryPickConflictLeavesConflictState(t *testing.T) {
	dir := initConflictRepo(t)
	theirsSHA := gittest.Run(t, dir, "rev-parse", "theirs")

	if err := CherryPick(context.Background(), dir, theirsSHA); err != nil {
		t.Fatalf("CherryPick stopped on conflicts: %v, want no error", err)
	}

	state, err := DetectConflictState(context.Background(), dir)
	if err != nil {
		t.Fatalf("DetectConflictState: %v", err)
	}
	if state.Operation != ConflictCherryPick {
		t.Fatalf("Operation = %q, want %q", state.Operation, ConflictCherryPick)
	}
}

func TestRevertAppliesCleanCommit(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "file.txt", "v1", "add file")
	toRevert := gittest.Run(t, dir, "rev-parse", "HEAD")

	if err := Revert(context.Background(), dir, toRevert); err != nil {
		t.Fatalf("Revert: %v", err)
	}

	if _, err := os.Stat(filepath.Join(dir, "file.txt")); !os.IsNotExist(err) {
		t.Fatalf("file.txt still present after reverting its add commit")
	}
	subject := gittest.Run(t, dir, "log", "-1", "--pretty=%s")
	if subject != `Revert "add file"` {
		t.Fatalf("last commit subject = %q, want a Revert commit", subject)
	}
}

func TestRevertConflictLeavesConflictState(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "file.txt", "v1\n", "v1")
	gittest.CommitFile(t, dir, "file.txt", "v2\n", "v2")
	gittest.CommitFile(t, dir, "file.txt", "v3\n", "v3")
	v2SHA := gittest.Run(t, dir, "rev-parse", "HEAD~1")

	if err := Revert(context.Background(), dir, v2SHA); err != nil {
		t.Fatalf("Revert stopped on conflicts: %v, want no error", err)
	}

	state, err := DetectConflictState(context.Background(), dir)
	if err != nil {
		t.Fatalf("DetectConflictState: %v", err)
	}
	if state.Operation != ConflictRevert {
		t.Fatalf("Operation = %q, want %q", state.Operation, ConflictRevert)
	}
}

// main gets a merge of "feature", which added feature.txt.
func initMergedFeature(t *testing.T) (dir, merge string) {
	dir = gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "base.txt", "v1", "initial")
	gittest.Run(t, dir, "checkout", "-q", "-b", "feature")
	gittest.CommitFile(t, dir, "feature.txt", "v1", "add feature")
	gittest.Run(t, dir, "checkout", "-q", "main")
	gittest.CommitFile(t, dir, "main.txt", "v1", "main work")
	gittest.Run(t, dir, "merge", "--no-ff", "--no-edit", "feature")
	return dir, gittest.Run(t, dir, "rev-parse", "HEAD")
}

func TestRevertUndoesAMergeCommit(t *testing.T) {
	dir, merge := initMergedFeature(t)

	if err := Revert(context.Background(), dir, merge); err != nil {
		t.Fatalf("Revert: %v", err)
	}

	if _, err := os.Stat(filepath.Join(dir, "feature.txt")); !os.IsNotExist(err) {
		t.Fatal("feature.txt still present after reverting the merge that brought it in")
	}
	if _, err := os.Stat(filepath.Join(dir, "main.txt")); err != nil {
		t.Fatalf("main.txt, from the merged-into branch, was removed: %v", err)
	}
}

func TestCherryPickAppliesAMergeCommit(t *testing.T) {
	dir, merge := initMergedFeature(t)
	gittest.Run(t, dir, "checkout", "-q", "-b", "other", "main~1")

	if err := CherryPick(context.Background(), dir, merge); err != nil {
		t.Fatalf("CherryPick: %v", err)
	}

	if _, err := os.Stat(filepath.Join(dir, "feature.txt")); err != nil {
		t.Fatalf("feature.txt missing after cherry-picking the merge: %v", err)
	}
	if parents := strings.Fields(gittest.Run(t, dir, "log", "-1", "--pretty=%P")); len(parents) != 1 {
		t.Fatalf("cherry-picked commit has parents %v, want a single-parent commit", parents)
	}
}

func TestCherryPickAllContinuesWithTheRestAfterAConflict(t *testing.T) {
	ctx := context.Background()
	dir := initConflictRepo(t)
	gittest.Run(t, dir, "checkout", "-q", "theirs")
	gittest.CommitFile(t, dir, "later.txt", "v1", "later")
	first, second := gittest.Run(t, dir, "rev-parse", "theirs~1"), gittest.Run(t, dir, "rev-parse", "theirs")
	gittest.Run(t, dir, "checkout", "-q", "main")

	if err := CherryPickAll(ctx, dir, []string{first, second}); err != nil {
		t.Fatalf("CherryPickAll stopped on conflicts: %v, want no error", err)
	}
	if op, _ := OperationInProgress(ctx, dir); op != ConflictCherryPick {
		t.Fatalf("operation = %q, want a cherry-pick in progress", op)
	}
	gittest.Run(t, dir, "checkout", "--theirs", ".")
	gittest.Run(t, dir, "add", ".")
	if err := ContinueWithMessage(ctx, dir, ConflictCherryPick, "settled"); err != nil {
		t.Fatalf("ContinueWithMessage: %v", err)
	}
	if got := gittest.Run(t, dir, "log", "-2", "--pretty=%s"); got != "later\nsettled" {
		t.Fatalf("subjects = %q, want the rest applied after the settled commit", got)
	}
}

func TestRevertAllRevertsEachCommit(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", "v1", "one")
	gittest.CommitFile(t, dir, "a.txt", "v2", "two")
	gittest.CommitFile(t, dir, "a.txt", "v3", "three")
	shas := strings.Fields(gittest.Run(t, dir, "rev-list", "-2", "HEAD"))
	if err := RevertAll(context.Background(), dir, shas); err != nil {
		t.Fatalf("RevertAll: %v", err)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "a.txt")); string(got) != "v1" {
		t.Fatalf("a.txt = %q, want v1", got)
	}
}
