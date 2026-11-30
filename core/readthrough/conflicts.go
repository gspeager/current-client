package readthrough

import (
	"context"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/snapshot"
)

// A fixed identity and date make the same work the same commit.
var workIdentity = append(gitexec.Identity("read-through@localhost"),
	"GIT_AUTHOR_DATE=1700000000 +0000", "GIT_COMMITTER_DATE=1700000000 +0000")

// Conflicts lists the files that would conflict if the range's work, uncommitted
// included where the range has it, were merged into target. It returns
// git.ErrMergeTreeUnsupported on Git before 2.38.
func Conflicts(ctx context.Context, repoPath string, r Range, target string) ([]string, error) {
	env, discard := git.ScratchObjects(ctx, repoPath)
	defer discard()
	work := r.Head
	if r.Uncommitted {
		tree, _, err := snapshot.WorkingTree(ctx, repoPath, env)
		if err != nil {
			return nil, err
		}
		commitEnv := append(append([]string{}, env...), workIdentity...)
		if work, err = gitexec.OutputIn(ctx, repoPath, commitEnv, "commit-tree", tree, "-p", r.Head, "-m", "work"); err != nil {
			return nil, err
		}
	}
	merge, err := git.MergeInMemory(ctx, repoPath, env, target, work)
	return merge.Files, err
}
