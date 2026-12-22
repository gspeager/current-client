package app

import (
	"context"
	"slices"
	"strings"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
)

// keepLocalAsk is something that publishes commits: a plain push, named
// branches, or tags to a remote, where an empty name is every tag.
type keepLocalAsk struct {
	Kind   string
	Remote string
	Names  []string
}

const (
	askPush     = "push"
	askBranches = "branches"
	askTags     = "tags"
)

// SetKeepLocal tells the windows itself: the file watcher doesn't follow Git's config.
func (s *BranchService) SetKeepLocal(repoPath, branch string, on bool) error {
	if err := git.SetKeepLocal(context.Background(), repoPath, branch, on); err != nil {
		return err
	}
	emit(filesChangedEvent, FilesChangedEvent{RepoPath: repoPath, RefChanged: true})
	return nil
}

// KeptLocalIn is the branches kept local that hold back what kind, remote and
// names describe, for the frontend to offer to allow. Every push asks again.
func (s *BranchService) KeptLocalIn(ctx context.Context, repoPath, kind, remote string, names []string) ([]string, error) {
	return keptLocalIn(ctx, repoPath, keepLocalAsk{Kind: kind, Remote: remote, Names: names})
}

func keptLocalIn(ctx context.Context, repoPath string, ask keepLocalAsk) ([]string, error) {
	switch ask.Kind {
	case askPush:
		return git.KeptLocalInPush(ctx, repoPath)
	case askTags:
		var held []string
		for _, tag := range ask.Names {
			in, err := git.KeptLocalInTags(ctx, repoPath, ask.Remote, tag)
			if err != nil {
				return nil, err
			}
			held = append(held, in...)
		}
		return held, nil
	default:
		kept, err := git.KeptLocal(ctx, repoPath)
		return slices.DeleteFunc(kept, func(name string) bool { return !slices.Contains(ask.Names, name) }), err
	}
}

func refuseKeptLocal(ctx context.Context, repoPath string, ask keepLocalAsk) error {
	held, err := keptLocalIn(ctx, repoPath, ask)
	if err != nil || len(held) == 0 {
		return err
	}
	verb := " is"
	if len(held) > 1 {
		verb = " are"
	}
	return &gitexec.AppError{Message: strings.Join(held, ", ") + verb + " kept local, so nothing was sent. Choose Allow pushing on the branch's menu first."}
}
