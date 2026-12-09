package gitea

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/gspeager/current-client/core/hostapi"
	"github.com/gspeager/current-client/core/hostapi/hostapitest"
)

const (
	project = "ada/shop"
	api     = "/api/v1/repos/ada/shop"
)

type request struct{ Method, Path, Body string }

// server answers "METHOD /path?query" with a JSON body, or a status such as
// "409" alone; totals give a route an X-Total-Count.
type server struct {
	mu       sync.Mutex
	requests []request
	routes   map[string]string
	totals   map[string]string
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	s.mu.Lock()
	s.requests = append(s.requests, request{r.Method, r.URL.EscapedPath(), string(body)})
	s.mu.Unlock()
	key := r.Method + " " + r.URL.EscapedPath()
	if r.URL.RawQuery != "" {
		key += "?" + r.URL.RawQuery
	}
	route, ok := s.routes[key]
	if status, err := strconv.Atoi(route); err == nil {
		http.Error(w, `{"message":"refused"}`, status)
		return
	}
	if !ok {
		http.Error(w, `{"message":"Not Found"}`, http.StatusNotFound)
		return
	}
	if total, ok := s.totals[key]; ok {
		w.Header().Set("X-Total-Count", total)
	}
	w.Write([]byte(route))
}

func (s *server) last() request {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.requests[len(s.requests)-1]
}

func newProvider(t *testing.T, routes map[string]string) (*Provider, *server) {
	t.Helper()
	hostapitest.IsolateGitConfig(t)
	s := &server{routes: routes}
	ts := httptest.NewServer(s)
	t.Cleanup(ts.Close)
	client := hostapi.New(hostapi.Options{Enabled: hostapitest.AllowAll, PageCap: 3})
	return New(client, hostapi.Host{Name: "gitea.example.com", API: ts.URL + "/api/v1"}), s
}

const pulls = `[
	{"number": 7, "title": "WIP: Coupons", "state": "open", "draft": true, "mergeable": false, "user": {"login": "ada", "full_name": "Ada L"},
	 "head": {"label": "coupons", "ref": "coupons", "sha": "abc", "repo": {"full_name": "bob/shop"}}, "base": {"ref": "main", "repo": {"full_name": "ada/shop"}},
	 "labels": [{"id": 1, "name": "feature"}], "requested_reviewers": [{"login": "cy"}], "html_url": "https://gitea.example.com/ada/shop/pulls/7"},
	{"number": 6, "title": "Wiping the cache", "state": "open", "mergeable": false, "user": {"login": "bob"},
	 "head": {"ref": "cache", "repo": {"full_name": "ada/shop"}}, "base": {"ref": "main", "repo": {"full_name": "ada/shop"}}}
]`

func TestOpenChangesReadDraftsForksAndConflicts(t *testing.T) {
	p, _ := newProvider(t, map[string]string{"GET " + api + "/pulls?limit=50&state=open": pulls})
	changes, truncated, err := p.OpenChanges(context.Background(), project)
	if err != nil || truncated || len(changes) != 2 {
		t.Fatalf("OpenChanges = %+v, %v, %v", changes, truncated, err)
	}
	fork, own := changes[0], changes[1]
	// A draft is never mergeable, so it says nothing about conflicts; the
	// requested reviewers include those who already reviewed, so they're left
	// to Reviews.
	if !fork.Draft || fork.SourceProject != "bob/shop" || fork.HasConflicts || fork.ConflictsKnown ||
		fork.Author != (hostapi.User{Name: "Ada L", Username: "ada"}) || fork.Labels[0] != "feature" || len(fork.Reviews) != 0 {
		t.Fatalf("fork = %+v", fork)
	}
	if own.Draft || own.SourceProject != "" || !own.HasConflicts || !own.ConflictsKnown {
		t.Fatalf("own = %+v", own)
	}
}

func TestChangeKeepsTheMergeCommitOnlyOnceMerged(t *testing.T) {
	p, _ := newProvider(t, map[string]string{
		"GET " + api + "/pulls/3": `{"number": 3, "state": "closed", "merged": true, "merge_commit_sha": "m3", "head": {"label": "coupons", "ref": "refs/pull/3/head"}}`,
		"GET " + api + "/pulls/4": `{"number": 4, "state": "open", "merge_commit_sha": "test", "mergeable": true}`,
	})
	merged, err := p.Change(context.Background(), project, 3)
	if err != nil || merged.State != hostapi.ChangeMerged || merged.MergeCommitSHA != "m3" || merged.ConflictsKnown || merged.SourceBranch != "coupons" {
		t.Fatalf("merged = %+v, %v", merged, err)
	}
	open, _ := p.Change(context.Background(), project, 4)
	if open.MergeCommitSHA != "" || open.HasConflicts {
		t.Fatalf("open = %+v", open)
	}
}

const reviews = `[
	{"id": 0, "user": {"login": "cy"}, "state": "REQUEST_REVIEW"},
	{"id": 1, "user": {"login": "cy"}, "state": "APPROVED", "comments_count": 1},
	{"id": 2, "user": {"login": "cy"}, "state": "COMMENT", "comments_count": 1},
	{"id": 3, "user": {"login": "dee"}, "state": "REQUEST_CHANGES", "dismissed": true},
	{"id": 4, "user": {"login": "eve"}, "state": "PENDING", "comments_count": 1},
	{"id": 5, "user": {"login": "fay"}, "state": "REQUEST_REVIEW"}
]`

func TestReviewsKeepEachVerdictAndWhoIsAsked(t *testing.T) {
	p, _ := newProvider(t, map[string]string{"GET " + api + "/pulls/7/reviews?limit=50&page=1": reviews})
	got, err := p.Reviews(context.Background(), project, hostapi.Change{Number: 7})
	want := []hostapi.Review{
		{Reviewer: hostapi.User{Name: "cy", Username: "cy"}, State: hostapi.ReviewApproved},
		{Reviewer: hostapi.User{Name: "dee", Username: "dee"}, State: hostapi.ReviewCommented},
		{Reviewer: hostapi.User{Name: "fay", Username: "fay"}, State: hostapi.ReviewRequested},
	}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("Reviews = %+v, %v", got, err)
	}
}

func TestThreadsGroupCommentsByWhereTheyWereLeft(t *testing.T) {
	p, s := newProvider(t, map[string]string{
		"GET " + api + "/pulls/7/reviews?limit=50&page=1": reviews,
		"GET " + api + "/pulls/7/reviews/1/comments":      `[{"id": 10, "path": "app.go", "position": 4, "body": "Why?", "user": {"login": "cy"}, "resolver": {"login": "cy"}}]`,
		"GET " + api + "/pulls/7/reviews/2/comments": `[{"id": 11, "path": "app.go", "position": 4, "body": "Fixed", "user": {"login": "ada"}},
			{"id": 12, "path": "old.go", "original_position": 9, "body": "Gone", "user": {"login": "cy"}}]`,
	})
	threads, err := p.Threads(context.Background(), project, 7, "")
	if err != nil || len(threads) != 2 {
		t.Fatalf("Threads = %+v, %v", threads, err)
	}
	if threads[0].ID != "10" || threads[0].Line != 4 || len(threads[0].Notes) != 2 || !threads[0].Resolved {
		t.Errorf("first = %+v", threads[0])
	}
	if threads[1].OldLine != 9 || threads[1].Line != 0 || threads[1].Resolved {
		t.Errorf("second = %+v", threads[1])
	}
	for _, r := range s.requests {
		if strings.HasSuffix(r.Path, "/reviews/3/comments") || strings.HasSuffix(r.Path, "/reviews/4/comments") {
			t.Errorf("asked for %s: a review without comments, or one not yet submitted", r.Path)
		}
	}
}

func TestPipelineIsTheCommitsStatuses(t *testing.T) {
	sha := "0123456789abcdef0123456789abcdef01234567"
	statuses := `{"statuses": [{"id": 5, "context": "build", "status": "success", "target_url": "https://ci/5"}, {"id": 6, "context": "lint", "status": "failure"}]}`
	p, _ := newProvider(t, map[string]string{
		"GET " + api + "/commits/" + sha + "/status?limit=50":      statuses,
		"GET " + api + "/commits/" + sha[:13] + "/status?limit=50": statuses,
		"GET " + api + "/commits/feedfacefeedface/status?limit=50": `{"statuses": []}`,
	})
	pipeline, ok, err := p.LatestPipeline(context.Background(), project, sha)
	if err != nil || !ok || pipeline.Status != hostapi.CIFailed || !strings.HasSuffix(pipeline.WebURL, "/ada/shop/commit/"+sha) {
		t.Fatalf("LatestPipeline = %+v, %v, %v", pipeline, ok, err)
	}
	jobs, err := p.Jobs(context.Background(), project, pipeline.ID)
	if err != nil || len(jobs) != 2 || jobs[0] != (hostapi.Job{ID: 5, Name: "build", Stage: "status", Status: hostapi.CISuccess, WebURL: "https://ci/5"}) {
		t.Fatalf("Jobs = %+v, %v", jobs, err)
	}
	if _, ok, err := p.LatestPipeline(context.Background(), project, "feedfacefeedface"); ok || err != nil {
		t.Fatalf("a commit without statuses has a pipeline: %v, %v", ok, err)
	}
	if _, _, err := p.JobLog(context.Background(), project, 5, 0); !errors.Is(err, ErrNoJobLog) {
		t.Fatalf("JobLog = %v", err)
	}
}

func TestIssuesLeaveOutPullRequests(t *testing.T) {
	list := `[{"number": 2, "title": "Coupons", "state": "open"}, {"number": 7, "title": "A pull", "state": "open", "pull_request": {}}]`
	p, _ := newProvider(t, map[string]string{
		"GET " + api + "/issues?assigned_by=ada&limit=50&sort=recentupdate&state=open&type=issues": list,
		"GET " + api + "/issues?limit=50&sort=recentupdate&state=closed&type=issues":               `[]`,
	})
	issues, err := p.AssignedIssues(context.Background(), project, "ada")
	if err != nil || len(issues) != 1 || issues[0].Key != "2" {
		t.Fatalf("AssignedIssues = %+v, %v", issues, err)
	}
	if closed, err := p.ProjectIssues(context.Background(), project, false); err != nil || len(closed) != 0 {
		t.Fatalf("ProjectIssues = %+v, %v", closed, err)
	}
}

func TestCreateIssueNamesLabelsById(t *testing.T) {
	p, s := newProvider(t, map[string]string{
		"GET " + api + "/labels?limit=50&page=1":      `[{"id": 3, "name": "Bug"}]`,
		"GET /api/v1/orgs/ada/labels?limit=50&page=1": `[{"id": 4, "name": "ui"}]`,
		"POST " + api + "/issues":                     `{"number": 9, "title": "Broken", "state": "open"}`,
	})
	created, err := p.CreateIssue(context.Background(), project, hostapi.NewIssue{Title: "Broken", Labels: []string{"bug", "ui"}})
	if err != nil || created.Number != 9 {
		t.Fatalf("CreateIssue = %+v, %v", created, err)
	}
	var sent struct{ Labels []int64 }
	json.Unmarshal([]byte(s.last().Body), &sent)
	if !reflect.DeepEqual(sent.Labels, []int64{3, 4}) {
		t.Fatalf("sent %s", s.last().Body)
	}
	if _, err := p.CreateIssue(context.Background(), project, hostapi.NewIssue{Title: "x", Labels: []string{"nope"}}); err == nil || !strings.Contains(err.Error(), `no label "nope"`) {
		t.Fatalf("an unknown label = %v", err)
	}
}

func TestCreateIssueReadsTheOrganizationsLabelsOnlyForOneTheRepositoryLacks(t *testing.T) {
	p, s := newProvider(t, map[string]string{
		"GET " + api + "/labels?limit=50&page=1":      `[{"id": 3, "name": "bug"}]`,
		"GET /api/v1/orgs/ada/labels?limit=50&page=1": "403",
		"POST " + api + "/issues":                     `{"number": 9, "title": "Broken", "state": "open"}`,
	})
	if _, err := p.CreateIssue(context.Background(), project, hostapi.NewIssue{Title: "Broken", Labels: []string{"bug"}}); err != nil {
		t.Fatalf("a repository's label = %v", err)
	}
	for _, r := range s.requests {
		if strings.Contains(r.Path, "/orgs/") {
			t.Fatalf("read the organization's labels: %+v", s.requests)
		}
	}
	_, err := p.CreateIssue(context.Background(), project, hostapi.NewIssue{Title: "x", Labels: []string{"ui"}})
	want := `gitea.example.com has no label "ui" in ada/shop. If ada is an organization, its labels need a token with read:organization: update it in Settings → Integrations.`
	if err == nil || err.Error() != want {
		t.Fatalf("an organization's label without the scope = %v", err)
	}
	if last := s.last(); last.Method != http.MethodGet {
		t.Fatalf("sent %+v after the refusal", last)
	}
}

func TestCreateIssueTakesTheRepositorysLabelOverTheOrganizationsOfTheSameName(t *testing.T) {
	p, s := newProvider(t, map[string]string{
		"GET " + api + "/labels?limit=50&page=1":      `[{"id": 3, "name": "Kind/Bug"}]`,
		"GET /api/v1/orgs/ada/labels?limit=50&page=1": `[{"id": 40, "name": "Kind/Bug"}, {"id": 41, "name": "ui"}]`,
		"POST " + api + "/issues":                     `{"number": 9, "title": "Broken", "state": "open"}`,
	})
	for _, labels := range [][]string{{"kind/bug"}, {"kind/bug", "ui"}} {
		if _, err := p.CreateIssue(context.Background(), project, hostapi.NewIssue{Title: "Broken", Labels: labels}); err != nil {
			t.Fatal(err)
		}
		var sent struct{ Labels []int64 }
		json.Unmarshal([]byte(s.last().Body), &sent)
		if sent.Labels[0] != 3 {
			t.Fatalf("%v sent %s", labels, s.last().Body)
		}
	}
}

func TestCreateIssueOnAUsersRepositoryOrAFailingServer(t *testing.T) {
	p, _ := newProvider(t, map[string]string{
		"GET " + api + "/labels?limit=50&page=1": `[{"id": 3, "name": "bug"}]`,
	})
	_, err := p.CreateIssue(context.Background(), project, hostapi.NewIssue{Title: "x", Labels: []string{"ui"}})
	if err == nil || err.Error() != `gitea.example.com has no label "ui" in ada/shop.` {
		t.Fatalf("a user's repository (404) = %v", err)
	}
	p, _ = newProvider(t, map[string]string{
		"GET " + api + "/labels?limit=50&page=1":      `[]`,
		"GET /api/v1/orgs/ada/labels?limit=50&page=1": "500",
	})
	if _, err := p.CreateIssue(context.Background(), project, hostapi.NewIssue{Title: "x", Labels: []string{"ui"}}); hostapi.StatusOf(err) != http.StatusInternalServerError {
		t.Fatalf("a failing server = %v", err)
	}
}

func TestMergeOffersTheDefaultFirstAndNamesTheHead(t *testing.T) {
	p, s := newProvider(t, map[string]string{
		"GET " + api:                     `{"allow_merge_commits": true, "allow_squash_merge": true, "allow_rebase": false, "default_merge_style": "squash", "default_delete_branch_after_merge": true}`,
		"POST " + api + "/pulls/7/merge": `{}`,
		"POST " + api + "/pulls/8/merge": "409",
	})
	options, err := p.MergeOptions(context.Background(), project)
	if err != nil || !reflect.DeepEqual(options.Methods, []string{"squash", "merge"}) || !options.DeleteBranch || options.DeleteBranchFixed {
		t.Fatalf("MergeOptions = %+v, %v", options, err)
	}
	if err := p.Merge(context.Background(), project, 7, hostapi.MergeRequest{Method: "squash", DeleteBranch: true, HeadSHA: "abc"}); err != nil {
		t.Fatal(err)
	}
	if body := s.last().Body; !strings.Contains(body, `"Do":"squash"`) || !strings.Contains(body, `"head_commit_id":"abc"`) || !strings.Contains(body, `"delete_branch_after_merge":true`) {
		t.Fatalf("sent %s", body)
	}
	var refused *hostapi.MergeRefusedError
	if err := p.Merge(context.Background(), project, 8, hostapi.MergeRequest{Method: "merge"}); !errors.As(err, &refused) || refused.Status != http.StatusConflict {
		t.Fatalf("a moved head = %v", err)
	}
}

func TestPublishReleaseNeedsTheTagOnTheHost(t *testing.T) {
	p, _ := newProvider(t, map[string]string{
		"GET " + api + "/tags/release/1.0": `{"name": "release/1.0"}`,
		"POST " + api + "/releases":        `{"tag_name": "release/1.0", "name": "1.0", "html_url": "https://gitea.example.com/ada/shop/releases/tag/release/1.0"}`,
	})
	published, err := p.PublishRelease(context.Background(), project, hostapi.NewRelease{Tag: "release/1.0", Name: "1.0"})
	if err != nil || published.Tag != "release/1.0" {
		t.Fatalf("PublishRelease = %+v, %v", published, err)
	}
	if _, err := p.PublishRelease(context.Background(), project, hostapi.NewRelease{Tag: "v2"}); err == nil || !strings.Contains(err.Error(), "no tag v2 yet") {
		t.Fatalf("a missing tag = %v", err)
	}
}

func TestBranchRulesReadEachBranch(t *testing.T) {
	p, _ := newProvider(t, map[string]string{
		"GET " + api + "/branches/main":      `{"protected": true, "user_can_push": false}`,
		"GET " + api + "/branches/release/1": `{"protected": true, "user_can_push": true}`,
		"GET " + api + "/branches/feature/x": `{"protected": false}`,
	})
	rules, err := p.BranchRules(context.Background(), project, []string{"main", "release/1", "feature/x", "gone"})
	want := []hostapi.BranchRule{
		{Pattern: "main", NoPush: true, NoForcePush: true, NoDelete: true},
		{Pattern: "release/1", NoForcePush: true, NoDelete: true},
	}
	if err != nil || !reflect.DeepEqual(rules, want) {
		t.Fatalf("BranchRules = %+v, %v", rules, err)
	}
}

func TestCreateChangeMarksADraftByItsTitle(t *testing.T) {
	p, s := newProvider(t, map[string]string{"POST " + api + "/pulls": `{"number": 9, "title": "WIP: Coupons", "state": "open", "draft": true}`})
	change, err := p.CreateChange(context.Background(), project, hostapi.NewChange{SourceBranch: "coupons", TargetBranch: "main", Title: "Coupons", Draft: true})
	if err != nil || !change.Draft || !strings.Contains(s.last().Body, `"title":"WIP: Coupons"`) {
		t.Fatalf("CreateChange = %+v, %v; sent %s", change, err, s.last().Body)
	}
}

func TestARefusalNamesTheScope(t *testing.T) {
	p, _ := newProvider(t, map[string]string{"POST " + api + "/issues/2/comments": "403"})
	_, err := p.CommentOnIssue(context.Background(), project, "2", "Thanks")
	if err == nil || !strings.Contains(err.Error(), "write:issue") {
		t.Fatalf("CommentOnIssue = %v", err)
	}
}

func TestReviewsReadEveryPage(t *testing.T) {
	var first []string
	for i := range 50 {
		first = append(first, `{"id": `+strconv.Itoa(i)+`, "user": {"login": "cy"}, "state": "COMMENT"}`)
	}
	path := "GET " + api + "/pulls/7/reviews?limit=50&page="
	p, s := newProvider(t, map[string]string{
		path + "1": "[" + strings.Join(first, ",") + "]",
		path + "2": `[{"id": 50, "user": {"login": "cy"}, "state": "APPROVED"}]`,
	})
	s.totals = map[string]string{path + "1": "51", path + "2": "51"}
	got, err := p.Reviews(context.Background(), project, hostapi.Change{Number: 7})
	if err != nil || len(got) != 1 || got[0].State != hostapi.ReviewApproved {
		t.Fatalf("Reviews = %+v, %v", got, err)
	}
}
