package git

import (
	"context"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
)

// CommitSize is what a commit changed, in all its files. A rename is two files,
// as in ChangedFiles.
type CommitSize struct {
	Added   int
	Removed int
	Files   int
}

// CommitSizes reads the sizes of many commits at once, counted as CommitNumstat
// does. A merge, or a commit that changed no file, isn't in the answer, and in a
// partial clone nothing is, since counting lines may download files.
func CommitSizes(ctx context.Context, repoPath string, shas []string) (map[string]CommitSize, error) {
	if len(shas) == 0 || PartialClone(ctx, repoPath) {
		return nil, nil
	}
	result, err := gitexec.RunChecked(ctx, gitexec.Command{
		Dir:   repoPath,
		Args:  []string{"diff-tree", "--stdin", "-r", "--root", "-M", "--numstat", "-z", "--format=%x01%H"},
		Stdin: strings.NewReader(strings.Join(shas, "\n") + "\n"),
	})
	if err != nil {
		return nil, err
	}
	sizes := map[string]CommitSize{}
	for block := range strings.SplitSeq(result.Stdout, "\x01") {
		sha, stats, _ := strings.Cut(block, "\x00")
		if sha == "" {
			continue
		}
		files, err := parseNumstat(strings.TrimPrefix(stats, "\n"))
		if err != nil {
			return nil, err
		}
		size := CommitSize{Files: len(files)}
		for _, file := range files {
			size.Added += file.Added
			size.Removed += file.Removed
			if file.OrigPath != "" {
				size.Files++
			}
		}
		sizes[sha] = size
	}
	return sizes, nil
}
