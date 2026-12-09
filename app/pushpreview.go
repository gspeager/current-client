package app

import (
	"context"
	"slices"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/graph"
	"github.com/gspeager/current-client/core/risk"
)

type PushPreviewInfo struct {
	Preview git.PushPreview `json:"preview"`
	// Secrets are in commits the push sends, even one a later commit removed.
	Secrets risk.AddedSecrets `json:"secrets"`
	// PushedSecrets are in commits a force-push takes off the remote: published already.
	PushedSecrets risk.AddedSecrets `json:"pushedSecrets"`
	// Show is false for an ordinary fast-forward push when Settings asks for
	// the preview only when something stands out.
	Show bool `json:"show"`
	// Graph lays out the preview's commits, then its dropped commits, then
	// its base, one node each. Lanes join only commits drawn.
	Graph []GraphNode `json:"graph"`
}

// PreviewPush reads what a push would send; kind is "push", "set-upstream",
// "force" or "tags". Nothing is contacted.
func (s *RemoteService) PreviewPush(ctx context.Context, repoPath, kind, remote, branch string) (PushPreviewInfo, error) {
	p, err := git.PreviewPush(ctx, repoPath, git.PushKind(kind), remote, branch, identityRules())
	if err != nil {
		return PushPreviewInfo{}, err
	}
	cfg := configOrDefault()
	none := risk.AddedSecrets{Found: []risk.CommitSecret{}}
	info := PushPreviewInfo{Preview: p, Secrets: none, PushedSecrets: none, Graph: pushGraph(p)}
	if !slices.Contains(cfg.RiskRulesOff, risk.RuleSecret) {
		if info.Secrets, info.PushedSecrets, err = risk.PushSecrets(ctx, repoPath, p.SendRange, p.DropRange); err != nil {
			return PushPreviewInfo{}, err
		}
	}
	secrets := info.Secrets.Count > 0 || info.PushedSecrets.Count > 0 || info.Secrets.CommitsNotRead || info.PushedSecrets.CommitsNotRead
	notable := p.Force || p.NewBranch || len(p.Tags) > 0 || len(p.PrePush) > 0 || len(p.Callouts) > 0 || secrets
	info.Show = notable || !cfg.PushPreviewNotableOnly
	return info, nil
}

func pushGraph(p git.PushPreview) []GraphNode {
	rows := slices.Clone(p.Commits)
	for _, d := range p.Dropped {
		rows = append(rows, d.Commit)
	}
	rows = append(rows, p.Base...)
	drawn := map[string]bool{}
	for _, c := range rows {
		drawn[c.SHA] = true
	}
	// A parent not drawn, past a capped list, would leave its lane hanging.
	commits := make([]graph.Commit, len(rows))
	for i, c := range rows {
		commits[i] = graph.Commit{SHA: c.SHA, ParentSHAs: slices.DeleteFunc(slices.Clone(c.Parents), func(sha string) bool { return !drawn[sha] })}
	}
	return mapSlice(graph.Layout(commits), func(n graph.Node) GraphNode { return GraphNode(n) })
}
