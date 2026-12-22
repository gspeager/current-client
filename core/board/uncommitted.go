package board

import (
	"context"
	"slices"

	"github.com/gspeager/current-client/core/git"
)

// Uncommitted is a worktree with changes that aren't committed.
type Uncommitted struct {
	git.Worktree
	// Changed counts files as GetStatus lists them, untracked ones included.
	Changed int
}

// OtherWorktrees is the worktrees with uncommitted changes, except the one
// repoPath is in. It costs a status for each and takes no lock. One that can't be
// read is left out.
func OtherWorktrees(ctx context.Context, repoPath string) ([]Uncommitted, error) {
	worktrees, err := git.ListWorktrees(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	worktrees = slices.DeleteFunc(worktrees, func(w git.Worktree) bool { return w.Current || w.Bare || w.Missing })
	others := make([]Uncommitted, len(worktrees))
	inParallel(len(worktrees), func(i int) {
		files, _ := git.GetStatusWithoutLocking(ctx, worktrees[i].Path)
		others[i] = Uncommitted{Worktree: worktrees[i], Changed: len(files)}
	})
	return slices.DeleteFunc(others, func(u Uncommitted) bool { return u.Changed == 0 }), nil
}
