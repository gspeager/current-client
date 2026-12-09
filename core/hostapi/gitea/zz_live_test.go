package gitea

import (
	"context"
	"encoding/json"
	"os"
	"testing"

	"github.com/gspeager/current-client/core/hostapi"
)

type liveToken string

func (t liveToken) Token(context.Context, string) (string, error) { return string(t), nil }

func show(t *testing.T, name string, v any, err error) {
	t.Helper()
	b, _ := json.Marshal(v)
	if err != nil {
		t.Errorf("%s: ERROR %v", name, err)
		return
	}
	t.Logf("%s: %s", name, b)
}

func TestZZLive(t *testing.T) {
	token := os.Getenv("LIVE_TOKEN")
	if token == "" {
		t.Skip()
	}
	ctx := context.Background()
	c := hostapi.New(hostapi.Options{Enabled: func(string) bool { return true }, Tokens: liveToken(token)})
	p := New(c, hostapi.Host{Name: "127.0.0.1:3000", API: "http://127.0.0.1:3000/api/v1"})
	const proj = "acme/shop"

	u, err := p.CurrentUser(ctx)
	show(t, "CurrentUser", u, err)
	open, tr, err := p.OpenChanges(ctx, proj)
	show(t, "OpenChanges", map[string]any{"changes": open, "truncated": tr}, err)
	closed, more, err := p.ClosedChanges(ctx, proj)
	show(t, "ClosedChanges", map[string]any{"changes": closed, "more": more}, err)
	ch, err := p.Change(ctx, proj, 4)
	show(t, "Change4", ch, err)
	f, err := p.ChangeFiles(ctx, proj, 4)
	show(t, "ChangeFiles4", f, err)
	cm, err := p.ChangeCommits(ctx, proj, 4)
	show(t, "ChangeCommits4", cm, err)
	th, err := p.Threads(ctx, proj, 4, "")
	show(t, "Threads4", th, err)
	rv, err := p.Reviews(ctx, proj, ch)
	show(t, "Reviews4", rv, err)
	ch5, _ := p.Change(ctx, proj, 5)
	rv5, err := p.Reviews(ctx, proj, ch5)
	show(t, "Reviews5", rv5, err)
	pl, ok, err := p.LatestPipeline(ctx, proj, ch.HeadSHA)
	show(t, "LatestPipeline4", map[string]any{"pipeline": pl, "ok": ok}, err)
	jobs, err := p.Jobs(ctx, proj, pl.ID)
	show(t, "Jobs4", jobs, err)
	rules, err := p.BranchRules(ctx, proj, []string{"main", "feat/cart"})
	show(t, "BranchRules", rules, err)
	is, err := p.Issue(ctx, proj, 1)
	show(t, "Issue1", is, err)
	det, err := p.IssueDetails(ctx, proj, "1")
	show(t, "IssueDetails1", det, err)
	com, err := p.IssueComments(ctx, proj, "1")
	show(t, "IssueComments1", com, err)
	as, err := p.AssignedIssues(ctx, proj, "maya")
	show(t, "AssignedIssues", as, err)
	pio, err := p.ProjectIssues(ctx, proj, true)
	show(t, "ProjectIssuesOpen", pio, err)
	pic, err := p.ProjectIssues(ctx, proj, false)
	show(t, "ProjectIssuesClosed", pic, err)
	mo, err := p.MergeOptions(ctx, proj)
	show(t, "MergeOptions", mo, err)

	if os.Getenv("LIVE_WRITE") == "" {
		return
	}
	ni, err := p.CreateIssue(ctx, proj, hostapi.NewIssue{Title: "Made from the app", Description: "Body.", Labels: []string{"bug"}})
	show(t, "CreateIssue", ni, err)
	_, err = p.CreateIssue(ctx, proj, hostapi.NewIssue{Title: "Bad label", Labels: []string{"nope"}})
	show(t, "CreateIssueBadLabel(want error)", nil, err)
	note, err := p.CommentOnIssue(ctx, proj, "3", "A comment from the app.")
	show(t, "CommentOnIssue3", note, err)
	cl, err := p.SetIssueState(ctx, proj, "3", false)
	show(t, "CloseIssue3", cl, err)
	ro, err := p.SetIssueState(ctx, proj, "3", true)
	show(t, "ReopenIssue3", ro, err)
	nc, err := p.CreateChange(ctx, proj, hostapi.NewChange{SourceBranch: "feat/live", TargetBranch: "main", Title: "Live branch", Description: "From the app.", Draft: true})
	show(t, "CreateChangeDraft", nc, err)
	err = p.Merge(ctx, proj, nc.Number, hostapi.MergeRequest{Method: mo.Methods[0], HeadSHA: "0000000000000000000000000000000000000000"})
	show(t, "MergeStaleHead(want refused)", nil, err)
	err = p.Merge(ctx, proj, nc.Number, hostapi.MergeRequest{Method: mo.Methods[0], HeadSHA: nc.HeadSHA, DeleteBranch: true})
	show(t, "MergeDraft", nil, err)
	after, err := p.Change(ctx, proj, nc.Number)
	show(t, "AfterMerge", after, err)
	rel, err := p.PublishRelease(ctx, proj, hostapi.NewRelease{Tag: "v1.0.0", Name: "1.0.0", Notes: "First."})
	show(t, "PublishRelease", rel, err)
	_, err = p.PublishRelease(ctx, proj, hostapi.NewRelease{Tag: "v9.9.9", Name: "missing"})
	show(t, "PublishReleaseMissingTag(want error)", nil, err)
}
