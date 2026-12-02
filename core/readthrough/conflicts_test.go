package readthrough

import (
	"errors"
	"slices"
	"testing"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/internal/gittest"
)

func TestConflicts(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", "one\n", "base")
	gittest.CommitFile(t, dir, "b.txt", "one\n", "base b")
	gittest.Run(t, dir, "switch", "-q", "-c", "feat")
	gittest.CommitFile(t, dir, "a.txt", "feat\n", "feat")
	gittest.Run(t, dir, "switch", "-q", "main")
	gittest.CommitFile(t, dir, "a.txt", "main\n", "main a")
	gittest.CommitFile(t, dir, "b.txt", "main\n", "main b")
	gittest.Run(t, dir, "switch", "-q", "feat")
	head := gittest.Run(t, dir, "rev-parse", "HEAD")
	base := gittest.Run(t, dir, "merge-base", "main", "HEAD")

	files, err := Conflicts(ctx, dir, Range{Base: base, Head: head}, "main")
	if errors.Is(err, git.ErrMergeTreeUnsupported) {
		t.Skip(err)
	}
	if err != nil || !slices.Equal(files, []string{"a.txt"}) {
		t.Fatalf("committed: %v, %v", files, err)
	}

	gittest.WriteFile(t, dir, "b.txt", "feat\n")
	files, err = Conflicts(ctx, dir, Range{Base: base, Head: head, Uncommitted: true}, "main")
	if err != nil || !slices.Equal(files, []string{"a.txt", "b.txt"}) {
		t.Fatalf("uncommitted: %v, %v", files, err)
	}
	if status := gittest.Run(t, dir, "status", "--porcelain"); status != "M b.txt" {
		t.Fatalf("status after: %q", status)
	}
}
