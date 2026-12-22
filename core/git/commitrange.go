package git

import (
	"context"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
)

// RangeApart is why two commits don't end a range.
type RangeApart string

const (
	// Neither commit leads to the other.
	ApartBranches RangeApart = "branches"
	// The older one came in through a merge, so its parent to the newer one also
	// holds what the merge brought it to.
	ApartMerge RangeApart = "merge"
	// A shallow clone's history stops at the older one, so there is nothing to
	// compare with.
	ApartShallow RangeApart = "shallow"
)

// CommitRange is a run of commits read as one change, which is the difference from
// Base to Newest.
type CommitRange struct {
	Oldest string
	Newest string
	// Oldest's first parent, or the empty tree for a root commit.
	Base string
	// Newest first, with what merges in the range brought in.
	Commits []HistoryEntry
	// Set when there is no range; Base and Commits are then empty.
	Apart RangeApart
}

// ReadCommitRange reads the range between two commits, given in either order. The
// range follows first parents, so its difference is what the commits did together.
func ReadCommitRange(ctx context.Context, repoPath, a, b string) (CommitRange, error) {
	newest, err := ResolveCommit(ctx, repoPath, a)
	if err != nil {
		return CommitRange{}, err
	}
	oldest, err := ResolveCommit(ctx, repoPath, b)
	if err != nil {
		return CommitRange{}, err
	}
	if isAncestor(ctx, repoPath, newest, oldest) {
		newest, oldest = oldest, newest
	}
	r := CommitRange{Oldest: oldest, Newest: newest}
	if !isAncestor(ctx, repoPath, oldest, newest) {
		r.Apart = ApartBranches
		return r, nil
	}
	if onLine, err := onFirstParentLine(ctx, repoPath, oldest, newest); err != nil {
		return CommitRange{}, err
	} else if !onLine {
		r.Apart = ApartMerge
		return r, nil
	}
	from := ""
	if parents, err := parentCount(ctx, repoPath, oldest); err != nil {
		return CommitRange{}, err
	} else if parents > 0 {
		from = oldest + "^1"
	} else if cut, err := isShallowEnd(ctx, repoPath, oldest); err != nil {
		return CommitRange{}, err
	} else if cut {
		r.Apart = ApartShallow
		return r, nil
	}
	if from == "" {
		r.Base, err = emptyTree(ctx, repoPath)
	} else {
		r.Base, err = ResolveCommit(ctx, repoPath, from)
	}
	if err != nil {
		return CommitRange{}, err
	}
	r.Commits, err = RangeHistory(ctx, repoPath, from, newest, "")
	return r, err
}

// The first commit on newest's line that oldest also has is oldest itself, or
// oldest isn't on it.
func onFirstParentLine(ctx context.Context, repoPath, oldest, newest string) (bool, error) {
	if oldest == newest {
		return true, nil
	}
	result, err := gitexec.RunIn(ctx, repoPath, "log", "--first-parent", "--format=%P", newest, "^"+oldest)
	if err != nil {
		return false, err
	}
	lines := strings.Split(strings.TrimSpace(result.Stdout), "\n")
	first, _, _ := strings.Cut(lines[len(lines)-1], " ")
	return first == oldest, nil
}

// The commit itself still names the parents a shallow clone reads it without.
func isShallowEnd(ctx context.Context, repoPath, sha string) (bool, error) {
	result, err := gitexec.RunIn(ctx, repoPath, "cat-file", "commit", sha)
	if err != nil {
		return false, err
	}
	header, _, _ := strings.Cut(result.Stdout, "\n\n")
	return strings.Contains(header, "\nparent "), nil
}

func emptyTree(ctx context.Context, repoPath string) (string, error) {
	result, err := gitexec.RunIn(ctx, repoPath, "hash-object", "-t", "tree", "--stdin")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(result.Stdout), nil
}
