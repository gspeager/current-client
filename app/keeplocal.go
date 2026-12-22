package app

import (
	"context"
	"strings"
	"sync"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
)

// keepLocalAsk is something that publishes commits: a plain push, named
// branches, a stack by its root, or tags, where an empty name is every tag.
type keepLocalAsk struct {
	Kind   string
	Remote string
	Names  []string
}

const (
	askPush     = "push"
	askBranches = "branches"
	askStack    = "stack"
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

// deletedKept is the branches deleted with their mark, by name and tip, so
// restoring one restores it. Git deletes the mark with the branch.
var deletedKept sync.Map

func deletedKeptKey(repoPath, name, tip string) string {
	return strings.Join([]string{tasksKey(repoPath), name, tip}, "\x00")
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
	case askStack:
		var held []string
		for _, root := range ask.Names {
			_, sent, err := stackPush(ctx, repoPath, root, ask.Remote)
			if err != nil {
				return nil, err
			}
			in, err := git.KeptLocalNamed(ctx, repoPath, sent)
			if err != nil {
				return nil, err
			}
			held = append(held, in...)
		}
		return held, nil
	default:
		return git.KeptLocalNamed(ctx, repoPath, ask.Names)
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
