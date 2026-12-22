package board

import (
	"context"
	"os"
	"path/filepath"
	"slices"

	"github.com/gspeager/current-client/core/git"
)

// Uncommitted is a worktree with changes that aren't committed.
type Uncommitted struct {
	git.Worktree
	// Changed counts files as GetStatus lists them, untracked ones included. In a
	// partial clone a staged rename is two.
	Changed int
}

// OtherWorktrees is the worktrees with uncommitted changes, except the one
// repoPath is in. It costs a status for each, takes no lock and fetches nothing.
// One that can't be read is left out.
func OtherWorktrees(ctx context.Context, repoPath string) ([]Uncommitted, error) {
	worktrees, err := otherWorktrees(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	others := make([]Uncommitted, len(worktrees))
	inParallel(len(worktrees), func(i int) {
		files, _ := git.GetStatusWithoutFetching(ctx, worktrees[i].Path)
		others[i] = Uncommitted{Worktree: worktrees[i], Changed: len(files)}
	})
	return slices.DeleteFunc(others, func(u Uncommitted) bool { return u.Changed == 0 }), nil
}

func otherWorktrees(ctx context.Context, repoPath string) ([]git.Worktree, error) {
	worktrees, err := git.ListWorktrees(ctx, repoPath)
	return slices.DeleteFunc(worktrees, func(w git.Worktree) bool {
		return w.Current || w.Bare || !hasGitEntry(w.Path)
	}), err
}

// Git lists a submodule's own worktree as its folder in .git/modules, which reads
// as the submodule's files. That folder has no .git, and neither has a missing one.
func hasGitEntry(worktree string) bool {
	_, err := os.Lstat(filepath.Join(worktree, ".git"))
	return err == nil
}
