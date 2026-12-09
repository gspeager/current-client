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
	// its base, one node each. A base commit joins only another base commit.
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
	var commits []graph.Commit
	for _, c := range p.Commits {
		commits = append(commits, graph.Commit{SHA: c.SHA, ParentSHAs: c.Parents})
	}
	for _, d := range p.Dropped {
		commits = append(commits, graph.Commit{SHA: d.Commit.SHA, ParentSHAs: d.Commit.Parents})
	}
	base := map[string]bool{}
	for _, c := range p.Base {
		base[c.SHA] = true
	}
	for _, c := range p.Base {
		commits = append(commits, graph.Commit{SHA: c.SHA, ParentSHAs: slices.DeleteFunc(slices.Clone(c.Parents), func(sha string) bool { return !base[sha] })})
	}
	return mapSlice(graph.Layout(commits), func(n graph.Node) GraphNode { return GraphNode(n) })
}
