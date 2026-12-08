package app

import (
	"context"

	"github.com/gspeager/current-client/core/git"
)

type PushPreviewInfo struct {
	Preview git.PushPreview `json:"preview"`
	// Show is false for an ordinary fast-forward push when Settings asks for
	// the preview only when something stands out.
	Show bool `json:"show"`
}

// PreviewPush reads what a push would send; kind is "push", "set-upstream",
// "force" or "tags". Nothing is contacted.
func (s *RemoteService) PreviewPush(ctx context.Context, repoPath, kind, remote, branch string) (PushPreviewInfo, error) {
	p, err := git.PreviewPush(ctx, repoPath, git.PushKind(kind), remote, branch)
	if err != nil {
		return PushPreviewInfo{}, err
	}
	notable := p.Force || p.NewBranch || len(p.Tags) > 0 || len(p.PrePush) > 0 || len(p.Callouts) > 0
	return PushPreviewInfo{Preview: p, Show: notable || !configOrDefault().PushPreviewNotableOnly}, nil
}
