package conflict

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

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
}

// Accept settles the proposed conflicts, and stages a file that has none left. When it
// fails partway, what it returns still has the files that were done.
func Accept(ctx context.Context, repoPath string, acceptances []Acceptance) (*Accepted, error) {
	state, err := operationState(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	type settled struct {
		acceptedFile
		done bool
	}
	var ready []settled
	for _, a := range acceptances {
		r, err := readFile(ctx, repoPath, a.Path)
		if err != nil {
			return nil, err
		}
		if r.whole || r.version != a.Version {
			return nil, &gitexec.AppError{Message: a.Path + " changed after its proposals were read, so nothing was accepted."}
		}
		proposals := r.proposals(a.Path)
		var choices []Choice
		for _, part := range a.Parts {
			if proposals[part] == nil {
				return nil, fmt.Errorf("nothing is proposed for part %d of %s", part, a.Path)
			}
			choices = append(choices, Choice{Part: part, Take: proposals[part].Take})
		}
		content, err := r.with(a.Path, choices)
		if err != nil {
			return nil, err
		}
		index, err := indexEntries(ctx, repoPath, a.Path)
		if err != nil {
			return nil, err
		}
		left := -len(choices)
		for _, p := range r.parts {
			if p.conflict {
				left++
			}
		}
		ready = append(ready, settled{done: left == 0, acceptedFile: acceptedFile{
			path: a.Path, name: r.name, mode: r.mode, conflicts: len(choices),
			before: r.content(), after: content, indexBefore: index, indexAfter: index,
		}})
	}
	accepted := &Accepted{repoPath: repoPath, state: state}
	for _, f := range ready {
		if err := replace(f.name, f.after, f.mode); err != nil {
			return accepted, err
		}
		accepted.files = append(accepted.files, f.acceptedFile)
		if !f.done {
			continue
		}
		if _, err := gitexec.RunChecked(ctx, gitexec.Command{Dir: repoPath, Args: []string{"add", "--", ":(literal)" + f.path}}); err != nil {
			return accepted, err
		}
		index, err := indexEntries(ctx, repoPath, f.path)
		if err != nil {
			return accepted, err
		}
		accepted.files[len(accepted.files)-1].indexAfter = index
	}
	return accepted, nil
}

// Conflicts is how many Undo would bring back.
func (a *Accepted) Conflicts(ctx context.Context) (int, error) {
	files, _, err := a.unchanged(ctx)
	conflicts := 0
	for _, f := range files {
		conflicts += f.conflicts
	}
	return conflicts, err
}

// Undo puts the conflicts back, in the files and in the index, except in the files that
// changed since, which it returns.
func (a *Accepted) Undo(ctx context.Context) (left []string, err error) {
	files, left, err := a.unchanged(ctx)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		// The entries themselves, because git checkout -m would write the file again too.
		if f.indexBefore != f.indexAfter {
			none := strings.Repeat("0", len(strings.Fields(f.indexBefore)[1]))
			input := "0 " + none + "\t" + f.path + "\x00" + f.indexBefore
			if _, err := gitexec.RunChecked(ctx, gitexec.Command{
				Dir: a.repoPath, Args: []string{"update-index", "-z", "--index-info"}, Stdin: strings.NewReader(input),
			}); err != nil {
				return left, err
			}
		}
		if err := replace(f.name, f.before, f.mode); err != nil {
			return left, err
		}
	}
	return left, nil
}

func (a *Accepted) unchanged(ctx context.Context) (files []acceptedFile, changed []string, err error) {
	state, err := operationState(ctx, a.repoPath)
	if err != nil {
		return nil, nil, err
	}
	for _, f := range a.files {
		index, err := indexEntries(ctx, a.repoPath, f.path)
		if err != nil {
			return nil, nil, err
		}
		data, err := os.ReadFile(f.name)
		if err == nil && state == a.state && index == f.indexAfter && string(data) == f.after {
			files = append(files, f)
		} else {
			changed = append(changed, f.path)
		}
	}
	return files, changed, nil
}

// indexEntries is what the index has for the path, as update-index --index-info reads it.
func indexEntries(ctx context.Context, repoPath, path string) (string, error) {
	return gitexec.OutputIn(ctx, repoPath, nil, "ls-files", "-s", "-z", "--", ":(literal)"+path)
}

// operationState differs once the merge, or whatever left the conflicts, is over.
func operationState(ctx context.Context, repoPath string) (string, error) {
	head, err := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", "HEAD", "--absolute-git-dir")
	if err != nil {
		return "", err
	}
	_, gitDir, _ := strings.Cut(strings.TrimSpace(head), "\n")
	for _, name := range []string{"MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD"} {
		if data, err := os.ReadFile(filepath.Join(filepath.FromSlash(strings.TrimSpace(gitDir)), name)); err == nil {
			head += name + string(data)
		}
	}
	return head, nil
}

func (r read) content() string {
	var all strings.Builder
	for _, p := range r.parts {
		all.WriteString(p.text)
	}
	return all.String()
}
