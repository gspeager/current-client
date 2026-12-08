// Package openproject reads an OpenProject site's work packages through the
// one hostapi.Client, as package jira reads a Jira site. It only reads.
package openproject

import (
	"context"
	"errors"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/gspeager/current-client/core/hostapi"
	"github.com/gspeager/current-client/core/hostlink"
)

// Provider is one OpenProject site. A work package's key is its reference,
// "OP#123", as OpenProject's own GitHub and GitLab integrations read it.
type Provider struct {
	client  *hostapi.Client
	host    hostapi.Host
	tracker hostlink.Tracker
}

var (
	_ hostapi.IssueTracker = (*Provider)(nil)
	_ hostapi.IssueLister  = (*Provider)(nil)
)

func New(client *hostapi.Client, tracker hostlink.Tracker) *Provider {
	return &Provider{client: client, host: hostapi.Host{Name: hostlink.SiteHost(tracker.Site), API: tracker.Site + "api/v3"}, tracker: tracker}
}

const pageSize = 50

type link struct {
	Href  string `json:"href"`
	Title string `json:"title"`
}

type user struct {
	Name  string `json:"name"`
	Login string `json:"login"`
}

type workPackage struct {
	ID          int    `json:"id"`
	Subject     string `json:"subject"`
	Description struct {
		Raw string `json:"raw"`
	} `json:"description"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
	Links     struct {
		Status  link `json:"status"`
		Version link `json:"version"`
	} `json:"_links"`
	// Embedded is only in a single work package's answer, not a list's.
	Embedded struct {
		Status struct {
			IsClosed bool `json:"isClosed"`
		} `json:"status"`
		Author user `json:"author"`
	} `json:"_embedded"`
}

type activity struct {
	Comment struct {
		Raw string `json:"raw"`
	} `json:"comment"`
	CreatedAt time.Time `json:"createdAt"`
	Links     struct {
		User link `json:"user"`
	} `json:"_links"`
}

type collection[T any] struct {
	Embedded struct {
		Elements []T `json:"elements"`
	} `json:"_embedded"`
}

var (
	workPackageKey = regexp.MustCompile(`^OP#([1-9]\d*)$`)
	userID         = regexp.MustCompile(`^[1-9]\d*$`)
)

// id refuses anything that isn't shaped like a reference before it goes
// into a path.
func id(key string) (string, error) {
	m := workPackageKey.FindStringSubmatch(key)
	if m == nil {
		return "", &hostapi.HostError{Status: 404}
	}
	return m[1], nil
}

func (p *Provider) IssueByKey(ctx context.Context, _, key string) (hostapi.Issue, error) {
	details, err := p.IssueDetails(ctx, "", key)
	return details.Issue, err
}

// AssignedIssues asks for the user the API key belongs to, so username is
// unused; with project identifiers set, only those projects.
func (p *Provider) AssignedIssues(ctx context.Context, _, _ string) ([]hostapi.Issue, error) {
	return p.list(ctx, true, `{"assignee":{"operator":"=","values":["me"]}}`)
}

// ProjectIssues lists the configured projects' work packages; without
// project identifiers it lists nothing rather than the whole site.
func (p *Provider) ProjectIssues(ctx context.Context, _ string, open bool) ([]hostapi.Issue, error) {
	if len(p.tracker.Keys) == 0 {
		return nil, nil
	}
	return p.list(ctx, open)
}

// list is one page of open or closed work packages matching the filters,
// most recently updated first. The project filter takes only numeric ids,
// so each configured project is asked by its identifier and the pages
// merged.
func (p *Provider) list(ctx context.Context, open bool, filters ...string) ([]hostapi.Issue, error) {
	operator := "c"
	if open {
		operator = "o"
	}
	filters = append([]string{`{"status":{"operator":"` + operator + `","values":[]}}`}, filters...)
	query := url.Values{"filters": {"[" + strings.Join(filters, ",") + "]"}, "sortBy": {`[["updatedAt","desc"]]`}, "pageSize": {strconv.Itoa(pageSize)}}
	paths := []string{"work_packages"}
	if len(p.tracker.Keys) > 0 {
		paths = nil
		for _, k := range p.tracker.Keys {
			paths = append(paths, "projects/"+url.PathEscape(k)+"/work_packages")
		}
	}
	var found []workPackage
	for _, path := range paths {
		var page collection[workPackage]
		if err := p.client.GetJSON(ctx, p.host, path, query, &page); err != nil {
			return nil, err
		}
		found = append(found, page.Embedded.Elements...)
	}
	slices.SortStableFunc(found, func(a, b workPackage) int { return b.UpdatedAt.Compare(a.UpdatedAt) })
	issues := make([]hostapi.Issue, 0, min(len(found), pageSize))
	for _, wp := range found[:min(len(found), pageSize)] {
		issues = append(issues, p.toIssue(wp, !open))
	}
	return issues, nil
}

func (p *Provider) KeyPattern() *regexp.Regexp {
	return p.tracker.KeyPattern()
}

func (p *Provider) KeyInBranch(branch string) string {
	return p.tracker.KeyInBranch(branch)
}

func (p *Provider) Reference(key string) string {
	return key
}

func (p *Provider) IssueDetails(ctx context.Context, _, key string) (hostapi.IssueDetails, error) {
	n, err := id(key)
	if err != nil {
		return hostapi.IssueDetails{}, err
	}
	var wp workPackage
	if err := p.client.GetJSON(ctx, p.host, "work_packages/"+n, nil, &wp); err != nil {
		return hostapi.IssueDetails{}, err
	}
	return hostapi.IssueDetails{
		Issue:       p.toIssue(wp, wp.Embedded.Status.IsClosed),
		Description: wp.Description.Raw,
		Labels:      []string{},
		Milestone:   wp.Links.Version.Title,
		Author:      toUser(wp.Embedded.Author),
		CreatedAt:   wp.CreatedAt,
		UpdatedAt:   wp.UpdatedAt,
	}, nil
}

// IssueComments is the activity entries with a comment, oldest first, as
// OpenProject lists them. An activity only links its author, so each author
// is asked for once.
func (p *Provider) IssueComments(ctx context.Context, _, key string) ([]hostapi.Note, error) {
	n, err := id(key)
	if err != nil {
		return nil, err
	}
	var page collection[activity]
	if err := p.client.GetJSON(ctx, p.host, "work_packages/"+n+"/activities", nil, &page); err != nil {
		return nil, err
	}
	authors := map[string]hostapi.User{}
	notes := []hostapi.Note{}
	for _, a := range page.Embedded.Elements {
		if strings.TrimSpace(a.Comment.Raw) == "" {
			continue
		}
		href := a.Links.User.Href
		author, ok := authors[href]
		if !ok {
			if author, err = p.user(ctx, href); err != nil {
				return nil, err
			}
			authors[href] = author
		}
		notes = append(notes, hostapi.Note{Author: author, Body: a.Comment.Raw, CreatedAt: a.CreatedAt})
	}
	return notes, nil
}

// user is the account an activity links to. One the site no longer shows,
// such as a deleted user, is left without a name rather than failing the
// comments.
func (p *Provider) user(ctx context.Context, href string) (hostapi.User, error) {
	n := path.Base(href)
	if !userID.MatchString(n) {
		return hostapi.User{}, nil
	}
	var u user
	var hostErr *hostapi.HostError
	err := p.client.GetJSON(ctx, p.host, "users/"+n, nil, &u)
	if errors.As(err, &hostErr) && (hostErr.Status == 403 || hostErr.Status == 404) {
		return hostapi.User{}, nil
	}
	return toUser(u), err
}

// CurrentUser is whom the API key signs in as, for Test connection.
func (p *Provider) CurrentUser(ctx context.Context) (hostapi.User, error) {
	var me user
	if err := p.client.GetJSON(ctx, p.host, "users/me", nil, &me); err != nil {
		return hostapi.User{}, err
	}
	return toUser(me), nil
}

func (p *Provider) toIssue(wp workPackage, closed bool) hostapi.Issue {
	state := "open"
	if closed {
		state = "closed"
	}
	key := p.tracker.KeyPrefix() + strconv.Itoa(wp.ID)
	return hostapi.Issue{Key: key, Title: wp.Subject, State: state, Status: wp.Links.Status.Title, WebURL: p.tracker.IssueURL(key)}
}

// toUser keeps the login for initials where the site shows it; it shows it
// only to admins and the user themself.
func toUser(u user) hostapi.User {
	return hostapi.User{Name: u.Name, Username: u.Login}
}
