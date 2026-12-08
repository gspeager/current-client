// Package gitea is the hostapi.Provider for Gitea and Forgejo, which share
// one REST API under /api/v1. It covers pull requests, reviews, commit
// statuses, issues, merging and releases; review writes, CI re-runs, job
// logs, deployments and notifications aren't offered.
package gitea

import (
	"cmp"
	"context"
	"net/url"
	"strconv"
	"strings"

	"github.com/gspeager/current-client/core/hostapi"
)

// ruleBranchCap bounds the per-branch requests a refresh makes.
const ruleBranchCap = 25

// Both mark a draft by its title's prefix, "WIP:" or "[WIP]" by default,
// and send the answer as draft.
const draftPrefix = "WIP: "

func isDraft(title string) bool {
	title = strings.ToUpper(title)
	return strings.HasPrefix(title, "WIP:") || strings.HasPrefix(title, "[WIP]")
}

type Provider struct {
	hostapi.NumberedKeys
	client *hostapi.Client
	host   hostapi.Host
}

func New(client *hostapi.Client, host hostapi.Host) *Provider {
	return &Provider{client: client, host: host}
}

var (
	_ hostapi.Provider     = (*Provider)(nil)
	_ hostapi.IssueTracker = (*Provider)(nil)
	_ hostapi.IssueLister  = (*Provider)(nil)
)

func (p *Provider) OpenChanges(ctx context.Context, project string) ([]hostapi.Change, bool, error) {
	prs, truncated, err := getAll[pullRequest](ctx, p, repoRead, repoPath(project, "pulls"), url.Values{"state": {"open"}})
	if err != nil {
		return nil, false, err
	}
	return toChanges(prs), truncated, nil
}

// ClosedChanges is one page, closed and merged alike, since both are listed
// under one state.
func (p *Provider) ClosedChanges(ctx context.Context, project string) ([]hostapi.Change, bool, error) {
	prs, more, err := getPage[pullRequest](ctx, p, repoRead, repoPath(project, "pulls"), url.Values{"state": {"closed"}, "sort": {"recentupdate"}})
	if err != nil {
		return nil, false, err
	}
	return toChanges(prs), more, nil
}

func toChanges(prs []pullRequest) []hostapi.Change {
	var changes []hostapi.Change
	for _, pr := range prs {
		changes = append(changes, toChange(pr))
	}
	return changes
}

func (p *Provider) Change(ctx context.Context, project string, number int) (hostapi.Change, error) {
	var pr pullRequest
	if err := p.get(ctx, repoRead, pullPath(project, number), nil, &pr); err != nil {
		return hostapi.Change{}, err
	}
	return toChange(pr), nil
}

func (p *Provider) ChangeFiles(ctx context.Context, project string, number int) ([]hostapi.ChangeFile, error) {
	page, _, err := getAll[changedFile](ctx, p, repoRead, pullPath(project, number, "files"), url.Values{})
	if err != nil {
		return nil, err
	}
	var files []hostapi.ChangeFile
	for _, f := range page {
		files = append(files, hostapi.ChangeFile{
			Path: f.Filename, OldPath: f.PreviousFilename, Status: fileStatus(f.Status),
			Additions: f.Additions, Deletions: f.Deletions,
		})
	}
	return files, nil
}

func (p *Provider) ChangeCommits(ctx context.Context, project string, number int) ([]hostapi.ChangeCommit, error) {
	page, _, err := getAll[pullCommit](ctx, p, repoRead, pullPath(project, number, "commits"), url.Values{"verification": {"false"}, "files": {"false"}})
	if err != nil {
		return nil, err
	}
	var commits []hostapi.ChangeCommit
	for _, c := range page {
		subject, _, _ := strings.Cut(c.Commit.Message, "\n")
		commits = append(commits, hostapi.ChangeCommit{SHA: c.SHA, Subject: subject, Author: c.Commit.Author.Name, Date: c.Commit.Author.Date})
	}
	return commits, nil
}

// Threads reads each submitted review's line comments and groups them by
// where they were left, as the host's own conversations are; the resolver is
// kept on a conversation's first comment. The API doesn't say when the code
// under a comment changed, so none is outdated.
func (p *Provider) Threads(ctx context.Context, project string, number int, _ string) ([]hostapi.Thread, error) {
	reviews, err := p.reviews(ctx, project, number)
	if err != nil {
		return nil, err
	}
	var threads []hostapi.Thread
	index := map[string]int{}
	for _, r := range reviews {
		if r.Comments == 0 || r.State == "PENDING" {
			continue
		}
		var comments []reviewComment
		if err := p.get(ctx, repoRead, pullPath(project, number, "reviews", strconv.FormatInt(r.ID, 10), "comments"), nil, &comments); err != nil {
			return nil, err
		}
		for _, c := range comments {
			note := hostapi.Note{Author: toUser(c.User), Body: c.Body, CreatedAt: c.CreatedAt}
			where := c.Path + ":" + strconv.Itoa(c.Line) + ":" + strconv.Itoa(c.OldLine)
			if i, ok := index[where]; ok {
				threads[i].Notes = append(threads[i].Notes, note)
				threads[i].Resolved = threads[i].Resolved || c.Resolver != nil
				continue
			}
			index[where] = len(threads)
			threads = append(threads, hostapi.Thread{
				ID: strconv.FormatInt(c.ID, 10), Path: c.Path, Line: c.Line, OldLine: c.OldLine,
				Resolved: c.Resolver != nil, Notes: []hostapi.Note{note},
			})
		}
	}
	return threads, nil
}

func (p *Provider) reviews(ctx context.Context, project string, number int) ([]review, error) {
	return getCounted[review](ctx, p, repoRead, pullPath(project, number, "reviews"))
}

// Reviews keeps each reviewer's latest verdict, where a later comment
// doesn't undo an approval or a request for changes. A request is a review
// of its own here, so a reviewer asked again is shown as requested, as the
// host does. The list's requested_reviewers is everyone with a verdict too,
// so it isn't read.
func (p *Provider) Reviews(ctx context.Context, project string, change hostapi.Change) ([]hostapi.Review, error) {
	page, err := p.reviews(ctx, project, change.Number)
	if err != nil {
		return nil, err
	}
	var reviews []hostapi.Review
	for _, r := range page {
		state, ok := reviewState(r)
		if !ok || (state == hostapi.ReviewCommented && hasVerdict(reviews, r.User.Login)) {
			continue
		}
		reviews = hostapi.SetReview(reviews, hostapi.Review{Reviewer: toUser(r.User), State: state})
	}
	return reviews, nil
}

// reviewState reads a dismissed review as a comment; a pending one is a
// draft nobody else sees.
func reviewState(r review) (hostapi.ReviewState, bool) {
	switch {
	case r.State == "PENDING":
		return "", false
	case r.State == "REQUEST_REVIEW":
		return hostapi.ReviewRequested, true
	case r.Dismissed, r.State == "COMMENT":
		return hostapi.ReviewCommented, true
	case r.State == "APPROVED":
		return hostapi.ReviewApproved, true
	case r.State == "REQUEST_CHANGES":
		return hostapi.ReviewChangesRequested, true
	}
	return "", false
}

func hasVerdict(reviews []hostapi.Review, login string) bool {
	for _, r := range reviews {
		if r.Reviewer.Username == login {
			return r.State == hostapi.ReviewApproved || r.State == hostapi.ReviewChangesRequested
		}
	}
	return false
}

func (p *Provider) CreateChange(ctx context.Context, project string, change hostapi.NewChange) (hostapi.Change, error) {
	title := change.Title
	if change.Draft && !isDraft(title) {
		title = draftPrefix + title
	}
	body := map[string]any{"head": change.SourceBranch, "base": change.TargetBranch, "title": title, "body": change.Description}
	var pr pullRequest
	if err := p.post(ctx, repoWrite, repoPath(project, "pulls"), body, &pr); err != nil {
		return hostapi.Change{}, err
	}
	return toChange(pr), nil
}

// BranchRules asks about each named branch, which any reader may, unlike
// the protection rules themselves. A protected branch can't be deleted, and
// is taken as refusing force-pushes, which a rule allows only by exception;
// whether this account may push to it comes with the branch.
func (p *Provider) BranchRules(ctx context.Context, project string, branches []string) ([]hostapi.BranchRule, error) {
	if len(branches) > ruleBranchCap {
		branches = branches[:ruleBranchCap]
	}
	var rules []hostapi.BranchRule
	for _, name := range branches {
		var b branch
		err := p.get(ctx, repoRead, repoPath(project, "branches", escapeRef(name)), nil, &b)
		if hostapi.IsNotFound(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if b.Protected {
			rules = append(rules, hostapi.BranchRule{Pattern: name, NoPush: !b.UserCanPush, NoForcePush: true, NoDelete: true})
		}
	}
	return rules, nil
}

func (p *Provider) CurrentUser(ctx context.Context) (hostapi.User, error) {
	var u user
	if err := p.get(ctx, userRead, "user", nil, &u); err != nil {
		return hostapi.User{}, err
	}
	return toUser(u), nil
}

func toChange(pr pullRequest) hostapi.Change {
	c := hostapi.Change{
		Number:       pr.Number,
		Title:        pr.Title,
		Description:  pr.Body,
		State:        changeState(pr),
		Draft:        pr.Draft,
		SourceBranch: cmp.Or(pr.Head.Label, pr.Head.Ref),
		TargetBranch: pr.Base.Ref,
		Author:       toUser(pr.User),
		HeadSHA:      pr.Head.SHA,
		// mergeable is also false for a draft and while the host checks.
		HasConflicts:   pr.State == "open" && !pr.Draft && !pr.Mergeable,
		ConflictsKnown: pr.State == "open" && !pr.Draft,
		UpdatedAt:      pr.UpdatedAt,
		WebURL:         pr.HTMLURL,
	}
	if pr.Merged {
		c.MergeCommitSHA = pr.MergeSHA
	}
	for _, l := range pr.Labels {
		c.Labels = append(c.Labels, l.Name)
	}
	if pr.Head.Repo != nil && pr.Base.Repo != nil && pr.Head.Repo.FullName != pr.Base.Repo.FullName {
		c.SourceProject = pr.Head.Repo.FullName
	}
	return c
}

func changeState(pr pullRequest) hostapi.ChangeState {
	switch {
	case pr.State == "open":
		return hostapi.ChangeOpen
	case pr.Merged:
		return hostapi.ChangeMerged
	}
	return hostapi.ChangeClosed
}

func fileStatus(status string) string {
	switch status {
	case "added", "copied":
		return "added"
	case "removed", "deleted":
		return "deleted"
	case "renamed":
		return "renamed"
	}
	return "modified"
}

// toUser keeps the login as the name where the account has no full name.
func toUser(u user) hostapi.User {
	name := u.FullName
	if name == "" {
		name = u.Login
	}
	return hostapi.User{Name: name, Username: u.Login}
}

// webRoot is the server's web address, the API address without /api/v1.
func (p *Provider) webRoot() string {
	return strings.TrimSuffix(strings.TrimRight(p.host.API, "/"), "/api/v1") + "/"
}

func repoPath(project string, parts ...string) string {
	return strings.Join(append([]string{"repos", project}, parts...), "/")
}

func pullPath(project string, number int, parts ...string) string {
	return repoPath(project, append([]string{"pulls", strconv.Itoa(number)}, parts...)...)
}

// escapeRef keeps a branch's or tag's slashes, which these routes take as
// they are.
func escapeRef(ref string) string {
	return strings.ReplaceAll(url.PathEscape(ref), "%2F", "/")
}
