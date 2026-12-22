package git

import (
	"context"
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
	// Copied is whether OldPath was kept.
	Copied bool
	// Counted is whether the lines are known: Added and Removed, or Binary.
	Counted bool
	Added   int
	Removed int
	Binary  bool
}

// FileRevisions is FileHistory with each commit's own name for the file. Counting
// the lines reads the file's contents in every commit, so in a partial clone, which
// would download them all, they aren't counted. Following a rename there can still
// download the files it's matched against.
func FileRevisions(ctx context.Context, repoPath, path string, limit int, count bool) ([]FileRevision, error) {
	count = count && !PartialClone(ctx, repoPath)
	args := []string{"log", "-z", "--follow", "--format=%x01" + historyFormat, "--raw", "--no-abbrev"}
	if count {
		args = append(args, "--numstat")
	}
	result, err := gitexec.RunIn(ctx, repoPath, append(append(args, pageArgs(limit, 0)...), "--", ":(literal)"+path)...)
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
		changes, err := parseTreeChanges(strings.TrimPrefix(change, "\n"))
		if err != nil {
			return nil, err
		}
		// A merge has none.
		if len(changes) > 0 {
			c := changes[0]
			revision.Path, revision.OldPath, revision.Copied = c.Path, c.OrigPath, c.Status[0] == 'C'
			revision.Added, revision.Removed, revision.Binary = c.Added, c.Removed, c.Binary
		}
		revisions = append(revisions, revision)
	}
	return revisions, nil
}
