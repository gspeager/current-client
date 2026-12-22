package git

import (
	"context"
	"fmt"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
)

// FileRevision is a commit that changed a file, and what it did to it.
type FileRevision struct {
	HistoryEntry
	// Path is the file's name as of the commit.
	Path string
	// OldPath is what the commit renamed or copied it from, or "".
	OldPath string
	// Counted is whether the lines are known: Added and Removed, or Binary.
	Counted bool
	Added   int
	Removed int
	Binary  bool
}

// FileRevisions is FileHistory with each commit's own name for the file. Counting
// the lines reads the file's contents in every commit; in a partial clone they
// aren't counted, since that may download them.
func FileRevisions(ctx context.Context, repoPath, path string, limit int, count bool) ([]FileRevision, error) {
	count = count && !PartialClone(ctx, repoPath)
	args := []string{"log", "-z", "--follow", "--format=%x01" + historyFormat, "--name-status"}
	if count {
		args[len(args)-1] = "--numstat"
	}
	result, err := gitexec.RunIn(ctx, repoPath, append(append(args, pageArgs(limit, 0)...), "--", path)...)
	if err != nil {
		if hasNoCommits(ctx, repoPath) {
			return nil, nil
		}
		return nil, err
	}
	var revisions []FileRevision
	for block := range strings.SplitSeq(result.Stdout, "\x00\x01") {
		header, change, _ := strings.Cut(strings.TrimPrefix(block, "\x01"), "\x00")
		if header == "" {
			continue
		}
		entries, err := parseHistory(header)
		if err != nil {
			return nil, err
		}
		revision := FileRevision{HistoryEntry: entries[0], Path: path, Counted: count}
		change = strings.TrimPrefix(change, "\n")
		if count {
			err = revision.readNumstat(change)
		} else {
			err = revision.readNameStatus(change)
		}
		if err != nil {
			return nil, err
		}
		revisions = append(revisions, revision)
	}
	return revisions, nil
}

func (v *FileRevision) readNumstat(change string) error {
	files, err := parseNumstat(change)
	if err != nil || len(files) == 0 {
		return err
	}
	file := files[0]
	v.Path, v.OldPath, v.Added, v.Removed, v.Binary = file.Path, file.OrigPath, file.Added, file.Removed, file.Binary
	return nil
}

func (v *FileRevision) readNameStatus(change string) error {
	if change == "" {
		return nil
	}
	fields := strings.Split(strings.TrimRight(change, "\x00"), "\x00")
	switch len(fields) {
	case 2:
		v.Path = fields[1]
	case 3:
		v.OldPath, v.Path = fields[1], fields[2]
	default:
		return fmt.Errorf("malformed file history entry: %q", change)
	}
	return nil
}
