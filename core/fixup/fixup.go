// Package fixup finds which of a branch's own commits an uncommitted hunk belongs
// to, and commits the hunk as a fixup of it, for git.PlanTidy to fold in.
package fixup

import (
	"context"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/gspeager/current-client/core/diff"
	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/snapshot"
)

// A file with more separate edits than this has no targets: each is an argument.
const mostRanges = 500

const filesAtOnce = 4

// Target is a hunk and the commit it belongs to.
type Target struct {
	Path string
	// ID is the hunk's text, hashed, so a hunk that has changed since isn't taken for it.
	ID      string
	Hunk    diff.Hunk
	SHA     string
	Subject string
}

// Pick is a target chosen to be fixed up.
type Pick struct {
	Path string
	ID   string
	SHA  string
}

var (
	errChanged = &gitexec.AppError{Message: "The changes or the branch have moved on. Nothing more was fixed up."}
	errHook    = &gitexec.AppError{Message: "A hook changed lines the next fixup is in."}
	errTooNear = &gitexec.AppError{Message: "The staged changes in this file are too near this hunk to leave out. Commit or unstage them first."}
)

// Branch is the commits a fixup can go to: the current branch's own, not on any
// remote, that Tidy up history would fold it into.
type Branch struct {
	repoPath   string
	head, base string
	// The commit a fixup of each goes to, which for a fixup is the one it names.
	into map[string]git.TidyCommit
}

// Read is the current branch, with nowhere to fix up into while Git is in the
// middle of something that a commit would finish. Nor in a partial clone, where
// finding who wrote a line can download old versions of the file.
func Read(ctx context.Context, repoPath string) (Branch, error) {
	branch := Branch{repoPath: repoPath}
	if _, err := gitexec.RunIn(ctx, repoPath, "symbolic-ref", "-q", "HEAD"); err != nil {
		return branch, nil
	}
	if op, err := git.OperationInProgress(ctx, repoPath); err != nil || op != git.ConflictNone {
		return branch, err
	}
	if squashed, err := git.SquashedSubjects(ctx, repoPath); err != nil || len(squashed) > 0 {
		return branch, err
	}
	if _, err := git.ResolveCommit(ctx, repoPath, "HEAD"); err != nil || git.PartialClone(ctx, repoPath) {
		return branch, nil
	}
	plan, err := git.TidyCommits(ctx, repoPath)
	if err != nil || plan.HasMerges {
		return branch, err
	}
	branch.head, branch.base = plan.Head, plan.Base
	unpushed, err := gitexec.OutputIn(ctx, repoPath, nil, "rev-list", "HEAD", "--not", "--remotes")
	if err != nil {
		return branch, err
	}
	own := map[string]bool{}
	for sha := range strings.FieldsSeq(unpushed) {
		own[sha] = true
	}
	// A fixup names its commit by subject, so two with the same one can't be told apart.
	named := map[string][]git.TidyCommit{}
	for _, commit := range plan.Commits {
		named[commit.Subject] = append(named[commit.Subject], commit)
	}
	branch.into = map[string]git.TidyCommit{}
	for _, commit := range plan.Commits {
		if into := named[original(commit.Subject)]; len(into) == 1 && own[commit.SHA] && own[into[0].SHA] {
			branch.into[commit.SHA] = into[0]
		}
	}
	return branch, nil
}

func original(subject string) string {
	for {
		rest, fixup := strings.CutPrefix(subject, "fixup! ")
		if !fixup {
			if rest, fixup = strings.CutPrefix(subject, "squash! "); !fixup {
				return subject
			}
		}
		subject = rest
	}
}

// Targets is the files' hunks whose every changed or removed line was last written
// by one of the branch's commits, or by its fixups. staged is for what's staged,
// rather than what isn't.
func (b Branch) Targets(ctx context.Context, paths []string, staged bool) ([]Target, error) {
	if len(b.into) == 0 {
		return nil, nil
	}
	files, errs := make([]*file, len(paths)), make([]error, len(paths))
	slots := make(chan struct{}, filesAtOnce)
	var wg sync.WaitGroup
	for i, path := range paths {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			files[i], errs[i] = b.file(ctx, path, staged)
		})
	}
	wg.Wait()
	var targets []Target
	for _, f := range files {
		if f != nil {
			targets = append(targets, f.targets...)
		}
	}
	return targets, errors.Join(errs...)
}

type file struct {
	headMode, indexMode string
	// The index's object, which moves on as hunks are staged.
	object string
	head   string
	// What the hunks change.
	old     string
	targets []Target
}

// file is nil for one that isn't text in both HEAD and the index.
func (b Branch) file(ctx context.Context, path string, staged bool) (*file, error) {
	index, err := gitexec.RunIn(ctx, b.repoPath, "ls-files", "-s", "-z", "--", ":(literal)"+path)
	if err != nil {
		return nil, err
	}
	head, err := gitexec.RunIn(ctx, b.repoPath, "ls-tree", "-z", "HEAD", "--", path)
	if err != nil {
		return nil, err
	}
	// "<mode> <object> <stage>\t<path>" and "<mode> <type> <object>\t<path>".
	inIndex, inHead := strings.Fields(index.Stdout), strings.Fields(head.Stdout)
	if len(inIndex) < 4 || len(inHead) < 4 || inIndex[2] != "0" ||
		!strings.HasPrefix(inIndex[0], "100") || !strings.HasPrefix(inHead[0], "100") {
		return nil, nil
	}
	f := &file{headMode: inHead[0], indexMode: inIndex[0], object: inIndex[1]}
	if f.head, err = b.blob(ctx, inHead[2]); err != nil {
		return nil, err
	}
	var changes diff.FileDiff
	if staged {
		f.old = f.head
		changes, err = diff.GetIndexDiff(ctx, b.repoPath, path, false)
	} else {
		if f.old, err = b.blob(ctx, inIndex[1]); err != nil {
			return nil, err
		}
		changes, err = diff.GetWorkingTreeDiff(ctx, b.repoPath, path, true, false)
	}
	if err != nil || changes.Binary {
		return nil, err
	}
	// A deleted file, or an emptied one, isn't put back together from its hunk.
	if slices.ContainsFunc(changes.Hunks, func(hunk diff.Hunk) bool { return hunk.NewStart == 0 }) {
		return nil, nil
	}
	if ok, err := b.whole(ctx, path, f, changes.Hunks, staged); err != nil || !ok {
		return nil, err
	}
	writers, err := b.writers(ctx, path, f.old, changes.Hunks)
	if err != nil {
		return nil, err
	}
	for _, hunk := range changes.Hunks {
		if commit, ok := b.target(hunk, writers); ok {
			sum := sha256.Sum256([]byte(hunk.Raw))
			f.targets = append(f.targets, Target{
				Path: path, ID: hex.EncodeToString(sum[:]), Hunk: hunk, SHA: commit.SHA, Subject: commit.Subject,
			})
		}
	}
	return f, nil
}

// whole says whether the hunks are the file's own text. A textconv filter shows
// something else in its place, which mustn't be committed.
func (b Branch) whole(ctx context.Context, path string, f *file, hunks []diff.Hunk, staged bool) (bool, error) {
	content, err := apply(f.old, hunks)
	if err != nil {
		return false, nil
	}
	want := f.object
	if !staged {
		if want, err = gitexec.OutputIn(ctx, b.repoPath, nil, "hash-object", "--", path); err != nil {
			return false, err
		}
	}
	id := sha1.New()
	if len(want) == sha256.Size*2 {
		id = sha256.New()
	}
	fmt.Fprintf(id, "blob %d\x00%s", len(content), content)
	return hex.EncodeToString(id.Sum(nil)) == want, nil
}

func (b Branch) blob(ctx context.Context, object string) (string, error) {
	result, err := gitexec.RunIn(ctx, b.repoPath, "cat-file", "blob", object)
	return result.Stdout, err
}

func (b Branch) target(hunk diff.Hunk, writers map[int]string) (git.TidyCommit, bool) {
	var into git.TidyCommit
	for _, line := range hunk.Lines {
		if line.Kind != diff.LineRemoved {
			continue
		}
		commit, ok := b.into[writers[line.OldLine]]
		if !ok || (into.SHA != "" && into.SHA != commit.SHA) {
			return git.TidyCommit{}, false
		}
		into = commit
	}
	return into, into.SHA != ""
}

// writers is the commit that last wrote each removed line of content, the file as
// it is before the hunks. A line that's only staged has none.
func (b Branch) writers(ctx context.Context, path, content string, hunks []diff.Hunk) (map[int]string, error) {
	var ranges []string
	from, to := 0, 0
	end := func() {
		if from > 0 {
			ranges = append(ranges, fmt.Sprintf("-L%d,%d", from, to))
		}
	}
	for _, hunk := range hunks {
		for _, line := range hunk.Lines {
			if line.Kind != diff.LineRemoved {
				continue
			}
			if from == 0 || line.OldLine != to+1 {
				end()
				from = line.OldLine
			}
			to = line.OldLine
		}
	}
	end()
	if len(ranges) == 0 || len(ranges) > mostRanges {
		return nil, nil
	}
	dir, err := os.MkdirTemp("", "current-client-fixup")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	before := filepath.Join(dir, "before")
	if err := os.WriteFile(before, []byte(content), 0o600); err != nil {
		return nil, err
	}
	// Git can't be given a commit to start from along with the contents before 2.41,
	// only one to stop at.
	args := append([]string{"blame", "--porcelain", "--ignore-revs-file=", "--contents", before}, ranges...)
	if b.base != "" {
		args = append(args, "^"+b.base)
	}
	result, err := gitexec.RunIn(ctx, b.repoPath, append(args, "--", path)...)
	if err != nil {
		return nil, err
	}
	writers := map[int]string{}
	for line := range strings.Lines(result.Stdout) {
		// "<commit> <line there> <line here> …", among "author …" and the like.
		if fields := strings.Fields(line); line[0] != '\t' && len(fields) >= 3 && len(fields[0]) >= 40 {
			if at, err := strconv.Atoi(fields[2]); err == nil {
				writers[at] = fields[0]
			}
		}
	}
	return writers, nil
}

var committing sync.Mutex

// Commit makes a fixup commit for each commit picked, of the hunks picked for it.
// What else is staged stays staged, and the working tree isn't touched. The hunks
// are refused if they or their commits have changed since they were read.
func Commit(ctx context.Context, repoPath string, staged bool, picks []Pick) error {
	// Two at once would share Git's file for the message, and the index.
	committing.Lock()
	defer committing.Unlock()
	branch, err := Read(ctx, repoPath)
	if err != nil {
		return err
	}
	files := map[string]*file{}
	var commits []string
	for _, pick := range picks {
		if _, read := files[pick.Path]; !read {
			if files[pick.Path], err = branch.file(ctx, pick.Path, staged); err != nil {
				return err
			}
		}
		if f := files[pick.Path]; f == nil || !slices.ContainsFunc(f.targets, pick.is) {
			return errChanged
		}
		if !slices.Contains(commits, pick.SHA) {
			commits = append(commits, pick.SHA)
		}
	}

	dir, err := os.MkdirTemp("", "current-client-fixup")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	c := committer{repoPath: repoPath, dir: dir, staged: staged, head: branch.head}
	// The commit is made from an index of its own, so nothing else that's staged is in it.
	if c.env, err = snapshot.CopyIndex(ctx, repoPath, dir); err != nil {
		return err
	}
	if _, err := gitexec.OutputIn(ctx, repoPath, c.env, "read-tree", "--reset", "HEAD"); err != nil {
		return err
	}
	// Worked out before the first commit, so hunks that can't be separated stop them all.
	var steps [][]write
	done := map[string][]diff.Hunk{}
	for _, sha := range commits {
		changed := map[string]bool{}
		for _, pick := range picks {
			if pick.SHA != sha {
				continue
			}
			targets := files[pick.Path].targets
			hunk := targets[slices.IndexFunc(targets, pick.is)].Hunk
			done[pick.Path] = append(done[pick.Path], hunk)
			changed[pick.Path] = true
		}
		var step []write
		for path := range changed {
			w, err := c.write(ctx, path, files[path], done[path])
			if err != nil {
				return err
			}
			step = append(step, w)
		}
		steps = append(steps, step)
	}
	for i, sha := range commits {
		if err := c.commit(ctx, sha, steps[i], steps[i+1:]); err != nil {
			return partly(err, i, len(commits))
		}
	}
	return nil
}

func partly(err error, done, all int) error {
	if done == 0 {
		return err
	}
	failed := &gitexec.AppError{Message: err.Error()}
	if app, ok := errors.AsType[*gitexec.AppError](err); ok {
		*failed = *app
	}
	failed.Message = fmt.Sprintf("%d of %d fixups committed. The next one failed: %s", done, all, failed.Message)
	return failed
}

func (p Pick) is(target Target) bool {
	return target.ID == p.ID && target.SHA == p.SHA
}

type committer struct {
	repoPath, dir string
	// Uses the index the commits are made from.
	env    []string
	staged bool
	// Where the branch is, which only these commits may move.
	head string
}

// write is a file as it's to be in a fixup commit, and in the index beside
// whatever else is staged.
type write struct {
	path   string
	commit entry
	// Before is what the index goes back to if the commit is refused.
	index, before entry
}

type entry struct{ mode, object string }

// Git's way to write that a path isn't there.
const noMode = "000000"

func (c *committer) write(ctx context.Context, path string, f *file, hunks []diff.Hunk) (write, error) {
	w := write{path: path, commit: entry{mode: f.headMode}, before: entry{f.indexMode, f.object}}
	changed, err := apply(f.old, hunks)
	if err != nil {
		return w, err
	}
	object, err := c.object(ctx, changed)
	w.commit.object = object
	if err != nil || c.staged {
		return w, err
	}
	w.index = entry{f.indexMode, object}
	f.object = object
	if f.old == f.head {
		return w, nil
	}
	if changed, err = c.merge(ctx, f.head, f.old, changed); err != nil {
		return w, err
	}
	w.commit.object, err = c.object(ctx, changed)
	return w, err
}

func (c *committer) object(ctx context.Context, content string) (string, error) {
	result, err := gitexec.RunChecked(ctx, gitexec.Command{
		Dir: c.repoPath, Args: []string{"hash-object", "-w", "--stdin"}, Stdin: strings.NewReader(content),
	})
	return strings.TrimSpace(result.Stdout), err
}

// merge is head with what changed from staged, which leaves out what's staged.
func (c *committer) merge(ctx context.Context, head, staged, changed string) (string, error) {
	args := []string{"merge-file", "-p", "-q"}
	for i, content := range []string{head, staged, changed} {
		name := filepath.Join(c.dir, strconv.Itoa(i))
		if err := os.WriteFile(name, []byte(content), 0o600); err != nil {
			return "", err
		}
		args = append(args, name)
	}
	result, err := gitexec.Run(ctx, gitexec.Command{Dir: c.repoPath, Args: args})
	if err != nil {
		return "", err
	}
	if result.ExitCode != 0 {
		return "", errTooNear
	}
	return result.Stdout, nil
}

func (c *committer) commit(ctx context.Context, sha string, writes []write, later [][]write) error {
	commits, before, staged := map[string]entry{}, map[string]entry{}, map[string]entry{}
	for _, w := range writes {
		commits[w.path], before[w.path], staged[w.path] = w.commit, w.before, w.index
	}
	if err := c.set(ctx, c.env, commits); err != nil {
		return err
	}
	planned, err := gitexec.OutputIn(ctx, c.repoPath, c.env, "write-tree")
	if err != nil {
		return err
	}
	if head, err := git.ResolveCommit(ctx, c.repoPath, "HEAD"); err != nil || head != c.head {
		return errors.Join(err, errChanged)
	}
	// Staged first: a hook can refuse the commit, and then they're put back.
	if !c.staged {
		if err := c.set(ctx, nil, staged); err != nil {
			return err
		}
	}
	err = git.FixupFrom(ctx, c.repoPath, c.env, sha)
	head, headErr := git.ResolveCommit(ctx, c.repoPath, "HEAD")
	if err != nil {
		if !c.staged && headErr == nil && head == c.head {
			if now, readErr := c.entries(ctx, before); readErr == nil && maps.Equal(now, staged) {
				_ = c.set(ctx, nil, before)
			}
		}
		return err
	}
	c.head = head
	return errors.Join(headErr, c.keepHookChanges(ctx, planned, later))
}

// keepHookChanges carries what a hook changed in the commit, such as formatting it,
// over to the index and the commits to come. Without it they'd undo it.
func (c *committer) keepHookChanges(ctx context.Context, planned string, later [][]write) error {
	changes, err := gitexec.RunIn(ctx, c.repoPath, "diff-tree", "-r", "-z", "--no-renames", "--raw", planned, c.head)
	if err != nil {
		return err
	}
	was, is := map[string]entry{}, map[string]entry{}
	fields := strings.Split(changes.Stdout, "\x00")
	for i := 0; i+1 < len(fields); i += 2 {
		// ":<mode> <mode> <object> <object> <status>"
		about := strings.Fields(strings.TrimPrefix(fields[i], ":"))
		if len(about) != 5 {
			return fmt.Errorf("unexpected diff-tree output %q", fields[i])
		}
		was[fields[i+1]], is[fields[i+1]] = present(about[0], about[2]), present(about[1], about[3])
	}
	if len(is) == 0 {
		return nil
	}
	now, err := c.entries(ctx, is)
	if err != nil {
		return err
	}
	next := map[string]entry{}
	for path := range is {
		carried, ok, err := c.carry(ctx, was[path], is[path], now[path])
		if err != nil {
			return err
		}
		if ok {
			next[path] = carried
		}
	}
	if err := c.set(ctx, nil, next); err != nil {
		return err
	}
	for _, writes := range later {
		for i := range writes {
			w := &writes[i]
			if is[w.path] == (entry{}) {
				continue
			}
			for _, e := range []*entry{&w.commit, &w.index, &w.before} {
				if *e == (entry{}) {
					continue
				}
				carried, ok, err := c.carry(ctx, was[w.path], is[w.path], *e)
				if err != nil {
					return err
				}
				if !ok {
					return errHook
				}
				*e = carried
			}
		}
	}
	return nil
}

func present(mode, object string) entry {
	if mode == noMode {
		return entry{mode: noMode}
	}
	return entry{mode, object}
}

// carry is now with the change from was to is, unless they overlap.
func (c *committer) carry(ctx context.Context, was, is, now entry) (entry, bool, error) {
	if now == was {
		return is, true, nil
	}
	if now.object == was.object && is.mode != noMode {
		return entry{now.mode, is.object}, true, nil
	}
	if is.object == was.object {
		return now, true, nil
	}
	if was.mode == noMode || is.mode == noMode || now.mode == noMode {
		return now, false, nil
	}
	var contents []string
	for _, e := range []entry{now, was, is} {
		result, err := gitexec.RunIn(ctx, c.repoPath, "cat-file", "blob", e.object)
		if err != nil {
			return now, false, err
		}
		contents = append(contents, result.Stdout)
	}
	merged, err := c.merge(ctx, contents[0], contents[1], contents[2])
	if errors.Is(err, errTooNear) {
		return now, false, nil
	}
	if err != nil {
		return now, false, err
	}
	object, err := c.object(ctx, merged)
	return entry{now.mode, object}, true, err
}

// entries is the paths as the index has them.
func (c *committer) entries(ctx context.Context, paths map[string]entry) (map[string]entry, error) {
	entries := map[string]entry{}
	// By twenties, as Windows limits how long a command can be.
	for some := range slices.Chunk(slices.Collect(maps.Keys(paths)), 20) {
		args := []string{"ls-files", "-s", "-z", "--"}
		for _, path := range some {
			entries[path] = entry{mode: noMode}
			args = append(args, ":(literal)"+path)
		}
		result, err := gitexec.RunIn(ctx, c.repoPath, args...)
		if err != nil {
			return nil, err
		}
		for line := range strings.SplitSeq(result.Stdout, "\x00") {
			// "<mode> <object> <stage>\t<path>"
			about, path, _ := strings.Cut(line, "\t")
			if fields := strings.Fields(about); len(fields) == 3 {
				entries[path] = entry{fields[0], fields[1]}
			}
		}
	}
	return entries, nil
}

func (c *committer) set(ctx context.Context, env []string, entries map[string]entry) error {
	if len(entries) == 0 {
		return nil
	}
	var input strings.Builder
	for path, e := range entries {
		object := e.object
		if e.mode == noMode {
			object = strings.Repeat("0", len(c.head))
		}
		fmt.Fprintf(&input, "%s %s\t%s\x00", e.mode, object, path)
	}
	_, err := gitexec.RunChecked(ctx, gitexec.Command{
		Dir: c.repoPath, Args: []string{"update-index", "-z", "--index-info"}, Env: env, Stdin: strings.NewReader(input.String()),
	})
	return err
}

// apply is content with some of its hunks, wherever they are among the others.
func apply(content string, hunks []diff.Hunk) (string, error) {
	lines := slices.Collect(strings.Lines(content))
	hunks = slices.SortedFunc(slices.Values(hunks), func(a, b diff.Hunk) int { return a.OldStart - b.OldStart })
	var out strings.Builder
	at := 0
	for _, hunk := range hunks {
		start := hunk.OldStart - 1
		if hunk.OldLines == 0 {
			start = hunk.OldStart
		}
		if start < at || start > len(lines) {
			return "", errChanged
		}
		for ; at < start; at++ {
			out.WriteString(lines[at])
		}
		_, body, _ := strings.Cut(hunk.Raw, "\n")
		rows := slices.Collect(strings.Lines(body))
		for i, row := range rows {
			// "\ No newline at end of file" is about the line before it.
			if row[0] == '\\' {
				continue
			}
			text := row[1:]
			if i+1 < len(rows) && rows[i+1][0] == '\\' {
				text = strings.TrimSuffix(text, "\n")
			}
			if row[0] != '+' {
				if at >= len(lines) || lines[at] != text {
					return "", errChanged
				}
				at++
			}
			if row[0] != '-' {
				out.WriteString(text)
			}
		}
	}
	for ; at < len(lines); at++ {
		out.WriteString(lines[at])
	}
	return out.String(), nil
}
