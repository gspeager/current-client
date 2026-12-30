// Package conflict splits a conflicted file into its conflicts and the text around
// them, and writes back what was chosen for each.
package conflict

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
)

// A file with more than this has no parts.
const (
	mostBytes     = 4 << 20
	mostConflicts = 1000
)

// A Part is a conflict, or the text before, between or after them. Line endings are
// all "\n", whatever the file's are.
type Part struct {
	Conflict bool
	// Text is what the file has here, outside a conflict.
	Text string
	// Markers is the lines of Text that look like conflict markers and are in neither
	// side, such as those of a conflict edited by hand.
	Markers []string
	// Each side's lines, as the index has them.
	Ours, Theirs string
	// Line is where Text, or Ours in a conflict, starts in the file on disk, from 1,
	// and TheirsLine where Theirs does.
	Line, TheirsLine int
	// Base is the lines both sides started from. HasBase is false when they can't be
	// told, such as for a file both sides added.
	Base    string
	HasBase bool
	// Proposal is how a rule would settle the conflict, or nil.
	Proposal *Proposal
}

type File struct {
	// Version changes with the file on disk and with either side.
	Version string
	Parts   []Part
	// Whole means there are no parts to choose between, only one side or the other: it's
	// binary, too large, a link or a submodule, a side doesn't have it, Git doesn't
	// merge it, or its conflicts can't be told from its text.
	Whole bool
}

type Take string

const (
	Ours        Take = "ours"
	Theirs      Take = "theirs"
	OursFirst   Take = "ours-theirs"
	TheirsFirst Take = "theirs-ours"
	// Text is a Choice's own text, for a conflict or the text around them.
	Text Take = "text"
)

type Choice struct {
	Part int
	Take Take
	Text string
}

var ErrChanged = &gitexec.AppError{Message: "This file changed on disk after it was read here, so nothing was written."}

// raw is a part with the bytes the file has for it.
type raw struct {
	conflict           bool
	text               string
	markers            []string
	ours, theirs, base string
	hasBase            bool
}

type read struct {
	name    string
	mode    os.FileMode
	data    []byte
	version string
	side    [4]string
	parts   []raw
	whole   bool
	hasBase bool
}

func Read(ctx context.Context, repoPath, path string) (File, error) {
	r, err := readFile(ctx, repoPath, path)
	if err != nil || r.whole {
		return File{Whole: r.whole, Version: r.version}, err
	}
	if r.hasBase {
		addBase(ctx, repoPath, r.parts, r.side)
	}
	file := File{Version: r.version}
	proposals := r.proposals(path)
	next := 1
	for i, p := range r.parts {
		part := Part{
			Conflict: p.conflict, Text: unix(p.text), Markers: p.markers,
			Ours: unix(p.ours), Theirs: unix(p.theirs), Base: unix(p.base), HasBase: p.hasBase,
			Line: next, Proposal: proposals[i],
		}
		next += len(lines(p.text))
		if p.conflict {
			// Past the first marker, and back from the last one.
			part.Line++
			part.TheirsLine = next - 1 - len(lines(p.theirs))
		}
		file.Parts = append(file.Parts, part)
	}
	return file, nil
}

// Write replaces the chosen parts in the file on disk, leaving every other byte as it
// is, and stages nothing. version is what Read gave; ErrChanged means the file is no
// longer that.
func Write(ctx context.Context, repoPath, path, version string, choices []Choice) error {
	r, err := readFile(ctx, repoPath, path)
	if err != nil {
		return err
	}
	if r.whole || r.version != version {
		return ErrChanged
	}
	content, err := r.with(path, choices)
	if err != nil {
		return err
	}
	return replace(r.name, string(r.data), content, r.mode)
}

// with is the file's content with what was chosen.
func (r read) with(path string, choices []Choice) (string, error) {
	chosen := map[int]Choice{}
	for _, c := range choices {
		if c.Part < 0 || c.Part >= len(r.parts) || c.Take != Text && !r.parts[c.Part].conflict {
			return "", fmt.Errorf("no conflict %d in %s", c.Part, path)
		}
		chosen[c.Part] = c
	}
	var pieces []string
	for i, p := range r.parts {
		c, ok := chosen[i]
		if !ok {
			pieces = append(pieces, p.text)
			continue
		}
		switch c.Take {
		case Ours:
			pieces = append(pieces, p.ours)
		case Theirs:
			pieces = append(pieces, p.theirs)
		case OursFirst:
			pieces = append(pieces, p.ours, p.theirs)
		case TheirsFirst:
			pieces = append(pieces, p.theirs, p.ours)
		case Text:
			pieces = append(pieces, p.edited(c.Text, r.ending()))
		default:
			return "", fmt.Errorf("unknown choice %q", c.Take)
		}
	}
	return joined(pieces, r.ending()), nil
}

// joined ends each piece's last line where more follows.
func joined(pieces []string, ending string) string {
	var out strings.Builder
	open := false
	for _, piece := range pieces {
		if piece == "" {
			continue
		}
		if open {
			out.WriteString(ending)
		}
		out.WriteString(piece)
		open = !strings.HasSuffix(piece, "\n")
	}
	return out.String()
}

// edited is text with the file's line endings. Lines it still shares with the start
// and end of the part keep their own.
func (p raw) edited(text, ending string) string {
	text = unix(text)
	if p.conflict {
		return strings.ReplaceAll(text, "\n", ending)
	}
	was, now := lines(p.text), lines(text)
	start := 0
	for start < len(was) && start < len(now) && unix(was[start]) == now[start] {
		start++
	}
	end := 0
	for end < len(was)-start && end < len(now)-start && unix(was[len(was)-1-end]) == now[len(now)-1-end] {
		end++
	}
	middle := strings.Join(now[start:len(now)-end], "")
	return strings.Join(was[:start], "") + strings.ReplaceAll(middle, "\n", ending) + strings.Join(was[len(was)-end:], "")
}

// ending is the line ending most of the file has.
func (r read) ending() string {
	all, windows := 0, 0
	for _, p := range r.parts {
		all += strings.Count(p.text, "\n")
		windows += strings.Count(p.text, "\r\n")
	}
	if windows*2 > all {
		return "\r\n"
	}
	return "\n"
}

// replace writes beside the file and then renames, so a full disk or a crash leaves
// the file as it was. It's left alone too when it's no longer what it was.
func replace(name, was, content string, mode os.FileMode) error {
	temp, err := os.CreateTemp(filepath.Dir(name), ".current-client-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	_, err = temp.WriteString(content)
	if err = errors.Join(err, temp.Chmod(mode), temp.Close()); err != nil {
		return err
	}
	if now, err := os.ReadFile(name); err != nil || string(now) != was {
		return ErrChanged
	}
	return os.Rename(temp.Name(), name)
}

func readFile(ctx context.Context, repoPath, path string) (read, error) {
	local := filepath.FromSlash(path)
	if !filepath.IsLocal(local) {
		return read{}, errors.New("path is outside the repository")
	}
	r := read{name: filepath.Join(repoPath, local)}
	stages, version, err := unmerged(ctx, repoPath, path)
	if err != nil {
		return r, err
	}
	r.version = version
	info, err := os.Lstat(r.name)
	if err != nil || !info.Mode().IsRegular() || info.Size() > mostBytes || stages[2] == "" || stages[3] == "" {
		r.whole = true
		return r, nil
	}
	r.mode = info.Mode().Perm()
	data, err := os.ReadFile(r.name)
	if err != nil {
		return r, err
	}
	r.data = data
	hash := sha256.Sum256(append([]byte(version+"\x00"), data...))
	r.version = hex.EncodeToString(hash[:])
	// A carriage return of its own isn't a line ending, and a text field would make it one.
	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 || strings.Contains(unix(string(data)), "\r") {
		r.whole = true
		return r, nil
	}
	size, merges, err := git.MergeAttributes(ctx, repoPath, path)
	if err != nil {
		return r, err
	}
	if !merges {
		r.whole = true
		return r, nil
	}
	for stage := 1; stage <= 3; stage++ {
		if stages[stage] == "" {
			continue
		}
		result, err := gitexec.RunIn(ctx, repoPath, "cat-file", "blob", stages[stage])
		if err != nil {
			return r, err
		}
		r.side[stage] = result.Stdout
	}
	again := sync.OnceValue(func() []raw {
		var all []raw
		for _, style := range []string{"merge", "diff3", "zdiff3"} {
			// An older Git doesn't know every style.
			if conflicts, err := mergeAgain(ctx, repoPath, style, r.side); err == nil {
				for _, m := range conflicts {
					all = append(all, m.raw)
				}
			}
		}
		return all
	})
	parts, ok := split(string(data), size, r.side, again)
	conflicts := 0
	for _, p := range parts {
		if p.conflict {
			conflicts++
		}
	}
	r.parts, r.whole = parts, !ok || conflicts > mostConflicts
	r.hasBase = stages[1] != ""
	return r, nil
}

// unmerged is the path's object at each stage, "" where a stage is missing or isn't an
// ordinary file.
func unmerged(ctx context.Context, repoPath, path string) (stages [4]string, version string, err error) {
	result, err := gitexec.RunIn(ctx, repoPath, "ls-files", "-u", "-z", "--", ":(literal)"+path)
	if err != nil {
		return stages, "", err
	}
	for entry := range strings.SplitSeq(result.Stdout, "\x00") {
		// "<mode> <sha> <stage>\t<path>"
		about, name, _ := strings.Cut(entry, "\t")
		fields := strings.Fields(about)
		if len(fields) != 3 || name != path {
			continue
		}
		version += about + "\n"
		stage, err := strconv.Atoi(fields[2])
		if err == nil && stage >= 1 && stage <= 3 && strings.HasPrefix(fields[0], "100") {
			stages[stage] = fields[1]
		}
	}
	if version == "" {
		return stages, "", &gitexec.AppError{Message: "This file is no longer conflicted."}
	}
	return stages, version, nil
}

// split finds each conflict by its markers, and takes one only if its sides are in the
// index's versions, in order. So lines that only look like markers stay text. again is
// the conflicts of the same merge with markers nothing else looks like, for where the
// file can be read in more than one way. ok is false when that doesn't settle it.
func split(content string, size int, side [4]string, again func() []raw) (parts []raw, ok bool) {
	all := lines(content)
	left, right, base := &version{text: unix(side[2])}, &version{text: unix(side[3])}, &version{text: unix(side[1])}
	start, conflicts := 0, 0
	// One of theirs can open what looks like a conflict, once the merge put a line of each
	// side in it.
	sidesHaveMarkers := slices.ContainsFunc(append(lines(left.text), lines(right.text)...), func(line string) bool { return marks(line, '<', size) })
	text := func(end int) {
		if start < end {
			parts = append(parts, raw{text: strings.Join(all[start:end], ""), markers: markersIn(all[start:end], size, left, right)})
		}
	}
	for i := 0; i < len(all); i++ {
		if !marks(all[i], '<', size) {
			continue
		}
		found, certain := regions(all, i, size, left, right, base)
		if !certain || sidesHaveMarkers && len(found) > 0 {
			found = nil
			for _, m := range again() {
				if one, ok := m.at(all, i, size); ok && !slices.Contains(found, one) {
					found = append(found, one)
				}
			}
			if len(found) != 1 {
				return nil, false
			}
		}
		if len(found) == 0 {
			continue
		}
		if conflicts++; conflicts > mostMerged {
			return nil, false
		}
		text(i)
		p := found[0].raw(all)
		left.at, _ = left.find(p.ours)
		right.at, _ = right.find(p.theirs)
		// Git ends the last line inside a conflict, even where the side doesn't.
		if found[0].end == len(all) {
			p.ours, p.theirs = left.ending(p.ours), right.ending(p.theirs)
		}
		parts = append(parts, p)
		start, i = found[0].end, found[0].end-1
	}
	text(len(all))
	return parts, true
}

// markersIn is the lines that look like markers and that neither side has.
func markersIn(text []string, size int, left, right *version) []string {
	var found []string
	for _, line := range text {
		line = strings.TrimRight(line, "\r\n")
		if strings.ContainsFunc("<|=>", func(mark rune) bool { return marks(line, byte(mark), size) }) &&
			!slices.Contains(found, line) && !holds(left.text, line+"\n") && !holds(right.text, line+"\n") {
			found = append(found, line)
		}
	}
	return found
}

// region is where a conflict's markers are, and the line after it. bar is middle when
// there's no base.
type region struct{ from, bar, middle, end int }

func (r region) raw(all []string) raw {
	between := func(from, to int) string { return strings.Join(all[from:to], "") }
	p := raw{conflict: true, text: between(r.from, r.end), ours: between(r.from+1, r.bar), theirs: between(r.middle+1, r.end-1)}
	if r.bar < r.middle {
		p.base, p.hasBase = between(r.bar+1, r.middle), true
	}
	return p
}

// How many lines that look like markers a conflict is searched for before it's
// compared with the merge instead.
const mostLikeMarkers = 16

// regions is the conflicts that the one opened at from can be. certain is false when
// there can be others or there's more than one.
func regions(all []string, from, size int, left, right, base *version) (found []region, certain bool) {
	seen := 0
	// A longer block isn't in a side either once a shorter one isn't.
	ours := func(end int) bool {
		_, ok := left.find(strings.Join(all[from+1:end], ""))
		return ok
	}
	for bar := from + 1; bar < len(all); bar++ {
		based := marks(all[bar], '|', size)
		if !based && !marks(all[bar], '=', size) {
			continue
		}
		if !ours(bar) {
			break
		}
		for middle := bar; middle < len(all); middle++ {
			if !marks(all[middle], '=', size) {
				continue
			}
			if _, ok := base.find(strings.Join(all[min(bar+1, middle):middle], "")); !ok {
				break
			}
			if seen++; seen > mostLikeMarkers {
				return nil, false
			}
			for at := middle + 1; at < len(all); at++ {
				if !marks(all[at], '>', size) {
					continue
				}
				if _, ok := right.find(strings.Join(all[middle+1:at], "")); !ok {
					break
				}
				one := region{from, bar, middle, at + 1}
				// The file's own text, such as a page about conflicts.
				if whole := strings.Join(all[from:at+1], ""); holds(left.text, whole) || holds(right.text, whole) {
					return nil, true
				}
				found = append(found, one)
			}
			if !based {
				break
			}
		}
	}
	return found, len(found) < 2
}

// at is where the lines from a marker on are this conflict's, with its sides and base.
func (p raw) at(all []string, from, size int) (region, bool) {
	at := from + 1
	next := func(block string, mark byte) bool {
		for _, line := range lines(block) {
			if at >= len(all) || strings.TrimRight(all[at], "\r\n") != strings.TrimRight(line, "\r\n") {
				return false
			}
			at++
		}
		return at < len(all) && marks(all[at], mark, size)
	}
	found := region{from: from}
	if start := at; p.hasBase && next(p.ours, '|') {
		found.bar = at
		at++
		if !next(p.base, '=') {
			return region{}, false
		}
	} else if at = start; next(p.ours, '=') {
		found.bar = at
	} else {
		return region{}, false
	}
	found.middle = at
	at++
	ok := next(p.theirs, '>')
	found.end = at + 1
	return found, ok
}

// marks says whether a line is a marker of exactly that size.
func marks(line string, mark byte, size int) bool {
	line = strings.TrimRight(line, "\r\n")
	if len(line) < size || strings.Trim(line[:size], string(mark)) != "" {
		return false
	}
	return len(line) == size || line[size] == ' '
}

// version is one side's text, read as far as the last conflict found in it.
type version struct {
	text string
	at   int
}

// find is where the lines end in what's left of the side.
func (s *version) find(block string) (end int, ok bool) {
	block = unix(block)
	for at := s.at; at <= len(s.text); at++ {
		i := strings.Index(s.text[at:], strings.TrimSuffix(block, "\n"))
		if i < 0 {
			return 0, false
		}
		at += i
		end = at + len(block)
		switch {
		case block == "":
			return at, true
		case at > 0 && s.text[at-1] != '\n':
		case end <= len(s.text) && s.text[end-1] == '\n':
			return end, true
		case at < len(s.text) && strings.TrimSuffix(s.text[at:], "\n") == strings.TrimSuffix(block, "\n"):
			return len(s.text), true
		}
	}
	return 0, false
}

// ending is a last block without the line ending its side doesn't have.
func (s *version) ending(block string) string {
	open := strings.TrimSuffix(strings.TrimSuffix(block, "\n"), "\r")
	if block == "" || strings.HasSuffix(s.text, "\n") || !strings.HasSuffix("\n"+s.text, "\n"+unix(open)) {
		return block
	}
	return open
}

// addBase finds what conflicts without a base in their markers started from, by merging
// the index's versions again. It's left out where that isn't certain.
func addBase(ctx context.Context, repoPath string, parts []raw, side [4]string) {
	var missing []*raw
	for i := range parts {
		if parts[i].conflict && !parts[i].hasBase {
			missing = append(missing, &parts[i])
		}
	}
	if len(missing) == 0 {
		return
	}
	merged, err := mergeAgain(ctx, repoPath, "diff3", side)
	if err != nil {
		return
	}
	all := joinableIn(merged)
	for i, p := range missing {
		runs := all.holding(unix(p.ours), unix(p.theirs))
		if len(runs) > 1 && len(merged) == len(missing) {
			runs = slices.DeleteFunc(runs, func(r run) bool { return r.first != i })
		}
		// Nor is a run there where both sides made the same change in between.
		if len(runs) == 1 && runs[0].isAll(p) && (runs[0].count == 1 || holds(side[1], runs[0].base)) {
			p.base, p.hasBase = runs[0].base, true
		}
	}
}

// remerged is a conflict of a merge with its base, and the text before it.
type remerged struct {
	raw
	before string
}

// A merge with more conflicts than this isn't compared with the file.
const mostMerged = 5000

// joinable is every conflict of a merge and the lines between them. Git makes one of
// those that are close together, but not where it's asked for the base too. Each has a
// start and an end in ours, theirs and base.
type joinable struct {
	text         [3]string
	starts, ends [][3]int
}

func joinableIn(merged []remerged) joinable {
	var j joinable
	var text [3]strings.Builder
	for _, m := range merged {
		var start, end [3]int
		for k, block := range []string{m.ours, m.theirs, m.base} {
			text[k].WriteString(m.before)
			start[k] = text[k].Len()
			text[k].WriteString(block)
			end[k] = text[k].Len()
		}
		j.starts, j.ends = append(j.starts, start), append(j.ends, end)
	}
	for k := range text {
		j.text[k] = text[k].String()
	}
	return j
}

type run struct {
	first, count       int
	ours, theirs, base string
}

// isAll is false where Git made two conflicts of the run, so that what each started from
// isn't known. It leaves out lines both sides start or end with.
func (r run) isAll(p *raw) bool {
	ours, theirs := lines(r.ours), lines(r.theirs)
	for len(ours) > 0 && len(theirs) > 0 && ours[0] == theirs[0] {
		ours, theirs = ours[1:], theirs[1:]
	}
	for len(ours) > 0 && len(theirs) > 0 && ours[len(ours)-1] == theirs[len(theirs)-1] {
		ours, theirs = ours[:len(ours)-1], theirs[:len(theirs)-1]
	}
	return len(lines(p.ours)) >= len(ours) && len(lines(p.theirs)) >= len(theirs)
}

// holding is the runs of the fewest conflicts that have the lines on each side.
func (j joinable) holding(ours, theirs string) []run {
	var runs []run
	for from := range j.starts {
		for to := from; to < len(j.ends); to++ {
			count := to - from + 1
			if len(runs) > 0 && count > runs[0].count {
				break
			}
			// The lines go from the run's first conflict to its last, so what's between
			// those can't be longer.
			if count > 2 && (j.ends[to-1][0]-j.starts[from+1][0] > len(ours) || j.ends[to-1][1]-j.starts[from+1][1] > len(theirs)) {
				break
			}
			block := func(k int) string { return j.text[k][j.starts[from][k]:j.ends[to][k]] }
			// A last line can be without its ending.
			if len(block(0))+1 < len(ours) || len(block(1))+1 < len(theirs) || !holds(block(0), ours) || !holds(block(1), theirs) {
				continue
			}
			if len(runs) > 0 && count < runs[0].count {
				runs = nil
			}
			runs = append(runs, run{from, count, block(0), block(1), block(2)})
			break
		}
	}
	return runs
}

func holds(all, block string) bool {
	_, ok := (&version{text: unix(all)}).find(block)
	return ok
}

// Longer than any marker a file is likely to have.
const ownMarkers = 61

func mergeAgain(ctx context.Context, repoPath, style string, side [4]string) ([]remerged, error) {
	dir, err := os.MkdirTemp("", "current-client-conflict-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	names := []string{filepath.Join(dir, "ours"), filepath.Join(dir, "base"), filepath.Join(dir, "theirs")}
	for i, stage := range []int{2, 1, 3} {
		if err := os.WriteFile(names[i], []byte(unix(side[stage])), 0o600); err != nil {
			return nil, err
		}
	}
	merge := func(options ...string) (gitexec.Result, error) {
		args := []string{"-c", "merge.conflictStyle=" + style, "merge-file", "-p", "-q", "--marker-size=" + strconv.Itoa(ownMarkers)}
		return gitexec.Run(ctx, gitexec.Command{Dir: repoPath, Args: append(append(args, options...), names...)})
	}
	// It exits with the number of conflicts, up to 127. Merging uses histogram, which
	// merge-file can only be asked for since Git 2.44.
	result, err := merge("--diff-algorithm=histogram")
	if err == nil && result.ExitCode > 127 {
		result, err = merge()
	}
	if err != nil {
		return nil, err
	}
	if result.ExitCode > 127 {
		return nil, gitexec.WrapResult(result)
	}
	parts, ok := split(result.Stdout, ownMarkers, side, func() []raw { return nil })
	if !ok {
		return nil, errors.New("the merge can be read in more than one way")
	}
	var conflicts []remerged
	before := ""
	for _, p := range parts {
		if p.conflict {
			conflicts = append(conflicts, remerged{raw: p, before: before})
			before = ""
		} else {
			before = p.text
		}
	}
	return conflicts, nil
}

func unix(text string) string {
	return strings.ReplaceAll(text, "\r\n", "\n")
}

func lines(text string) []string {
	all := strings.SplitAfter(text, "\n")
	if all[len(all)-1] == "" {
		all = all[:len(all)-1]
	}
	return all
}
