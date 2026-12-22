package git

import (
	"context"

	"github.com/gspeager/current-client/core/gitexec"
)

func StageFile(ctx context.Context, repoPath, path string) error {
	return StageFiles(ctx, repoPath, []string{path})
}

func UnstageFile(ctx context.Context, repoPath, path string) error {
	return UnstageFiles(ctx, repoPath, []string{path})
}

// StageFiles uses one git process for all paths; concurrent per-file
// processes race for .git/index.lock.
func StageFiles(ctx context.Context, repoPath string, paths []string) error {
	if len(paths) == 0 {
		return nil
	}
	_, err := gitexec.RunIn(ctx, repoPath, append([]string{"add", "--"}, literals(paths)...)...)
	return err
}

// literal is for commands that take patterns, where a name such as [id].tsx matches
// other files too.
func literal(path string) string {
	if path == "" {
		// Git refuses this, but takes the prefix alone as every file.
		return path
	}
	return ":(literal)" + path
}

func literals(paths []string) []string {
	pathspecs := make([]string, len(paths))
	for i, path := range paths {
		pathspecs[i] = literal(path)
	}
	return pathspecs
}

func UnstageFiles(ctx context.Context, repoPath string, paths []string) error {
	if len(paths) == 0 {
		return nil
	}
	_, err := gitexec.RunIn(ctx, repoPath, append([]string{"reset", "--"}, literals(paths)...)...)
	return err
}
