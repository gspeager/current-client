package gitea

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gspeager/current-client/core/hostapi"
)

var _ hostapi.IssueWriter = (*Provider)(nil)

// CreateIssue names labels by id, so the names given are looked up first,
// the repository's and then its organization's; one neither has is refused
// rather than left off.
func (p *Provider) CreateIssue(ctx context.Context, project string, input hostapi.NewIssue) (hostapi.Issue, error) {
	body := map[string]any{"title": input.Title, "body": input.Description}
	if len(input.Labels) > 0 {
		ids, err := p.labelIDs(ctx, project, input.Labels)
		if err != nil {
			return hostapi.Issue{}, err
		}
		body["labels"] = ids
	}
	var created issue
	if err := p.post(ctx, issueWrite, repoPath(project, "issues"), body, &created); err != nil {
		return hostapi.Issue{}, err
	}
	return toIssue(created), nil
}

// labelIDs reads the organization's labels only for a name the repository
// lacks: they need read:organization, which a token for issues seldom has.
func (p *Provider) labelIDs(ctx context.Context, project string, names []string) ([]int64, error) {
	labels, err := getCounted[label](ctx, p, issueRead, repoPath(project, "labels"))
	if err != nil {
		return nil, err
	}
	ids, missing := labelsNamed(labels, names)
	if missing == "" {
		return ids, nil
	}
	owner, _, _ := strings.Cut(project, "/")
	// A user's repository has no organization: 404, or 403 without the scope.
	orgLabels, err := getCounted[label](ctx, p, orgRead, "orgs/"+owner+"/labels")
	switch {
	case hostapi.StatusOf(err) == http.StatusForbidden:
		return nil, fmt.Errorf("%s has no label %q in %s. If %s is an organization, its labels need a token with %s: update it in Settings → Integrations.", p.host.Name, missing, project, owner, orgRead)
	case err != nil && !hostapi.IsNotFound(err):
		return nil, err
	}
	if ids, missing = labelsNamed(append(orgLabels, labels...), names); missing != "" {
		return nil, fmt.Errorf("%s has no label %q in %s.", p.host.Name, missing, project)
	}
	return ids, nil
}

// labelsNamed gives the ids of names, ignoring case, or the first name
// none of labels has.
func labelsNamed(labels []label, names []string) ([]int64, string) {
	byName := map[string]int64{}
	for _, l := range labels {
		byName[strings.ToLower(l.Name)] = l.ID
	}
	ids := make([]int64, 0, len(names))
	for _, name := range names {
		id, ok := byName[strings.ToLower(name)]
		if !ok {
			return nil, name
		}
		ids = append(ids, id)
	}
	return ids, ""
}

func (p *Provider) CommentOnIssue(ctx context.Context, project, key, body string) (hostapi.Note, error) {
	number, err := hostapi.IssueNumber(key)
	if err != nil {
		return hostapi.Note{}, err
	}
	var c issueComment
	if err := p.post(ctx, issueWrite, issuePath(project, number, "comments"), map[string]string{"body": body}, &c); err != nil {
		return hostapi.Note{}, err
	}
	return toNote(c), nil
}

func (p *Provider) SetIssueState(ctx context.Context, project, key string, open bool) (hostapi.IssueDetails, error) {
	number, err := hostapi.IssueNumber(key)
	if err != nil {
		return hostapi.IssueDetails{}, err
	}
	state := "closed"
	if open {
		state = "open"
	}
	var is issue
	if err := p.send(ctx, issueWrite, http.MethodPatch, issuePath(project, number), map[string]string{"state": state}, &is); err != nil {
		return hostapi.IssueDetails{}, err
	}
	return toIssueDetails(is), nil
}

func (p *Provider) Issue(ctx context.Context, project string, number int) (hostapi.Issue, error) {
	is, err := p.issue(ctx, project, number)
	if err != nil {
		return hostapi.Issue{}, err
	}
	return toIssue(is), nil
}

func (p *Provider) issue(ctx context.Context, project string, number int) (issue, error) {
	var is issue
	err := p.get(ctx, issueRead, issuePath(project, number), nil, &is)
	return is, err
}

func (p *Provider) AssignedIssues(ctx context.Context, project, username string) ([]hostapi.Issue, error) {
	return p.listIssues(ctx, project, url.Values{"assigned_by": {username}, "state": {"open"}})
}

func (p *Provider) ProjectIssues(ctx context.Context, project string, open bool) ([]hostapi.Issue, error) {
	state := "closed"
	if open {
		state = "open"
	}
	return p.listIssues(ctx, project, url.Values{"state": {state}})
}

// listIssues asks for issues alone; pull requests are issues too. Forgejo
// sorts by last update when asked; Gitea has no sort here and lists the
// newest first.
func (p *Provider) listIssues(ctx context.Context, project string, query url.Values) ([]hostapi.Issue, error) {
	query.Set("type", "issues")
	query.Set("sort", "recentupdate")
	page, _, err := getPage[issue](ctx, p, issueRead, repoPath(project, "issues"), query)
	if err != nil {
		return nil, err
	}
	issues := make([]hostapi.Issue, 0, len(page))
	for _, is := range page {
		if is.PullRequest == nil {
			issues = append(issues, toIssue(is))
		}
	}
	return issues, nil
}

func (p *Provider) IssueByKey(ctx context.Context, project, key string) (hostapi.Issue, error) {
	number, err := hostapi.IssueNumber(key)
	if err != nil {
		return hostapi.Issue{}, err
	}
	return p.Issue(ctx, project, number)
}

func (p *Provider) IssueDetails(ctx context.Context, project, key string) (hostapi.IssueDetails, error) {
	number, err := hostapi.IssueNumber(key)
	if err != nil {
		return hostapi.IssueDetails{}, err
	}
	is, err := p.issue(ctx, project, number)
	if err != nil {
		return hostapi.IssueDetails{}, err
	}
	return toIssueDetails(is), nil
}

func (p *Provider) IssueComments(ctx context.Context, project, key string) ([]hostapi.Note, error) {
	number, err := hostapi.IssueNumber(key)
	if err != nil {
		return nil, err
	}
	var page []issueComment
	if err := p.get(ctx, issueRead, issuePath(project, number, "comments"), nil, &page); err != nil {
		return nil, err
	}
	notes := make([]hostapi.Note, 0, len(page))
	for _, c := range page {
		notes = append(notes, toNote(c))
	}
	return notes, nil
}

func toNote(c issueComment) hostapi.Note {
	return hostapi.Note{Author: toUser(c.User), Body: c.Body, CreatedAt: c.CreatedAt}
}

func toIssue(is issue) hostapi.Issue {
	return hostapi.Issue{Key: strconv.Itoa(is.Number), Number: is.Number, Title: is.Title, State: is.State, WebURL: is.HTMLURL}
}

func toIssueDetails(is issue) hostapi.IssueDetails {
	labels := make([]string, 0, len(is.Labels))
	for _, l := range is.Labels {
		labels = append(labels, l.Name)
	}
	out := hostapi.IssueDetails{Issue: toIssue(is), Description: is.Body, Labels: labels, Author: toUser(is.User), CreatedAt: is.CreatedAt, UpdatedAt: is.UpdatedAt}
	if is.Milestone != nil {
		out.Milestone = is.Milestone.Title
	}
	return out
}

func issuePath(project string, number int, parts ...string) string {
	return repoPath(project, append([]string{"issues", strconv.Itoa(number)}, parts...)...)
}
