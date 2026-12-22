// Package fixup finds which of a branch's own commits an uncommitted hunk belongs
// to, and commits the hunk as a fixup of it, for git.PlanTidy to fold in.
package fixup

import (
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
	errTooNear = &gitexec.AppError{Message: "The staged changes in this file are too near this hunk to leave out. Commit or unstage them first."}
)

// Branch is the commits a fixup can go to: the current branch's own, not on any
// remote, that Tidy up history would fold it into.
type Branch struct {
	repoPath string
	base     string
	// The commit a fixup of each goes to, which for a fixup is the one it names.
	into map[string]git.TidyCommit
}

// Read is the current branch, with nowhere to fix up into while Git is in the
// middle of something that a commit would finish.
func Read(ctx context.Context, repoPath string) (Branch, error) {
	branch := Branch{repoPath: repoPath}
	if _, err := gitexec.RunIn(ctx, repoPath, "symbolic-ref", "-q", "HEAD"); err != nil {
		return branch, nil
	}
	if state, err := git.DetectConflictState(ctx, repoPath); err != nil || state.Operation != git.ConflictNone {
		return branch, err
	}
	if squashed, err := git.SquashedSubjects(ctx, repoPath); err != nil || len(squashed) > 0 {
		return branch, err
	}
	if _, err := git.ResolveCommit(ctx, repoPath, "HEAD"); err != nil {
		return branch, nil
	}
	plan, err := git.PlanTidy(ctx, repoPath)
	if err != nil || plan.HasMerges {
		return branch, err
	}
	branch.base = plan.Base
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

// Commit makes a fixup commit for each commit picked, of the hunks picked for it.
// What else is staged stays staged, and the working tree isn't touched. The hunks
// are refused if they or their commits have changed since they were read.
func Commit(ctx context.Context, repoPath string, staged bool, picks []Pick) error {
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
	c := committer{repoPath: repoPath, dir: dir, staged: staged}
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
		if err := c.commit(ctx, sha, steps[i]); err != nil {
			return err
		}
	}
	return nil
}

func (p Pick) is(target Target) bool {
	return target.ID == p.ID && target.SHA == p.SHA
}

type committer struct {
	repoPath, dir string
	// Uses the index the commits are made from.
	env    []string
	staged bool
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

func (c committer) write(ctx context.Context, path string, f *file, hunks []diff.Hunk) (write, error) {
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

func (c committer) object(ctx context.Context, content string) (string, error) {
	result, err := gitexec.RunChecked(ctx, gitexec.Command{
		Dir: c.repoPath, Args: []string{"hash-object", "-w", "--stdin"}, Stdin: strings.NewReader(content),
	})
	return strings.TrimSpace(result.Stdout), err
}

// merge is head with what changed from staged, which leaves out what's staged.
func (c committer) merge(ctx context.Context, head, staged, changed string) (string, error) {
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

func (c committer) commit(ctx context.Context, sha string, writes []write) error {
	set := func(env []string, to func(write) entry) error {
		args := []string{"update-index"}
		for _, w := range writes {
			args = append(args, "--cacheinfo", to(w).mode+","+to(w).object+","+w.path)
		}
		_, err := gitexec.OutputIn(ctx, c.repoPath, env, args...)
		return err
	}
	if err := set(c.env, func(w write) entry { return w.commit }); err != nil {
		return err
	}
	if c.staged {
		return git.FixupFrom(ctx, c.repoPath, c.env, sha)
	}
	// Staged first: a hook can refuse the commit, and then they're put back.
	if err := set(nil, func(w write) entry { return w.index }); err != nil {
		return err
	}
	err := git.FixupFrom(ctx, c.repoPath, c.env, sha)
	if err != nil {
		_ = set(nil, func(w write) entry { return w.before })
	}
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
