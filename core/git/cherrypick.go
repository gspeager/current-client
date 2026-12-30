package git

import (
	"context"

	"github.com/gspeager/current-client/core/gitexec"
)

func CherryPick(ctx context.Context, repoPath, sha string) error {
	return applyCommit(ctx, repoPath, "cherry-pick", sha)
}

func Revert(ctx context.Context, repoPath, sha string) error {
	return applyCommit(ctx, repoPath, "revert", sha)
}

// CherryPickAll applies several commits in the order given, as one operation: on
// a conflict, continuing applies the rest. None may be a merge.
func CherryPickAll(ctx context.Context, repoPath string, shas []string) error {
	return applyAll(ctx, repoPath, "cherry-pick", shas)
}

// RevertAll is CherryPickAll for reverts, one commit each.
func RevertAll(ctx context.Context, repoPath string, shas []string) error {
	return applyAll(ctx, repoPath, "revert", shas)
}

func applyAll(ctx context.Context, repoPath, command string, shas []string) error {
	args := append([]string{command, "--no-edit", "--end-of-options"}, shas...)
	_, err := runStoppable(ctx, gitexec.Command{Dir: repoPath, Args: args})
	return err
}

// Git needs -m for a merge commit; parent 1 is the branch it was merged into,
// so the change applied is what the merge brought in.
func applyCommit(ctx context.Context, repoPath, command, sha string) error {
	parents, err := parentCount(ctx, repoPath, sha)
	if err != nil {
		return err
	}
	args := []string{command, "--no-edit"}
	if parents > 1 {
		args = append(args, "-m", "1")
	}
	_, err = runStoppable(ctx, gitexec.Command{Dir: repoPath, Args: append(args, sha)})
	return err
}
