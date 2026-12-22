package conflict

import (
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

// Files where whitespace at the ends of lines and blank lines mean nothing, outside
// strings over several lines.
var freelySpaced = regexp.MustCompile(`(?i)\.(go|js|jsx|mjs|cjs|ts|tsx|mts|cts|java|kt|kts|c|h|cc|cpp|cxx|hh|hpp|hxx|m|mm|cs|swift|rs|dart|php|rb|lua|zig|` +
	`json|jsonc|json5|css|scss|less|html|htm|proto|graphql|gql|sql|tf|hcl|gradle)$`)

// Lines whose order doesn't matter: an import by name. Not one for its effects, such as
// a stylesheet's, nor an #include, which can depend on the ones before it.
var importLine = regexp.MustCompile(`^(import\s+(type\s+)?[\w{*].*\sfrom\s+['"][^'"]+['"];?` +
	`|import\s+(static\s+)?[\w.]+(\.\*)?(\s+as\s+\w+)?;?|from\s+[\w.]+\s+import\s+[\w*, ]+` +
	`|using\s+[\w.]+;|use\s+[\w:\\]+(::\{[\w:, *]+\})?;)$`)

var lockfile = regexp.MustCompile(`(?i)\.lock(\.(json|hcl|ya?ml))?$`)

var generatedMark = regexp.MustCompile(`(?i)@generated\b|\bauto-?generated\b|\bgenerated\b.*\bdo not (edit|modify)\b|\bdo not (edit|modify)\b.*\bgenerated\b`)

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
	if kind == filekind.Lockfile || kind == filekind.Generated || lockfile.MatchString(file) || generatedMark.MatchString(first) {
		return nil
	}
	found := map[int]*Proposal{}
	for i, p := range r.parts {
		if p.conflict {
			found[i] = p.propose(file)
		}
	}
	return found
}

func (p raw) propose(file string) *Proposal {
	ours, theirs := written(p.ours), written(p.theirs)
	switch {
	case p.ours == p.theirs:
		return &Proposal{Take: Ours, Reason: "Both sides made the same change", Sure: true}
	case unix(p.ours) == unix(p.theirs):
		return &Proposal{Take: Ours, Reason: "Both sides made the same change, with different line endings", Sure: true}
	case slices.EqualFunc(ours, theirs, func(a, b string) bool { return strings.TrimSpace(a) == strings.TrimSpace(b) }):
		// After a backslash, a space can end what the line break wouldn't.
		if !freelySpaced.MatchString(file) || slices.ContainsFunc(ours, func(line string) bool { return strings.HasSuffix(strings.TrimSpace(line), `\`) }) {
			return nil
		}
		return &Proposal{Take: Ours, Reason: "The sides differ only in whitespace", Sure: true}
	case slices.Equal(slices.Sorted(slices.Values(ours)), slices.Sorted(slices.Values(theirs))) && !slices.Equal(ours, theirs):
		// Lines at different depths belong to others, which the order decides.
		if slices.ContainsFunc(ours, func(line string) bool { return indent(line) != indent(ours[0]) }) {
			return nil
		}
		sure := !slices.ContainsFunc(ours, func(line string) bool { return !importLine.MatchString(strings.TrimSpace(line)) })
		return &Proposal{Take: Ours, Reason: "The sides have the same lines in a different order", Sure: sure}
	case p.hasBase && p.base == "" && len(ours) > 0 && len(theirs) > 0:
		return &Proposal{Take: OursFirst, Reason: "Both sides only added lines"}
	}
	return nil
}

func indent(line string) string {
	return line[:len(line)-len(strings.TrimLeft(line, " \t"))]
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
