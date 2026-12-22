// Package moved finds code a change removes in one place and adds in another,
// in the same file or not, edited on the way or not.
package moved

import (
	"context"
	"regexp"
	"slices"
	"strings"
	"unicode"

	"github.com/gspeager/current-client/core/diff"
	"github.com/gspeager/current-client/core/filekind"
	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/snapshot"
)

const (
	// A file this large is read as binary, so one is never held in memory.
	largestFile = "1m"
	// A line in more places than this says nothing about where it came from.
	mostPlaces = 4
	// Edited lines between two unchanged ones of the same block, at most.
	widestEdit = 6
	// What a block needs to count: this many telling lines, with this many
	// letters and digits between them.
	fewestTelling = 2
	fewestLetters = 30
	// The letters and digits that make a line telling.
	tellingLetters = 10
)

// Place is where a block starts: in the file before the change for the end it
// left, and after it for the end it went to.
type Place struct {
	// Path is the file's name now, or its last one when it's gone.
	Path string `json:"path"`
	// OrigPath is its name before, for a renamed file.
	OrigPath string `json:"origPath"`
	Line     int    `json:"line"`
}

// Run is lines that are the same at both ends, but for their indentation.
type Run struct {
	From  int `json:"from"`
	To    int `json:"to"`
	Lines int `json:"lines"`
}

// Block's runs are in order. What's between two of them was edited.
type Block struct {
	From    Place `json:"from"`
	To      Place `json:"to"`
	Runs    []Run `json:"runs"`
	Moved   int   `json:"moved"`
	Changed int   `json:"changed"`
}

type Report struct {
	Moved   int `json:"moved"`
	Changed int `json:"changed"`
	// Blocks are in the order of the files they went to.
	Blocks []Block `json:"blocks"`
}

// Reading moves is no reason to download anything. Git older than 2.45 ignores this.
const noFetch = "GIT_NO_LAZY_FETCH=1"

// Find reads the blocks moved in what `git diff` compares given args, such as
// two commits. Lockfiles and generated files are left out. A partial clone that
// lacks a version of a file has no blocks.
func Find(ctx context.Context, repoPath string, env []string, args ...string) (Report, error) {
	removed, added, err := changedLines(ctx, repoPath, env, args)
	if err == nil {
		err = markKept(ctx, repoPath, env, args, removed, added)
	}
	if err != nil {
		if ctx.Err() == nil && git.PartialClone(ctx, repoPath) {
			return Report{Blocks: []Block{}}, nil
		}
		return Report{}, err
	}
	return find(removed, added), nil
}

func changedLines(ctx context.Context, repoPath string, env, args []string) (removed, added []line, err error) {
	output, err := gitexec.OutputIn(ctx, repoPath, append([]string{noFetch}, env...), append([]string{
		"-c", "core.quotepath=off", "-c", "core.bigFileThreshold=" + largestFile, "diff",
		"-U0", "-M", "--no-color", "--no-ext-diff", "--no-textconv", "--no-relative", "--submodule=short",
		"--inter-hunk-context=0", "--src-prefix=a/", "--dst-prefix=b/",
	}, append(args, "--")...)...)
	if err != nil {
		return nil, nil, err
	}
	diff.EachChangedLine(output, func(l diff.ChangedLine) {
		p := l.NewPath
		if p == "" {
			p = l.OldPath
		}
		if kind := filekind.Of(p); kind == filekind.Lockfile || kind == filekind.Generated {
			return
		}
		raw := l.Text
		l.Text = strings.TrimSpace(raw)
		if l.Added {
			added = append(added, line{ChangedLine: l, raw: raw, letters: letters(l.Text)})
		} else {
			removed = append(removed, line{ChangedLine: l, raw: raw, letters: letters(l.Text)})
		}
	}, nil)
	return removed, added, nil
}

// Staged is what the index moves from HEAD.
func Staged(ctx context.Context, repoPath string) (Report, error) {
	return Find(ctx, repoPath, nil, "--cached")
}

// Unstaged is what the working tree moves from the index, untracked files
// included. A file that was renamed is two files here, as it is until it's staged.
func Unstaged(ctx context.Context, repoPath string) (Report, error) {
	return withWorkingTree(ctx, repoPath, func(tree string) []string {
		// Git compares a tree with the index only from the tree's side.
		return []string{"--no-renames", "--cached", "-R", tree}
	})
}

// Uncommitted is what's moved from a commit to the working tree.
func Uncommitted(ctx context.Context, repoPath, from string) (Report, error) {
	return withWorkingTree(ctx, repoPath, func(tree string) []string { return []string{from, tree} })
}

func withWorkingTree(ctx context.Context, repoPath string, args func(tree string) []string) (Report, error) {
	env, discard := git.ScratchWrites(ctx, repoPath)
	defer discard()
	env = append(env, noFetch)
	tree, _, err := snapshot.WorkingTree(ctx, repoPath, env)
	if err != nil {
		return Report{}, err
	}
	return Find(ctx, repoPath, env, args(tree)...)
}

type line struct {
	diff.ChangedLine
	raw     string
	letters int
	// kept is for a line that stayed where it was with another indentation.
	kept bool
}

// markKept marks the lines that a diff blind to whitespace doesn't show. That diff is
// only read when a file has a telling line on both sides, indented differently.
func markKept(ctx context.Context, repoPath string, env, args []string, removed, added []line) error {
	gone, came := indentedIn(removed, added), indentedIn(added, removed)
	telling := func(i int) bool { return removed[i].letters >= tellingLetters }
	if !slices.ContainsFunc(gone, telling) {
		return nil
	}
	stillGone, stillCame, err := changedLines(ctx, repoPath, env, append([]string{"--ignore-all-space"}, args...))
	if err != nil {
		return err
	}
	mark := func(lines []line, at []int, changed []line) {
		type place struct {
			old, new string
			line     int
		}
		places := map[place]bool{}
		for _, l := range changed {
			places[place{l.OldPath, l.NewPath, l.Line}] = true
		}
		for _, i := range at {
			l := lines[i]
			lines[i].kept = !places[place{l.OldPath, l.NewPath, l.Line}]
		}
	}
	mark(removed, gone, stillGone)
	mark(added, came, stillCame)
	return nil
}

// indentedIn is the lines that others has in the same file with another indentation.
func indentedIn(lines, others []line) []int {
	type text struct{ path, text string }
	raws := map[text][]string{}
	for _, l := range others {
		if at := (text{l.NewPath, l.Text}); l.Text != "" && !slices.Contains(raws[at], l.raw) {
			raws[at] = append(raws[at], l.raw)
		}
	}
	var found []int
	for i, l := range lines {
		if slices.ContainsFunc(raws[text{l.NewPath, l.Text}], func(raw string) bool { return raw != l.raw }) {
			found = append(found, i)
		}
	}
	return found
}

// follows is whether lines[i] comes straight after lines[i-1].
func follows(lines []line, i int) bool {
	return i > 0 && i < len(lines) && lines[i].Hunk == lines[i-1].Hunk
}

// match is n lines from removed[i] that are the same as those from added[j].
type match struct {
	i, j, n, letters int
}

func find(removed, added []line) Report {
	matches := settle(allMatches(removed, added), removed, added)
	report := Report{Blocks: []Block{}}
	places := newPlaces(removed, added)
	for _, chain := range chains(matches, removed, added) {
		if block, ok := places.block(chain); ok {
			report.Moved += block.Moved
			report.Changed += block.Changed
			report.Blocks = append(report.Blocks, block)
		}
	}
	return report
}

// allMatches is every longest run of lines the two have in common that holds a
// telling line. Runs can overlap.
func allMatches(removed, added []line) []match {
	at := map[string][]int{}
	for i, l := range removed {
		if l.letters >= tellingLetters {
			at[l.Text] = append(at[l.Text], i)
		}
	}
	same := func(i, j int) bool {
		return removed[i].Text == added[j].Text && removed[i].Hunk != added[j].Hunk
	}
	var matches []match
	// How far the last run found went in added, by how far apart its ends are.
	reached := map[int]int{}
	for j, l := range added {
		if len(at[l.Text]) > mostPlaces {
			continue
		}
		for _, i := range at[l.Text] {
			if !same(i, j) || reached[j-i] > j {
				continue
			}
			from, to := 0, 1
			for follows(removed, i-from) && follows(added, j-from) && same(i-from-1, j-from-1) {
				from++
			}
			for follows(removed, i+to) && follows(added, j+to) && same(i+to, j+to) {
				to++
			}
			reached[j-i] = j + to
			matches = append(matches, match{i: i - from, j: j - from, n: from + to})
		}
	}
	return matches
}

// settle gives each line to the longest run that has it, so no line moves twice.
// A run of lines that stayed where they were takes them the same way, so a repeated
// line isn't a move, and a line that new code happens to share is still moved.
func settle(matches []match, removed, added []line) []match {
	for k := range matches {
		matches[k].letters = lettersIn(removed, matches[k])
	}
	stayed := append(keptRuns(removed, func(at int) match { return match{i: at, j: -1} }),
		keptRuns(added, func(at int) match { return match{i: -1, j: at} })...)
	matches = append(stayed, matches...)
	slices.SortStableFunc(matches, func(a, b match) int { return b.letters - a.letters })
	goneFrom, cameTo := make([]bool, len(removed)), make([]bool, len(added))
	var settled []match
	for _, m := range matches {
		if m.i < 0 || m.j < 0 {
			for k := range m.n {
				if m.j < 0 {
					goneFrom[m.i+k] = true
				} else {
					cameTo[m.j+k] = true
				}
			}
			continue
		}
		free := func(k int) bool {
			return !goneFrom[m.i+k] && !cameTo[m.j+k]
		}
		start := 0
		for start < m.n && (!free(start) || removed[m.i+start].Text == "") {
			start++
		}
		end := start
		for end < m.n && free(end) {
			end++
		}
		for end > start && removed[m.i+end-1].Text == "" {
			end--
		}
		if end == start {
			continue
		}
		m = match{i: m.i + start, j: m.j + start, n: end - start}
		for k := range m.n {
			goneFrom[m.i+k], cameTo[m.j+k] = true, true
		}
		settled = append(settled, m)
	}
	slices.SortFunc(settled, func(a, b match) int { return a.j - b.j })
	return settled
}

// keptRuns is the runs of kept lines of one file, which may go on past unchanged ones.
func keptRuns(lines []line, starting func(at int) match) []match {
	var runs []match
	for i, l := range lines {
		if !l.kept {
			continue
		}
		if i == 0 || !lines[i-1].kept || lines[i-1].NewPath != l.NewPath {
			runs = append(runs, starting(i))
		}
		runs[len(runs)-1].n++
		runs[len(runs)-1].letters += l.letters
	}
	return runs
}

// chains joins the runs an edit split, in order.
func chains(matches []match, removed, added []line) [][]match {
	apart := func(lines []line, from, to int) (int, bool) {
		return to - from, to >= from && to-from <= widestEdit && lines[from-1].Hunk == lines[to].Hunk
	}
	var out [][]match
	// The chains that end close enough to go on. A run from elsewhere can sit in an
	// edit, so there can be several.
	var open []int
	for _, m := range matches {
		joined := false
		open = slices.DeleteFunc(open, func(c int) bool {
			last := out[c][len(out[c])-1]
			return m.j-(last.j+last.n) > widestEdit
		})
		for k := len(open) - 1; k >= 0 && !joined; k-- {
			c := open[k]
			last := out[c][len(out[c])-1]
			gone, near := apart(removed, last.i+last.n, m.i)
			came, close := apart(added, last.j+last.n, m.j)
			if near && close && gone+came > 0 {
				out[c] = append(append(out[c], between(last, m, removed, added)...), m)
				joined = true
			}
		}
		if !joined {
			open = append(open, len(out))
			out = append(out, []match{m})
		}
	}
	return out
}

// between is the short lines, such as a closing brace, that an edit left as they
// were and that couldn't start a run of their own.
func between(before, after match, removed, added []line) []match {
	var kept []match
	i := before.i + before.n
	for j := before.j + before.n; j < after.j; j++ {
		for k := i; k < after.i; k++ {
			if removed[k].Text != added[j].Text || removed[k].Text == "" || removed[k].kept || added[j].kept {
				continue
			}
			if last := len(kept) - 1; last >= 0 && kept[last].i+kept[last].n == k && kept[last].j+kept[last].n == j {
				kept[last].n++
			} else {
				kept = append(kept, match{i: k, j: j, n: 1})
			}
			i = k + 1
			break
		}
	}
	return kept
}

// places counts how many lines of the change have a text.
type places struct {
	removed, added     []line
	goneFrom, cameInto map[string]int
}

func newPlaces(removed, added []line) places {
	p := places{removed, added, map[string]int{}, map[string]int{}}
	for _, l := range removed {
		p.goneFrom[l.Text]++
	}
	for _, l := range added {
		p.cameInto[l.Text]++
	}
	return p
}

func (p places) telling(l line) bool {
	return l.letters >= tellingLetters && p.goneFrom[l.Text] <= mostPlaces && p.cameInto[l.Text] <= mostPlaces && !common(l.Text)
}

// block is false for a chain too slight to say its lines moved.
func (p places) block(chain []match) (Block, bool) {
	first := chain[0]
	b := Block{From: place(p.removed[first.i]), To: place(p.added[first.j])}
	telling, weight := map[string]bool{}, 0
	for k, m := range chain {
		if k > 0 {
			last := chain[k-1]
			b.Changed += max(m.i-(last.i+last.n), m.j-(last.j+last.n))
		}
		b.Moved += m.n
		b.Runs = append(b.Runs, Run{From: p.removed[m.i].Line, To: p.added[m.j].Line, Lines: m.n})
		for _, l := range p.removed[m.i : m.i+m.n] {
			if p.telling(l) && !telling[l.Text] {
				telling[l.Text] = true
				weight += l.letters
			}
		}
	}
	return b, len(telling) >= fewestTelling && weight >= fewestLetters && b.Moved >= b.Changed
}

func place(l line) Place {
	p := Place{Path: l.NewPath, Line: l.Line}
	if p.Path == "" {
		p.Path = l.OldPath
	} else if l.OldPath != "" && l.OldPath != l.NewPath {
		p.OrigPath = l.OldPath
	}
	return p
}

// Lines many files share whatever moved: imports, a name on its own as in a
// list of imported names, and what opens or closes one.
var commonLine = regexp.MustCompile(`^(import|from|using|use|package|require|include|export \* from|@import|@use|@forward|#include|#import)\b` +
	`|^(const|let|var) .*\brequire\(` +
	`|^\} from ` +
	`|^([\w.]+ )?"[^"\s]+"$` +
	`|^(type )?\w+( as \w+)?,?$`)

func common(text string) bool {
	return commonLine.MatchString(text)
}

func lettersIn(lines []line, m match) int {
	n := 0
	for _, l := range lines[m.i : m.i+m.n] {
		n += l.letters
	}
	return n
}

func letters(text string) int {
	n := 0
	for _, r := range text {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			n++
		}
	}
	return n
}
