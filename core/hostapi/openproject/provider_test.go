package openproject

import (
	"context"
	"errors"
	"net/url"
	"strconv"
	"testing"

	"github.com/gspeager/current-client/core/hostapi"
	"github.com/gspeager/current-client/core/hostapi/hostapitest"
	"github.com/gspeager/current-client/core/hostlink"
)

func newProvider(t *testing.T, keys []string, routes map[string]string) (*Provider, *hostapitest.Site) {
	t.Helper()
	hostapitest.IsolateGitConfig(t)
	s := hostapitest.NewSite(t, routes)
	tracker := hostlink.Tracker{Site: s.URL + "/op/", Kind: hostlink.OpenProject, Keys: keys}
	client := hostapi.New(hostapi.Options{Enabled: hostapitest.AllowAll})
	return New(client, tracker), s
}

const workPackageJSON = `{"id": 12, "subject": "Login fails", "description": {"format": "markdown", "raw": "Steps:\n* open *login*"},
	"createdAt": "2026-10-20T10:00:00.000Z", "updatedAt": "2026-10-21T09:30:00.000Z",
	"_links": {"status": {"href": "/op/api/v3/statuses/12", "title": "Closed"}, "version": {"href": "/op/api/v3/versions/3", "title": "0.5.0"}},
	"_embedded": {"status": {"name": "Closed", "isClosed": true}, "author": {"name": "Ada Lovelace", "login": "ada"}}}`

const activitiesJSON = `{"_embedded": {"elements": [
	{"comment": {"raw": "Same here"}, "createdAt": "2026-10-21T10:00:00.000Z", "_links": {"user": {"href": "/op/api/v3/users/7"}}},
	{"comment": {"raw": ""}, "createdAt": "2026-10-21T11:00:00.000Z", "_links": {"user": {"href": "/op/api/v3/users/7"}}},
	{"comment": {"raw": "From a deleted account"}, "createdAt": "2026-10-21T12:00:00.000Z", "_links": {"user": {"href": "/op/api/v3/users/9"}}},
	{"comment": {"raw": "Fixed in OP#12"}, "createdAt": "2026-10-22T10:00:00.000Z", "_links": {"user": {"href": "/op/api/v3/users/7"}}}]}}`

func TestWorkPackageDetailsAndComments(t *testing.T) {
	p, s := newProvider(t, nil, map[string]string{
		"/op/api/v3/work_packages/12":            workPackageJSON,
		"/op/api/v3/work_packages/12/activities": activitiesJSON,
		"/op/api/v3/users/7":                     `{"name": "Grace Hopper", "login": "grace"}`,
	})
	ctx := context.Background()
	details, err := p.IssueDetails(ctx, "", "OP#12")
	if err != nil {
		t.Fatal(err)
	}
	if details.Key != "OP#12" || details.Title != "Login fails" || details.State != "closed" || details.Status != "Closed" ||
		details.Milestone != "0.5.0" || details.Author != (hostapi.User{Name: "Ada Lovelace", Username: "ada"}) ||
		details.Description != "Steps:\n* open *login*" || details.WebURL != s.URL+"/op/work_packages/12" || details.UpdatedAt.Hour() != 9 {
		t.Fatalf("IssueDetails = %+v", details)
	}

	notes, err := p.IssueComments(ctx, "", "OP#12")
	if err != nil {
		t.Fatal(err)
	}
	grace := hostapi.User{Name: "Grace Hopper", Username: "grace"}
	if len(notes) != 3 || notes[0].Author != grace || notes[0].Body != "Same here" ||
		notes[1].Author != (hostapi.User{}) || notes[2].Author != grace || notes[2].Body != "Fixed in OP#12" {
		t.Fatalf("IssueComments = %+v", notes)
	}
	userRequests := 0
	for _, r := range s.Requests() {
		if r.URL.Path == "/op/api/v3/users/7" {
			userRequests++
		}
	}
	if userRequests != 1 {
		t.Errorf("an author was asked for %d times", userRequests)
	}

	sent := len(s.Requests())
	for _, key := range []string{"12", "#12", "OP#12/../../users/me", "PROJ-12"} {
		var hostErr *hostapi.HostError
		if _, err := p.IssueDetails(ctx, "", key); !errors.As(err, &hostErr) || hostErr.Status != 404 {
			t.Errorf("%q, which isn't a reference = %v", key, err)
		}
	}
	if len(s.Requests()) != sent {
		t.Error("a key that isn't a reference was sent")
	}
}

func TestListsAskEachProjectAndMerge(t *testing.T) {
	query := func(filters string) string {
		return "?" + url.Values{"filters": {filters}, "sortBy": {`[["updatedAt","desc"]]`}, "pageSize": {"50"}}.Encode()
	}
	assigned := query(`[{"status":{"operator":"o","values":[]}},{"assignee":{"operator":"=","values":["me"]}}]`)
	closed := query(`[{"status":{"operator":"c","values":[]}}]`)
	element := func(id int, updated string) string {
		return `{"id": ` + strconv.Itoa(id) + `, "subject": "One", "updatedAt": "` + updated + `", "_links": {"status": {"title": "In progress"}}}`
	}
	page := func(id int, updated string) string {
		return `{"_embedded": {"elements": [` + element(id, updated) + `]}}`
	}
	p, _ := newProvider(t, []string{"web", "API"}, map[string]string{
		// API is a subproject of web, so web's list has API's work package 4 too.
		"/op/api/v3/projects/web/work_packages" + assigned: `{"_embedded": {"elements": [` + element(4, "2026-10-02T00:00:00Z") + `, ` + element(3, "2026-10-01T00:00:00Z") + `]}}`,
		"/op/api/v3/projects/API/work_packages" + assigned: page(4, "2026-10-02T00:00:00Z"),
		"/op/api/v3/projects/web/work_packages" + closed:   page(5, "2026-10-01T00:00:00Z"),
		"/op/api/v3/projects/API/work_packages" + closed:   `{"_embedded": {"elements": []}}`,
	})
	ctx := context.Background()
	issues, err := p.AssignedIssues(ctx, "", "")
	if err != nil || len(issues) != 2 || issues[0].Key != "OP#4" || issues[1].Key != "OP#3" || issues[0].State != "open" || issues[0].Status != "In progress" {
		t.Fatalf("AssignedIssues = %+v, %v", issues, err)
	}
	issues, err = p.ProjectIssues(ctx, "", false)
	if err != nil || len(issues) != 1 || issues[0].Key != "OP#5" || issues[0].State != "closed" {
		t.Fatalf("ProjectIssues = %+v, %v", issues, err)
	}

	p, s := newProvider(t, nil, map[string]string{"/op/api/v3/work_packages" + assigned: page(6, "2026-10-01T00:00:00Z")})
	if issues, err := p.AssignedIssues(ctx, "", ""); err != nil || len(issues) != 1 || issues[0].Key != "OP#6" {
		t.Fatalf("assigned without projects = %+v, %v", issues, err)
	}
	sent := len(s.Requests())
	if issues, err := p.ProjectIssues(ctx, "", true); err != nil || issues != nil || len(s.Requests()) != sent {
		t.Fatalf("no projects: nothing asked, got %+v, %v", issues, err)
	}
}
