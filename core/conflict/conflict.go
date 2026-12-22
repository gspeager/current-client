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
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gspeager/current-client/core/gitexec"
)

const mostBytes = 4 << 20

// A Part is a conflict, or the text before, between or after them. Line endings are
// all "\n", whatever the file's are.
type Part struct {
	Conflict bool
	// Text is what the file has here, outside a conflict.
	Text string
	// Each side's lines, as the index has them.
	Ours, Theirs string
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
	// binary, too large, a link or a submodule, or a side doesn't have it.
	Whole bool
}

// Take is what a conflict becomes.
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
	ours, theirs, base string
	hasBase            bool
}

type read struct {
	name    string
	mode    os.FileMode
	version string
	parts   []raw
	whole   bool
}

func Read(ctx context.Context, repoPath, path string) (File, error) {
	r, err := readFile(ctx, repoPath, path)
	if err != nil || r.whole {
		return File{Whole: r.whole, Version: r.version}, err
	}
	file := File{Version: r.version}
	proposals := r.proposals(path)
	for i, p := range r.parts {
		file.Parts = append(file.Parts, Part{
			Conflict: p.conflict, Text: unix(p.text),
			Ours: unix(p.ours), Theirs: unix(p.theirs), Base: unix(p.base), HasBase: p.hasBase,
			Proposal: proposals[i],
		})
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
	return replace(r.name, content, r.mode)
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
// the file as it was.
func replace(name, content string, mode os.FileMode) error {
	temp, err := os.CreateTemp(filepath.Dir(name), ".current-client-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	_, err = temp.WriteString(content)
	if err = errors.Join(err, temp.Chmod(mode), temp.Close()); err != nil {
		return err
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
	hash := sha256.Sum256(append([]byte(version+"\x00"), data...))
	r.version = hex.EncodeToString(hash[:])
	// A carriage return of its own isn't a line ending, and a text field would make it one.
	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 || strings.Contains(unix(string(data)), "\r") {
		r.whole = true
		return r, nil
	}
	size, err := markerSize(ctx, repoPath, path)
	if err != nil {
		return r, err
	}
	var side [4]string
	for stage := 1; stage <= 3; stage++ {
		if stages[stage] == "" {
			continue
		}
		result, err := gitexec.RunIn(ctx, repoPath, "cat-file", "blob", stages[stage])
		if err != nil {
			return r, err
		}
		side[stage] = result.Stdout
	}
	r.parts = split(string(data), size, side[2], side[3])
	if stages[1] != "" {
		addBase(ctx, repoPath, r.parts, side[2], side[1], side[3])
	}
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

// markerSize is how many characters Git's conflict markers have in the file.
func markerSize(ctx context.Context, repoPath, path string) (int, error) {
	result, err := gitexec.RunIn(ctx, repoPath, "check-attr", "-z", "conflict-marker-size", "--", path)
	if err != nil {
		return 0, err
	}
	if fields := strings.Split(result.Stdout, "\x00"); len(fields) > 2 {
		if size, err := strconv.Atoi(fields[2]); err == nil && size > 0 {
			return size, nil
		}
	}
	return 7, nil
}

// split finds each conflict by its markers, and takes one only if its sides are in the
// index's versions, in order. So lines that only look like markers stay text.
func split(content string, size int, ours, theirs string) []raw {
	all := lines(content)
	left, right := &side{text: unix(ours)}, &side{text: unix(theirs)}
	var parts []raw
	start := 0
	for i := 0; i < len(all); i++ {
		if !marks(all[i], '<', size) {
			continue
		}
		p, end := region(all, i, size, left, right)
		if end == 0 {
			continue
		}
		if start < i {
			parts = append(parts, raw{text: strings.Join(all[start:i], "")})
		}
		// Git ends the last line inside a conflict, even where the side doesn't.
		if end == len(all) {
			p.ours, p.theirs = left.ending(p.ours), right.ending(p.theirs)
		}
		parts = append(parts, p)
		start, i = end, end-1
	}
	if start < len(all) {
		parts = append(parts, raw{text: strings.Join(all[start:], "")})
	}
	return parts
}

// How far to look for a conflict's own middle and end among lines that look like them.
const (
	mostEnds    = 4
	mostMiddles = 16
)

// region is the conflict opened at from, and the line after it, or 0 when it isn't one.
func region(all []string, from, size int, left, right *side) (raw, int) {
	var middles []int
	ends := 0
	for at := from + 1; at < len(all) && ends < mostEnds; at++ {
		if marks(all[at], '=', size) && len(middles) < mostMiddles {
			middles = append(middles, at)
		}
		if !marks(all[at], '>', size) {
			continue
		}
		ends++
		for _, middle := range middles {
			oursEnd := middle
			for i := from + 1; i < middle; i++ {
				if marks(all[i], '|', size) {
					oursEnd = i
					break
				}
			}
			p := raw{
				conflict: true, text: strings.Join(all[from:at+1], ""),
				ours: strings.Join(all[from+1:oursEnd], ""), theirs: strings.Join(all[middle+1:at], ""),
			}
			if oursEnd < middle {
				p.base, p.hasBase = strings.Join(all[oursEnd+1:middle], ""), true
			}
			leftEnd, inOurs := left.find(p.ours)
			rightEnd, inTheirs := right.find(p.theirs)
			if inOurs && inTheirs {
				// The file's own text, such as a page about conflicts.
				if holds(left.text, p.text) && holds(right.text, p.text) {
					return raw{}, 0
				}
				left.at, right.at = leftEnd, rightEnd
				return p, at + 1
			}
		}
	}
	return raw{}, 0
}

// marks says whether a line is a marker of exactly that size.
func marks(line string, mark byte, size int) bool {
	line = strings.TrimRight(line, "\r\n")
	if len(line) < size || strings.Trim(line[:size], string(mark)) != "" {
		return false
	}
	return len(line) == size || line[size] == ' '
}

// side is one side's version, read as far as the last conflict found in it.
type side struct {
	text string
	at   int
}

// find is where the lines end in what's left of the side.
func (s *side) find(block string) (end int, ok bool) {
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
func (s *side) ending(block string) string {
	if block == "" || s.at < len(s.text) || strings.HasSuffix(s.text, "\n") {
		return block
	}
	return strings.TrimSuffix(strings.TrimSuffix(block, "\n"), "\r")
}

// addBase finds what conflicts without a base in their markers started from, by merging
// the index's versions again. It's left out where that isn't certain.
func addBase(ctx context.Context, repoPath string, parts []raw, ours, base, theirs string) {
	var missing []*raw
	for i := range parts {
		if parts[i].conflict && !parts[i].hasBase {
			missing = append(missing, &parts[i])
		}
	}
	if len(missing) == 0 {
		return
	}
	merged, err := mergeAgain(ctx, repoPath, ours, base, theirs)
	if err != nil {
		return
	}
	for i, p := range missing {
		for n := 1; ; n++ {
			runs := runsOf(merged, n, base)
			var found []raw
			for _, m := range runs {
				if holds(m.ours, p.ours) && holds(m.theirs, p.theirs) {
					found = append(found, m)
				}
			}
			if len(found) > 1 && len(runs) == len(missing) && holds(runs[i].ours, p.ours) && holds(runs[i].theirs, p.theirs) {
				found = []raw{runs[i]}
			}
			if len(found) == 1 {
				p.base, p.hasBase = found[0].base, true
			}
			if len(found) > 0 || len(runs) == 0 {
				break
			}
		}
	}
}

// remerged is a conflict of a merge with its base, and the text before it.
type remerged struct {
	raw
	before string
}

// Git makes one conflict of two with this many lines between them or fewer, but not
// where it's asked for the base too.
const joinedWithin = 3

// runsOf is each run of n conflicts that Git would have made one of.
func runsOf(merged []remerged, n int, base string) []raw {
	var runs []raw
next:
	for i := 0; i+n <= len(merged); i++ {
		run := merged[i].raw
		for _, m := range merged[i+1 : i+n] {
			if len(lines(m.before)) > joinedWithin {
				continue next
			}
			run.ours += m.before + m.ours
			run.theirs += m.before + m.theirs
			run.base += m.before + m.base
		}
		// It isn't there where both sides made the same change in between.
		if n == 1 || holds(base, run.base) {
			runs = append(runs, run)
		}
	}
	return runs
}

func holds(all, block string) bool {
	_, ok := (&side{text: unix(all)}).find(block)
	return ok
}

// Longer than any marker a file is likely to have.
const ownMarkers = 61

func mergeAgain(ctx context.Context, repoPath, ours, base, theirs string) ([]remerged, error) {
	dir, err := os.MkdirTemp("", "current-client-conflict-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	args := []string{"merge-file", "-p", "-q", "--diff3", "--marker-size=" + strconv.Itoa(ownMarkers)}
	for i, content := range []string{ours, base, theirs} {
		name := filepath.Join(dir, strconv.Itoa(i))
		if err := os.WriteFile(name, []byte(unix(content)), 0o600); err != nil {
			return nil, err
		}
		args = append(args, name)
	}
	// It exits with the number of conflicts, up to 127.
	result, err := gitexec.Run(ctx, gitexec.Command{Dir: repoPath, Args: args})
	if err != nil {
		return nil, err
	}
	if result.ExitCode > 127 {
		return nil, gitexec.WrapResult(result)
	}
	parts := split(result.Stdout, ownMarkers, ours, theirs)
	var conflicts []remerged
	before := ""
	for _, p := range parts {
		if p.conflict {
			conflicts = append(conflicts, remerged{raw: p, before: before})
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
