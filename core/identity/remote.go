package identity

import (
	"errors"
	"path"
	"strings"

	"github.com/gspeager/current-client/core/hostlink"
)

// A Rule is the identity to commit as for a remote matching Pattern: a host
// ("gitlab.example.com") or a host and path ("github.com/acme/*"), whose
// segments are globs matched against the start of the remote's path. The
// host is matched in any case and the path in the case given, as Git does.
type Rule struct {
	Pattern string `json:"pattern"`
	Name    string `json:"name"`
	Email   string `json:"email"`
}

// Trimmed is the rule without surrounding spaces, or slashes on the pattern.
func (r Rule) Trimmed() Rule {
	return Rule{Pattern: strings.Trim(strings.TrimSpace(r.Pattern), "/"), Name: strings.TrimSpace(r.Name), Email: strings.TrimSpace(r.Email)}
}

func (r Rule) Check() error {
	host, segments := r.parts()
	switch {
	case host == "" || strings.ContainsAny(host, "@:*?[ ") || strings.Contains(r.Pattern, "://"):
		return errors.New("Enter a host, such as gitlab.example.com, with a path after it if needed.")
	case !strings.Contains(r.Email, "@"):
		return errors.New("Enter the email to commit as.")
	}
	for _, s := range segments {
		if _, err := path.Match(s, ""); err != nil || s == "" || strings.Contains(s, "**") {
			return errors.New("A path segment isn't a valid pattern.")
		}
	}
	return nil
}

func (r Rule) parts() (host string, segments []string) {
	host, rest, _ := strings.Cut(r.Trimmed().Pattern, "/")
	if rest != "" {
		segments = strings.Split(rest, "/")
	}
	return strings.ToLower(host), segments
}

// Matches says a remote URL is on the rule's host, under its path.
func (r Rule) Matches(remoteURL string) bool {
	remote, ok := hostlink.Parse(remoteURL)
	host, segments := r.parts()
	hostname, _, _ := strings.Cut(remote.Hostname(), ":")
	if !ok || hostname != host {
		return false
	}
	project := strings.Split(remote.Project, "/")
	if len(project) < len(segments) {
		return false
	}
	for i, s := range segments {
		if ok, _ := path.Match(s, project[i]); !ok {
			return false
		}
	}
	return true
}

// RuleFor is the last rule matching one of the remote URLs: as with Git's
// includes, a later rule overrides an earlier one.
func RuleFor(rules []Rule, remoteURLs []string) (Rule, bool) {
	for i := len(rules) - 1; i >= 0; i-- {
		for _, u := range remoteURLs {
			if rules[i].Matches(u) {
				return rules[i], true
			}
		}
	}
	return Rule{}, false
}

// GitURLPatterns are the patterns for Git's includeIf "hasconfig:remote.*.url:"
// that match what Matches does, for the address forms Git accepts. Git's `**`
// crosses a slash only beside one, so a host's scp addresses need `*/**`.
func (r Rule) GitURLPatterns() []string {
	host, segments := r.parts()
	tails := []string{"*", "*/**"}
	if len(segments) > 0 {
		p := strings.Join(segments, "/")
		tails = []string{p, p + "/**"}
		if !strings.HasSuffix(p, "*") {
			tails = append(tails, p+".git")
		}
	}
	var patterns []string
	for _, head := range []string{"*://" + host + "/", "*://" + host + ":*/", "*://*@" + host + "/", "*://*@" + host + ":*/", "*@" + host + ":", host + ":"} {
		for _, tail := range tails {
			patterns = append(patterns, head+tail)
		}
	}
	return patterns
}
