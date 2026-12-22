package board

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
)

const (
	// The newest are kept.
	mostEdits = 5000
	// How far back HEAD's moves are read for files that were written, then committed.
	recentMoves = 200
	largestRead = 1 << 20
)

// Edit is a file written in a worktree. One that Git wrote as it moved HEAD, to
// switch branches, pull, merge or rebase, isn't an edit, and neither is an ignored
// file. One that Git wrote and left uncommitted, such as from a stash, is.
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

// In is the uncommitted files in the worktree at path and those written since a time
// and committed, newest first, then the deleted ones. It costs a status and a short
// log, takes no lock and fetches nothing.
func (r *EditReader) In(ctx context.Context, path string, since time.Time) ([]Edit, error) {
	statuses, err := git.GetStatusWithoutFetching(ctx, path)
	if err != nil {
		return nil, err
	}
	var edits []Edit
	seen := map[string]bool{}
	add := func(file string, committed bool, before time.Time) {
		if seen[file] {
			return
		}
		seen[file] = true
		full := filepath.Join(path, file)
		info, err := os.Lstat(full)
		if err != nil {
			if !committed && (os.IsNotExist(err) || errors.Is(err, syscall.ENOTDIR)) {
				edits = append(edits, Edit{Path: file, Deleted: true})
			}
			return
		}
		written := info.ModTime()
		if !info.IsDir() && written.Before(before) && (!committed || written.After(since)) {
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
		// Failing, it leaves the uncommitted ones to be shown.
		committed, _ := committedHere(ctx, path, since, soon)
		for _, file := range committed {
			add(file.path, true, file.before)
		}
	}
	slices.SortStableFunc(edits, func(a, b Edit) int { return b.Written.Compare(a.Written) })
	edits = edits[:min(len(edits), mostEdits)]
	r.count(path, edits)
	return edits, nil
}

type committedFile struct {
	path string
	// When Git may next have written it.
	before time.Time
}

// committedHere is the files committed since a time by hand in this worktree. Git writes files as it moves HEAD any other way.
func committedHere(ctx context.Context, path string, since, before time.Time) ([]committedFile, error) {
	moves, err := git.Reflog(ctx, path, recentMoves)
	if err != nil {
		return nil, err
	}
	var commits []string
	until := map[string]time.Time{}
	var files []committedFile
	for i, move := range moves {
		if move.Date.Before(since) {
			break
		}
		if !strings.HasPrefix(move.Action, "commit") {
			before = move.Date
		} else if strings.HasPrefix(move.Action, "commit (amend)") && i+1 < len(moves) {
			// The rest of the commit is as it was, and may be one Git replayed.
			result, err := gitexec.RunIn(ctx, path, "diff", "--no-renames", "--name-only", "-z", moves[i+1].SHA, move.SHA, "--")
			if err != nil {
				return nil, err
			}
			files = append(files, listed(result.Stdout, before)...)
		} else if _, again := until[move.SHA]; !again {
			commits = append(commits, move.SHA)
			until[move.SHA] = before
		}
	}
	if len(commits) == 0 {
		return files, nil
	}
	// Of a merge, -c lists only the files that differ from both sides.
	args := []string{"log", "--no-show-signature", "--no-walk=unsorted", "-c", "--root", "--no-renames", "--name-only", "-z", "--format=%x01%H"}
	result, err := gitexec.RunIn(ctx, path, append(append(args, commits...), "--")...)
	if err != nil {
		return nil, err
	}
	for _, record := range strings.Split(result.Stdout, "\x01")[1:] {
		sha, names, _ := strings.Cut(record, "\x00")
		files = append(files, listed(strings.TrimPrefix(names, "\n"), until[sha])...)
	}
	// The latest first, since a file's newest commit is the one that counts.
	slices.SortStableFunc(files, func(a, b committedFile) int { return b.before.Compare(a.before) })
	return files, nil
}

func listed(names string, before time.Time) []committedFile {
	var files []committedFile
	for name := range strings.SplitSeq(names, "\x00") {
		if name != "" {
			files = append(files, committedFile{name, before})
		}
	}
	return files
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
