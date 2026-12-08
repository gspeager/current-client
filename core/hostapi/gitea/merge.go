package gitea

import (
	"context"
	"net/http"

	"github.com/gspeager/current-client/core/hostapi"
)

var _ hostapi.Merger = (*Provider)(nil)

type repository struct {
	AllowMerge        bool   `json:"allow_merge_commits"`
	AllowSquash       bool   `json:"allow_squash_merge"`
	AllowRebase       bool   `json:"allow_rebase"`
	DefaultStyle      string `json:"default_merge_style"`
	DeleteBranchAfter bool   `json:"default_delete_branch_after_merge"`
}

// MergeOptions lists the repository's default style first. Its other
// styles (a rebase with a merge commit, fast-forward only) have no place
// in the model and are left out.
func (p *Provider) MergeOptions(ctx context.Context, project string) (hostapi.MergeOptions, error) {
	var repo repository
	if err := p.get(ctx, repoRead, repoPath(project), nil, &repo); err != nil {
		return hostapi.MergeOptions{}, err
	}
	options := hostapi.MergeOptions{DeleteBranch: repo.DeleteBranchAfter}
	allowed := map[string]bool{hostapi.MergeMethodMerge: repo.AllowMerge, hostapi.MergeMethodSquash: repo.AllowSquash, hostapi.MergeMethodRebase: repo.AllowRebase}
	if allowed[repo.DefaultStyle] {
		options.Methods = append(options.Methods, repo.DefaultStyle)
	}
	for _, method := range []string{hostapi.MergeMethodMerge, hostapi.MergeMethodSquash, hostapi.MergeMethodRebase} {
		if allowed[method] && method != repo.DefaultStyle {
			options.Methods = append(options.Methods, method)
		}
	}
	return options, nil
}

// Merge names the head it was decided on, so a pull request that moved
// since the last refresh is refused (409) rather than merged blind. 409
// also covers conflicts and a rejected push; 423 an archived repository.
func (p *Provider) Merge(ctx context.Context, project string, number int, how hostapi.MergeRequest) error {
	body := map[string]any{"Do": how.Method, "delete_branch_after_merge": how.DeleteBranch}
	if how.HeadSHA != "" {
		body["head_commit_id"] = how.HeadSHA
	}
	err := p.post(ctx, repoWrite, pullPath(project, number, "merge"), body, nil)
	return hostapi.RefusedMerge(err, p.host.Name, mergeRefusals)
}

var mergeRefusals = map[int]string{
	http.StatusMethodNotAllowed: "it isn't mergeable: it's a draft or already merged, a required check, review or rule is in the way, or this account may not merge it",
	http.StatusConflict:         "it conflicts, its head moved since the last refresh, or the push to its target was rejected; refresh and look again",
	http.StatusLocked:           "the repository is archived",
}
