package diff

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
)

const LargeFileThreshold = 1 << 20

type LineKind int

const (
	LineContext LineKind = iota
	LineAdded
	LineRemoved
	// The three kinds below only appear in a conflicted file's diff.
	LineConflictOurs
	LineConflictTheirs
	// Marker lines, plus the base section diff3-style conflicts add.
	LineConflictMarker
)

type Line struct {
	Kind    LineKind
	OldLine int // 1-based; 0 if the line doesn't exist in the old file
	NewLine int // 1-based; 0 if the line doesn't exist in the new file
	Content string
	// Moved flags an added or removed line whose block was relocated unchanged.
	Moved bool
	// Which side of a conflicted file has the line; both for a line the sides
	// agree on, neither for a marker. Unset outside a conflicted diff.
	InOurs   bool
	InTheirs bool
}

type Hunk struct {
	Header   string
	OldStart int
	OldLines int
	NewStart int
	NewLines int
	Lines    []Line
	Raw      string // header + body lines, byte-for-byte, for StageHunk/UnstageHunk
}

type FileDiff struct {
	// Conflicted is set for git's combined diff of an unmerged file; line
	// numbers then count the working file (new) and our side (old).
	Conflicted bool
	OldPath    string
	NewPath    string
	Binary     bool
	TooLarge   bool
	SizeBytes  int64
	Hunks      []Hunk
}

func GetWorkingTreeDiff(ctx context.Context, repoPath, path string, force, ignoreWhitespace bool) (FileDiff, error) {
	if !force {
		if info, err := os.Stat(filepath.Join(repoPath, path)); err == nil && info.Size() > LargeFileThreshold {
			return FileDiff{TooLarge: true, SizeBytes: info.Size()}, nil
		}
	}
	fd, err := runStagingDiff(ctx, repoPath, diffArgs(nil, ignoreWhitespace, path))
	if err != nil || len(fd.Hunks) > 0 || fd.Binary || !isUntracked(ctx, repoPath, path) {
		return fd, err
	}
	return untrackedDiff(ctx, repoPath, path)
}

func isUntracked(ctx context.Context, repoPath, path string) bool {
	result, err := gitexec.RunIn(ctx, repoPath, "ls-files", "--others", "--exclude-standard", "--", ":(literal)"+path)
	return err == nil && strings.TrimSpace(result.Stdout) != ""
}

// untrackedDiff shows a file git doesn't track yet as entirely added. git
// diff --no-index exits 1 when there are differences, so that isn't failure.
func untrackedDiff(ctx context.Context, repoPath, path string) (FileDiff, error) {
	result, err := gitexec.Run(ctx, gitexec.Command{
		Dir:  repoPath,
		Args: []string{"diff", "--no-color", "--no-ext-diff", "--no-index", "--", "/dev/null", path},
	})
	if err != nil {
		return FileDiff{}, gitexec.WrapRunError(err)
	}
	if result.ExitCode > 1 {
		return FileDiff{}, gitexec.WrapResult(result)
	}
	return ParseUnifiedDiff(result.Stdout)
}

func GetIndexDiff(ctx context.Context, repoPath, path string, ignoreWhitespace bool) (FileDiff, error) {
	return runStagingDiff(ctx, repoPath, diffArgs([]string{"--cached"}, ignoreWhitespace, path))
}

// GetUnconvertedDiff is the index's diff, or else the working tree's, in the file's own
// text where a textconv filter would show something else in its place.
func GetUnconvertedDiff(ctx context.Context, repoPath, path string, staged bool) (FileDiff, error) {
	args := []string{"--no-textconv"}
	if staged {
		args = append(args, "--cached")
	}
	return runStagingDiff(ctx, repoPath, diffArgs(args, false, path))
}

// GetRenamedIndexDiff is GetIndexDiff for a staged rename: given both paths,
// git pairs them and shows only what changed, rather than the whole file as new.
func GetRenamedIndexDiff(ctx context.Context, repoPath, origPath, path string, ignoreWhitespace bool) (FileDiff, error) {
	return runStagingDiff(ctx, repoPath, diffArgs([]string{"--cached", "-M"}, ignoreWhitespace, origPath, path))
}

// An empty toRef compares fromRef against the working tree, not a second ref.
func GetRefDiff(ctx context.Context, repoPath, path, fromRef, toRef string, ignoreWhitespace bool) (FileDiff, error) {
	refs := []string{fromRef}
	if toRef != "" {
		refs = append(refs, toRef)
	}
	return runDiff(ctx, repoPath, diffArgs(refs, ignoreWhitespace, path))
}

// GetRangeDiff is GetRefDiff for a file that may have been renamed, given both
// its paths. An untracked file shows when env names an index that has it.
func GetRangeDiff(ctx context.Context, repoPath string, env []string, from, to, origPath, path string, ignoreWhitespace bool) (FileDiff, error) {
	revs := []string{"-M", from}
	if to != "" {
		revs = append(revs, to)
	}
	paths := []string{path}
	if origPath != "" {
		paths = append(paths, origPath)
	}
	args := diffArgs(revs, ignoreWhitespace, paths...)
	result, err := gitexec.RunChecked(ctx, gitexec.Command{Dir: repoPath, Env: env, Args: args})
	if err != nil {
		return FileDiff{}, err
	}
	return ParseUnifiedDiff(result.Stdout)
}

// GetRenameDiff compares a file across a commit that renamed or copied it.
func GetRenameDiff(ctx context.Context, repoPath, from, origPath, to, path string, ignoreWhitespace bool) (FileDiff, error) {
	fd, err := runDiff(ctx, repoPath, append(diffOptions(ignoreWhitespace), from+":"+origPath, to+":"+path))
	if err != nil {
		// A submodule's commit isn't here to compare.
		return GetRangeDiff(ctx, repoPath, nil, from, to, origPath, path, ignoreWhitespace)
	}
	fd.OldPath, fd.NewPath = origPath, path
	return fd, nil
}

// The prefixes are what HeaderPath takes off, whatever diff.noprefix or
// diff.mnemonicPrefix say.
func diffOptions(ignoreWhitespace bool) []string {
	// With it, a blank context line comes without its leading space.
	args := []string{"-c", "diff.suppressBlankEmpty=false", "diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "-U20"}
	if ignoreWhitespace {
		args = append(args, "--ignore-all-space")
	}
	return args
}

func diffArgs(revArgs []string, ignoreWhitespace bool, paths ...string) []string {
	args := append(append(diffOptions(ignoreWhitespace), revArgs...), "--")
	for _, path := range paths {
		// Without this, a name such as [id].tsx matches other files too.
		args = append(args, ":(literal)"+path)
	}
	return args
}

func runDiff(ctx context.Context, repoPath string, args []string) (FileDiff, error) {
	result, err := gitexec.RunIn(ctx, repoPath, args...)
	if err != nil {
		return FileDiff{}, err
	}
	return ParseUnifiedDiff(result.Stdout)
}

// runStagingDiff is runDiff with a hunk for each change that can be staged apart.
func runStagingDiff(ctx context.Context, repoPath string, args []string) (FileDiff, error) {
	fd, err := runDiff(ctx, repoPath, args)
	return splitHunks(fd), err
}

func StageHunk(ctx context.Context, repoPath, path, hunkText string) error {
	return applyHunk(ctx, repoPath, path, hunkText, applyOptions{cached: true})
}

func UnstageHunk(ctx context.Context, repoPath, path, hunkText string) error {
	return applyHunk(ctx, repoPath, path, hunkText, applyOptions{cached: true, reverse: true})
}

// DiscardHunk reverts one hunk in the working tree and leaves the index alone.
func DiscardHunk(ctx context.Context, repoPath, path, hunkText string) error {
	return applyHunk(ctx, repoPath, path, hunkText, applyOptions{reverse: true})
}

// DiscardStagedHunk reverts a staged hunk in both the index and the working
// tree. git apply is atomic, so if later unstaged edits touch the same lines
// it fails and changes nothing.
func DiscardStagedHunk(ctx context.Context, repoPath, path, hunkText string) error {
	return applyHunk(ctx, repoPath, path, hunkText, applyOptions{index: true, reverse: true})
}

type applyOptions struct {
	cached  bool
	index   bool
	reverse bool
}

func applyHunk(ctx context.Context, repoPath, path, hunkText string, opts applyOptions) error {
	hunkText = alignHunk(hunkText, opts.reverse)
	oldPath, newPath := patchPaths(ctx, repoPath, path, hunkText, opts)
	patch := "diff --git a/" + path + " b/" + path + "\n--- " + oldPath + "\n+++ " + newPath + "\n" + hunkText

	args := []string{"apply"}
	if opts.cached {
		args = append(args, "--cached")
	}
	if opts.index {
		args = append(args, "--index")
	}
	if opts.reverse {
		args = append(args, "--reverse")
	}
	args = append(args, "-")

	_, err := gitexec.RunChecked(ctx, gitexec.Command{
		Dir:   repoPath,
		Args:  args,
		Stdin: strings.NewReader(patch),
	})
	return err
}

// alignHunk starts both sides of a hunk where the side it's applied to has it. Git
// looks from the other side's start and takes the nearest match, and that start counts
// the file's other hunks, which aren't applied: in repeated text it finds the wrong copy.
func alignHunk(hunkText string, reverse bool) string {
	m := HunkHeader.FindStringSubmatchIndex(hunkText)
	if m == nil {
		return hunkText
	}
	oldStart, newStart := hunkText[m[2]:m[3]], hunkText[m[6]:m[7]]
	// A side with no lines starts at 0.
	if oldStart == "0" || newStart == "0" {
		return hunkText
	}
	if reverse {
		return hunkText[:m[2]] + newStart + hunkText[m[3]:]
	}
	return hunkText[:m[6]] + oldStart + hunkText[m[7]:]
}

// patchPaths names a side of the patch /dev/null when the file doesn't exist
// there and the hunk leaves that side empty, so git apply adds or removes the
// file instead of leaving an empty one behind (unstaging a new file's only
// hunk, staging a deletion). An existing empty file keeps its name.
func patchPaths(ctx context.Context, repoPath, path, hunkText string, opts applyOptions) (oldPath, newPath string) {
	oldPath, newPath = "a/"+path, "b/"+path
	m := HunkHeader.FindStringSubmatch(hunkText)
	if m == nil {
		return oldPath, newPath
	}
	// The hunk is HEAD→index for unstaging and discarding a staged hunk, and
	// index→working tree otherwise.
	headToIndex := opts.index || (opts.cached && opts.reverse)
	if m[1] == "0" && m[2] == "0" {
		exists := objectExists(ctx, repoPath, ":"+path)
		if headToIndex {
			exists = objectExists(ctx, repoPath, "HEAD:"+path)
		}
		if !exists {
			oldPath = "/dev/null"
		}
	}
	if m[3] == "0" && m[4] == "0" {
		exists := objectExists(ctx, repoPath, ":"+path)
		if !headToIndex {
			_, err := os.Lstat(filepath.Join(repoPath, path))
			exists = err == nil
		}
		if !exists {
			newPath = "/dev/null"
		}
	}
	return oldPath, newPath
}

func objectExists(ctx context.Context, repoPath, spec string) bool {
	_, err := gitexec.RunIn(ctx, repoPath, "cat-file", "-e", spec)
	return err == nil
}

// HunkHeader is a unified diff's "@@ -old,count +new,count @@" line.
var HunkHeader = regexp.MustCompile(`^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@`)

// Git prints a conflicted file as a two-parent combined diff (`diff --cc`).
var combinedHunkHeaderPattern = regexp.MustCompile(`^@@@ -(\d+)(?:,(\d+))? -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@@`)

type conflictRegion int

const (
	outsideConflict conflictRegion = iota
	inOurs
	inBase
	inTheirs
)

func ParseUnifiedDiff(output string) (FileDiff, error) {
	if strings.TrimSpace(output) == "" {
		return FileDiff{}, nil
	}

	p := &diffParser{}
	for _, line := range strings.Split(output, "\n") {
		handled, err := p.parseHeaderLine(line)
		if err != nil {
			return FileDiff{}, err
		}
		if handled || p.hunk == nil || line == "" {
			continue
		}
		if err := p.parseBodyLine(line); err != nil {
			return FileDiff{}, err
		}
	}
	p.finishHunk()
	markMovedLines(&p.fd)
	return p.fd, nil
}

type diffParser struct {
	fd        FileDiff
	hunk      *Hunk
	oldLineNo int
	newLineNo int
	region    conflictRegion
	// The current hunk's Raw, built up here: appending to a string line by
	// line made a 40,000-line diff take seconds to parse.
	raw strings.Builder
}

func (p *diffParser) startHunk(header string, m []string) {
	p.finishHunk()
	p.fd.Hunks = append(p.fd.Hunks, Hunk{
		Header:   header,
		OldStart: atoi(m[1]),
		OldLines: atoiOrDefault(m[2], 1),
		NewStart: atoi(m[3]),
		NewLines: atoiOrDefault(m[4], 1),
	})
	p.hunk = &p.fd.Hunks[len(p.fd.Hunks)-1]
	p.oldLineNo, p.newLineNo = p.hunk.OldStart, p.hunk.NewStart
	p.region = outsideConflict
	p.appendRaw(header)
}

func (p *diffParser) appendRaw(line string) {
	p.raw.WriteString(line)
	p.raw.WriteByte('\n')
}

func (p *diffParser) finishHunk() {
	if p.hunk != nil {
		p.hunk.Raw = p.raw.String()
		p.raw.Reset()
	}
}

// While a hunk still has lines to come, "--- x" is a removed "-- x" and
// "+++ x" an added "++ x", not a file header.
func (p *diffParser) oldLinesLeft() bool {
	return p.hunk != nil && p.oldLineNo < p.hunk.OldStart+p.hunk.OldLines
}

func (p *diffParser) newLinesLeft() bool {
	return p.hunk != nil && p.newLineNo < p.hunk.NewStart+p.hunk.NewLines
}

func (p *diffParser) parseHeaderLine(line string) (handled bool, err error) {
	switch {
	case strings.HasPrefix(line, "--- ") && !p.oldLinesLeft():
		p.fd.OldPath = HeaderPath(strings.TrimPrefix(line, "--- "))
		return true, nil
	case strings.HasPrefix(line, "+++ ") && !p.newLinesLeft():
		p.fd.NewPath = HeaderPath(strings.TrimPrefix(line, "+++ "))
		return true, nil
	case strings.HasPrefix(line, "@@ "):
		m := HunkHeader.FindStringSubmatch(line)
		if m == nil {
			return true, fmt.Errorf("malformed hunk header: %q", line)
		}
		p.startHunk(line, m)
		return true, nil
	case strings.HasPrefix(line, "@@@ "):
		m := combinedHunkHeaderPattern.FindStringSubmatch(line)
		if m == nil {
			return true, fmt.Errorf("malformed combined hunk header: %q", line)
		}
		p.startHunk(line, m)
		return true, nil
	case strings.HasPrefix(line, "diff --cc "):
		p.fd.Conflicted = true
		return true, nil
	case strings.HasPrefix(line, "\\"):
		if p.hunk != nil {
			p.appendRaw(line)
		}
		return true, nil // git's "no newline at end of file" marker, not content
	case strings.HasPrefix(line, "Binary files ") && strings.HasSuffix(line, " differ"):
		p.fd.Binary = true
		return true, nil
	case strings.HasPrefix(line, "diff --git "),
		strings.HasPrefix(line, "index "),
		strings.HasPrefix(line, "old mode "),
		strings.HasPrefix(line, "new mode "),
		strings.HasPrefix(line, "new file mode "),
		strings.HasPrefix(line, "deleted file mode "),
		strings.HasPrefix(line, "similarity index "),
		strings.HasPrefix(line, "rename from "),
		strings.HasPrefix(line, "rename to "),
		strings.HasPrefix(line, "copy from "),
		strings.HasPrefix(line, "copy to "):
		return true, nil
	}
	return false, nil
}

func (p *diffParser) parseBodyLine(line string) error {
	if p.fd.Conflicted {
		return p.parseCombinedBodyLine(line)
	}
	switch line[0] {
	case '+':
		p.hunk.Lines = append(p.hunk.Lines, Line{Kind: LineAdded, NewLine: p.newLineNo, Content: line[1:]})
		p.newLineNo++
	case '-':
		p.hunk.Lines = append(p.hunk.Lines, Line{Kind: LineRemoved, OldLine: p.oldLineNo, Content: line[1:]})
		p.oldLineNo++
	case ' ':
		p.hunk.Lines = append(p.hunk.Lines, Line{Kind: LineContext, OldLine: p.oldLineNo, NewLine: p.newLineNo, Content: line[1:]})
		p.oldLineNo++
		p.newLineNo++
	default:
		return fmt.Errorf("malformed diff line: %q", line)
	}
	p.appendRaw(line)
	return nil
}

// Each combined line has one column per parent: ' ' in that parent and the
// working file, '+' only in the working file, '-' only in that parent. Lines
// in the working file are classified by the conflict markers around them.
func (p *diffParser) parseCombinedBodyLine(line string) error {
	if len(line) < 2 {
		return fmt.Errorf("malformed combined diff line: %q", line)
	}
	ours, theirs, content := line[0], line[1], line[2:]
	p.appendRaw(line)
	if ours == '-' || theirs == '-' {
		l := Line{Kind: LineRemoved, Content: content, InOurs: ours == '-', InTheirs: theirs == '-'}
		if ours == '-' {
			l.OldLine = p.oldLineNo
			p.oldLineNo++
		}
		p.hunk.Lines = append(p.hunk.Lines, l)
		return nil
	}

	l := Line{Kind: LineContext, NewLine: p.newLineNo, Content: content, InOurs: ours == ' ', InTheirs: theirs == ' '}
	p.newLineNo++
	if ours == ' ' {
		l.OldLine = p.oldLineNo
		p.oldLineNo++
	}
	if region, isMarker := conflictMarkerRegion(content); isMarker && ours == '+' && theirs == '+' {
		l.Kind = LineConflictMarker
		p.region = region
	} else {
		switch p.region {
		case inOurs:
			l.Kind = LineConflictOurs
		case inTheirs:
			l.Kind = LineConflictTheirs
		case inBase:
			l.Kind = LineConflictMarker
		}
	}
	p.hunk.Lines = append(p.hunk.Lines, l)
	return nil
}

func conflictMarkerRegion(content string) (conflictRegion, bool) {
	switch {
	case strings.HasPrefix(content, "<<<<<<<"):
		return inOurs, true
	case strings.HasPrefix(content, "|||||||"):
		return inBase, true
	case strings.HasPrefix(content, "======="):
		return inTheirs, true
	case strings.HasPrefix(content, ">>>>>>>"):
		return outsideConflict, true
	}
	return outsideConflict, false
}

// HeaderPath is the file a "---" or "+++" line names, without its a/ or b/: ""
// for /dev/null. Git ends a name holding a space with a tab, and quotes one with
// special characters, non-ASCII included, in C style, which Go can read.
func HeaderPath(field string) string {
	field = strings.TrimSuffix(field, "\t")
	if strings.HasPrefix(field, `"`) {
		if unquoted, err := strconv.Unquote(field); err == nil {
			field = unquoted
		}
	}
	if field == "/dev/null" {
		return ""
	}
	if len(field) > 2 && (field[:2] == "a/" || field[:2] == "b/") {
		return field[2:]
	}
	return field
}

func atoi(s string) int {
	n, _ := strconv.Atoi(s)
	return n
}

func atoiOrDefault(s string, def int) int {
	if s == "" {
		return def
	}
	return atoi(s)
}
