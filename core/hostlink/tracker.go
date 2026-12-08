package hostlink

import (
	"errors"
	"net/url"
	"regexp"
	"strings"
)

type TrackerKind string

const (
	JiraCloud      TrackerKind = "jira-cloud"
	JiraDataCenter TrackerKind = "jira-data-center"
	OpenProject    TrackerKind = "openproject"
)

// Tracker is an issue tracker beside the code host, such as a team's Jira
// or OpenProject site. Its links are built from the address the user
// entered; nothing is asked of it.
type Tracker struct {
	Site string      `json:"site"`
	Kind TrackerKind `json:"kind"`
	// Keys limits which projects' issues are listed, none without them, and
	// for Jira which keys link, any without them.
	Keys []string `json:"keys"`
}

var (
	ErrTrackerSite = errors.New("the site address needs to start with https:// or http://, such as https://example.atlassian.net")
	projectKey     = regexp.MustCompile(`^[A-Z][A-Z0-9_]+$`)
	// OpenProject reads identifiers case-sensitively: "OP" and the older
	// "openproject" may both name one project, "op" neither.
	projectIdentifier = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]*$`)
)

// SiteHost is how the client names a tracker site: its host, with a port if
// it has one.
func SiteHost(site string) string {
	u, err := url.Parse(site)
	if err != nil {
		return ""
	}
	return u.Host
}

// TrackerSite is the site address as the app keeps it: scheme and host
// lowercased, no query or fragment, one trailing slash, so a Data Center
// site under a path ("https://example.com/jira/") keeps its path.
func TrackerSite(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil {
		return "", ErrTrackerSite
	}
	return strings.ToLower(u.Scheme) + "://" + strings.ToLower(u.Host) + strings.TrimRight(u.Path, "/") + "/", nil
}

// ProjectKeys uppercases and keeps the entries shaped like Jira project
// keys, each once.
func ProjectKeys(raw []string) []string {
	return uniqueMatching(raw, projectKey, strings.ToUpper)
}

// ProjectKeys is ProjectKeys for Jira, and OpenProject's project
// identifiers as entered.
func (k TrackerKind) ProjectKeys(raw []string) []string {
	if k == OpenProject {
		return uniqueMatching(raw, projectIdentifier, func(s string) string { return s })
	}
	return ProjectKeys(raw)
}

func uniqueMatching(raw []string, pattern *regexp.Regexp, normalize func(string) string) []string {
	var keys []string
	seen := map[string]bool{}
	for _, k := range raw {
		k = normalize(strings.TrimSpace(k))
		if pattern.MatchString(k) && !seen[k] {
			seen[k] = true
			keys = append(keys, k)
		}
	}
	return keys
}

// KeyPrefix is what a reference adds before the tracker's own id:
// OpenProject's "OP#123" names work package 123.
func (t Tracker) KeyPrefix() string {
	if t.Kind == OpenProject {
		return "OP#"
	}
	return ""
}

// IssueURL is the issue's page: Jira's /browse/PROJ-123, Cloud and Data
// Center alike, or OpenProject's /work_packages/123.
func (t Tracker) IssueURL(key string) string {
	if t.Kind == OpenProject {
		return t.Site + "work_packages/" + strings.TrimPrefix(key, t.KeyPrefix())
	}
	return t.Site + "browse/" + key
}

// KeyPattern matches one issue key, in group 1, standing on its own: not
// inside a word, a path or a longer key.
func (t Tracker) KeyPattern() *regexp.Regexp {
	return regexp.MustCompile(`(?:^|[^\w/.-])(` + t.issueKey() + `)\b`)
}

// BranchKeyPattern matches the key a branch is named after, in group 1:
// "PROJ-123-fix-login", "feature/OP#123-fix-login". A branch named
// "123-fix-login" stays the code host's issue.
func (t Tracker) BranchKeyPattern() *regexp.Regexp {
	return regexp.MustCompile(`(?:^|/)(` + t.issueKey() + `)(?:[-_/]|$)`)
}

// KeyInBranch is the key a branch is named after, or "".
func (t Tracker) KeyInBranch(branch string) string {
	if m := t.BranchKeyPattern().FindStringSubmatch(branch); m != nil {
		return m[1]
	}
	return ""
}

// issueKey is one key: an OpenProject reference names no project, so its
// project keys don't limit what links.
func (t Tracker) issueKey() string {
	if t.Kind == OpenProject {
		return `OP#[1-9]\d*`
	}
	if len(t.Keys) == 0 {
		return `[A-Z][A-Z0-9_]+-[1-9]\d*`
	}
	quoted := make([]string, len(t.Keys))
	for i, k := range t.Keys {
		quoted[i] = regexp.QuoteMeta(k)
	}
	return "(?:" + strings.Join(quoted, "|") + `)-[1-9]\d*`
}
