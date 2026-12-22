package board

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/gspeager/current-client/core/git"
)

const (
	// The newest are kept.
	mostEdits = 5000
	// Commits read for files that were written, then committed.
	recentCommits = 200
	largestRead   = 1 << 20
)

// Edit is a file written in a worktree. What Git itself writes, such as the files
// of a branch switched to, isn't an edit, and neither is an ignored file.
type Edit struct {
	Path string
	// Written is when, or zero for a deleted file, which has no time of its own.
	Written time.Time
	Deleted bool
	// Committed is whether the file is as it is in HEAD.
	Committed bool
	// Lines is 0 for a binary file and one past 1 MiB, which isn't read.
	Lines  int
	Binary bool
}

type WorktreeEdits struct {
	git.Worktree
	Files []Edit
}

// EditReader reads edits again and again, and reads a file's contents only once it
// has been written again. The zero value is ready to use.
type EditReader struct {
	mu sync.Mutex
	// By worktree, then file.
	counts map[string]map[string]Edit
}

// In is the files written since a time in the worktree at path, newest first, then
// every uncommitted deletion. It costs a status and a short log, takes no lock and
// fetches nothing.
func (r *EditReader) In(ctx context.Context, path string, since time.Time) ([]Edit, error) {
	statuses, err := git.GetStatusWithoutFetching(ctx, path)
	if err != nil {
		return nil, err
	}
	var edits []Edit
	seen := map[string]bool{}
	add := func(file string, committed bool, latest time.Time) {
		if seen[file] {
			return
		}
		seen[file] = true
		full := filepath.Join(path, file)
		info, err := os.Lstat(full)
		if err != nil {
			if !committed && os.IsNotExist(err) {
				edits = append(edits, Edit{Path: file, Deleted: true})
			}
			return
		}
		if written := info.ModTime(); !info.IsDir() && written.After(since) && written.Before(latest) {
			edits = append(edits, Edit{Path: file, Written: written, Committed: committed})
		}
	}
	// A time still to come, from a wrong clock, would stay the newest until then.
	soon := time.Now().Add(time.Minute)
	for _, s := range statuses {
		add(s.Path, false, soon)
		if s.IndexStatus == 'R' {
			add(s.OrigPath, false, soon)
		}
	}
	if !git.PartialClone(ctx, path) {
		// Git writes a file after its commit was made, and a person or a program before.
		// Before the first commit this fails, and there's nothing to add.
		committed, _, _ := git.FileCommits(ctx, path, "HEAD", nil, recentCommits)
		for _, file := range committed {
			if file.Last.After(since) {
				add(file.Path, true, file.Last.Add(time.Second))
			}
		}
	}
	slices.SortStableFunc(edits, func(a, b Edit) int { return b.Written.Compare(a.Written) })
	edits = edits[:min(len(edits), mostEdits)]
	r.count(path, edits)
	return edits, nil
}

// InOthers is In for every worktree but the one repoPath is in, without those that
// have none or can't be read.
func (r *EditReader) InOthers(ctx context.Context, repoPath string, since time.Time) ([]WorktreeEdits, error) {
	worktrees, err := otherWorktrees(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	others := make([]WorktreeEdits, len(worktrees))
	inParallel(len(worktrees), func(i int) {
		files, _ := r.In(ctx, worktrees[i].Path, since)
		others[i] = WorktreeEdits{Worktree: worktrees[i], Files: files}
	})
	return slices.DeleteFunc(others, func(e WorktreeEdits) bool { return len(e.Files) == 0 }), nil
}

func (r *EditReader) count(worktree string, edits []Edit) {
	r.mu.Lock()
	last := r.counts[worktree]
	r.mu.Unlock()
	counts := make(map[string]Edit, len(edits))
	for i, edit := range edits {
		if edit.Deleted {
			continue
		}
		if was, known := last[edit.Path]; known && was.Written.Equal(edit.Written) {
			edit.Lines, edit.Binary = was.Lines, was.Binary
		} else {
			edit.Lines, edit.Binary = countLines(filepath.Join(worktree, edit.Path))
		}
		edits[i], counts[edit.Path] = edit, edit
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.counts == nil {
		r.counts = map[string]map[string]Edit{}
	}
	r.counts[worktree] = counts
}

// countLines counts as Git does: a last line without a newline is one, and a NUL
// near the start makes a file binary.
func countLines(file string) (lines int, binary bool) {
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() > largestRead {
		return 0, false
	}
	content, err := os.ReadFile(file)
	if err != nil || len(content) == 0 {
		return 0, false
	}
	if bytes.IndexByte(content[:min(len(content), 8000)], 0) >= 0 {
		return 0, true
	}
	lines = bytes.Count(content, []byte("\n"))
	if content[len(content)-1] != '\n' {
		lines++
	}
	return lines, false
}
