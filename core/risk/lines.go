package risk

import (
	"context"
	"fmt"
	"runtime"
	"strconv"
	"strings"
	"sync"

	"github.com/gspeager/current-client/core/diff"
)

type addedLine struct {
	path string
	line int
	text string
}

type changedLines struct {
	added   []addedLine
	removed []addedLine
}

// newlyAdded leaves out a line that was removed elsewhere in the change, so
// moving code doesn't repeat what it already held.
func (l changedLines) newlyAdded() []addedLine {
	return unmatched(l.added, l.removed)
}

// newlyRemoved leaves out a line that was added again elsewhere in the change.
func (l changedLines) newlyRemoved() []addedLine {
	return unmatched(l.removed, l.added)
}

func unmatched(lines, others []addedLine) []addedLine {
	counts := map[string]int{}
	for _, line := range others {
		counts[strings.TrimSpace(line.text)]++
	}
	var kept []addedLine
	for _, line := range lines {
		text := strings.TrimSpace(line.text)
		if counts[text] > 0 {
			counts[text]--
			continue
		}
		kept = append(kept, line)
	}
	return kept
}

// core.bigFileThreshold makes Git write a file over the limit as binary, so one is
// never held in memory. The other options pin down what a user's setting would change.
func diffArgs(command string, args ...string) []string {
	return append([]string{
		"-c", "core.quotepath=off", "-c", fmt.Sprintf("core.bigFileThreshold=%d", largeFileBytes-1), command,
		"-U0", "-M", "--no-color", "--no-ext-diff", "--no-textconv", "--no-relative", "--submodule=short",
		"--inter-hunk-context=0", "--src-prefix=a/", "--dst-prefix=b/",
	}, args...)
}

func (c change) lines(ctx context.Context) (changedLines, error) {
	output, err := c.run(ctx, "", diffArgs("diff", c.diff...)...)
	if err != nil {
		return changedLines{}, err
	}
	var lines changedLines
	parseLines(output, func(line addedLine, added bool) {
		if added {
			lines.added = append(lines.added, line)
		} else {
			lines.removed = append(lines.removed, line)
		}
	}, nil)
	return lines, nil
}

// parseLines calls each with every line of a -U0 diff, under its file's new name
// unless it's deleted. other is given the lines between diffs, which git log
// writes.
func parseLines(output string, each func(line addedLine, added bool), other func(line string)) {
	count := func(text string) int {
		if text == "" {
			return 1
		}
		n, _ := strconv.Atoi(text)
		return n
	}
	// Counting a hunk's lines keeps an added "++ x", which the diff shows as
	// "+++ x", or a removed "-- x", from reading as a file header.
	oldPath, newPath := "", ""
	oldLine, oldLeft, newLine, newLeft := 0, 0, 0, 0
	for line := range strings.SplitSeq(output, "\n") {
		switch {
		case oldLeft > 0 && strings.HasPrefix(line, "-"):
			file := newPath
			if file == "" {
				file = oldPath
			}
			each(addedLine{file, oldLine, strings.TrimSuffix(line[1:], "\r")}, false)
			oldLine++
			oldLeft--
		case newLeft > 0 && strings.HasPrefix(line, "+"):
			each(addedLine{newPath, newLine, strings.TrimSuffix(line[1:], "\r")}, true)
			newLine++
			newLeft--
		case strings.HasPrefix(line, "--- "):
			oldPath = diff.HeaderPath(strings.TrimPrefix(line, "--- "))
		case strings.HasPrefix(line, "+++ "):
			newPath = diff.HeaderPath(strings.TrimPrefix(line, "+++ "))
		case strings.HasPrefix(line, "@@ "):
			if match := diff.HunkHeader.FindStringSubmatch(line); match != nil {
				oldLine, _ = strconv.Atoi(match[1])
				oldLeft = count(match[2])
				newLine, _ = strconv.Atoi(match[3])
				newLeft = count(match[4])
			}
		case other != nil:
			other(line)
		}
	}
}

func scanLines(lines []addedLine, secrets, markers bool) (findings []Finding, values map[string]bool) {
	values = map[string]bool{}
	var matches [][]secretMatch
	if secrets {
		matches = secretsInAll(lines)
	}
	for i, line := range lines {
		if markers && (strings.HasPrefix(line.text, "<<<<<<< ") || strings.HasPrefix(line.text, ">>>>>>> ")) {
			findings = append(findings, Finding{Rule: RuleConflictMarker, Path: line.path, Line: line.line, Message: "Conflict marker left in."})
		}
		if !secrets {
			continue
		}
		for _, match := range matches[i] {
			values[match.secret] = true
			findings = append(findings, Finding{Rule: RuleSecret, Path: line.path, Line: line.line, Message: match.message()})
		}
	}
	return findings, values
}

// secretsInAll shares the lines among the processors: matching hundreds of
// patterns against each line is most of a large change's time.
func secretsInAll(lines []addedLine) [][]secretMatch {
	rules := loadSecretRules()
	matches := make([][]secretMatch, len(lines))
	workers := runtime.GOMAXPROCS(0)
	var wg sync.WaitGroup
	for worker := range workers {
		wg.Go(func() {
			for i := worker; i < len(lines); i += workers {
				matches[i] = rules.secretsIn(lines[i])
			}
		})
	}
	wg.Wait()
	return matches
}

func (r secretRules) secretsIn(line addedLine) []secretMatch {
	if len(line.text) > longestLineScanned || r.pathIgnored(line.path) {
		return nil
	}
	return r.scanLine(line.path, line.text)
}

func (m secretMatch) message() string {
	return fmt.Sprintf("Looks like %s: %s", strings.ReplaceAll(m.rule, "-", " "), m.masked)
}

// removedSecrets finds secrets a commit of the range added that its total change
// no longer has. tooMany means there are too many commits to look.
func removedSecrets(ctx context.Context, c change, head string, left map[string]bool) (findings []Finding, tooMany bool, err error) {
	commits := c.from + ".." + head
	count, err := c.run(ctx, "", "rev-list", "--count", commits)
	if err != nil {
		return nil, false, err
	}
	if n, _ := strconv.Atoi(strings.TrimSpace(count)); n < 2 && c.to == head || n > mostCommits {
		return nil, n > mostCommits, nil
	}
	added, err := secretsAdded(ctx, c, commits)
	if err != nil {
		return nil, false, err
	}
	for _, a := range added {
		if !left[a.secret] {
			findings = append(findings, Finding{
				Rule:    RuleSecret,
				Path:    a.Path,
				Message: fmt.Sprintf("%s, added in %s and removed since.", a.Message, a.short),
			})
		}
	}
	return findings, false, nil
}

// CommitSecret is a secret a commit adds, at its line in that commit.
type CommitSecret struct {
	Commit  string `json:"commit"`
	Path    string `json:"path"`
	Line    int    `json:"line"`
	Message string `json:"message"`
}

type addedSecret struct {
	CommitSecret
	short  string
	secret string
}

// AddedSecrets is what the commits of a range add that looks like a secret.
type AddedSecrets struct {
	// Found stops at mostFindings; Count is all of them.
	Found []CommitSecret `json:"found"`
	Count int            `json:"count"`
	// CommitsNotRead is past mostCommits, where none are read.
	CommitsNotRead bool `json:"commitsNotRead"`
}

// PushSecrets finds the secrets the commits a push sends add, even one a later
// commit removed, and those the commits a force-push drops added, which were
// published already. One in both is listed only as published.
func PushSecrets(ctx context.Context, repoPath string, send, dropped []string) (sent, published AddedSecrets, err error) {
	c := change{repoPath: repoPath}
	known := map[string]bool{}
	published = AddedSecrets{Found: []CommitSecret{}}
	if len(dropped) > 0 {
		if published, err = c.addedSecrets(ctx, dropped, known); err != nil {
			return AddedSecrets{}, AddedSecrets{}, err
		}
	}
	sent, err = c.addedSecrets(ctx, send, known)
	return sent, published, err
}

// addedSecrets leaves out the values in known, and adds those it finds.
func (c change) addedSecrets(ctx context.Context, revs []string, known map[string]bool) (AddedSecrets, error) {
	found := AddedSecrets{Found: []CommitSecret{}}
	count, err := c.run(ctx, "", append([]string{"rev-list", "--count"}, revs...)...)
	if err != nil {
		return found, err
	}
	if n, _ := strconv.Atoi(strings.TrimSpace(count)); n > mostCommits {
		found.CommitsNotRead = true
		return found, nil
	}
	added, err := secretsAdded(ctx, c, revs...)
	if err != nil {
		return found, err
	}
	var values []string
	for _, a := range added {
		if known[a.secret] {
			continue
		}
		values = append(values, a.secret)
		if found.Count++; len(found.Found) < mostFindings {
			found.Found = append(found.Found, a.CommitSecret)
		}
	}
	for _, v := range values {
		known[v] = true
	}
	return found, nil
}

// secretsAdded is each secret a commit of revs adds, once per file, from the
// oldest commit that adds it. One the commit also removes was moved, not added.
// A merge shows what its resolution added with --remerge-diff (Git 2.36);
// before that, merges show nothing.
func secretsAdded(ctx context.Context, c change, revs ...string) ([]addedSecret, error) {
	log := func(merges ...string) (string, error) {
		return c.run(ctx, "", diffArgs("log", append(append([]string{"-p", "--reverse", "--format=%x01%H %h"}, merges...), revs...)...)...)
	}
	output, err := log("--remerge-diff")
	if err != nil {
		output, err = log()
	}
	if err != nil {
		return nil, err
	}
	var lines []addedLine
	var commitOf []string
	commit := ""
	removed := map[string]*strings.Builder{}
	parseLines(output, func(line addedLine, added bool) {
		if added {
			lines = append(lines, line)
			commitOf = append(commitOf, commit)
			return
		}
		if removed[commit] == nil {
			removed[commit] = &strings.Builder{}
		}
		removed[commit].WriteString(line.text + "\n")
	}, func(line string) {
		if shas, ok := strings.CutPrefix(line, "\x01"); ok {
			commit = shas
		}
	})
	var added []addedSecret
	seen := map[string]bool{}
	for i, matches := range secretsInAll(lines) {
		for _, match := range matches {
			key := lines[i].path + "\x00" + match.secret
			if seen[key] {
				continue
			}
			if text := removed[commitOf[i]]; text != nil && strings.Contains(text.String(), match.secret) {
				continue
			}
			seen[key] = true
			full, short, _ := strings.Cut(commitOf[i], " ")
			added = append(added, addedSecret{
				CommitSecret: CommitSecret{Commit: full, Path: lines[i].path, Line: lines[i].line, Message: match.message()},
				short:        short,
				secret:       match.secret,
			})
		}
	}
	return added, nil
}
