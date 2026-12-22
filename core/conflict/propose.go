package conflict

import (
	"path"
	"regexp"
	"slices"
	"strings"

	"github.com/gspeager/current-client/core/filekind"
)

// A Proposal is how a conflict can be settled by a fixed rule. It's never applied
// without being accepted.
type Proposal struct {
	Take   Take
	Reason string
	// Sure is false where nothing is lost but the result still has to be looked at.
	Sure bool
}

// Files whose whitespace has meaning.
var spaced = regexp.MustCompile(`(?i)(^|/)(GNU)?makefile[^/]*$|(^|/)\.?justfile$|` +
	`\.(py|pyi|pyx|pxd|bzl|star|ya?ml|mk|mak|just|hs|lhs|elm|fs|fsi|fsx|nim|coffee|litcoffee|sass|styl|pug|jade|haml|slim|gd|` +
	`md|mdx|markdown|rst|adoc|tsv|patch|diff|snap)$`)

var spacedScript = regexp.MustCompile(`^#!.*\bpython`)

var generatedMark = regexp.MustCompile(`(?i)@generated\b|\bgenerated\b.*\bdo not (edit|modify)\b|\bdo not (edit|modify)\b.*\bgenerated\b`)

// How many of a file's first lines can say that it's generated.
const headerLines = 10

func (r read) proposals(file string) map[int]*Proposal {
	first := ""
	if len(r.parts) > 0 {
		p := r.parts[0]
		all := lines(p.text)
		first = strings.Join(all[:min(len(all), headerLines)], "")
	}
	kind := filekind.Of(file)
	if kind == filekind.Lockfile || kind == filekind.Generated || strings.HasSuffix(path.Base(file), ".lock") || generatedMark.MatchString(first) {
		return nil
	}
	whitespaceMatters := spaced.MatchString(file) || spacedScript.MatchString(first)
	found := map[int]*Proposal{}
	for i, p := range r.parts {
		if p.conflict {
			found[i] = p.propose(whitespaceMatters)
		}
	}
	return found
}

func (p raw) propose(whitespaceMatters bool) *Proposal {
	ours, theirs := written(p.ours), written(p.theirs)
	switch {
	case p.ours == p.theirs:
		return &Proposal{Take: Ours, Reason: "Both sides made the same change", Sure: true}
	case unix(p.ours) == unix(p.theirs):
		return &Proposal{Take: Ours, Reason: "Both sides made the same change, with different line endings", Sure: true}
	case slices.EqualFunc(ours, theirs, func(a, b string) bool { return strings.TrimSpace(a) == strings.TrimSpace(b) }):
		if whitespaceMatters {
			return nil
		}
		return &Proposal{Take: Ours, Reason: "The sides differ only in whitespace", Sure: true}
	case slices.Equal(slices.Sorted(slices.Values(ours)), slices.Sorted(slices.Values(theirs))) && !slices.Equal(ours, theirs):
		return &Proposal{Take: Ours, Reason: "The sides have the same lines in a different order", Sure: true}
	case p.hasBase && p.base == "" && len(ours) > 0 && len(theirs) > 0:
		return &Proposal{Take: OursFirst, Reason: "Both sides only added lines"}
	}
	return nil
}

// written is the lines that aren't blank, without their endings.
func written(text string) []string {
	var found []string
	for _, line := range lines(unix(text)) {
		if line = strings.TrimSuffix(line, "\n"); strings.TrimSpace(line) != "" {
			found = append(found, line)
		}
	}
	return found
}
