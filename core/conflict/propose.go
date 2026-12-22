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
// strings over several lines, which each has a mark for.
var freelySpaced = regexp.MustCompile(`(?i)\.(go|js|jsx|mjs|cjs|ts|tsx|mts|cts|java|kt|kts|c|h|cc|cpp|cxx|hh|hpp|hxx|m|mm|cs|swift|dart|` +
	`json|jsonc|json5|css|scss|less|html|htm|proto|graphql|gql|tf|hcl)$`)

var longString = regexp.MustCompile(`<<[-~]?['"]?[A-Za-z_]|\b(u8|[uUL])?R"|@\$?"|(?i:<pre|<textarea)`)

var goFile = regexp.MustCompile(`(?i)\.go$`)

// hasLongString is true for a file that has a string over several lines, or may have.
func hasLongString(file, text string) bool {
	// Template literals can hold others, so theirs can't be told by counting. Nor is what's
	// in front matter free.
	if longString.MatchString(text) || strings.HasPrefix(text, "---") || !goFile.MatchString(file) && strings.Contains(text, "`") {
		return true
	}
	for line := range strings.Lines(text) {
		for _, quote := range []string{"`", `"""`, `'''`} {
			if strings.Count(line, quote)%2 == 1 {
				return true
			}
		}
	}
	return false
}

// importLines is a line that imports by name, where the order of those doesn't matter.
// Not one only for its effects.
var importLines = map[string]*regexp.Regexp{
	`(?i)\.[mc]?[jt]sx?$`: regexp.MustCompile(`^import\s+(type\s+)?(\w+|(\w+\s*,\s*)?(\{[\w\s,]*\}|\*\s+as\s+\w+))\s+from\s+('[^';]+'|"[^";]+");?$`),
	`(?i)\.(java|kts?)$`:  regexp.MustCompile(`^import\s+(static\s+)?[\w.]+(\.\*)?(\s+as\s+\w+)?;?$`),
	`(?i)\.cs$`:           regexp.MustCompile(`^using\s+[\w.]+;$`),
	`(?i)\.rs$`:           regexp.MustCompile(`^use\s+[\w:]+(::\{[\w:, ]+\})?;$`),
	`(?i)\.php$`:          regexp.MustCompile(`^use\s+[\w\\]+(\s+as\s+\w+)?;$`),
	`(?i)\.pyi?$`:         pythonImport,
}

var pythonImport = regexp.MustCompile(`^(?:from\s+([\w.]+)\s+)?import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)$`)

// styleImport is a line that imports a stylesheet, where the order can decide which rule wins.
var styleImport = regexp.MustCompile(`(?i)\.(css|scss|sass|less|styl)(\?[^'"]*)?['"];?$`)

func areImports(file string, lines []string) bool {
	for files, pattern := range importLines {
		if !regexp.MustCompile(files).MatchString(file) {
			continue
		}
		for _, line := range lines {
			if line = strings.TrimSpace(line); !pattern.MatchString(line) || styleImport.MatchString(line) {
				return false
			}
		}
		return pattern != pythonImport || !bindTwice(lines)
	}
	return false
}

// bindTwice is true for Python imports that give two things one name, which the last of
// them keeps.
func bindTwice(lines []string) bool {
	bound := map[string]string{}
	for _, line := range lines {
		found := pythonImport.FindStringSubmatch(strings.TrimSpace(line))
		for item := range strings.SplitSeq(found[2], ",") {
			fields := strings.Fields(item)
			name, _, _ := strings.Cut(fields[0], ".")
			what := name
			if len(fields) == 3 {
				name, what = fields[2], fields[0]
			}
			what = found[1] + " " + what
			if was, ok := bound[name]; ok && was != what {
				return true
			}
			bound[name] = what
		}
	}
	return false
}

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
	spacesFree := freelySpaced.MatchString(file) && !hasLongString(file, string(r.data))
	found := map[int]*Proposal{}
	for i, p := range r.parts {
		if p.conflict {
			found[i] = p.propose(file, spacesFree)
		}
	}
	return found
}

func (p raw) propose(file string, spacesFree bool) *Proposal {
	ours, theirs := written(p.ours), written(p.theirs)
	switch {
	case p.ours == p.theirs:
		return &Proposal{Take: Ours, Reason: "Both sides made the same change", Sure: true}
	case unix(p.ours) == unix(p.theirs):
		return &Proposal{Take: Ours, Reason: "Both sides made the same change, with different line endings", Sure: true}
	case slices.EqualFunc(ours, theirs, func(a, b string) bool { return strings.TrimSpace(a) == strings.TrimSpace(b) }):
		// After a backslash, a space can end what the line break wouldn't.
		if !spacesFree || slices.ContainsFunc(ours, func(line string) bool { return strings.HasSuffix(strings.TrimSpace(line), `\`) }) {
			return nil
		}
		return &Proposal{Take: Ours, Reason: "The sides differ only in whitespace", Sure: true}
	case slices.Equal(slices.Sorted(slices.Values(ours)), slices.Sorted(slices.Values(theirs))) && !slices.Equal(ours, theirs):
		// Lines at different depths belong to others, which the order decides.
		if slices.ContainsFunc(ours, func(line string) bool { return indent(line) != indent(ours[0]) }) {
			return nil
		}
		return &Proposal{Take: Ours, Reason: "The sides have the same lines in a different order", Sure: areImports(file, ours)}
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
