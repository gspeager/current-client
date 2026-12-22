// Package snapshot saves work a destructive action would lose, under
// refs/current-client/snapshots, which is never pushed, shown as a branch or
// counted as history. A tree snapshot holds the working tree's tracked and
// untracked changes. A tip snapshot holds a branch's commits, for an action that
// loses commits rather than edits.
package snapshot

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
)

const (
	refPrefix = "refs/current-client/snapshots/"

	KindTree = "tree"
	KindTip  = "tip"

	DefaultLimit = 50

	// An untracked file this large is left out, so a build output or a data file
	// doesn't land in the object store on every checkout.
	largestUntracked = 10 << 20
	// Untracked files past this many bytes in all are left out too, so a folder of
	// unignored output doesn't land there either.
	mostUntrackedBytes = 100 << 20
	// Each file left out is an argument, and the command line's length is limited.
	mostLeftOut = 500
)

// ErrNotFound means the snapshot has been pruned.
var ErrNotFound = errors.New("this snapshot is gone")

type Snapshot struct {
	ID     string
	Kind   string
	SHA    string
	Parent string
	At     time.Time
	Action string
	Branch string
	// Skipped counts untracked files too large to keep.
	Skipped int
}

var identity = gitexec.Identity("snapshot@localhost")

// CopyIndex copies the index into dir and returns the environment that uses the
// copy, so a command can change it and the real one is untouched. The copy
// keeps the index's time: git trusts an entry whose file is older than the
// index, so with a newer time a file changed just as the index was written
// would look unchanged.
func CopyIndex(ctx context.Context, repoPath, dir string) ([]string, error) {
	index := filepath.Join(dir, "index")
	if real, err := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", "--git-path", "index"); err == nil {
		if !filepath.IsAbs(real) {
			real = filepath.Join(repoPath, real)
		}
		if info, err := os.Stat(real); err == nil {
			data, err := os.ReadFile(real)
			if err != nil {
				return nil, err
			}
			if err := os.WriteFile(index, data, 0o600); err != nil {
				return nil, err
			}
			if err := os.Chtimes(index, info.ModTime(), info.ModTime()); err != nil {
				return nil, err
			}
		}
	}
	return []string{"GIT_INDEX_FILE=" + index}, nil
}

// WorkingTree writes the working tree's tracked and untracked files as a tree,
// leaving out untracked files too large to keep, which skipped counts. It reads
// through a copy of the index, so unchanged files aren't hashed again. With
// git.ScratchObjects' env, it leaves no objects behind. It takes no lock in the
// repository, so the caller may cancel it.
func WorkingTree(ctx context.Context, repoPath string, env []string) (tree string, skipped int, err error) {
	statuses, err := git.GetStatusWithoutFetching(ctx, repoPath)
	if err != nil {
		return "", 0, err
	}
	return WriteTree(ctx, repoPath, env, statuses)
}

// WriteTree is WorkingTree for a caller that has the status.
func WriteTree(ctx context.Context, repoPath string, env []string, statuses []git.Status) (tree string, skipped int, err error) {
	dir, err := os.MkdirTemp("", "current-client-snapshot")
	if err != nil {
		return "", 0, err
	}
	defer os.RemoveAll(dir)
	indexEnv, err := CopyIndex(ctx, repoPath, dir)
	if err != nil {
		return "", 0, err
	}
	env = append(indexEnv, env...)

	args := []string{"add", "-A", "--", "."}
	var kept int64
	for _, status := range statuses {
		if status.WorktreeStatus != '?' {
			continue
		}
		info, err := os.Stat(filepath.Join(repoPath, status.Path))
		if err != nil {
			continue
		}
		if info.Size() >= largestUntracked || kept+info.Size() > mostUntrackedBytes {
			args = append(args, ":(exclude,literal)"+status.Path)
			skipped++
			if skipped > mostLeftOut {
				return "", 0, fmt.Errorf("too many large untracked files to snapshot")
			}
			continue
		}
		kept += info.Size()
	}
	if _, err := gitexec.OutputIn(ctx, repoPath, env, args...); err != nil {
		return "", 0, err
	}
	tree, err = gitexec.OutputIn(ctx, repoPath, env, "write-tree")
	return tree, skipped, err
}

// Take saves the working tree before action, unless there's nothing to save or
// it's what the newest snapshot already holds.
func Take(ctx context.Context, repoPath, action string, limit int) (bool, error) {
	statuses, err := git.GetStatus(ctx, repoPath)
	if err != nil || len(statuses) == 0 {
		return false, err
	}
	tree, skipped, err := WriteTree(ctx, repoPath, nil, statuses)
	if err != nil {
		return false, err
	}
	head, headErr := git.ResolveCommit(ctx, repoPath, "HEAD")
	if headErr == nil {
		if headTree, err := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", head+"^{tree}"); err == nil && headTree == tree {
			return false, nil
		}
	}
	existing, err := List(ctx, repoPath)
	if err != nil {
		return false, err
	}
	if len(existing) > 0 && existing[0].Kind == KindTree {
		if newest, err := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", existing[0].SHA+"^{tree}"); err == nil && newest == tree {
			return false, nil
		}
	}
	// A detached HEAD has no branch to note.
	branch, _ := git.HeadBranch(ctx, repoPath)
	commit := []string{"commit-tree", tree, "-m", action, "-m", metadata(KindTree, branch, skipped)}
	if headErr == nil {
		commit = append(commit, "-p", head)
	}
	sha, err := gitexec.OutputIn(ctx, repoPath, identity, commit...)
	if err != nil {
		return false, err
	}
	return true, save(ctx, repoPath, sha, limit)
}

// TakeTip keeps branch's commits at tip reachable. Its snapshot adds nothing but a
// commit on top, which holds what the action and branch were.
func TakeTip(ctx context.Context, repoPath, action, branch, tip string, limit int) error {
	tree, err := gitexec.OutputIn(ctx, repoPath, nil, "rev-parse", tip+"^{tree}")
	if err != nil {
		return err
	}
	sha, err := gitexec.OutputIn(ctx, repoPath, identity, "commit-tree", tree, "-p", tip, "-m", action, "-m", metadata(KindTip, branch, 0))
	if err != nil {
		return err
	}
	return save(ctx, repoPath, sha, limit)
}

func metadata(kind, branch string, skipped int) string {
	return fmt.Sprintf("kind: %s\nbranch: %s\nskipped: %d", kind, branch, skipped)
}

func save(ctx context.Context, repoPath, sha string, limit int) error {
	id := strconv.FormatInt(time.Now().UnixNano(), 10)
	if _, err := gitexec.OutputIn(ctx, repoPath, nil, "update-ref", refPrefix+id, sha); err != nil {
		return err
	}
	return Prune(ctx, repoPath, limit)
}

// Prune keeps the newest limit, or DefaultLimit when limit isn't positive.
func Prune(ctx context.Context, repoPath string, limit int) error {
	if limit <= 0 {
		limit = DefaultLimit
	}
	snapshots, err := List(ctx, repoPath)
	if err != nil || len(snapshots) <= limit {
		return err
	}
	return deleteEach(ctx, repoPath, snapshots[limit:])
}

func Delete(ctx context.Context, repoPath, id string) error {
	_, err := gitexec.OutputIn(ctx, repoPath, nil, "update-ref", "-d", refPrefix+id)
	return err
}

func DeleteAll(ctx context.Context, repoPath string) error {
	snapshots, err := List(ctx, repoPath)
	if err != nil {
		return err
	}
	return deleteEach(ctx, repoPath, snapshots)
}

func deleteEach(ctx context.Context, repoPath string, snapshots []Snapshot) error {
	for _, snapshot := range snapshots {
		if err := Delete(ctx, repoPath, snapshot.ID); err != nil {
			return err
		}
	}
	return nil
}

// List returns them newest first.
func List(ctx context.Context, repoPath string) ([]Snapshot, error) {
	output, err := gitexec.OutputIn(ctx, repoPath, nil, "for-each-ref", strings.TrimSuffix(refPrefix, "/"),
		"--format=%(refname)%00%(objectname)%00%(parent)%00%(committerdate:unix)%00%(subject)%00%(body)%01")
	if err != nil {
		return nil, err
	}
	var snapshots []Snapshot
	for _, record := range strings.Split(output, "\x01") {
		fields := strings.Split(strings.TrimSpace(record), "\x00")
		if len(fields) != 6 {
			continue
		}
		seconds, _ := strconv.ParseInt(fields[3], 10, 64)
		snapshot := Snapshot{
			ID:     strings.TrimPrefix(fields[0], refPrefix),
			SHA:    fields[1],
			Parent: fields[2],
			At:     time.Unix(seconds, 0),
			Action: fields[4],
		}
		for _, line := range strings.Split(fields[5], "\n") {
			key, value, _ := strings.Cut(line, ": ")
			switch key {
			case "kind":
				snapshot.Kind = value
			case "branch":
				snapshot.Branch = value
			case "skipped":
				snapshot.Skipped, _ = strconv.Atoi(value)
			}
		}
		snapshots = append(snapshots, snapshot)
	}
	sort.Slice(snapshots, func(i, j int) bool { return newerID(snapshots[i].ID, snapshots[j].ID) })
	return snapshots, nil
}

func newerID(a, b string) bool {
	if len(a) != len(b) {
		return len(a) > len(b)
	}
	return a > b
}

// Restore puts the snapshot's files back in the working tree, or just paths when
// given. It leaves the index alone, and first saves what it's about to overwrite.
func Restore(ctx context.Context, repoPath, id string, paths []string, limit int) error {
	sha, err := git.ResolveCommit(ctx, repoPath, refPrefix+id)
	if err != nil {
		return ErrNotFound
	}
	files, err := git.ChangedFiles(ctx, repoPath, sha)
	if err != nil {
		return err
	}
	if _, err := Take(ctx, repoPath, "restore", limit); err != nil {
		return err
	}
	for _, file := range files {
		if len(paths) > 0 && !slices.Contains(paths, file.Path) {
			continue
		}
		if file.OrigPath != "" {
			if err := remove(repoPath, file.OrigPath); err != nil {
				return err
			}
		}
		if file.Status == "D" {
			if err := remove(repoPath, file.Path); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(filepath.Join(repoPath, file.Path)), 0o755); err != nil {
			return err
		}
		if _, err := gitexec.OutputIn(ctx, repoPath, nil, "restore", "--source="+sha, "--worktree", "--", ":(literal)"+file.Path); err != nil {
			return err
		}
	}
	return nil
}

func remove(repoPath, path string) error {
	err := os.Remove(filepath.Join(repoPath, path))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
