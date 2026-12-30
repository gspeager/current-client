package git

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"

	"github.com/gspeager/current-client/core/gitexec"
)

func CherryPick(ctx context.Context, repoPath, sha string) error {
	return applyCommit(ctx, repoPath, "cherry-pick", sha)
}

func Revert(ctx context.Context, repoPath, sha string) error {
	return applyCommit(ctx, repoPath, "revert", sha)
}

// CherryPickAll applies several commits in the order given, as one operation: on
// a conflict, continuing applies the rest. One that would change nothing is left
// out, and one that can't be applied stops there. None may be a merge.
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
	// Git refuses to start over one that isn't finished, which stays as it is.
	unfinished := pickedCommit(dir) != "" || dirExists(filepath.Join(dir, "sequencer"))
	// Empty on a branch with no commits yet.
	head, _ := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", "--verify", "--quiet", "HEAD")
	_, err = runStoppable(ctx, gitexec.Command{Dir: repoPath, Args: args})
	if unfinished {
		return err
	}
	if err = finishRange(ctx, repoPath, dir, command, head, err); err != nil || pickedCommit(dir) != "" {
		return err
	}
	if after, _ := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", "--verify", "--quiet", "HEAD"); after == head {
		return &gitexec.AppError{Message: "Nothing to apply: the branch already is as these commits would leave it."}
	}
	return nil
}

// pickedCommit is the commit a cherry-pick or revert stopped at, or "".
func pickedCommit(dir string) string {
	return readLine(filepath.Join(dir, "CHERRY_PICK_HEAD")) + readLine(filepath.Join(dir, "REVERT_HEAD"))
}

// finishRange takes a range that stopped with err past commits that would change
// nothing, which Git won't continue from. When one can't be applied, Git is left with
// the rest still waiting, which blocks the next range and isn't an operation to
// continue or abort, so they're dropped and the error counts what was applied since head.
func finishRange(ctx context.Context, repoPath, dir, command, head string, err error) error {
	for last := ""; err != nil; {
		stoppedAt := pickedCommit(dir)
		if stoppedAt == "" || stoppedAt == last {
			break
		}
		if _, changed := gitexec.RunIn(ctx, repoPath, "diff", "--cached", "--quiet"); changed != nil {
			break
		}
		last = stoppedAt
		_, err = runStoppable(ctx, gitexec.Command{Dir: repoPath, Args: []string{command, "--skip"}, Env: []string{"GIT_EDITOR=true"}})
	}
	waiting := filepath.Join(dir, "sequencer")
	if err == nil || pickedCommit(dir) != "" || !dirExists(waiting) {
		return err
	}
	// Not --quit, which also forgets a merge or rebase the range was started in.
	if removeErr := os.RemoveAll(waiting); removeErr != nil {
		return errors.Join(err, removeErr)
	}
	ctx = context.WithoutCancel(ctx)
	revs := []string{"HEAD"}
	if head != "" {
		revs = append(revs, "^"+head)
	}
	applied, countErr := CountCommits(ctx, repoPath, revs...)
	var failure *gitexec.AppError
	if countErr != nil || applied == 0 || !errors.As(err, &failure) {
		return err
	}
	stopped := *failure
	noun := "commits were"
	if applied == 1 {
		noun = "commit was"
	}
	stopped.Message += fmt.Sprintf(" %d %s applied first; the rest weren't.", applied, noun)
	return &stopped
}

// hasUnstagedResolution says whether sha's changes may be in the working tree without
// being staged, for a cherry-pick or revert of it with nothing staged.
func hasUnstagedResolution(ctx context.Context, repoPath, sha string) (bool, error) {
	touched, err := gitexec.RunIn(ctx, repoPath, "diff-tree", "--root", "-r", "-m", "-z", "--name-only", "--no-commit-id", sha)
	if err != nil {
		return false, err
	}
	tracked, err := gitexec.RunIn(ctx, repoPath, "ls-files", "-z", "--full-name", ":/")
	if err != nil {
		return false, err
	}
	statuses, err := GetStatus(ctx, repoPath)
	if err != nil {
		return false, err
	}
	paths, known := nulFields(touched.Stdout), map[string]bool{}
	for _, path := range nulFields(tracked.Stdout) {
		known[path] = true
	}
	for _, path := range paths {
		// Deleted, renamed or not added here, so its resolution can be in any file.
		if !known[path] {
			return len(statuses) > 0, nil
		}
	}
	return slices.ContainsFunc(statuses, func(s Status) bool { return slices.Contains(paths, s.Path) }), nil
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
