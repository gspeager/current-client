package git

import (
	"context"
	"errors"
	"path/filepath"

	"github.com/gspeager/current-client/core/gitexec"
)

func CherryPick(ctx context.Context, repoPath, sha string) error {
	return applyCommit(ctx, repoPath, "cherry-pick", sha)
}

func Revert(ctx context.Context, repoPath, sha string) error {
	return applyCommit(ctx, repoPath, "revert", sha)
}

// CherryPickAll applies several commits in the order given, as one operation: on
// a conflict, continuing applies the rest. One that would change nothing is left out,
// and when one can't be applied, none are. None may be a merge.
func CherryPickAll(ctx context.Context, repoPath string, shas []string) error {
	return applyAll(ctx, repoPath, "cherry-pick", shas)
}

// RevertAll is CherryPickAll for reverts, one commit each.
func RevertAll(ctx context.Context, repoPath string, shas []string) error {
	return applyAll(ctx, repoPath, "revert", shas)
}

func applyAll(ctx context.Context, repoPath, command string, shas []string) error {
	args := append([]string{command, "--no-edit", "--end-of-options"}, shas...)
	dir, err := GitDir(ctx, repoPath)
	if err != nil {
		return err
	}
	head, err := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", "HEAD")
	if err != nil {
		return err
	}
	// Git refuses to start over an operation that isn't finished, which stays as it is.
	unfinished := conflictOperation(dir) != ConflictNone || dirExists(filepath.Join(dir, "sequencer"))
	_, err = runStoppable(ctx, gitexec.Command{Dir: repoPath, Args: args})
	if unfinished {
		return err
	}
	err = skipEmpty(ctx, repoPath, dir, err)
	if conflictOperation(dir) != ConflictNone {
		return err
	}
	ctx = context.WithoutCancel(ctx)
	after, headErr := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", "HEAD")
	if err == nil {
		if headErr == nil && after == head {
			return &gitexec.AppError{Message: "Nothing to apply: the branch already is as these commits would leave it."}
		}
		return headErr
	}
	quitErr := quitSequence(ctx, repoPath, dir, command)
	if after != head {
		// Unlike cherry-pick --abort, --keep never drops uncommitted changes.
		_, resetErr := gitexec.RunIn(ctx, repoPath, "reset", "--keep", head)
		quitErr = errors.Join(quitErr, resetErr)
	}
	if quitErr != nil {
		return errors.Join(err, quitErr)
	}
	return err
}

// quitSequence forgets the commits of a range still to be applied. Left there after
// a failure, they block the next range, and nothing says so.
func quitSequence(ctx context.Context, repoPath, dir, command string) error {
	if !dirExists(filepath.Join(dir, "sequencer")) {
		return nil
	}
	_, err := gitexec.RunIn(ctx, repoPath, command, "--quit")
	return err
}

// skipEmpty goes past commits that would change nothing, which Git stops at and
// won't continue from. err is what the command that stopped returned.
func skipEmpty(ctx context.Context, repoPath, dir string, err error) error {
	last := ""
	for err != nil {
		op := conflictOperation(dir)
		stoppedAt := readLine(filepath.Join(dir, "CHERRY_PICK_HEAD")) + readLine(filepath.Join(dir, "REVERT_HEAD"))
		if op != ConflictCherryPick && op != ConflictRevert || stoppedAt == last {
			return err
		}
		if _, changed := gitexec.RunIn(ctx, repoPath, "diff", "--cached", "--quiet"); changed != nil {
			return err
		}
		last = stoppedAt
		_, err = runStoppable(ctx, gitexec.Command{Dir: repoPath, Args: []string{string(op), "--skip"}, Env: []string{"GIT_EDITOR=true"}})
	}
	return nil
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
