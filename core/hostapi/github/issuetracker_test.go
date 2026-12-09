package github

import (
	"context"
	"reflect"
	"testing"
)

func TestIssueByKeyAndCommentsCarryTheDetails(t *testing.T) {
	p, _ := newProvider(t, map[string]string{"GET " + v3 + "/issues/4": `{"number": 4, "title": "Login fails", "state": "open", "body": "Steps", "labels": [{"name": "bug"}], "milestone": {"title": "0.5.0"}, "user": {"login": "ada"}, "html_url": "https://github.example.com/cli/cli/issues/4"}`, "GET " + v3 + "/issues/4/comments?per_page=100": `[{"user": {"login": "grace"}, "body": "Same here", "created_at": "2026-10-20T10:00:00Z"}]`})
	issue, err := p.IssueDetails(context.Background(), project, "4")
	if err != nil || issue.Key != "4" || issue.Title != "Login fails" || issue.State != "open" || issue.Description != "Steps" ||
		!reflect.DeepEqual(issue.Labels, []string{"bug"}) || issue.Milestone != "0.5.0" || issue.Author.Username != "ada" {
		t.Fatalf("IssueDetails = %+v, %v", issue, err)
	}
	notes, err := p.IssueComments(context.Background(), project, "4")
	if err != nil || len(notes) != 1 || notes[0].Author.Username != "grace" || notes[0].Body != "Same here" {
		t.Fatalf("IssueComments = %+v, %v", notes, err)
	}
	if p.KeyInBranch("12-fix-login") != "12" || p.KeyInBranch("fix-login") != "" || p.Reference("12") != "#12" {
		t.Fatal("branch keys and references")
	}
}
