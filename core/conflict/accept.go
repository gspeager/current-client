package conflict

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/gspeager/current-client/core/gitexec"
)

// Acceptance is the proposals to accept in a file, by their parts.
type Acceptance struct {
	Path, Version string
	Parts         []int
}

// Accepted is what Accept did, so it can be undone while nothing has changed since.
type Accepted struct {
	repoPath, state string
	files           []acceptedFile
}

type acceptedFile struct {
	path, name    string
	mode          os.FileMode
	conflicts     int
	before, after string
	// What the index had and has for the file.
	indexBefore, indexAfter string
	// settled is a file with nothing left to decide, which can be staged.
	settled bool
}

// Accept settles the proposed conflicts, and stages a file that has none left. When it
// fails partway, what it returns still has the files that were done.
func Accept(ctx context.Context, repoPath string, acceptances []Acceptance) (*Accepted, error) {
	state, err := operationState(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	files, errs := make([]acceptedFile, len(acceptances)), make([]error, len(acceptances))
	slots := make(chan struct{}, filesAtOnce)
	var wg sync.WaitGroup
	for i, a := range acceptances {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			files[i], errs[i] = settle(ctx, repoPath, a)
		})
	}
	wg.Wait()
	var paths []string
	for i, f := range files {
		if errs[i] != nil {
			return nil, errs[i]
		}
		paths = append(paths, f.path)
	}
	index, err := indexEntries(ctx, repoPath, paths)
	if err != nil {
		return nil, err
	}
	accepted := &Accepted{repoPath: repoPath, state: state}
	var changed, settled []string
	for _, f := range files {
		f.indexBefore, f.indexAfter = index[f.path], index[f.path]
		if err = replace(f.name, f.before, f.after, f.mode); errors.Is(err, ErrChanged) {
			changed, err = append(changed, f.path), nil
			continue
		}
		if err != nil {
			break
		}
		accepted.files = append(accepted.files, f)
		if f.settled {
			settled = append(settled, f.path)
		}
	}
	for some := range slices.Chunk(settled, pathsAtOnce) {
		if _, addErr := gitexec.RunIn(ctx, repoPath, append([]string{"add", "--"}, literal(some)...)...); addErr != nil {
			err = cmp.Or(err, addErr)
			break
		}
	}
	index, indexErr := indexEntries(ctx, repoPath, settled)
	for i, f := range accepted.files {
		if f.settled && indexErr == nil {
			accepted.files[i].indexAfter = index[f.path]
		}
	}
	if len(changed) > 0 {
		err = cmp.Or[error](err, &gitexec.AppError{Message: "Left as they are, because they changed meanwhile: " + strings.Join(changed, ", ")})
	}
	return accepted, cmp.Or(err, indexErr)
}

const (
	filesAtOnce = 4
	pathsAtOnce = 100
)

// settle is the file as it would be, without writing it.
func settle(ctx context.Context, repoPath string, a Acceptance) (acceptedFile, error) {
	r, err := readFile(ctx, repoPath, a.Path)
	if err != nil {
		return acceptedFile{}, err
	}
	if r.whole || r.version != a.Version {
		return acceptedFile{}, &gitexec.AppError{Message: a.Path + " changed after its proposals were read, so nothing was accepted."}
	}
	proposals := r.proposals(a.Path)
	var choices []Choice
	for _, part := range a.Parts {
		if proposals[part] == nil {
			return acceptedFile{}, fmt.Errorf("nothing is proposed for part %d of %s", part, a.Path)
		}
		choices = append(choices, Choice{Part: part, Take: proposals[part].Take})
	}
	content, err := r.with(a.Path, choices)
	if err != nil {
		return acceptedFile{}, err
	}
	left := -len(choices)
	for _, p := range r.parts {
		// A conflict edited by hand is text, with its markers.
		if p.conflict || len(p.markers) > 0 {
			left++
		}
	}
	return acceptedFile{
		path: a.Path, name: r.name, mode: r.mode, conflicts: len(choices),
		before: string(r.data), after: content, settled: left == 0,
	}, nil
}

// Over is true once the merge, or whatever left the conflicts, has ended. Nothing can be
// undone then.
func (a *Accepted) Over(ctx context.Context) (bool, error) {
	state, err := operationState(ctx, a.repoPath)
	return state != a.state, err
}

// Undoable is how many conflicts Undo would bring back, and in which files.
func (a *Accepted) Undoable(ctx context.Context) (conflicts int, paths []string, err error) {
	files, _, err := a.unchanged(ctx)
	for _, f := range files {
		conflicts += f.conflicts
		paths = append(paths, f.path)
	}
	return conflicts, paths, err
}

// Undo puts the conflicts back, in the files and in the index, except in the files that
// changed since, which it returns.
func (a *Accepted) Undo(ctx context.Context) (left []string, err error) {
	files, left, err := a.unchanged(ctx)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		if err := a.setIndex(ctx, f, f.indexBefore); err != nil {
			return left, err
		}
		if err := replace(f.name, f.after, f.before, f.mode); err != nil {
			if back := a.setIndex(ctx, f, f.indexAfter); back != nil || !errors.Is(err, ErrChanged) {
				return left, errors.Join(err, back)
			}
			left = append(left, f.path)
		}
	}
	return left, nil
}

// setIndex writes the entries themselves, because git checkout -m would write the file
// again too.
func (a *Accepted) setIndex(ctx context.Context, f acceptedFile, entries string) error {
	if f.indexBefore == f.indexAfter {
		return nil
	}
	none := strings.Repeat("0", len(strings.Fields(f.indexBefore)[1]))
	_, err := gitexec.RunChecked(ctx, gitexec.Command{
		Dir: a.repoPath, Args: []string{"update-index", "-z", "--index-info"},
		Stdin: strings.NewReader("0 " + none + "\t" + f.path + "\x00" + entries),
	})
	return err
}

func (a *Accepted) unchanged(ctx context.Context) (files []acceptedFile, changed []string, err error) {
	state, err := operationState(ctx, a.repoPath)
	if err != nil {
		return nil, nil, err
	}
	var paths []string
	for _, f := range a.files {
		paths = append(paths, f.path)
	}
	index := map[string]string{}
	if state == a.state {
		if index, err = indexEntries(ctx, a.repoPath, paths); err != nil {
			return nil, nil, err
		}
	}
	for _, f := range a.files {
		data, err := os.ReadFile(f.name)
		if err == nil && state == a.state && index[f.path] == f.indexAfter && string(data) == f.after {
			files = append(files, f)
		} else {
			changed = append(changed, f.path)
		}
	}
	return files, changed, nil
}

func literal(paths []string) []string {
	var all []string
	for _, path := range paths {
		all = append(all, ":(literal)"+path)
	}
	return all
}

// indexEntries is what the index has for each path, as update-index --index-info reads it.
func indexEntries(ctx context.Context, repoPath string, paths []string) (map[string]string, error) {
	entries := map[string]string{}
	for some := range slices.Chunk(paths, pathsAtOnce) {
		result, err := gitexec.RunIn(ctx, repoPath, append([]string{"ls-files", "-s", "-z", "--"}, literal(some)...)...)
		if err != nil {
			return nil, err
		}
		for entry := range strings.SplitSeq(result.Stdout, "\x00") {
			if _, path, ok := strings.Cut(entry, "\t"); ok {
				entries[path] += entry + "\x00"
			}
		}
	}
	return entries, nil
}

// operationState differs once the merge, or whatever left the conflicts, is over.
func operationState(ctx context.Context, repoPath string) (string, error) {
	head, err := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", "HEAD", "--absolute-git-dir")
	if err != nil {
		return "", err
	}
	_, gitDir, _ := strings.Cut(strings.TrimSpace(head), "\n")
	gitDir = filepath.FromSlash(strings.TrimSpace(gitDir))
	for _, name := range []string{"MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "rebase-apply/next", "SQUASH_MSG"} {
		if data, err := os.ReadFile(filepath.Join(gitDir, filepath.FromSlash(name))); err == nil {
			head += name + string(data)
		}
	}
	// A reset to the same commit, which ends a stash's conflicts, shows only here.
	if log, err := os.Stat(filepath.Join(gitDir, "logs", "HEAD")); err == nil {
		head += strconv.FormatInt(log.Size(), 10)
	}
	return head, nil
}
