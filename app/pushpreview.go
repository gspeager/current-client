package app

import (
	"context"
	"slices"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/risk"
)

type PushPreviewInfo struct {
	Preview git.PushPreview `json:"preview"`
	// Secrets are in commits the push sends, even one a later commit removed.
	Secrets []risk.CommitSecret `json:"secrets"`
	// PushedSecrets are in commits a force-push takes off the remote: already published.
	PushedSecrets []risk.CommitSecret `json:"pushedSecrets"`
	// SecretsNotRead is a push of more commits than secrets are looked for in.
	SecretsNotRead bool `json:"secretsNotRead"`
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
	cfg := configOrDefault()
	info := PushPreviewInfo{Preview: p, Secrets: []risk.CommitSecret{}, PushedSecrets: []risk.CommitSecret{}}
	if !slices.Contains(cfg.RiskRulesOff, risk.RuleSecret) {
		if info.Secrets, info.SecretsNotRead, err = risk.SecretsAdded(ctx, repoPath, p.SendRange...); err != nil {
			return PushPreviewInfo{}, err
		}
		if len(p.DropRange) > 0 {
			var tooMany bool
			if info.PushedSecrets, tooMany, err = risk.SecretsAdded(ctx, repoPath, p.DropRange...); err != nil {
				return PushPreviewInfo{}, err
			}
			info.SecretsNotRead = info.SecretsNotRead || tooMany
		}
	}
	notable := p.Force || p.NewBranch || len(p.Tags) > 0 || len(p.PrePush) > 0 || len(p.Callouts) > 0 ||
		len(info.Secrets) > 0 || len(info.PushedSecrets) > 0
	info.Show = notable || !cfg.PushPreviewNotableOnly
	return info, nil
}
