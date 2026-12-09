package gitlab

import (
	"context"
	"reflect"
	"testing"
)

func TestIssueByKeyAndCommentsCarryTheDetails(t *testing.T) {
	p, _ := newProvider(t, map[string]string{"GET " + api + "/issues/4": `{"iid": 4, "title": "Login fails", "state": "opened", "description": "Steps", "labels": ["bug"], "milestone": {"title": "0.5.0"}, "author": {"name": "Ada", "username": "ada"}, "web_url": "https://gitlab.example.com/g/r/-/issues/4"}`, "GET " + api + "/issues/4/notes?order_by=created_at&per_page=100&sort=asc": `[{"author": {"name": "Bot", "username": "bot"}, "body": "changed", "system": true}, {"author": {"name": "Grace", "username": "grace"}, "body": "Same here", "created_at": "2026-10-20T10:00:00Z"}]`})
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
