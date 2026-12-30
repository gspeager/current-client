package git

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/gitexec"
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

func TestCherryPickAllLeavesOutACommitTheBranchHas(t *testing.T) {
	ctx := context.Background()
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "base.txt", "v1", "base")
	gittest.Run(t, dir, "checkout", "-q", "-b", "topic")
	for _, name := range []string{"a", "b", "c"} {
		gittest.CommitFile(t, dir, name, "v1", name)
	}
	shas := strings.Fields(gittest.Run(t, dir, "rev-list", "--reverse", "-3", "HEAD"))
	gittest.Run(t, dir, "checkout", "-q", "main")
	gittest.CommitFile(t, dir, "b", "v1", "b already")

	if err := CherryPickAll(ctx, dir, shas); err != nil {
		t.Fatalf("CherryPickAll: %v", err)
	}
	if got := gittest.Run(t, dir, "log", "-3", "--pretty=%s"); got != "c\na\nb already" {
		t.Fatalf("subjects = %q, want a and c applied", got)
	}
	if err := CherryPickAll(ctx, dir, shas); err == nil {
		t.Error("applying nothing reported success")
	}
	if op, _ := OperationInProgress(ctx, dir); op != ConflictNone {
		t.Errorf("operation = %q, want none left", op)
	}
}

// Git also starts a range while a rebase is stopped, and on a branch with no commits.
func TestARangeThatIsBlockedSaysWhatWasAppliedAndDoesNotBlockTheNext(t *testing.T) {
	ctx := context.Background()
	for _, where := range []string{"on a branch", "during a rebase", "with no commits yet"} {
		dir := gittest.InitRepo(t)
		gittest.CommitFile(t, dir, "base", "v1", "base")
		gittest.Run(t, dir, "checkout", "-q", "-b", "topic")
		gittest.CommitFile(t, dir, "a", "v1", "a")
		gittest.CommitFile(t, dir, "b", "v1", "b")
		shas := strings.Fields(gittest.Run(t, dir, "rev-list", "--reverse", "-2", "HEAD"))
		gittest.Run(t, dir, "checkout", "-q", "main")
		want := "b\na\nbase"
		switch where {
		case "during a rebase":
			gittest.CommitFile(t, dir, "own", "v1", "own")
			gittest.Run(t, dir, "-c", "sequence.editor=echo break >", "rebase", "-q", "-i", "HEAD~1")
		case "with no commits yet":
			gittest.Run(t, dir, "checkout", "-q", "--orphan", "fresh")
			gittest.Run(t, dir, "rm", "-rfq", ".")
			want = "b\na"
		}
		gittest.WriteFile(t, dir, "b", "mine")

		err := CherryPickAll(ctx, dir, shas)
		if err == nil || !strings.Contains(err.Error(), "1 commit was applied first") {
			t.Fatalf("%s: err = %v, want it to say 1 commit was applied", where, err)
		}
		if got, _ := os.ReadFile(filepath.Join(dir, "b")); string(got) != "mine" {
			t.Errorf("%s: b = %q, want the untracked file kept", where, got)
		}
		if err := os.Remove(filepath.Join(dir, "b")); err != nil {
			t.Fatal(err)
		}
		if err := CherryPickAll(ctx, dir, shas[1:]); err != nil {
			t.Errorf("%s: the next try is blocked: %v", where, err)
		}
		if got := gittest.Run(t, dir, "log", "--pretty=%s"); got != want {
			t.Errorf("%s: subjects = %q, want %q", where, got, want)
		}
	}
}

func TestContinuingKeepsAResolutionThatIsNotStaged(t *testing.T) {
	ctx := context.Background()
	for _, deletedHere := range []bool{false, true} {
		dir := initConflictRepo(t)
		if deletedHere {
			gittest.Run(t, dir, "rm", "-rq", ".")
			gittest.Run(t, dir, "commit", "-q", "-m", "delete")
		}
		if err := CherryPick(ctx, dir, gittest.Run(t, dir, "rev-parse", "theirs")); err != nil {
			t.Fatal(err)
		}
		if !deletedHere {
			gittest.Run(t, dir, "checkout", "--theirs", ".")
		}
		gittest.Run(t, dir, "add", ".")
		gittest.Run(t, dir, "reset", "-q")
		// A reset ends the cherry-pick, where unstaging in the app doesn't.
		gittest.Run(t, dir, "update-ref", "CHERRY_PICK_HEAD", "theirs")
		if err := ContinueConflictOperation(ctx, dir, ConflictCherryPick); err == nil {
			t.Errorf("deleted here %v: reported success without committing the resolution", deletedHere)
		}
		if op, _ := OperationInProgress(ctx, dir); op != ConflictCherryPick {
			t.Errorf("deleted here %v: operation = %q, want the cherry-pick still open", deletedHere, op)
		}
	}
}

// An edit in another file may be where the change was settled, so only an untracked
// file elsewhere is known to be something else.
func TestContinuingACommitSettledAsOurs(t *testing.T) {
	ctx := context.Background()
	for _, name := range []string{"edited", "untracked"} {
		dir := initConflictRepo(t)
		gittest.CommitFile(t, dir, "edited", "v1", "other")
		if err := CherryPick(ctx, dir, gittest.Run(t, dir, "rev-parse", "theirs")); err != nil {
			t.Fatal(err)
		}
		gittest.WriteFile(t, dir, name, "mine")
		state, err := DetectConflictState(ctx, dir)
		if err != nil {
			t.Fatal(err)
		}
		for _, path := range state.ConflictedPaths {
			if err := KeepConflictSide(ctx, dir, path, Ours); err != nil {
				t.Fatal(err)
			}
		}
		err = ContinueConflictOperation(ctx, dir, ConflictCherryPick)
		op, _ := OperationInProgress(ctx, dir)
		if refused := name == "edited"; (err != nil) != refused || (op != ConflictNone) != refused {
			t.Errorf("with a file %s: err = %v, operation = %q, want refused %v", name, err, op, refused)
		}
		if got, _ := os.ReadFile(filepath.Join(dir, name)); string(got) != "mine" {
			t.Errorf("%s = %q, want it kept", name, got)
		}
	}
}

func TestARangeRefusedDuringAMergeLeavesTheMerge(t *testing.T) {
	ctx := context.Background()
	dir := initConflictRepo(t)
	gittest.CommitFile(t, dir, "x", "v1", "x")
	gittest.CommitFile(t, dir, "y", "v1", "y")
	shas := strings.Fields(gittest.Run(t, dir, "rev-list", "--reverse", "-2", "HEAD"))
	gittest.Run(t, dir, "reset", "-q", "--hard", "HEAD~2")
	if _, err := gitexec.RunIn(ctx, dir, "merge", "theirs"); err == nil {
		t.Fatal("the merge didn't conflict")
	}
	gittest.Run(t, dir, "checkout", "--theirs", ".")
	gittest.Run(t, dir, "add", ".")
	if err := CherryPickAll(ctx, dir, shas); err == nil {
		t.Error("cherry-picked over a merge with staged changes")
	}
	if op, _ := OperationInProgress(ctx, dir); op != ConflictMerge {
		t.Fatalf("operation = %q, want the merge still open", op)
	}
	if err := ContinueConflictOperation(ctx, dir, ConflictMerge); err != nil {
		t.Fatal(err)
	}
	if parents := strings.Fields(gittest.Run(t, dir, "log", "-1", "--pretty=%P")); len(parents) != 2 {
		t.Errorf("the commit has %d parents, want a merge", len(parents))
	}
}

func TestContinuingARangeGoesPastEmptyCommitsAndLeavesNothingBehindWhenBlocked(t *testing.T) {
	ctx := context.Background()
	for _, blocked := range []bool{false, true} {
		dir := initConflictRepo(t)
		gittest.Run(t, dir, "checkout", "-q", "theirs")
		gittest.CommitFile(t, dir, "has.txt", "v1", "has")
		gittest.CommitFile(t, dir, "later.txt", "v1", "later")
		shas := strings.Fields(gittest.Run(t, dir, "rev-list", "--reverse", "-3", "HEAD"))
		gittest.Run(t, dir, "checkout", "-q", "main")
		gittest.CommitFile(t, dir, "has.txt", "v1", "has already")
		if err := CherryPickAll(ctx, dir, shas); err != nil {
			t.Fatal(err)
		}
		gittest.Run(t, dir, "checkout", "--theirs", ".")
		gittest.Run(t, dir, "add", ".")
		if blocked {
			gittest.WriteFile(t, dir, "later.txt", "mine")
		}
		err := ContinueWithMessage(ctx, dir, ConflictCherryPick, "settled")
		if (err != nil) != blocked {
			t.Fatalf("blocked %v: ContinueWithMessage: %v", blocked, err)
		}
		want := "later\nsettled"
		if blocked {
			want = "settled\nhas already"
		}
		if got := gittest.Run(t, dir, "log", "-2", "--pretty=%s"); got != want {
			t.Errorf("blocked %v: subjects = %q, want %q", blocked, got, want)
		}
		if _, err := os.Stat(filepath.Join(dir, ".git", "sequencer")); !os.IsNotExist(err) {
			t.Errorf("blocked %v: Git still has commits waiting, which blocks the next range", blocked)
		}
	}
}
